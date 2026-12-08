# 游戏开发标杆工作流 · 产品立项与开工准备

制作人可以从一段玩法描述开始，依次收口需求、验证可玩原型、冻结方案，再将签版 PRD 交给美术、服务端和客户端。01–03 覆盖从想法到原型验证及立项决定的周期。04 把已验证的范围变为可开工的条款与工单。交付边界是三方确认收件，研发实施、版本上线和发布验收属于后续阶段。

## 从工作台发起

在目标工作组的「工作流」中打开部署时指定的全流程入口。在候选验收期间选「测试草稿」。填写项目名称或代号（`project_id`）、本轮版本（`version`）、轮次（`round_id`）、制作人工作台账号 ID、三方接收人的账号 ID 和需求材料（`brief`）。接收岗位键为 `art`、`server`、`client`。首轮的 `supersedes_run_id` 填 `null`；返修另开一轮，填上被替代的运行 ID，保留旧版制品、票据和意见。

选择 `production` 时，需要当前项目的真实材料、可访问的候选和三名不同的接收人。选择 `rehearsal` 时，02 使用明确标记的不可玩测试文件，适合检查界面、审批和交接路径。即使走完演练，结果也是 `rehearsal_completed`，`production_ready` 始终为 `false`。

## 01–04 输入、输出与验收

| 工作流 | 输入 | 交给下一步的产物 | 达到什么条件才继续 |
| --- | --- | --- | --- |
| **01 需求收口** | 制作人原话、参考图或视频定位、已知玩法和范围 | 五件套：已定方向、参考图、玩法概要、参考游戏、结构要点。另附目标玩家、待验证假设、验收用例、协作节奏及需求基线 JSON | 五格各有原话与可回查出处；验收用例写出前置条件、操作、可观察结果和证据。制作人用本人账号核定这版收口单。缺一格就补该格。 |
| **02 原型与试玩** | 01 基线、设计分歧及制作人的答复、同一 BeFancy 创作对话交回的候选包和原始清单 | 已答抉择、候选与试玩记录、试玩基线 JSON。整局按进入、操作、推进、结算、重开记录 | 阻断抉择已答。清单标明项目、构建号、试玩入口、BeFancy 对话和候选摘要；平台实际读取候选与清单字节并计算 SHA-256。QA 的五步实测与制作人反馈须指向同一构建和清单，未解决问题须清零。改包后须重新实测。 |
| **03 双票锁包** | 01 范围与抉择、02 的同版候选、整局实测及反馈 | 结构框图、立项逻辑、可玩指针、制作人双票，四份正文各配一份摘要，另附同版锁包 JSON | 先审“材料是否覆盖实际玩到的内容”，再审“是否认可这一版的手感”。制作人本人分别作答，两次决定均绑定本轮版本和同一冻结包指纹。退材料则修正文，退手感则回 02；新稿、换包均须复核受影响的票。 |
| **04 PRD 与开工交接** | 03 锁定包，或制作人明确发起的已有 PRD 委托；接收项目、版本及三方实名账号 | 完整 PRD 预览、独立逐条校审记录、制作人签认、美术/服务端/客户端三单、回执及交付档案 JSON | 目标与范围、规则与异常、配置与数值、美术需求、服务端需求、客户端需求、验收标准七块齐全。每条需求与验收用例双向覆盖。独立校审 Agent 对全部条款逐条核验，制作人签认同一份预览。每位接收人从本人账号确认各自实际工单的版本与文件摘要，缺一方就继续等待。 |

游戏制作、迭代、试玩与候选交回在百工坊的 **BeFancy 游戏对话** 中进行；美术、视频、声音创作由对应的百工坊对话承接。这套工作流记录工单、入口与交回的证据。审批时应打开实际材料核对，尤其是截图或录像中的操作、结算结果和手感原话。文件摘要能证明字节一致，不能证明某人已经玩过。

在 02 的「登记 BeFancy 候选、同版试玩及下载入口」填写 `artifact_download_url` 和 `manifest_download_url`。两个地址分别指向原始候选包和同次交付的 JSON 清单，下载上限分别为 25,000,000 和 1,000,000 字节。清单中的 `entry_url` 是实际试玩入口，`befancy_conversation_url` 是创作对话；两者都要保留。将 QA 操作记录和制作人反馈关联到相同的 `build_id`、`manifest_sha256`。下载不到文件或字节摘要不符时，回到原交付对话取正确版本，再提交核验。

