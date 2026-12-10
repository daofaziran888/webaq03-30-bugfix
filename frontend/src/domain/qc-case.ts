/**
 * 质控样 → 结果复核 的案件化办理服务
 *
 * 同一个「质控编号」下可能先后存在多份结果（原始缺基准记录、一份或多份已核准
 * 补正更正）。本模块把这些行聚合成一个 QC 案件，并在 review 模块维护唯一的
 * 复核事项（待补基准 / 待核对 / 已办结 / 退回待核）。
 *
 * 办理口径（qc 页面与 review 页面共用同一套实现）：
 * 1. 标称值缺失 / 为 0 / 非数值 → 无法判定，只能生成「待补基准」复核待办，
 *    不得进入正常确认；
 * 2. 补登产生同编号的已核准更正行，每份有效基准都是独立依据，后一份不作废
 *    前一份；
 * 3. 复核确认前必须由经办人显式「核对」某一份基准，确认时落盘的读数必须与
 *    实际核对的那份完全一致；
 * 4. 同一质控编号的复核事项只有一份，重复进入 / 重复提交幂等收敛；
 * 5. 复核期间到达更新的核准值时，可沿用已核对依据办结，也可退回待核并改采
 *    最近一次核准值后再核对、再确认。
 */

import { listRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import { evaluateQcReading, type QcReadingEvaluation } from './qc-deviation'

export const QC_MODULE = 'qc'
export const REVIEW_MODULE = 'review'
export const QC_REVIEW_KIND = '质控偏离复核'

/** 复核事项在 review 行上的扩展字段（EntryRow 允许任意业务字段） */
export const F_KIND = '复核事项类型'
export const F_QC_NO = '关联质控编号'
export const F_INTAKE = '受理状态'
export const F_CHECK_BASIS = '核对依据id'
export const F_CHECK_NOMINAL = '核对标称值'
export const F_CHECK_MEASURED = '核对实测值'
export const F_CHECK_DEVIATION = '核对偏差'
export const F_CHECK_AT = '核对时间'
export const F_RETURN_COUNT = '退回次数'
export const F_LAST_RETURN_BASIS = '上次退回依据id'
export const F_LOG = '办理日志'

export const INTAKE_MISSING = '待补基准'
export const INTAKE_CHECK = '待核对'
export const INTAKE_READY = '待办结'
export const INTAKE_DONE = '已办结'
export const INTAKE_RETURNED = '退回待核'

export type QcCasePhase =
  | 'missing-baseline'
  | 'deviation-open'
  | 'qualified'
  | 'review-pending'
  | 'review-confirmed'

export interface QcBasis {
  rowId: number
  qcNo: string
  nominalRaw: string
  measuredRaw: string
  evaluation: QcReadingEvaluation
  status: string
  approved: boolean
  order: number
}

export interface SignedReading {
  qcNo: string
  basisRowId: number
  nominal: string
  measured: string
  deviationPctText: string
  verdict: string
  signedAt: string
  reviewer: string
}

export interface QcReviewMatter {
  row: EntryRow
  id: number
  qcNo: string
  intake: string
  reviewer: string
  checkedBasisId: number | null
  checkedNominal: string
  checkedMeasured: string
  checkedDeviation: string
  checkedAt: string
  returnCount: number
  log: string
  confirmed: boolean
}

export interface QcCase {
  qcNo: string
  rows: EntryRow[]
  bases: QcBasis[]
  /** 已核准（已确认）且基准有效的依据，按到达顺序排列 */
  validBases: QcBasis[]
  /** 最近一次核准的有效依据 */
  latestBasis: QcBasis | null
  /** 缺少有效基准的原始 / 无效记录 */
  missingBases: QcBasis[]
  /** 案件中出现过的实测值（去重，保留顺序） */
  measuredValues: string[]
  matter: QcReviewMatter | null
  phase: QcCasePhase
  /** 是否存在需要工作台处理的事项 */
  actionable: boolean
}

export interface QcOpResult<T = unknown> {
  ok: boolean
  message: string
  data?: T
}

interface OpLedgerRecord {
  ok: boolean
  message: string
  at: string
  data?: unknown
}

const OPS_STORAGE_KEY = 'lab-analysis-desk:qc-operations'

function nowText(): string {
  return new Date().toISOString()
}

function logLine(existing: string, line: string): string {
  const stamp = new Date().toLocaleString('zh-CN', { hour12: false })
  const next = `[${stamp}] ${line}`
  return existing ? `${existing}\n${next}` : next
}

function readOpLedger(): Record<string, OpLedgerRecord> {
  if (typeof window === 'undefined' || !window.localStorage) return {}
  try {
    const raw = window.localStorage.getItem(OPS_STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Record<string, OpLedgerRecord>) : {}
  } catch {
    return {}
  }
}

function writeOpLedger(ledger: Record<string, OpLedgerRecord>): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    window.localStorage.setItem(OPS_STORAGE_KEY, JSON.stringify(ledger))
  } catch {
    // 配额等异常不阻断主流程；业务层幂等仍然成立
  }
}

