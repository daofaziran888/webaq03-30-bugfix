<template>
  <section class="qc-workspace" :data-testid="'qc-case-workspace'" :data-qc-no="qcNo">
    <header class="qc-ws-head">
      <div class="qc-ws-titlewrap">
        <p class="qc-ws-kicker">质控样案件 · 按原编号继续办理</p>
        <h3 class="qc-ws-title" data-testid="qc-case-title">质控编号 {{ qcNo }}</h3>
      </div>
      <span class="qc-phase-badge" :class="phaseClass" data-testid="qc-case-phase">{{ phaseLabel }}</span>
    </header>

    <dl class="qc-facts">
      <div class="qc-fact">
        <dt>原质控编号</dt>
        <dd data-testid="qc-original-no">{{ qcNo }}</dd>
      </div>
      <div class="qc-fact">
        <dt>对应实测值</dt>
        <dd data-testid="qc-measured-values">{{ qcCase?.measuredValues.join('、') || '—' }}</dd>
      </div>
      <div class="qc-fact">
        <dt>有效核准基准</dt>
        <dd>{{ qcCase?.validBases.length ?? 0 }} 份</dd>
      </div>
      <div class="qc-fact">
        <dt>结果复核事项</dt>
        <dd data-testid="qc-matter-summary">
          {{ matter ? `#${matter.id} · ${matter.intake}` : '尚未受理' }}
        </dd>
      </div>
    </dl>

    <!-- 记录质控 / 补登区：置于案件页顶部，390×844 下页面位置不超过 1110px -->
    <section class="qc-record-section" data-testid="qc-record-section">
      <header class="qc-section-head">
        <button
          class="qc-term-button"
          type="button"
          data-testid="qc-record-term"
          :aria-expanded="recordOpen"
          @click="recordOpen = !recordOpen"
        >
          记录质控
        </button>
        <h4>补登标称值（沿用原编号 {{ qcNo }}）</h4>
        <p>
          补登生成同编号的已核准更正结果；复核期间的多份核准更正（如标称值 100、98）都是本次偏离复核的有效依据，后一份不作废前一份。
        </p>
      </header>

      <form v-if="recordOpen" class="qc-supplement-form" @submit.prevent="submitSupplement">
        <label class="qc-field">
          <span>标称值（有效非零数值）</span>
          <input
            v-model="suppNominal"
            data-testid="qc-supplement-nominal"
            inputmode="decimal"
            placeholder="如 100 或 98"
            autocomplete="off"
          />
        </label>
        <label class="qc-field">
          <span>实测值</span>
          <input
            v-model="suppMeasured"
            data-testid="qc-supplement-measured"
            inputmode="decimal"
            :placeholder="defaultMeasured"
            autocomplete="off"
          />
        </label>
        <label class="qc-field qc-field-actor">
          <span>补登经办人</span>
          <input v-model="actor" data-testid="qc-supplement-actor" placeholder="记录员" autocomplete="off" />
        </label>
        <button class="btn primary qc-submit" type="submit" data-testid="qc-supplement-submit" :disabled="busy">
          {{ busy && busyKind === 'supplement' ? '受理中…' : '补登并记录质控' }}
        </button>
      </form>
    </section>

    <section class="qc-basis-section" data-testid="qc-basis-section">
      <h4>基准依据与核对</h4>
      <p v-if="qcCase && qcCase.missingBases.length" class="qc-missing-note" data-testid="qc-missing-note">
        {{ qcCase.missingBases.length }} 条记录缺少有效基准（标称值为空 / 为 0 / 非数值），判定为「无法判定」，不能作为确认依据，也不混入空白实验数据。
      </p>
      <p v-else-if="!qcCase || qcCase.bases.length === 0" class="qc-muted">暂无质控记录。</p>

      <ul class="qc-basis-list">
        <li
          v-for="basis in qcCase?.bases ?? []"
          :key="basis.rowId"
          class="qc-basis-card"
          :class="[
            `verdict-${basis.evaluation.verdict}`,
            {
              'is-checked': isCheckedBasis(basis.rowId),
              'is-latest': qcCase?.latestBasis?.rowId === basis.rowId,
            },
          ]"
          :data-testid="`qc-basis-${basis.rowId}`"
        >
          <div class="qc-basis-info">
            <span class="qc-basis-id">记录 #{{ basis.rowId }}</span>
            <span class="qc-basis-readings" data-testid="qc-basis-readings">
              标称值 <strong>{{ basis.nominalRaw || '—' }}</strong> · 实测值 <strong>{{ basis.measuredRaw || '—' }}</strong>
            </span>
            <span class="qc-basis-verdict" :data-testid="`qc-basis-verdict-${basis.rowId}`">{{ verdictLabel(basis) }}</span>
            <span class="qc-basis-tags">
              <em v-if="qcCase?.latestBasis?.rowId === basis.rowId" class="qc-tag qc-tag-latest">最近核准值</em>
              <em v-if="isCheckedBasis(basis.rowId)" class="qc-tag qc-tag-checked">经办人已核对</em>
              <em v-if="!basis.approved" class="qc-tag qc-tag-draft">未核准</em>
            </span>
          </div>
          <button
            v-if="basis.approved && basis.evaluation.verdict !== 'undeterminable' && !matter?.confirmed"
            class="btn qc-basis-check"
            type="button"
            :data-testid="`qc-basis-check-${basis.rowId}`"
            @click="checkBasis(basis)"
          >
            {{ isCheckedBasis(basis.rowId) ? '重新核对该读数' : '核对该读数' }}
          </button>
        </li>
      </ul>
    </section>

    <section class="qc-review-section" data-testid="qc-review-section">
      <h4>结果复核办理</h4>

      <div v-if="!matter" class="qc-review-empty">
        <p>该质控记录还没有结果复核事项；缺少有效基准时会先进入「待补基准」，取得基准后才能确认。</p>
        <button class="btn primary" type="button" data-testid="qc-review-create" :disabled="busy" @click="createMatter">
          交结果复核（原编号 {{ qcNo }}）
        </button>
      </div>

      <template v-else>
        <div class="qc-matter-bar">
          <span class="qc-matter-id" data-testid="qc-matter-id">复核事项 #{{ matter.id }}</span>
          <span class="qc-intake-badge" :class="intakeClass(matter.intake)" data-testid="qc-intake">{{ matter.intake }}</span>
          <label class="qc-reviewer-field">
            <span>复核人</span>
            <input v-model="reviewerName" data-testid="qc-reviewer" autocomplete="off" />
          </label>
        </div>

        <div v-if="matter.checkedBasisId !== null" class="qc-checked-readout" data-testid="qc-checked-readout">
          实际核对读数：标称值 <strong data-testid="qc-checked-nominal">{{ matter.checkedNominal }}</strong>、
          实测值 <strong data-testid="qc-checked-measured">{{ matter.checkedMeasured }}</strong>、
          偏差 <strong data-testid="qc-checked-deviation">{{ matter.checkedDeviation }}%</strong>
        </div>
        <div v-else-if="!matter.confirmed" class="qc-checked-readout qc-checked-empty" data-testid="qc-checked-empty">
          尚未核对基准读数：请在上方任一有效依据上点击「核对该读数」，确认后才能签核。
        </div>

        <div v-if="matter.confirmed" class="qc-confirmed" data-testid="qc-confirmed">
          <p class="qc-conclusion" data-testid="qc-review-conclusion">{{ matter.row['复核结论'] }}</p>
          <p class="qc-signed" data-testid="qc-signed-reading">
            签核读数：标称值 {{ matter.checkedNominal }} / 实测值 {{ matter.checkedMeasured }}（偏差 {{ matter.checkedDeviation }}%）
            · 复核人 {{ matter.reviewer }}
          </p>
          <button class="btn ghost" type="button" data-testid="qc-reopen" :disabled="busy" @click="reopenMatter">
            新基准到达，重新打开同一事项
          </button>
        </div>

        <div v-else class="qc-review-actions">
          <button
            class="btn primary"
            type="button"
            data-testid="qc-review-confirm"
            :disabled="busy || matter.checkedBasisId === null"
            @click="confirmMatter"
          >
            {{ busyKind === 'confirm' ? '确认受理中…' : '确认复核办结（签核已核对读数）' }}
          </button>
          <button
            class="btn"
            type="button"
            data-testid="qc-review-return"
            :disabled="busy || !qcCase?.latestBasis"
            @click="returnToLatest"
          >
            退回待核，改采最近核准值{{ qcCase?.latestBasis ? `（标称 ${qcCase.latestBasis.nominalRaw}）` : '' }}
          </button>
        </div>

        <p class="qc-policy-note">
          一致办理口径：已按某份依据核对完且尚未确认时，可直接沿用该有效依据办结；也可退回这笔待核，
          让工作台先展示最近一次核准值（如 98），核对后再确认。确认只会签核经办人实际核对过的读数；
          同一原编号重复进入始终只有一份可确认的复核结果。
        </p>

        <details class="qc-log" data-testid="qc-log">
          <summary>办理记录（刷新后保留）</summary>
          <pre>{{ matter.log || '暂无办理记录' }}</pre>
        </details>
      </template>
    </section>

    <div v-if="opMessage" class="qc-op-message" :class="opMessage.ok ? 'is-ok' : 'is-err'" data-testid="qc-op-message" role="status">
      <span data-testid="qc-op-text">{{ opMessage.text }}</span>
      <button v-if="!opMessage.ok && retryHandler" class="btn qc-retry-btn" type="button" data-testid="qc-action-retry" @click="runRetry">
        重试
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  buildQcCase,
  confirmQcReview,
  ensureQcReviewMatter,
  markBasisChecked,
  reopenQcReview,
  returnQcReviewToLatest,
  supplementQcNominal,
  type QcBasis,
  type QcCase,
  type QcOpResult,
  type QcReviewMatter,
} from '@/domain/qc-case'