**已有 PRD 的单独入口。** 在 04 选择「已有策划案或 PRD · 单独委托入口」。填写来源、版本、适用范围和仍未核实的事项，由制作人本人确认。正式交接前必须解决这些事项。随后照常校审、签版、拆单并收取三方回执。此路径的 01–03 状态始终为 `not_run`。

## 如何核对一次运行

1. 在全流程入口的运行详情查看 `stage_01_run_id` 至 `stage_04_run_id`，打开相应子运行查阅文件和审批。各子流程通过 `workflow.verify_handoff` 校验同组织的真实调用历史。01 核对父运行的原始输入，02–04 核对同一父运行下唯一成功的前序子运行所交出的完整 `structured.packet`。直接粘贴一份看似齐全的交接 JSON 不会通过来源核验。
2. 在 02 核对实际候选包和清单，在 04 核对送审 PRD 及实际送达的各份工单。`file.checksum` 读取本次运行获准访问的文件，返回文件 ID、实际字节数与 SHA-256。03 的双票记录冻结包指纹，04 的签版与回执分别记录 PRD 预览和对应工单的文件指纹。比较时先确认两边引用的是同一种制品。
3. 制作人伙伴、PRD 策划、独立校审与交接协调各自产生带证据引用的结构化结果。缺证据、版本冲突或 `blockers` 未清时回到相应步骤补件。校审需与作者使用不同 Agent 及独立运行。人工票据从审批事件核对实际账号、带时区的时间和本人填写的意见。材料里的姓名、模型代写的签字和其他岗位的回复不能充当回执。
4. 将运行号、构建与清单指纹、审批和实际文件一并留存。只有正式运行到达 `handoff_completed` 且 `production_ready` 为 `true` 才能把该轮登记为开工交接完成。安装成功、图校验通过和演练完成分别是三种不同的记录；本说明本身不构成真实项目的全链验收记录。

## 在另一工作组构建

从仓库根目录进入示例目录。以下命令使用 PowerShell、Python 及 `requests`。第一条测试命令只检查本地蓝图和数据合同。

```powershell
Set-Location examples/game-product-benchmark
python -B -m unittest discover -s . -p 'test_*.py'
```

准备支持 `file.checksum` 和 `workflow.verify_handoff` 的工作台、可运行工作流的后台 worker、可用的模型配置，以及在目标组织创建、测试和发布相应资源的账号。先在该组织新建一个**专用于本套件的父工作流草稿**，复制其 ID。构建器会更新这个草稿。用组织 ID、模型配置 ID 和父工作流 ID 指定安装目标。

```powershell
$api = Read-Host '目标工作台 API 根地址（以 /api/v1 结尾）'
$org = Read-Host '目标组织 ID'
$model = Read-Host '目标组织的模型配置 ID'
$parent = Read-Host '专用父工作流草稿 ID'
$receipts = Read-Host '保存本次构建回执的本地目录'
$resourceFile = Join-Path $receipts 'resources.json'
$buildFile = Join-Path $receipts 'builds.json'
$account = Get-Credential -Message '目标工作台成员账号'
$env:UAT_USER = $account.UserName
$env:UAT_PASSWORD = $account.GetNetworkCredential().Password
try {
    python -B tools/install_resources.py --api $api --organization $org --model-profile $model --receipt $resourceFile --publish
    if ($LASTEXITCODE -ne 0) { throw '角色安装或草稿检查失败，请查看资源回执。' }
    python -B tools/build_workflows.py --api $api --organization $org --resources $resourceFile --parent $parent --receipt $buildFile
    if ($LASTEXITCODE -ne 0) { throw '构建未完成，请根据构建回执检查对应运行。' }
} finally {
    Remove-Item Env:UAT_USER, Env:UAT_PASSWORD -ErrorAction SilentlyContinue
}
```

资源安装器绑定四个 Agent、十项技能及公共上下文，用缺件输入检查各角色的草稿行为，并发布通过检查的角色供工作流调用。构建脚本通过「00 自举构建 · 游戏产品工作流」上传蓝图、运行编译、下载实际定义并校验 SHA-256，再写入目标草稿。四个子流程发布为私有验收候选，以便父工作流实际调用。父入口保留为草稿供联测。

同一安装使用同一组回执文件。按 `builds.json` 中的构建运行号、图指纹、草稿修订号和工作台校验结果排查；超时先查看该运行的实际状态。交接给其他组织时重新解析角色、技能、上下文和工作流 ID，重新生成当地的回执。

角色和技能沿用 f9-product 的分工，每条资源记录所参考的相对路径和原文件 SHA-256。运行所需的中文正文已随包提供。[角色定义](resources/roles.json) · [技能定义](resources/skills.json) · [公共上下文](resources/context.txt)
