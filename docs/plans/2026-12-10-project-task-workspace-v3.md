# 统一项目任务工作区 v3

用户已确认统一任务主记录，规划后直接开发、先隔离体验及右侧IAB验收，禁止更新3000。基线749df620fc7cd126e8c41ea8d23ed4bcddd7f0ff，保留已合入的构建目录/团队模板、侧栏/Workshop与所有已有权限。

目标：现有project scope durable task board + virtual_table_records是唯一任务记录，不创建平行任务状态表；Conversation与多次WorkflowRun是其执行关联。进度为紧凑列表投影，任务页为同记录执行工作区。AppTask仅用于已有App业务，不冒用其artifact身份。旧表记录/对话/运行/审批保留，不自动猜测关联或终态。

页面固定进度/任务/工作流/资料。进度去掉概况/里程碑二级导航，搜索/必要筛选/新建与三点紧凑排列；任务页新建、继续、刷新均留在项目壳内；工作流左里程碑阶段、中真实run图、右节点IO/结果/原生审批，历史与当前轮分开。窄屏三区有明确切换。

| ID | Owner | Dependency | Observable criterion | Status |
| --- | --- | --- | --- | --- |
| P1 | Lead/Product | 749 | task identity and API contract frozen; no parallel records | complete: existing task record + additive execution links |
| P2 | Backend | P1 | same durable record across list/workspace, idempotent creation, project/conversation/run access enforced | implementing; migration up/down/up/check passed in own DB |
| P3 | Console | P2 contract | compact progress and task composer embedded in project, reload/find same task | implemented, focused integration checks pending |
| P4 | Console/Backend | P2 | explicit workflow execution linked to task; real IO/status/results; no auto-complete on reply | implemented, admission and UI verification pending |
| P5 | Console | P4 | left stage / center real run graph / right details synchronize, preserve old links | repairing phase authorization/status and legacy chat discoverability |
| P6 | QA | P2–P5 | independent diff/refusal checks and actual isolated UI, failed case retest | static review active; IAB not yet run |
| P7 | Lead | P6 | isolated frontend/API/worker same tested runtime, daily/other previews unchanged | pending |

Isolation planned13170/18170 with new guarded cloneDB/cache/media, old queued jobs cancelled only in clone and schedules/bots disabled, no production service recreation or migration. UAT: newtask→send→refresh→same record; progress→task→continue→return; explicitworkflow→steps/tools/results→same run afterrefresh; stageswitch coherent; no-access refusal; ordinarychat separate; legacydeep links;390px. Use synthetic sample and only required model/tool calls; no real business approvals or milestone transitions. Full local suites prohibited, use focused tests and CI for full gates. Reuse frontend-feature/review-fix and repository backend/security/migration/test skills. Shared translation workbook one console writer. First edition excludes dependency scheduling, workflow engine rewrites and approval rule changes.