const props = defineProps<{ qcNo: string }>()
const emit = defineEmits<{ (event: 'changed'): void }>()

const tick = ref(0)
const recordOpen = ref(true)
const suppNominal = ref('')
const suppMeasured = ref('')
const actor = ref('记录员')
const reviewerName = ref('结果复核员')
const busy = ref(false)
const busyKind = ref<'' | 'supplement' | 'create' | 'check' | 'confirm' | 'return' | 'reopen'>('')
const opMessage = ref<{ ok: boolean; text: string } | null>(null)

type RetryHandler = () => void
const retryHandler = ref<RetryHandler | null>(null)
let requestCounter = 0
function newRequestId(): string {
  requestCounter += 1
  return `qc-ui-${Date.now()}-${requestCounter}-${Math.random().toString(36).slice(2, 8)}`
}

const qcCase = computed<QcCase | null>(() => {
  // tick 变化时重新从持久化数据聚合
  void tick.value
  return buildQcCase(props.qcNo)
})
const matter = computed<QcReviewMatter | null>(() => qcCase.value?.matter ?? null)
const defaultMeasured = computed(() => qcCase.value?.measuredValues[0] ?? '112')

const phaseLabel = computed(() => {
  const phase = qcCase.value?.phase
  switch (phase) {
    case 'missing-baseline':
      return '无法判定 · 待补基准'
    case 'deviation-open':
      return '偏离异常 · 待复核'
    case 'review-pending':
      return matter.value?.intake === '待补基准'
        ? '无法判定 · 待补基准'
        : `复核办理中 · ${matter.value?.intake ?? '待办'}`
    case 'review-confirmed':
      return '复核已办结'
    case 'qualified':
      return '基准有效 · 偏差合格'
    default:
      return '无记录'
  }
})
const phaseClass = computed(() => `phase-${qcCase.value?.phase ?? 'empty'}`)

