# Langfuse 完整调用链逐条核对

日期：2026-12-09，以下人工时间均为北京时间，JSON 使用 UTC。
基线：`8f51026b177297b1ec9baefacd61fa5a778f38e1`，分支
`codex/sidebar-history-parity`。本轮只排查、取证和更新报告，没有修改或重启
日常 3000 的 API、worker、前端，没有改动原工作流画布。

## 当前判断

**完整调用链仍未通过验收。** 新真实运行的八个 span 已在部分查询中全部返回，
模型、工具、父子关系和 token 数都能对上。因此不能把这条运行的现象简单解释为
“应用没有上报模型和工具”，也不能把查询为空直接认定为持久化丢失。

同一个完整 URL、同样的时间范围和认证，在十次读取中返回
`0 / 8 / 8 / 8 / 8 / 0 / 0 / 8 / 8 / 8` 条。全部 HTTP 200，`meta={}`，
没有下一页游标。这是可复现的读取不一致，尚未确定发生在接收处理、存储副本、
查询路由或其他服务端环节。历史运行也仍存在互补的部分结果。

脱敏逐条账本见
[JSON 证据](evidence/langfuse-trace-forensics-20261209.json)。没有保存密钥、
Authorization、登录状态、Prompt 正文或工具参数。

## 一条新的真实工具运行

使用日常数据库的独立完整克隆，仅在独立 Python 进程中，以研发 A 的原成员权限，
调用正常工作流 admission、dispatch 和 agent 服务。没有启动后台轮询器，
只执行新 run 的三个节点，克隆中的旧任务没有运行。实际模型调用仍使用已配置的
`qwen-plus` 服务。此项用于核对传输，不替代此前 Web 入口验收。

| 项目 | 值 |
| --- | --- |
| 工作流 | `157228d3-1809-454e-bcc6-2e250bdd0650`，已发布的工具验收流程 |
| 版本 | `8554cd33-d0f3-4acf-a4ed-8c2975c8d26f` |
| 本次运行 | `542ea5a3-37d3-43c2-8d48-a61191936b1c`，succeeded |
| Trace | `01a25921f28319c457e21fdd086ccb0d` |
| AgentRun | `d5259169-bd9d-4df2-acfe-18e520117e61`，completed |
| 时间 | 12:48:46–12:48:57 |
| 捕获位置 | 现有过滤器之后、官方 OTLP HTTP exporter 实际发送处 |
| 上报 | 三批，2 + 4 + 2 条，共 8 个不同 span ID |

初次隔离脚本漏传聊天 trigger 必填的 conversation_id，运行在首节点拒绝，未调用
模型。保留失败记录 `bb0ab28d-4d60-4652-95e7-f87ed013562b`，修正脚本输入后才得到
上述成功运行。未把该拒绝算作游戏工作流或模型缺陷，也没有覆盖失败记录。

## 上报与接收回执

| 批次 | UTC 发送时间 | Span 数 | HTTP | 队列 job ID | 接收任务 UUID |
| --- | --- | --- | --- | --- | --- |
| 1 | 04:48:51.520 | 2 | 200 | 825 | `321d0c6c-7f96-4d0f-9739-d94844fd4853` |
| 2 | 04:48:56.763 | 4 | 200 | 826 | `6fca7b22-1afe-4c5d-bec4-a824774dbe80` |
| 3 | 04:48:57.626 | 2 | 200 | 827 | `2d09166b-08fc-49cc-9e00-098d5df44104` |

三批都是 `application/x-protobuf`，带 `x-langfuse-ingestion-version: 4`，
实际 protobuf 解码后 Trace ID 一致、Span ID 无重复、父子引用完整、时间非零。
接收响应确认了同一 Langfuse project、`validKey=true` 和 ingestionVersion 4。

**响应体是 JSON 队列任务对象，不是 OTLP ExportTraceServiceResponse。** 它包含
`attemptsStarted=0`、`attemptsMade=0`、`progress=0` 和对象存储 fileKey，只能证明
接收请求并创建队列任务。不能解释为“所有 span 已落库”，也不能声称
`partial_success.rejected_spans=0`，因为响应根本没有提供该字段。

