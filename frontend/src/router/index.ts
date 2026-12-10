import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import QcCaseView from '@/views/QcCaseView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    { path: '/qc-case/:qcNo', name: 'qc-case', component: QcCaseView },
    { path: '/qc/:qcNo', name: 'qc-case-alias', component: QcCaseView },
    { path: '/review/qc/:qcNo', name: 'qc-case-review-alias', component: QcCaseView },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
  scrollBehavior() {
    // 从长清单（310 条质控样）进入案件页时回到页首，保证办理区位置可控
    return { top: 0 }
  },
})

export default router
