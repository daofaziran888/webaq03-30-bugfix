// @ts-nocheck
/**
 * QC-1 缺基准闭环领域测试：
 * - 0 / 缺失标称值 → 无法判定（不再误报通过）
 * - 100/112 → 偏离异常 12%；98/112 → 14.3%
 * - 补登 / 唯一复核事项 / 核对后签核 / 退回改采最近值 / 幂等
 * - review 通用动作守卫
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { saveRows, listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import { evaluateQcReading } from './qc-deviation'
import {
  buildQcCase,
  confirmQcReview,
  ensureQcReviewMatter,
  markBasisChecked,
  returnQcReviewToLatest,
  supplementQcNominal,
  listQcCases,
} from './qc-case'
import { guardAction } from './review'

function row(over: Partial<EntryRow> & Record<string, unknown>): EntryRow {
  return { id: 1, status: '已确认', pending: false, abnormal: false, ...over } as EntryRow
}

function seed(qc: EntryRow[], review: EntryRow[] = []) {
  saveRows('qc', qc)
  saveRows('review', review)
}

beforeEach(() => {
  seed([
    row({ id: 310, '质控编号': 'QC-1', '标称值': '0', '实测值': '112' }),
  ])
})

describe('evaluateQcReading 判定口径', () => {
  it('标称值为 0 是无法判定而不是通过或 100% 异常', () => {
    const r = evaluateQcReading('0', '112')
    expect(r.verdict).toBe('undeterminable')
    expect(r.deviation).toBeNull()
    expect(r.reason).toContain('除数为零')
  })
  it('标称值缺失 / 非数值同样无法判定', () => {
    expect(evaluateQcReading('', '112').verdict).toBe('undeterminable')
    expect(evaluateQcReading('abc', '112').verdict).toBe('undeterminable')
    expect(evaluateQcReading('100', '').verdict).toBe('undeterminable')
  })
  it('100 对 112 为偏离异常 12.0%', () => {
    const r = evaluateQcReading('100', '112')
    expect(r.verdict).toBe('abnormal')
    expect(r.deviationPctText).toBe('12.0')
  })
  it('98 对 112 为偏离异常 14.3%', () => {
    const r = evaluateQcReading('98', '112')
    expect(r.verdict).toBe('abnormal')
    expect(r.deviationPctText).toBe('14.3')
  })
  it('偏差 2% 为通过', () => {
    expect(evaluateQcReading('100', '102').verdict).toBe('pass')
  })
})

describe('缺基准 → 结果复核待办', () => {
  it('只有 0 基准时案件为 missing-baseline，交复核生成唯一待补基准事项', () => {
    let c = buildQcCase('QC-1')
    expect(c?.phase).toBe('missing-baseline')
    expect(c?.validBases).toHaveLength(0)

    const res = ensureQcReviewMatter('QC-1')
    expect(res.ok).toBe(true)
    c = buildQcCase('QC-1')
    expect(c?.matter).not.toBeNull()
    expect(c?.matter?.intake).toBe('待补基准')
    expect(c?.matter?.confirmed).toBe(false)

    // 重复移交不产生第二份
    const again = ensureQcReviewMatter('QC-1')
    expect(again.ok).toBe(true)
    expect(listQcCases().filter((x) => x.qcNo === 'QC-1')).toHaveLength(1)
    const reviews0 = listRows('review')
    expect(reviews0.filter((r) => r['分析编号'] === 'QC-1')).toHaveLength(1)
  })

  it('待补基准事项不能直接确认，也不能核对不存在的有效依据', () => {
    ensureQcReviewMatter('QC-1')
    const confirm = confirmQcReview('QC-1')
    expect(confirm.ok).toBe(false)
    expect(confirm.message).toContain('核对')
    const check = markBasisChecked('QC-1', 310)
    expect(check.ok).toBe(false)
  })

  it('review 通用动作守卫拦截 QC 事项的直接提交复核', () => {
    ensureQcReviewMatter('QC-1')
    const matter = listRows('review')[0]
    expect(guardAction(matter, '提交复核')).toContain('缺少有效标称基准')
  })
})

describe('补登 100 → 核对 → 签核', () => {
  it('补登生成同编号已核准更正，事项转待核对，核对后只能签核该读数', () => {
    ensureQcReviewMatter('QC-1')
    const sup = supplementQcNominal('QC-1', { nominal: '100', measured: '112' })
    expect(sup.ok).toBe(true)
    expect(sup.data?.row.id).toBe(311)

    let c = buildQcCase('QC-1')
    expect(c?.validBases.map((b) => b.rowId)).toEqual([311])
    expect(c?.matter?.intake).toBe('待核对')

    // 未核对不能确认
    expect(confirmQcReview('QC-1').ok).toBe(false)
    // 核对 100 依据
    const checked = markBasisChecked('QC-1', 311, { reviewer: '王复核' })
    expect(checked.ok).toBe(true)
    c = buildQcCase('QC-1')
    expect(c?.matter?.checkedNominal).toBe('100')
    expect(c?.matter?.checkedMeasured).toBe('112')
    expect(c?.matter?.checkedDeviation).toBe('12.0')

    const done = confirmQcReview('QC-1')
    expect(done.ok).toBe(true)
    c = buildQcCase('QC-1')
    expect(c?.matter?.confirmed).toBe(true)
    expect(c?.matter?.row['复核结论']).toContain('标称值 100')
    expect(c?.matter?.row['复核结论']).toContain('12.0%')
    expect(c?.matter?.reviewer).toBe('王复核')

    // 重复确认幂等：仍只有一份已确认结果
    const repeat = confirmQcReview('QC-1')
    expect(repeat.ok).toBe(true)
    const reviews = listRows('review')
    const qcMatters = reviews.filter((r) => r['关联质控编号'] === 'QC-1')
    expect(qcMatters).toHaveLength(1)
    expect(qcMatters[0].status).toBe('已确认')
  })

  it('完全相同的重复补登按内容幂等返回原记录，不产生重复更正', () => {
    const a = supplementQcNominal('QC-1', { nominal: 100, measured: 112 })
    const b = supplementQcNominal('QC-1', { nominal: 100, measured: 112 })
    expect(a.ok && b.ok).toBe(true)
    expect(a.data?.duplicated).toBe(false)
    expect(b.data?.duplicated).toBe(true)
    const qc = listRows('qc')
    expect(qc.filter((r) => r['质控编号'] === 'QC-1' && String(r['标称值']) === '100')).toHaveLength(1)
  })

  it('同一请求号重放返回首次受理结果且不会重复落盘', () => {
    const a = supplementQcNominal('QC-1', { nominal: 100, measured: 112, requestId: 'req-replay-x' })
    const b = supplementQcNominal('QC-1', { nominal: 100, measured: 112, requestId: 'req-replay-x' })
    expect(a.ok && b.ok).toBe(true)
    expect(b.message).toBe(a.message)
    const qc = listRows('qc')
    expect(qc.filter((r) => r['质控编号'] === 'QC-1' && String(r['标称值']) === '100')).toHaveLength(1)
  })

  it('标称值补登为 0 被拒绝', () => {
    const res = supplementQcNominal('QC-1', { nominal: '0', measured: '112' })
    expect(res.ok).toBe(false)
  })
})

describe('复核期间两份更正 100 与 98', () => {
  beforeEach(() => {
    seed([
      row({ id: 308, '质控编号': 'QC-1', '标称值': '0', '实测值': '112' }),
      row({ id: 309, '质控编号': 'QC-1', '标称值': '100', '实测值': '112' }),
      row({ id: 310, '质控编号': 'QC-1', '标称值': '98', '实测值': '112' }),
    ])
    ensureQcReviewMatter('QC-1')
  })

  it('两份核准依据都有效，后一份是最近值但不作废前一份', () => {
    const c = buildQcCase('QC-1')!
    expect(c.validBases.map((b) => [b.rowId, b.nominalRaw])).toEqual([
      [309, '100'],
      [310, '98'],
    ])
    expect(c.latestBasis?.rowId).toBe(310)
  })

  it('路径一：已按 100 核对完可沿用办结，签核 100/12.0%', () => {
    expect(markBasisChecked('QC-1', 309).ok).toBe(true)
    const done = confirmQcReview('QC-1')
    expect(done.ok).toBe(true)
    const conclusion = buildQcCase('QC-1')!.matter!.row['复核结论'] as string
    expect(conclusion).toContain('标称值 100')
    expect(conclusion).toContain('12.0%')
    // 98 行仍在
    const qc = listRows('qc')
    expect(qc.some((r) => String(r['标称值']) === '98')).toBe(true)
  })

  it('路径二：退回待核后清空旧核对，改核对 98 再确认，签核 98/14.3%', () => {
    expect(markBasisChecked('QC-1', 309).ok).toBe(true)
    const ret = returnQcReviewToLatest('QC-1')
    expect(ret.ok).toBe(true)
    let c = buildQcCase('QC-1')!
    expect(c.matter?.intake).toBe('退回待核')
    expect(c.matter?.checkedBasisId).toBeNull()
    expect(c.matter?.returnCount).toBe(1)

    expect(confirmQcReview('QC-1').ok).toBe(false) // 必须重新核对
    expect(markBasisChecked('QC-1', 310).ok).toBe(true)
    const done = confirmQcReview('QC-1')
    expect(done.ok).toBe(true)
    c = buildQcCase('QC-1')!
    expect(c.matter?.checkedNominal).toBe('98')
    expect(c.matter?.checkedDeviation).toBe('14.3')
    expect(c.matter?.row['复核结论']).toContain('标称值 98')
  })
})

describe('预置的通用复核行（分析编号=QC-1，无专用标记）', () => {
  it('能被识别为 QC 事项并在移交时就地采纳，不产生重复事项', () => {
    seed(
      [row({ id: 310, '质控编号': 'QC-1', '标称值': '0', '实测值': '112' })],
      [row({ id: 9, status: '待确认', pending: true, '分析编号': 'QC-1', '复核结论': '', '复核人': '复核员' })],
    )
    const c = buildQcCase('QC-1')!
    expect(c.matter?.id).toBe(9)
    expect(c.matter?.intake).toBe('待补基准')
    expect(guardAction(c.matter!.row, '提交复核')).toContain('缺少有效标称基准')

    const res = ensureQcReviewMatter('QC-1')
    expect(res.ok).toBe(true)
    const reviews = listRows('review')
    const linked = reviews.filter((r) => r['分析编号'] === 'QC-1')
    expect(linked).toHaveLength(1)
    expect(linked[0]['复核事项类型']).toBe('质控偏离复核')
  })
})