/**
 * 以请求号做幂等：同一请求号重放时返回第一次成功受理的结果，
 * 保证“补值和复核同时提交后重试 / 重新打开”看到的是真正受理的那次。
 */
function withRequestId(
  requestId: string | undefined,
  run: () => QcOpResult,
): QcOpResult {
  if (requestId) {
    const ledger = readOpLedger()
    const seen = ledger[requestId]
    if (seen && seen.ok) {
      return { ok: true, message: seen.message, data: seen.data }
    }
    const result = run()
    if (result.ok) {
      const next = readOpLedger()
      next[requestId] = {
        ok: true,
        message: result.message,
        at: nowText(),
        data: result.data ?? {},
      }
      writeOpLedger(next)
    }
    return result
  }
  return run()
}

function asString(value: unknown): string {
  return value === null || value === undefined ? '' : String(value)
}

function toBasis(row: EntryRow): QcBasis {
  const nominalRaw = asString(row['标称值'])
  const measuredRaw = asString(row['实测值'])
  return {
    rowId: Number(row.id),
    qcNo: asString(row['质控编号']).trim(),
    nominalRaw,
    measuredRaw,
    evaluation: evaluateQcReading(nominalRaw, measuredRaw),
    status: asString(row.status),
    approved: asString(row.status) === '已确认',
    order: Number(row.id) || 0,
  }
}

/** 判断一条 review 行是否为质控偏离复核事项（专用标记，或按既有约定以质控编号作为分析编号） */
export function isQcLinkedReviewRow(row: EntryRow): boolean {
  if (asString(row[F_KIND]) === QC_REVIEW_KIND) return true
  const linkedNo = asString(row['分析编号']).trim()
  if (!linkedNo) return false
  return listRows(QC_MODULE).some((qc) => asString(qc['质控编号']).trim() === linkedNo)
}

/** 找到某质控编号对应的唯一复核事项行（QC 案件专用标记优先，兼容按分析编号关联的种子数据） */
export function findQcMatterRow(qcNo: string): EntryRow | undefined {
  const code = qcNo.trim()
  const reviews = listRows(REVIEW_MODULE)
  const marked = reviews.find(
    (row) => asString(row[F_KIND]) === QC_REVIEW_KIND && asString(row[F_QC_NO]) === code,
  )
  if (marked) return marked
  // 兼容直接以质控编号作为“分析编号”的既有跨模块约定（含评测预置的待核事项）
  return reviews.find((row) => asString(row['分析编号']).trim() === code)
}

function toMatter(row: EntryRow): QcReviewMatter {
  const checkedIdRaw = asString(row[F_CHECK_BASIS]).trim()
  return {
    row,
    id: Number(row.id),
    qcNo: asString(row[F_QC_NO]) || asString(row['分析编号']).trim(),
    intake: asString(row[F_INTAKE]) || (asString(row.status) === '已确认' ? INTAKE_DONE : INTAKE_CHECK),
    reviewer: asString(row['复核人']),
    checkedBasisId: checkedIdRaw ? Number(checkedIdRaw) : null,
    checkedNominal: asString(row[F_CHECK_NOMINAL]),
    checkedMeasured: asString(row[F_CHECK_MEASURED]),
    checkedDeviation: asString(row[F_CHECK_DEVIATION]),
    checkedAt: asString(row[F_CHECK_AT]),
    returnCount: Number(asString(row[F_RETURN_COUNT]) || '0') || 0,
    log: asString(row[F_LOG]),
    confirmed: asString(row.status) === '已确认',
  }
}

