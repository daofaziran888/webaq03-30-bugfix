# 实验室分析记录

登记送检样品与检测项目，管理试剂标液与质控核查，生成分析报告与归档记录。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 样品登记 | `sample` | 样品登记 | 样品编号、样品名称、采样点位 |
| 检测项目 | `project` | 检测项目 | 样品编号、检测指标、检测标准 |
| 试剂管理 | `reagent` | 试剂管理 | 试剂名称、批号信息、有效期 |
| 仪器登记 | `instrument` | 仪器登记 | 仪器编号、仪器名称、检定日期 |
| 分析记录 | `analysis` | 分析记录 | 样品编号、检测值、方法编号 |
| 标准曲线 | `curve` | 标准曲线 | 曲线编号、相关系数、截距值 |
| 质控样 | `qc` | 质控样 | 质控编号、标称值、实测值 |
| 空白实验 | `blank` | 空白实验 | 空白编号、检测指标、空白值 |
| 平行样 | `parallel` | 平行样 | 样品编号、平行序号、相对偏差 |
| 结果复核 | `review` | 结果复核 | 分析编号、复核结论、复核人 |
| 检测报告 | `report` | 检测报告 | 报告编号、委托单位、签发日期 |
| 温湿度记 | `room` | 温湿度记 | 房间编号、温度读数、湿度读数 |
| 废液记录 | `waste` | 废液记录 | 废液类别、产生量、处置方式 |
| 器皿清洗 | `clean` | 器皿清洗 | 器皿名称、清洗方式、清洗日期 |
| 标准溶液 | `solution` | 标准溶液 | 溶液名称、配制浓度、配制日期 |
| 记录归档 | `archive` | 记录归档 | 档案编号、归档日期、保存年限 |
| 样品追溯 | `trace` | 样品追溯 | 样品编号、流转节点、当前状态 |
| 分析交接 | `handover` | 分析交接 | 交班人员、接班人员、待检样品 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `lab-analysis-desk:entries` 这一项，或调用 `resetModule(模块)`。

## 质控样缺基准闭环（QC-1）

质控样按 `质控编号` 聚合成案件，同一编号下的多份结果（原始记录、一份或多份已核准补正）都是独立依据：

- 判定口径在 `src/domain/qc-deviation.ts`：标称值为空 / 非数值 / 为 `0` 一律判为
  **无法判定**（除数为零，不能算偏离率），不再静默跳过而让检查面板误报「全部通过」；
  有效基准下偏差 `> 10%` 为**偏离异常**（如 实测 112 / 标称 100 → 12.0%；/ 98 → 14.3%）。
- 案件聚合与办理动作在 `src/domain/qc-case.ts`：`ensureQcReviewMatter`（缺基准先落一份
  「待补基准」复核待办，刷新不消失）、`supplementQcNominal`（同编号追加已核准更正，
  内容幂等去重）、`markBasisChecked`（经办人核对某份读数）、`confirmQcReview`
  （只能签核实际核对过的读数，重复确认幂等）、`returnQcReviewToLatest`（退回待核并改采
  最近核准值）。qc 页与 review 页共用 `src/components/QcCaseWorkspace.vue` 同一办理台，
  也可直接访问 `/qc-case/:质控编号`（兼容 `/qc/:质控编号`、`/review/qc/:质控编号`）。
- 通用动作通道有守卫：`src/domain/review.ts` 的 `guardAction` 拦截 QC 关联事项的通用
  「提交复核」，缺基准或未核对的事项无法绕过案件流程直接置为已确认。
- 检查面板中每条质控检查都带「办理」入口；qc / review 工作台顶部有处置队列，
  表格里点击质控编号也能打开同一案件台。
- 领域断言见 `src/domain/qc-case.test.ts`（`npm test`）；390×844 生产构建的端到端
  核验脚本保存在仓库外的 `../verify/e2e_qc.py`（需先 `npm run build` 并起 `vite preview`）。
