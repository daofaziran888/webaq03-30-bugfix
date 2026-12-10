import type { EntryRow } from '@/data/types'
import { buildQcCase, isQcLinkedReviewRow } from './qc-case'

export const MODULE = 'review'
export const ENTITY = '结果复核'
export const NAME = '结果复核'
export const OPERATION_TERM = "提交复核"
export const FIELDS = ["分析编号", "复核结论", "复核人", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["分析编号", "复核结论", "复核人"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"提交复核": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/**
 * 动作前置守卫：质控偏离复核事项（含按质控编号关联的预置待办）必须走
 * 「补登 / 核对基准 → 确认办结」的案件化通道，禁止用通用的「提交复核」
 * 直接把缺基准或未核对的事项置为已确认。
 * 返回错误消息表示拦截，返回 null 表示放行。
 */
export function guardAction(row: EntryRow, action: string): string | null {
  if (!isQcLinkedReviewRow(row) || action !== '提交复核') return null

  const qcNo = String(row['关联质控编号'] ?? row['分析编号'] ?? '').trim()
  const explicitIntake = String(row['受理状态'] ?? '')
  const qcCase = qcNo ? buildQcCase(qcNo) : null
  const stillMissingBaseline =
    explicitIntake === '待补基准' ||
    (!!qcCase && qcCase.bases.length > 0 && qcCase.validBases.length === 0)

  if (stillMissingBaseline) {
    return '该质控记录缺少有效标称基准（无法判定），不能按正常复核确认；请先在质控处置中补登有效标称值'
  }
  if (!String(row['核对依据id'] ?? '').trim()) {
    return '该质控复核尚未核对基准读数，请在质控处置中核对实际采用的标称值与实测值后再确认'
  }
  return '质控偏离复核请在「质控处置」中核对读数后确认办结，以保证签核读数与实际核对一致'
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