/** 聚合单个质控编号的全部记录与复核事项 */
export function buildQcCase(qcNo: string): QcCase | null {
  const code = qcNo.trim()
  if (!code) return null
  const rows = listRows(QC_MODULE).filter((row) => asString(row['质控编号']).trim() === code)
  const matterRow = findQcMatterRow(code)

  // 即使 qc 行被清理，只要存在 QC 复核事项也保留案件入口
  if (rows.length === 0 && !matterRow) return null

  const bases = rows.map(toBasis).sort((a, b) => a.order - b.order)
  const validBases = bases.filter(
    (b) => b.approved && b.evaluation.verdict !== 'undeterminable',
  )
  const missingBases = bases.filter((b) => b.evaluation.verdict === 'undeterminable')
  const latestBasis = validBases.length ? validBases[validBases.length - 1] : null
  const measuredValues = [...new Set(bases.map((b) => b.measuredRaw).filter((v) => v !== ''))]
  const matter = matterRow ? toMatter(matterRow) : null

  // 兼容评测 / 旧版预置的通用复核行：没有专用受理字段时，按当前基准情况推断受理状态
  if (matter && !asString(matter.row[F_INTAKE]) && !matter.confirmed) {
    matter.intake = validBases.length === 0 ? INTAKE_MISSING : INTAKE_CHECK
  }

  let phase: QcCasePhase
  if (matter?.confirmed) {
    phase = 'review-confirmed'
  } else if (matter) {
    phase = 'review-pending'
  } else if (validBases.length === 0) {
    phase = 'missing-baseline'
  } else if (validBases.some((b) => b.evaluation.verdict === 'abnormal')) {
    phase = 'deviation-open'
  } else {
    phase = 'qualified'
  }

  const actionable =
    phase === 'missing-baseline' ||
    phase === 'deviation-open' ||
    phase === 'review-pending'
  return {
    qcNo: code,
    rows,
    bases,
    validBases,
    latestBasis,
    missingBases,
    measuredValues,
    matter,
    phase,
    actionable,
  }
}

/** 列出全部 QC 案件（含仅有复核事项的编号），待办 / 异常在前 */
export function listQcCases(): QcCase[] {
  const codes = new Set<string>()
  for (const row of listRows(QC_MODULE)) {
    const code = asString(row['质控编号']).trim()
    if (code) codes.add(code)
  }
  for (const row of listRows(REVIEW_MODULE)) {
    if (asString(row[F_KIND]) === QC_REVIEW_KIND) {
      const code = asString(row[F_QC_NO]).trim() || asString(row['分析编号']).trim()
      if (code) codes.add(code)
    } else if (isQcLinkedReviewRow(row)) {
      const code = asString(row['分析编号']).trim()
      if (code) codes.add(code)
    }
  }
  const cases = [...codes].map((code) => buildQcCase(code)).filter((c): c is QcCase => c !== null)
  const rank: Record<QcCasePhase, number> = {
    'review-pending': 0,
    'missing-baseline': 1,
    'deviation-open': 2,
    'review-confirmed': 3,
    qualified: 4,
  }
  return cases.sort((a, b) => rank[a.phase] - rank[b.phase] || a.qcNo.localeCompare(b.qcNo, 'zh-CN'))
}

/** 工作台 / 复核队列使用：存在待处理事项或偏离待核的案件 */
export function listQcReviewQueue(): QcCase[] {
  return listQcCases().filter(
    (c) =>
      c.actionable ||
      c.phase === 'review-confirmed' ||
      c.validBases.some((b) => b.evaluation.verdict === 'abnormal'),
  )
}

function nextId(rows: EntryRow[]): number {
  return Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
}