三批 fileKey 不同，排除了本次三次响应指向同一个对象名。对象内容、任务最终状态、
处理后的行数只能由服务端继续核对。每个请求体与响应体的 SHA-256、字节数、
接收任务链路 traceparent 和 fileKey 已保存在脱敏 JSON 中。

## 八条 span 的核对

下表每条在十次相同查询中出现 7 次、缺席 3 次。返回时 ID 和 parent 均与发送一致。

| Span ID | Parent ID | 实际含义 | 批次 |
| --- | --- | --- | --- |
| `f9dbb0f7d46529e2` | 无 | 工作流 admission 根节点 | 1 |
| `daa64d844a96bae0` | `f9dbb0f7d46529e2` | 接收试玩笔记 | 1 |
| `ae7fe30110a12890` | `f683b39fe4ee41cc` | 第一次 qwen-plus，4476 输入 / 15 输出 token | 2 |
| `28c4318caf1dc387` | `f683b39fe4ee41cc` | 真实 read_plan 工具调用 | 2 |
| `458108567ef7f5d5` | `f683b39fe4ee41cc` | 第二次 qwen-plus，4515 输入 / 14 输出 token | 2 |
| `f683b39fe4ee41cc` | `472cbe71401fe47e` | invoke_agent | 2 |
| `472cbe71401fe47e` | `f9dbb0f7d46529e2` | 读取实际任务计划节点 | 3 |
| `32dd88fc4b982762` | `f9dbb0f7d46529e2` | 回传结果节点 | 3 |

实际模型请求 manifest 为两次 qwen-plus，第一条 tool_calls 是 read_plan，第二条为空。
token 数与上报、远端 GENERATION 的 usageDetails 一致。没有仅凭模型回答推断工具执行。
后续普通、禁用缓存和 limit=1 完整分页读取，也都曾返回这八条。

## 历史运行究竟缺什么

历史运行没有保留每一批发送体和接收响应，不能追溯声称它们已经逐批核对。
本节列的是已经从远端观察到的互补集合，不把多次查询的并集当作一次完整展示。

| 运行 | 观察到的结果 | 缺失的模型或工具 |
| --- | --- | --- |
| 工具 Trace `01a258f4009ea4f5f1a7678d9bd5182d` | 一类只返回 admission 与两个 operation，共 3 条；另一类返回 7 条，包含模型与工具，但缺这 3 条 | 返回 3 条时缺 qwen-plus `288fc647e67b349d`、qwen-plus `ee6341ec9a7e0b0a`、read_plan `0171123957f9539c` 及其工作流/agent 父节点 |
| 项目 Trace `01a25902a6d23bb3e91e8621a03e17d1` | 一类返回 admission/operation 共 3 条；另一类返回工作节点和模型共 11 条 | 返回 3 条时缺归并模型 `40732994cb9ffb06`、优先级模型 `a6447d6e73cbebc2` 及关联节点 |
| 聊天 Prompt 4 Trace `01a259014904a085f4544470c0b2a06b` | 曾返回 0 条，也曾完整返回 14 条 | 空结果时连两个 qwen-plus GENERATION `3c476327015334cc`、`7288af25d7ccc8d8` 都看不到 |

项目与聊天的试玩反馈整理流程是两个 ai.prompt 模型节点，本身没有执行工具。
没有 TOOL observation 不应算作它们的工具漏报，read_plan 由独立真实工具流程验证。

额外按 ID、GENERATION、TOOL 和 root 筛选也出现不一致。例如曾按 ID 读到 read_plan，
按 TOOL 筛选又返回 0 条。该现象补充支持查询结果存在差异，但没有绕过权限、
访问存储或据此推断具体服务端配置。

## 只有 URL 已完成的对照

- 健康接口 HTTP 200，报告版本 4.71.0；不代表 queue、writer、查询副本均健康。
- 查阅最新 API 合约，短页或空页如有 meta.cursor 必须继续。本轮所有带 cursor 的
  limit=1/2/4 查询都继续到 cursor 消失；异常空响应本身没有 cursor。