function verdictLabel(basis: QcBasis): string {
  if (basis.evaluation.verdict === 'undeterminable') return '无法判定'
  if (basis.evaluation.verdict === 'abnormal') return `偏离异常 ${basis.evaluation.deviationPctText}%`
  return `通过 ${basis.evaluation.deviationPctText}%`
}

function intakeClass(intake: string): string {
  if (intake === '已办结') return 'intake-done'
  if (intake === '待补基准') return 'intake-missing'
  if (intake === '退回待核') return 'intake-returned'
  return 'intake-pending'
}

function isCheckedBasis(rowId: number): boolean {
  return matter.value?.checkedBasisId === rowId
}

function refreshAfterChange(): void {
  tick.value += 1
  emit('changed')
}

/** 统一执行一次办理动作；失败时保留同一动作（含同一请求号）供「重试」 */
function executeOp(
  kind: typeof busyKind.value,
  task: () => QcOpResult,
  onSuccess?: (result: QcOpResult) => void,
): void {
  if (busy.value) return
  busy.value = true
  busyKind.value = kind
  const runOnce = (): void => {
    let result: QcOpResult
    try {
      result = task()
    } catch (error) {
      result = { ok: false, message: error instanceof Error ? error.message : '办理失败，请重试' }
    }
    opMessage.value = { ok: result.ok, text: result.message }
    if (result.ok) {
      retryHandler.value = null
      onSuccess?.(result)
      refreshAfterChange()
    } else {
      // 重试闭包复用本次 task（同一 requestId / 同一表单读取时机）
      retryHandler.value = runOnce
    }
    busy.value = false
    busyKind.value = ''
  }
  runOnce()
}