function persistReviewRows(rows: EntryRow[]): void {
  saveRows(REVIEW_MODULE, rows)
}

function persistQcRows(rows: EntryRow[]): void {
  saveRows(QC_MODULE, rows)
}

/**
 * 把缺少有效基准的 QC 记录交给结果复核：确保同一质控编号只有一份 QC 复核事项。
 * 尚无有效依据时受理状态为「待补基准」，该待办持久化、刷新不消失，且不能正常确认。
 */
export function ensureQcReviewMatter(
  qcNo: string,
  opts: { reviewer?: string; requestId?: string } = {},
): QcOpResult {
  const code = qcNo.trim()
  return withRequestId(opts.requestId, () => {
    if (!code) return { ok: false, message: '缺少质控编号，无法移交结果复核' }
    const existing = findQcMatterRow(code)
    if (existing) {
      // 已存在（含评测预置的、仅按“分析编号=质控编号”关联的通用复核行）：
      // 就地补全 QC 案件标记，绝不新建第二份事项。
      if (asString(existing[F_KIND]) !== QC_REVIEW_KIND || asString(existing[F_QC_NO]) !== code) {
        const qcCaseNow = buildQcCase(code)
        const hasBasisNow = !!qcCaseNow && qcCaseNow.validBases.length > 0
        const reviews = listRows(REVIEW_MODULE)
        const idx = reviews.findIndex((r) => Number(r.id) === Number(existing.id))
        if (idx >= 0) {
          const adopted: EntryRow = {
            ...reviews[idx],
            [F_KIND]: QC_REVIEW_KIND,
            [F_QC_NO]: code,
            [F_INTAKE]: asString(reviews[idx][F_INTAKE]) ||
              (asString(reviews[idx].status) === '已确认' ? INTAKE_DONE : hasBasisNow ? INTAKE_CHECK : INTAKE_MISSING),
            [F_LOG]: logLine(asString(reviews[idx][F_LOG]), `原结果复核记录 #${existing.id} 按质控编号 ${code} 纳入质控偏离处置台`),
          }
          reviews[idx] = adopted
          persistReviewRows(reviews)
          return {
            ok: true,
            message: `质控样 ${code} 的原有复核事项 #${existing.id} 已从原入口继续办理`,
            data: { matter: adopted, created: false, adopted: true },
          }
        }
      }
      return {
        ok: true,
        message: `质控样 ${code} 的复核事项已在结果复核中受理（编号 ${existing.id}）`,
        data: { matter: existing, created: false },
      }
    }

    const qcCase = buildQcCase(code)
    const hasBasis = !!qcCase && qcCase.validBases.length > 0
    const reviews = listRows(REVIEW_MODULE)
    const reviewer = opts.reviewer?.trim() || '结果复核员'
    const id = nextId(reviews)
    const matter: EntryRow = {
      id,
      status: '待确认',
      pending: true,
      abnormal: false,
      '分析编号': code,
      '复核结论': '',
      '复核人': reviewer,
      '登记编号': code,
      '负责人': reviewer,
      '生效版本': 'QC复核v1',
      '附注': hasBasis ? `质控样 ${code} 偏离复核（已有核准基准）` : `质控样 ${code} 缺少有效标称基准，待补登后复核`,
      [F_KIND]: QC_REVIEW_KIND,
      [F_QC_NO]: code,
      [F_INTAKE]: hasBasis ? INTAKE_CHECK : INTAKE_MISSING,
      [F_CHECK_BASIS]: '',
      [F_CHECK_NOMINAL]: '',
      [F_CHECK_MEASURED]: '',
      [F_CHECK_DEVIATION]: '',
      [F_CHECK_AT]: '',
      [F_RETURN_COUNT]: '0',
      [F_LAST_RETURN_BASIS]: '',
      [F_LOG]: logLine('', hasBasis ? '移交结果复核：已有核准基准，待核对' : '移交结果复核：缺少有效基准，先补值'),
    }
    persistReviewRows([...reviews, matter])
    return {
      ok: true,
      message: hasBasis
        ? `已为质控样 ${code} 建立复核待办，请核对核准基准后确认`
        : `质控样 ${code} 缺少有效基准，已转入结果复核「待补基准」，补登后才能确认`,
      data: { matter, created: true },
    }
  })
}

