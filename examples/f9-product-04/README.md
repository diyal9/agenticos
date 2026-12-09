# 快捷招募 · f9-product 04→05 试点

本目录将已发布的原生 04 v7 复制到指定组织，重绑本地三个岗位版本和四名具名审批人，并在三份同版回执验证后调用既有 05。原生 04 v7 需要通过已获访问权限的 AgenticOS 资源读取，安装器以 `SOURCE_VERSION_ID` 固定它。现有工作流及其版本由原项目继续使用。

试点为委托原文编号，校验 PRD 引用，并在运行产出中保留所引原句。目标版本没有原生文件摘要节点时，读取平台已存的 UTF-8 文件再计算摘要。审批和校审引用同一份文件。

安装参数由部署人员写入 JSON：

- `source_organization_id` 和 `source_workflow_id` 指向已发布的原生 04 v7。
- `organization_id` 和 `project_id` 指向目标隔离项目。
- `workflow_05` 和 `workflow_05_version_id` 指向目标环境中已存在的 05。安装器核对安装时的发布版本。
- `people` 为 `producer`、`art`、`server`、`client` 四个不同用户的 ID。
- `agents` 为 `author`、`reviewer`、`handoff` 三个不同智能体各自的 `agent_id` 和 `version_id`。

运行 `python install.py deployment.json --api http://127.0.0.1:8000/api/v1`，通过标准输入传入短时会话令牌。输出包含试点工作流和入口 ID。发布校验失败后，可以传入 `--resume-draft` 和已创建草案的 ID 继续。

如原有岗位依赖本地不可用的技能资源，可先用 `pilot_roles.py <API> <组织 ID> <模型配置 ID>` 发表三份私有的节点专用角色版本，命令通过标准输入接收同样的令牌。将输出填入部署清单的 `agents`。更新本试点的已发布版本时，同时传入 `--expected-pilot-version`，用于阻止覆写未核对的候选。05 调用按其当时的发布指针执行，验收时核对实际子运行版本。

用发布版手动入口启动 `mode=rehearsal`。填写隔离项目 ID、轮次、PRD 版本、制作人、三位接收人、前一轮运行 ID（首轮为 `null`）及原始材料 `brief` 和 `existing_prd`。策划核对既有七块稿是否可送审，独立校审读取实际冻结文件，随后制作人签版。美术、服务端和客户端使用各自身份接单，保持回执的版本和文件 SHA-256 与实际工单一致。

快捷招募验收用 `python quick_recruit.py <f9-product/examples/quick-recruit> <版本>` 生成上述两个字段。它逐项核对源证据的原文位置，保留既有需求、验收全文和编号覆盖，版本以本轮入参为准。制作人签名和三方回执只从平台原生审批产生。

04 会归档本次文件并记录真正创建的 05 子运行 ID。05 的选岗卡是此试点验收终点。要复核阻断，分别在少一份回执时核对仍待办，以及在填写错误版号时核对运行失败。两条路径均应查不到由本次 04 创建的 05 子运行。
