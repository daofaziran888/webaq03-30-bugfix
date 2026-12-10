<template>
  <section class="page qc-case-page" data-module="qc-case">
    <header class="page-head">
      <div>
        <h2>质控偏离处置</h2>
        <p class="page-desc">
          从原质控编号继续：补登有效标称基准、核对实际读数、提交结果复核；缺基准记录先留在复核待办。
        </p>
      </div>
      <div class="page-actions qc-case-nav">
        <RouterLink class="btn" to="/qc" data-testid="qc-case-back-qc">返回质控样清单</RouterLink>
        <RouterLink class="btn ghost" to="/review" data-testid="qc-case-back-review">前往结果复核</RouterLink>
      </div>
    </header>

    <QcCaseWorkspace :qc-no="qcNo" />
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import QcCaseWorkspace from '@/components/QcCaseWorkspace.vue'

const route = useRoute()
const qcNo = computed(() => {
  const raw = route.params.qcNo
  return String(Array.isArray(raw) ? raw[0] ?? 'QC-1' : raw ?? 'QC-1')
})
</script>