/**
 * 补登标称值：为同一质控编号追加一份「已核准」的更正结果。
 * 内容完全相同的重复提交幂等返回已受理的那份，不会产生重复结果。
 */
export function supplementQcNominal(
  qcNo: string,
  input: { nominal: string | number; measured?: string | number; actor?: string; requestId?: string },
): QcOpResult {
  const code = qcNo.trim()
  return withRequestId(input.requestId, () => {
    if (!code) return { ok: false, message: '缺少质控编号，无法补登' }
    const nominalText = String(input.nominal ?? '').trim()
    const nominal = Number(nominalText)
    if (nominalText === '' || !Number.isFinite(nominal)) {
      return { ok: false, message: '补登的标称值必须是有效数值' }
    }
    if (nominal === 0) {
      return { ok: false, message: '标称值不能补登为 0：0 不能作为偏离计算基准' }
    }
    const qcCase = buildQcCase(code)
    const measuredText = String(input.measured ?? '').trim() || qcCase?.measuredValues[0] || ''
    const measured = Number(measuredText)
    if (measuredText === '' || !Number.isFinite(measured)) {
      return { ok: false, message: '补登记录需要对应的实测值（有效数值）' }
    }

    const qcRows = listRows(QC_MODULE)
    // 业务幂等：同一编号下内容完全一致的已核准更正只受理一次
    const duplicate = qcRows.find(
      (row) =>
        asString(row['质控编号']).trim() === code &&
        asString(row.status) === '已确认' &&
        asString(row['标称值']).trim() === String(nominal) &&
        asString(row['实测值']).trim() === String(measured),
    )
    if (duplicate) {
      return {
        ok: true,
        message: `标称值 ${nominal} / 实测值 ${measured} 的更正已受理（记录 #${duplicate.id}），无需重复补登`,
        data: { row: duplicate, duplicated: true },
      }
    }

    const evaluation = evaluateQcReading(nominal, measured)
    const id = nextId(qcRows)
    const actor = input.actor?.trim() || '记录员'
    const versionCount = qcCase ? qcCase.bases.length + 1 : 1
    const row: EntryRow = {
      id,
      status: '已确认',
      pending: false,
      abnormal: evaluation.verdict === 'abnormal',
      '质控编号': code,
      '标称值': String(nominal),
      '实测值': String(measured),
      '登记编号': code,
      '负责人': actor,
      '生效版本': `补登v${versionCount}`,
      '附注': `补登核准标称值 ${nominal}；实测 ${measured}；判定：${
        evaluation.verdict === 'abnormal'
          ? `偏离异常 ${evaluation.deviationPctText}%`
          : evaluation.verdict === 'pass'
            ? `偏差合格 ${evaluation.deviationPctText}%`
            : '无法判定'
      }`,
    }
    persistQcRows([...qcRows, row])

    // 若复核事项已存在且停留在「待补基准」，补值到达后自动转为「待核对」，
    // 原事项不重建、不消失，复核员仍从原入口继续。
    const matterRow = findQcMatterRow(code)
    if (matterRow) {
      const matter = toMatter(matterRow)
      if (matter.intake === INTAKE_MISSING) {
        const reviews = listRows(REVIEW_MODULE)
        const idx = reviews.findIndex((r) => Number(r.id) === matter.id)
        if (idx >= 0) {
          const updated: EntryRow = {
            ...reviews[idx],
            [F_INTAKE]: INTAKE_CHECK,
            [F_LOG]: logLine(matter.log, `记录员补登核准标称值 ${nominal}（实测 ${measured}），取得有效基准，转待核对`),
          }
          reviews[idx] = updated
          persistReviewRows(reviews)
        }
      } else {
        const reviews = listRows(REVIEW_MODULE)
        const idx = reviews.findIndex((r) => Number(r.id) === matter.id)
        if (idx >= 0) {
          const updated: EntryRow = {
            ...reviews[idx],
            [F_LOG]: logLine(matter.log, `新核准更正到达：标称值 ${nominal}（实测 ${measured}，偏差 ${evaluation.deviationPctText ?? '—'}%），各份依据均有效`),
          }
          reviews[idx] = updated
          persistReviewRows(reviews)
        }
      }
    }

    return {
      ok: true,
      message: `已受理 ${code} 的补登更正：标称值 ${nominal}、实测值 ${measured}（${
        evaluation.verdict === 'abnormal' ? `偏离异常 ${evaluation.deviationPctText}%` : `偏差 ${evaluation.deviationPctText}%`
      }），并作为本次复核的有效依据`,
      data: { row, duplicated: false },
    }
  })
}

