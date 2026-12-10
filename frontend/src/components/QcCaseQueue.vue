<template>
  <section class="qc-queue" :data-testid="context === 'review' ? 'qc-review-queue' : 'qc-desk-queue'" :data-context="context">
    <header class="qc-queue-head">
      <div>
        <h3>{{ context === 'review' ? '质控复核待办' : '质控偏离处置台' }}</h3>
        <p>
          {{
            context === 'review'
              ? '由质控样缺基准 / 偏离异常移交的复核事项，刷新或重开浏览器后仍保留；从原质控编号继续核对。'
              : '缺少有效标称基准的记录判定为「无法判定」并转入结果复核；偏离异常与缺基准待办都从这里办理。'
          }}
        </p>
      </div>
      <button class="btn ghost" type="button" data-testid="qc-queue-refresh" @click="refresh">刷新待办</button>
    </header>

    <div v-if="cases.length === 0" class="qc-queue-empty" data-testid="qc-queue-empty">
      暂无需要办理的质控案件。执行「检查质控样偏离」后，无法判定或偏离异常的记录会出现在这里。
    </div>

    <div class="qc-queue-grid">
      <article
        v-for="item in cases"
        :key="item.qcNo"
        class="qc-queue-card"
        :class="`phase-${item.phase}`"
        :data-testid="`qc-case-card-${item.qcNo}`"
        :data-qc-no="item.qcNo"
      >
        <header class="qc-queue-card-head">
          <span class="qc-queue-no" data-testid="qc-queue-no">{{ item.qcNo }}</span>
          <span class="qc-phase-badge" :class="`phase-${item.phase}`">{{ phaseLabel(item) }}</span>
        </header>
        <p class="qc-queue-line">
          实测值：<strong>{{ item.measuredValues.join('、') || '—' }}</strong>；
          有效核准基准：<strong>{{ item.validBases.length }}</strong> 份
          <template v-if="item.latestBasis">
            ；最近标称 <strong>{{ item.latestBasis.nominalRaw }}</strong>
          </template>
        </p>
        <p v-if="item.matter" class="qc-queue-line qc-queue-matter">
          复核事项 #{{ item.matter.id }} · {{ item.matter.intake }}
          <template v-if="item.matter.checkedBasisId !== null">
            ；已核对 {{ item.matter.checkedNominal }} / {{ item.matter.checkedMeasured }}
          </template>
          <template v-if="item.matter.confirmed">；签核 {{ item.matter.reviewer }}</template>
        </p>
        <p v-else-if="item.phase === 'missing-baseline'" class="qc-queue-line qc-queue-warn">
          标称值缺失或为 0，无法判定，尚未受理复核。
        </p>

        <div class="qc-queue-actions">
          <button
            class="btn primary"
            type="button"
            :data-testid="`qc-case-open-${item.qcNo}`"
            @click="emit('open', item.qcNo)"
          >
            {{ item.matter ? '继续办理（原编号）' : '打开处置' }}
          </button>
          <button
            v-if="!item.matter"
            class="btn"
            type="button"
            :data-testid="`qc-queue-handover-${item.qcNo}`"
            @click="handover(item)"
          >
            交结果复核
          </button>
        </div>
        <p v-if="messages[item.qcNo]" class="qc-queue-msg" :class="messages[item.qcNo]?.ok ? 'is-ok' : 'is-err'">
          {{ messages[item.qcNo]?.text }}
        </p>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { ensureQcReviewMatter, listQcReviewQueue, type QcCase } from '@/domain/qc-case'

const props = defineProps<{ context: 'qc' | 'review'; tick?: number }>()
const emit = defineEmits<{
  (event: 'open', qcNo: string): void
  (event: 'changed'): void
}>()

const localTick = ref(0)
const messages = ref<Record<string, { ok: boolean; text: string }>>({})

const cases = computed<QcCase[]>(() => {
  // 父级动作或本地刷新都会改变 tick
  void props.tick
  void localTick.value
  return listQcReviewQueue()
})

function phaseLabel(item: QcCase): string {
  switch (item.phase) {
    case 'missing-baseline':
      return '无法判定 · 待补基准'
    case 'deviation-open':
      return '偏离异常 · 待复核'
    case 'review-pending':
      return `复核中 · ${item.matter?.intake ?? '待办'}`
    case 'review-confirmed':
      return '复核已办结'
    case 'qualified':
      return '偏差合格'
    default:
      return '待处理'
  }
}

function refresh(): void {
  localTick.value += 1
  emit('changed')
}

function handover(item: QcCase): void {
  const result = ensureQcReviewMatter(item.qcNo)
  messages.value = { ...messages.value, [item.qcNo]: { ok: result.ok, text: result.message } }
  if (result.ok) {
    localTick.value += 1
    emit('changed')
    // 受理后直接从原编号进入办理台
    emit('open', item.qcNo)
  }
}
</script>
