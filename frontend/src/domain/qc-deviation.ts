/**
 * 质控读数判定（纯函数，不碰存储）
 *
 * 三种办理口径：
 * - pass：标称基准有效，实测相对偏差不超过 10%
 * - abnormal：标称基准有效，实测相对偏差超过 10%（偏离异常，需要结果复核）
 * - undeterminable：缺少有效基准（标称值为空 / 非数值 / 为 0），
 *   无法计算偏离率——既不能判“通过”，也不能按偏离异常进入正常确认流程，
 *   只能先补登有效标称值，再交结果复核。
 */

export const QC_DEVIATION_LIMIT = 0.1

export type QcVerdict = 'pass' | 'abnormal' | 'undeterminable'

export interface QcReadingEvaluation {
  verdict: QcVerdict
  nominal: number | null
  measured: number | null
  /** 相对偏差（小数，0.12 表示 12%）；无法判定时为 null */
  deviation: number | null
  /** 偏差百分比文本，如 "12.0" */
  deviationPctText: string | null
  /** 无法判定 / 异常的人类可读原因 */
  reason: string
}

export function parseFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  if (text === '') return null
  const n = Number(text)
  return Number.isFinite(n) ? n : null
}

/**
 * 判定一份质控读数。
 *
 * 关键修正：标称值为 0 不是“偏差 100% 的异常”，而是“基准缺失、无法判定”，
 * 必须走补值 / 缺基准待办通道。
 */
export function evaluateQcReading(
  nominalRaw: unknown,
  measuredRaw: unknown,
  limit: number = QC_DEVIATION_LIMIT,
): QcReadingEvaluation {
  const nominal = parseFiniteNumber(nominalRaw)
  const measured = parseFiniteNumber(measuredRaw)

  if (measured === null) {
    return {
      verdict: 'undeterminable',
      nominal,
      measured: null,
      deviation: null,
      deviationPctText: null,
      reason: '实测值缺失或不是有效数值，无法核对质控偏离',
    }
  }

  if (nominal === null) {
    return {
      verdict: 'undeterminable',
      nominal: null,
      measured,
      deviation: null,
      deviationPctText: null,
      reason: '缺少标称值（有效基准），无法计算偏离率，需先补登标称值',
    }
  }

  if (nominal === 0) {
    return {
      verdict: 'undeterminable',
      nominal: 0,
      measured,
      deviation: null,
      deviationPctText: null,
      reason: '标称值为 0，不能作为偏离计算基准（除数为零），判定为无法判定，需补登有效标称值',
    }
  }

  const deviation = Math.abs(measured - nominal) / Math.abs(nominal)
  const deviationPctText = (deviation * 100).toFixed(1)

  if (deviation > limit) {
    return {
      verdict: 'abnormal',
      nominal,
      measured,
      deviation,
      deviationPctText,
      reason: `实测值 ${measured} 对标称值 ${nominal} 的偏差为 ${deviationPctText}%，超过 ${(limit * 100).toFixed(0)}% 限值，判定为偏离异常`,
    }
  }

  return {
    verdict: 'pass',
    nominal,
    measured,
    deviation,
    deviationPctText,
    reason: `实测值 ${measured} 对标称值 ${nominal} 的偏差为 ${deviationPctText}%，在 ${(limit * 100).toFixed(0)}% 限值内`,
  }
}

/** 偏差百分比展示（带 %），无法判定时返回占位文本 */
export function formatDeviationPct(evaluation: QcReadingEvaluation): string {
  return evaluation.deviationPctText === null ? '—' : `${evaluation.deviationPctText}%`
}