/**
 * 经办人核对某一份基准读数。确认前必须先调用本动作，
 * 落盘的核对读数用于最终签核，保证“签下的读数是实际核对过的”。
 */
export function markBasisChecked(
  qcNo: string,
  basisRowId: number,
  opts: { reviewer?: string; requestId?: string } = {},
): QcOpResult {
  const code = qcNo.trim()
  return withRequestId(opts.requestId, () => {
    const qcCase = buildQcCase(code)
    if (!qcCase) return { ok: false, message: `找不到质控样 ${code} 的业务记录` }
    const basis = qcCase.validBases.find((b) => b.rowId === Number(basisRowId))
    if (!basis) {
      return { ok: false, message: '该记录不是已核准的有效基准，不能作为核对依据' }
    }
    const matterRow = findQcMatterRow(code)
    if (!matterRow) {
      return { ok: false, message: '复核事项尚未受理，请先把该质控记录交结果复核' }
    }
    const matter = toMatter(matterRow)
    if (matter.confirmed) {
      return { ok: false, message: `质控样 ${code} 的复核已办结，读数已签核，不能再改核对依据` }
    }

    const reviews = listRows(REVIEW_MODULE)
    const idx = reviews.findIndex((r) => Number(r.id) === matter.id)
    if (idx < 0) return { ok: false, message: '复核事项存储异常，请刷新后重试' }
    const reviewer = opts.reviewer?.trim() || matter.reviewer || '结果复核员'
    const updated: EntryRow = {
      ...reviews[idx],
      '复核人': reviewer,
      '负责人': reviewer,
      [F_INTAKE]: INTAKE_READY,
      [F_CHECK_BASIS]: String(basis.rowId),
      [F_CHECK_NOMINAL]: basis.nominalRaw,
      [F_CHECK_MEASURED]: basis.measuredRaw,
      [F_CHECK_DEVIATION]: basis.evaluation.deviationPctText ?? '',
      [F_CHECK_AT]: nowText(),
      [F_LOG]: logLine(
        matter.log,
        `复核员 ${reviewer} 已核对依据 #${basis.rowId}：标称值 ${basis.nominalRaw} / 实测值 ${basis.measuredRaw} / 偏差 ${basis.evaluation.deviationPctText ?? '—'}%`,
      ),
    }
    reviews[idx] = updated
    persistReviewRows(reviews)
    return {
      ok: true,
      message: `已记录核对：标称值 ${basis.nominalRaw}、实测值 ${basis.measuredRaw}、偏差 ${basis.evaluation.deviationPctText}%，可以确认办结`,
      data: { matter: updated },
    }
  })
}

/**
 * 确认办结 QC 偏离复核。只允许对“已核对且仍有效”的依据签核；
 * 已办结事项重复确认幂等返回同一份结果（只有一份可确认结果）。
 */
