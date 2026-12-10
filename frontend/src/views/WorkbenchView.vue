<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <QcCaseQueue
      v-if="meta.key === 'qc'"
      context="qc"
      :tick="qcTick"
      @open="openQcCase"
      @changed="handleQcChanged"
    />
    <QcCaseQueue
      v-if="meta.key === 'review'"
      context="review"
      :tick="qcTick"
      @open="openQcCase"
      @changed="handleQcChanged"
    />

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="(column, columnIndex) in meta.fields" :key="column">
            <button
              v-if="meta.key === 'qc' && columnIndex === 0"
              class="link qc-no-link"
              type="button"
              :data-testid="`qc-row-open-${row.id}`"
              @click="openQcCase(String(row[column] ?? ''))"
            >
              {{ row[column] ?? '—' }}
            </button>
            <template v-else>{{ row[column] ?? '—' }}</template>
          </td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-if="meta.key === 'review' && isQcLinkedReviewRow(row)"
              class="link qc-handle-link"
              type="button"
              :data-testid="`review-qc-handle-${row.id}`"
              @click="openReviewQc(row)"
            >
              质控办理
            </button>
            <button
              v-for="action in rowActions(row)"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <!-- 质控案件办理弹窗：补登 / 核对 / 复核统一入口，390px 窄屏也在首屏附近 -->
    <div
      v-if="qcModalNo"
      class="modal-backdrop qc-case-backdrop"
      data-testid="qc-case-modal"
      @click.self="closeQcCase"
    >
      <div class="modal qc-case-modal" role="dialog" aria-modal="true" :aria-label="`质控案件 ${qcModalNo} 办理`" data-testid="qc-case-dialog">
        <button class="qc-modal-close" type="button" data-testid="qc-case-close" aria-label="关闭质控处置" @click="closeQcCase">×</button>
        <QcCaseWorkspace :qc-no="qcModalNo" @changed="handleQcChanged" />
      </div>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>

    <!-- 跨模块数据流面板 -->
    <section class="cross-panel" data-testid="cross-panel">
      <header class="cross-panel-head">
        <h3>跨模块数据流分析</h3>
        <div class="cross-actions">
          <button class="btn primary" data-testid="cross-run-all" @click="runAllCrossChecks">
            执行全部检查
          </button>
          <button
            class="btn"
            data-testid="cross-apply-mark"
            :disabled="!crossResult || !crossResult.hasFailed"
            @click="applyCrossMark"
          >
            标记受影响记录
          </button>
          <button class="btn ghost" data-testid="cross-clear" @click="clearCrossResult">
            清除结果
          </button>
        </div>
      </header>

      <div class="cross-check-list">
        <button
          v-for="action in crossActions"
          :key="action.label"
          class="link cross-check-btn"
          data-testid="cross-action-btn"
          @click="runSingleCrossCheck(action)"
        >
          {{ action.label }}
        </button>
      </div>

      <div v-if="crossResult" class="cross-result-area">
        <div class="cross-result-head">
          <span v-if="crossFailedCount > 0" class="cross-status-badge failed">
            需办理：异常 {{ crossAbnormalCount }} 项<template v-if="crossUndeterminedCount > 0"> · 无法判定 {{ crossUndeterminedCount }} 项</template>
          </span>
          <span v-else class="cross-status-badge ok">全部通过</span>
          <span class="cross-mark-summary" v-if="crossMarkResult.marked > 0">
            已标记 {{ crossMarkResult.marked }} 条受影响的记录
          </span>
        </div>

        <div class="cross-module-grid">
          <article
            v-for="(info, modKey) in crossResult.moduleSummary"
            :key="modKey"
            class="cross-module-card"
            :class="{ 'has-fail': info.failed > 0 }"
          >
            <span class="cross-module-key">{{ modKey }}</span>
            <span class="cross-module-stat">{{ info.failed }}/{{ info.total }} 项异常</span>
          </article>
        </div>

        <div v-if="crossResult.checks.length" class="cross-check-detail-list">
          <article
            v-for="check in crossResult.checks"
            :key="check.id"
            class="cross-check-item"
            :class="{ 'check-fail': !check.ok && check.verdict !== 'undeterminable', 'check-undetermined': check.verdict === 'undeterminable', 'check-pass': check.ok }"
          >
            <header class="check-item-head">
              <span class="check-type-badge" :class="check.type">{{ check.type }}</span>
              <span class="check-trigger">{{ check.triggerModule }} → {{ check.targetModule }}</span>
              <span class="check-status" :class="checkStatusClass(check)">{{ checkStatusText(check) }}</span>
            </header>
            <p class="check-summary">{{ check.summary }}</p>
            <p class="check-detail" v-if="!check.ok">{{ check.detail }}</p>
            <p class="check-meta" v-if="check.affectedRowIds.length">
              影响 {{ check.affectedRowIds.length }} 条 {{ check.targetModule }} 记录
            </p>
            <div v-if="check.triggerModule === 'qc' && check.refKey" class="check-handle-row">
              <button
                class="btn primary check-handle-btn"
                type="button"
                :data-testid="`cross-qc-handle-${check.triggerRowId}`"
                @click="handleQcCheck(check)"
              >
                {{ check.verdict === 'undeterminable' ? '补值并交结果复核（原编号 ' + check.refKey + '）' : '打开质控处置（' + check.refKey + '）' }}
              </button>
            </div>
          </article>
        </div>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import type { EntryRow } from '@/data/types'