function runRetry(): void {
  retryHandler.value?.()
}

function submitSupplement(): void {
  const requestId = newRequestId()
  executeOp(
    'supplement',
    () =>
      supplementQcNominal(props.qcNo, {
        nominal: suppNominal.value,
        measured: suppMeasured.value || defaultMeasured.value,
        actor: actor.value,
        requestId,
      }),
    () => {
      // 受理成功后清空标称值，方便连续补登第二份更正（如 98）
      suppNominal.value = ''
      suppMeasured.value = ''
    },
  )
}

function createMatter(): void {
  const requestId = newRequestId()
  executeOp('create', () =>
    ensureQcReviewMatter(props.qcNo, { reviewer: reviewerName.value, requestId }),
  )
}

function checkBasis(basis: QcBasis): void {
  const requestId = newRequestId()
  executeOp('check', () =>
    markBasisChecked(props.qcNo, basis.rowId, { reviewer: reviewerName.value, requestId }),
  )
}

function confirmMatter(): void {
  const requestId = newRequestId()
  executeOp('confirm', () =>
    confirmQcReview(props.qcNo, { reviewer: reviewerName.value, requestId }),
  )
}

function returnToLatest(): void {
  const requestId = newRequestId()
  executeOp('return', () =>
    returnQcReviewToLatest(props.qcNo, { reviewer: reviewerName.value, requestId }),
  )
}

function reopenMatter(): void {
  const requestId = newRequestId()
  executeOp('reopen', () => reopenQcReview(props.qcNo, { requestId }))
}

// 切换案件时复位表单与消息
watch(
  () => props.qcNo,
  () => {
    tick.value += 1
    suppNominal.value = ''
    suppMeasured.value = ''
    opMessage.value = null
    retryHandler.value = null
  },
)
watch(
  matter,
  (current) => {
    if (current?.reviewer) reviewerName.value = current.reviewer
  },
  { immediate: true },
)
</script>