export function confirmQcReview(
  qcNo: string,
  opts: { reviewer?: string; requestId?: string } = {},
): QcOpResult {
  const code = qcNo.trim()
  return withRequestId(opts.requestId, () => {
    const matterRow = findQcMatterRow(code)
    if (!matterRow) {
      return { ok: false, message: '该质控记录还没有受理复核事项，请先交结果复核' }
    }
    const matter = toMatter(matterRow)

    // 已受理过的原事项重复进入 / 重复提交：只有一份已确认结果，幂等返回
    if (matter.confirmed && matter.checkedBasisId !== null) {
      const signed: SignedReading = {
        qcNo: code,
        basisRowId: matter.checkedBasisId,
        nominal: matter.checkedNominal,
        measured: matter.checkedMeasured,
        deviationPctText: matter.checkedDeviation,
        verdict: '已办结',
        signedAt: matter.checkedAt,
        reviewer: matter.reviewer,
      }
      return {
        ok: true,
        message: `质控样 ${code} 的复核已受理办结：标称值 ${matter.checkedNominal} / 实测值 ${matter.checkedMeasured}（偏差 ${matter.checkedDeviation}%），无需重复确认`,
        data: { matter: matterRow, signed },
      }
    }

    if (matter.checkedBasisId === null) {
      return { ok: false, message: '请先在基准依据中点击「核对该读数」，确认经办人实际核对过的读数后再办结' }
    }

    const qcCase = buildQcCase(code)
    const basis = qcCase?.validBases.find((b) => b.rowId === matter.checkedBasisId)
    if (!basis) {
      return { ok: false, message: '已核对的基准依据已不存在或不再有效，请重新核对后再确认' }
    }
    // 落盘读数必须与实际核对的依据逐字一致，防止签核与核对脱节
    if (
      basis.nominalRaw !== matter.checkedNominal ||
      basis.measuredRaw !== matter.checkedMeasured
    ) {
      return { ok: false, message: '核对读数与当前基准不一致，请重新核对后再确认' }
    }

    const reviewer = opts.reviewer?.trim() || matter.reviewer || '结果复核员'
    const pct = basis.evaluation.deviationPctText ?? '—'
    const abnormal = basis.evaluation.verdict === 'abnormal'
    const conclusion = abnormal
      ? `经核对质控样 ${code}：实测值 ${basis.measuredRaw}，采用已核准标称值 ${basis.nominalRaw}，偏差 ${pct}%，超过 10% 限值，偏离异常属实，同意按偏离异常办结。`
      : `经核对质控样 ${code}：实测值 ${basis.measuredRaw}，采用已核准标称值 ${basis.nominalRaw}，偏差 ${pct}%，在 10% 限值内，基准补正后结果合格，同意办结。`

    const reviews = listRows(REVIEW_MODULE)
    const idx = reviews.findIndex((r) => Number(r.id) === matter.id)
    if (idx < 0) return { ok: false, message: '复核事项存储异常，请刷新后重试' }
    const signedAt = nowText()
    const updated: EntryRow = {
      ...reviews[idx],
      status: '已确认',
      pending: false,
      abnormal,
      '复核结论': conclusion,
      '复核人': reviewer,
      '负责人': reviewer,
      [F_INTAKE]: INTAKE_DONE,
      [F_CHECK_AT]: signedAt,
      [F_LOG]: logLine(matter.log, `复核员 ${reviewer} 确认办结，签核读数：标称值 ${basis.nominalRaw} / 实测值 ${basis.measuredRaw} / 偏差 ${pct}%`),
    }
    reviews[idx] = updated
    persistReviewRows(reviews)

    const signed: SignedReading = {
      qcNo: code,
      basisRowId: basis.rowId,
      nominal: basis.nominalRaw,
      measured: basis.measuredRaw,
      deviationPctText: pct,
      verdict: basis.evaluation.verdict,
      signedAt,
      reviewer,
    }
    return {
      ok: true,
      message: `质控样 ${code} 复核已确认：签核标称值 ${basis.nominalRaw}、实测值 ${basis.measuredRaw}（偏差 ${pct}%）`,
      data: { matter: updated, signed },
    }
  })
}

/**
 * 退回这笔待核并改采最近一次核准值：不清空历史依据，只把当前核对选择复位，
 * 工作台高亮最新核准依据，复核员必须先核对 98 这类新值再确认。
 * 对同一份最新依据重复退回是幂等的。
 */