import QcCaseQueue from '@/components/QcCaseQueue.vue'
import QcCaseWorkspace from '@/components/QcCaseWorkspace.vue'
import {
  type CrossFlowAction,
  type CrossFlowCheck,
  type CrossFlowResult,
  applyCrossModuleMark,
  getCrossFlowActions,
  runAllChecks,
} from '@/domain/cross-module'
import {
  ensureQcReviewMatter,
  isQcLinkedReviewRow,
} from '@/domain/qc-case'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})

// 质控案件办理弹窗（qc / review 页共用同一办理台）
const qcModalNo = ref<string | null>(null)
const qcTick = ref(0)

function openQcCase(qcNo: string) {
  const code = String(qcNo ?? '').trim()
  if (!code) {
    errorMessage.value = '该记录缺少质控编号，无法打开处置'
    return
  }
  errorMessage.value = ''
  qcModalNo.value = code
}

function closeQcCase() {
  qcModalNo.value = null
}

/** 从结果复核表的原事项入口继续：先幂等受理/采纳该 QC 事项，再打开同一办理台 */
function openReviewQc(row: EntryRow) {
  const qcNo = String(row['关联质控编号'] ?? row['分析编号'] ?? '').trim()
  if (!qcNo) {
    errorMessage.value = '该复核记录缺少关联质控编号，无法继续办理'
    return
  }
  const result = ensureQcReviewMatter(qcNo)
  if (!result.ok) {
    errorMessage.value = result.message
    return
  }
  qcTick.value += 1
  void reload()
  openQcCase(qcNo)
}

async function handleQcChanged() {
  qcTick.value += 1
  await reload()
}

/** 跨模块质控检查项的统一办理入口：缺基准先受理复核，再打开案件台 */
function handleQcCheck(check: CrossFlowCheck) {
  const qcNo = String(check.refKey ?? '').trim()
  if (!qcNo) return
  if (check.verdict === 'undeterminable' || check.verdict === 'abnormal') {
    const result = ensureQcReviewMatter(qcNo)
    if (!result.ok) errorMessage.value = result.message
  }
  qcTick.value += 1
  openQcCase(qcNo)
}

/** QC 专用复核事项不走通用「提交复核」（守卫也会拦截），改由案件台签核 */
function rowActions(row: EntryRow): string[] {
  if (meta.key === 'review' && isQcLinkedReviewRow(row)) {
    return meta.actions.filter((action) => action !== '提交复核')
  }
  return meta.actions
}

function checkStatusText(check: CrossFlowCheck): string {
  if (check.verdict === 'undeterminable') return '无法判定'
  return check.ok ? '通过' : '异常'
}

function checkStatusClass(check: CrossFlowCheck): string {
  if (check.verdict === 'undeterminable') return 'status-undetermined'
  return check.ok ? 'status-pass' : 'status-fail'
}

const crossAbnormalCount = computed(
  () => crossResult.value?.checks.filter((c) => !c.ok && c.verdict !== 'undeterminable').length ?? 0,
)
const crossUndeterminedCount = computed(
  () => crossResult.value?.checks.filter((c) => c.verdict === 'undeterminable').length ?? 0,
)
const crossFailedCount = computed(
  () => (crossResult.value ? crossResult.value.checks.filter((c) => !c.ok).length : 0),
)
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

// 跨模块数据流
const crossActions = ref<CrossFlowAction[]>(getCrossFlowActions())
const crossResult = ref<CrossFlowResult | null>(null)
const crossMarkResult = ref<{ marked: number; byModule: Record<string, number> }>({ marked: 0, byModule: {} })

function runAllCrossChecks() {
  crossMarkResult.value = { marked: 0, byModule: {} }
  crossResult.value = runAllChecks()
}

function runSingleCrossCheck(action: CrossFlowAction) {
  crossMarkResult.value = { marked: 0, byModule: {} }
  crossResult.value = action.execute()
}

function clearCrossResult() {
  crossResult.value = null
  crossMarkResult.value = { marked: 0, byModule: {} }
}

function applyCrossMark() {
  if (!crossResult.value) return
  crossMarkResult.value = applyCrossModuleMark(crossResult.value)
  void reload()
}

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(reload)
</script>