- 既查准确覆盖运行的时间范围，也查一天、两天及不带时间范围；均记录实际 URL。
- 比较 limit=1/2/4/100/1000、core 与完整字段组，不能稳定找回同一完整图。
- 比较持续连接、Connection: close、Cache-Control: no-cache、随机诊断 query 参数。
  未得到稳定完整结果，没有采用重试合并假装一次查询通过。
- 新真实运行三批没有重传，没有修改 exporter 批量策略，也没有累计整条 trace 重发。
- 早先 Windows 直传与官方持续 OTLP exporter 的控制实验仍保留，未据此断言所有
  上报端问题都已排除。

## 服务端需要回答的问题与证据

请服务端按 project `cmxfj4pu100062h2z60yo54nz` 和以下键只读核查，保留原数据。

1. **三批是否完整处理。** 查 bull:otel-ingestion-queue 的 825、826、827，
   包括成功/失败、重试次数、worker 镜像版本、实际写入数量和丢弃原因。三批对应
   JSON 中不同 fileKey，核对其中恰好是 2/4/2 个 span。即使任务标为 completed，
   也需检查逐条解析、模型/价格查找和写入错误，不能仅看队列完成数。
2. **同一查询为什么会空。** 对新 Trace 的八个 span，分别在所有查询会命中的
   ClickHouse 节点、副本或分片核对可见性。检查实际使用的本地/分布式表、
   查询路由、副本同步和 query_log。是否存在某些路径能看到全部八条，某些路径
   一条也看不到？这是假设待查，不能预先认定分片或副本配置错误。
3. **历史记录为何只返回互补集合。** 对历史工具的十个已观察 ID、项目的十四个
   已观察 ID，核对接收原始批次、实际存储行及 API 查询结果。尤其追查上表两次
   模型和 read_plan；分别回答未处理、未写入、写入后不可见还是查询过滤遗漏。
4. **为何 HTTP 200 空响应没有续页。** 使用 JSON 中完全相同的 URL 复现
   12:49:41 至 12:50:26 的 0/8 结果，确认服务端处理实例、查询日志和分页决定。
   12:49:46 已返回八条，12:50:06/11 又变空，不符合单纯等待首次入库的解释。
5. **版本与接收契约。** 确认 web/worker 的实际版本、v4 写入模式与 ingestionVersion 4
   的处理路径一致；解释为什么 OTLP endpoint 返回队列 JSON，以及是否能提供
   可关联的 request ID / 完成状态。目前响应头没有 request ID，本次只能用队列 ID、
   接收端 traceparent、fileKey 和时间窗口定位。

本轮没有给上述假设排序为已证实根因，也没有要求重新签发密钥。若只有 URL，
无法从公共 API 读取 Redis 任务终态、对象存储内容或 ClickHouse 查询日志，以上
依赖需要该服务的维护者协助。

## 验收与下一次复测条件

已通过的是本次传输账本：8 个 span 全部发出、三次 HTTP 接收回执、真实模型与工具
manifest，以及在部分响应中逐条找到同 ID、parent 和 usage。未通过的是远端稳定
完整展示，包括历史项目和工具调用链。

服务端处理后，先用本次既有 Trace 和历史 Trace 原样读取，避免重发覆盖证据；
再从员工 Web 发起新流程，核对聊天/项目链接指向同一次运行，模型和真实工具均完整。
同一查询多轮稳定返回、没有悬空父节点，才可关闭 LF1。当前状态仍是 **OPEN**。

旁支观察：本次运行日志提示 qwen-plus 缺少价格，cost_usd 因而为 0。token 已核对，
费用未验收，本轮没有修改模型价格或宣称成本准确。

参考：Langfuse 的
[分页续查约定](https://langfuse.com/changelog/2026-11-03-observations-api-continuation)、
[Public API 合约](https://langfuse.com/docs/api-and-data-platform/features/public-api)。
上游 [OTel lookup 失败丢事件问题](https://github.com/langfuse/langfuse/issues/21458)
仅用于提示服务端检查项，不是本环境根因证明。