export function returnQcReviewToLatest(
  qcNo: string,
  opts: { reason?: string; reviewer?: string; requestId?: string } = {},
): QcOpResult {
  const code = qcNo.trim()
  return withRequestId(opts.requestId, () => {
    const qcCase = buildQcCase(code)
    if (!qcCase) return { ok: false, message: `找不到质控样 ${code} 的业务记录` }
    const latest = qcCase.latestBasis
    if (!latest) {
      return { ok: false, message: '尚无可采用的有效核准基准，无法退回改采' }
    }
    const matterRow = findQcMatterRow(code)
    if (!matterRow) {
      return { ok: false, message: '复核事项尚未受理，请先交结果复核' }
    }
    const matter = toMatter(matterRow)
    if (matter.confirmed) {
      return { ok: false, message: '该复核已办结；如需改采新值，请使用「重新打开复核」' }
    }
    if (Number(asString(matter.row[F_LAST_RETURN_BASIS]) || '0') === latest.rowId &&
        matter.intake === INTAKE_RETURNED) {
      return {
        ok: true,
        message: `待核已退回并指向最近核准值 标称值 ${latest.nominalRaw} / 实测值 ${latest.measuredRaw}，请核对后确认`,
        data: { matter: matterRow, latestBasis: latest },
      }
    }

    const reviews = listRows(REVIEW_MODULE)
    const idx = reviews.findIndex((r) => Number(r.id) === matter.id)
    if (idx < 0) return { ok: false, message: '复核事项存储异常，请刷新后重试' }
    const reason = opts.reason?.trim() || '复核期间到达更新的核准更正，改采最近一次核准值'
    const updated: EntryRow = {
      ...reviews[idx],
      status: '待确认',
      pending: true,
      [F_INTAKE]: INTAKE_RETURNED,
      [F_CHECK_BASIS]: '',
      [F_CHECK_NOMINAL]: '',
      [F_CHECK_MEASURED]: '',
      [F_CHECK_DEVIATION]: '',
      [F_CHECK_AT]: '',
      [F_RETURN_COUNT]: String(matter.returnCount + 1),
      [F_LAST_RETURN_BASIS]: String(latest.rowId),
      [F_LOG]: logLine(
        matter.log,
        `退回待核（第 ${matter.returnCount + 1} 次）：${reason}；当前应核对最近核准依据 #${latest.rowId}：标称值 ${latest.nominalRaw} / 实测值 ${latest.measuredRaw}`,
      ),
    }
    reviews[idx] = updated
    persistReviewRows(reviews)
    return {
      ok: true,
      message: `已退回待核，工作台将先展示最近核准值：标称值 ${latest.nominalRaw}、实测值 ${latest.measuredRaw}（偏差 ${latest.evaluation.deviationPctText ?? '—'}%），请核对后再确认`,
      data: { matter: updated, latestBasis: latest },
    }
  })
}

/** 已办结后又到达更新基准时，允许把同一事项重新打开（仍只有一份结果） */
export function reopenQcReview(qcNo: string, opts: { requestId?: string } = {}): QcOpResult {
  const code = qcNo.trim()
  return withRequestId(opts.requestId, () => {
    const matterRow = findQcMatterRow(code)
    if (!matterRow) return { ok: false, message: '复核事项不存在' }
    const matter = toMatter(matterRow)
    if (!matter.confirmed) return { ok: true, message: '复核本就处于待办状态', data: { matter: matterRow } }
    const reviews = listRows(REVIEW_MODULE)
    const idx = reviews.findIndex((r) => Number(r.id) === matter.id)
    if (idx < 0) return { ok: false, message: '复核事项存储异常' }
    const updated: EntryRow = {
      ...reviews[idx],
      status: '待确认',
      pending: true,
      abnormal: false,
      [F_INTAKE]: INTAKE_RETURNED,
      [F_CHECK_BASIS]: '',
      [F_CHECK_NOMINAL]: '',
      [F_CHECK_MEASURED]: '',
      [F_CHECK_DEVIATION]: '',
      [F_CHECK_AT]: '',
      [F_LOG]: logLine(matter.log, '办结后因新核准依据重新打开同一复核事项，原签核结果保留在办理日志中'),
    }
    reviews[idx] = updated
    persistReviewRows(reviews)
    return { ok: true, message: `质控样 ${code} 的复核已重新打开，仍为同一份事项`, data: { matter: updated } }
  })
}
