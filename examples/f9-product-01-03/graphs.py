"""Native 01–03 product stages and their project-bound parent workflow.

The benchmark's signed packet is retained so its published 04 can consume the
same `structured.packet`.  Only 02's candidate acquisition changes: Workbench
supplies the actual run file and a separate QA approval precedes player feedback.
"""

import json
from pathlib import Path
import sys


BENCHMARK = Path(__file__).parents[1] / "game-product-benchmark"
sys.path.insert(0, str(BENCHMARK))

from adapters import agent_schema  # noqa: E402
from blueprints import Flow, phase_one, phase_three  # noqa: E402
from compiler import compile_blueprint  # noqa: E402


CALL_SCHEMA = {
    "type": "object",
    "properties": {"packet": {"type": "object"}},
    "required": ["packet"],
    "additionalProperties": False,
}

WORKBENCH_PROMPT = """import json
packet = args['packet']
scope = packet['records']['scope']['data']
lines = [
    '项目 ID：' + packet['project_id'],
    '本版：' + packet['version'],
    '制作人原话与原始依据：',
    packet['brief'],
    '已核定的玩法闭环与阻断抉择：',
    json.dumps(scope, ensure_ascii=False),
    '请在 Workbench 生成本项目可完整试玩一局的 HTML 原型，保留原始候选。',
]
'\\n'.join(lines)
"""

CANDIDATE_DIGEST = """import hashlib
file = args['file']
candidate = args['candidate']
encoded = args['text'].encode('utf-8')
if not encoded or len(encoded) != file['byte_size']:
    raise ValueError('CANDIDATE_BYTES_MISMATCH: candidate file is not the Workbench original')
actual = hashlib.sha256(encoded).hexdigest()
if actual != candidate['sha256']:
    raise ValueError('CANDIDATE_SHA_MISMATCH: Workbench fingerprint differs from actual bytes')
{'sha256': actual, 'byte_size': len(encoded), 'file_id': file['file_id']}
"""

MANIFEST = """import json
candidate = args['candidate']
packet = args['packet']
if candidate['project_id'] != packet['project_id']:
    raise ValueError('CANDIDATE_PROJECT_MISMATCH')
manifest = {
    'project_id': packet['project_id'],
    'build_id': candidate['sha256'][:12],
    'entry_url': candidate['url'],
    'workbench_task_ref': candidate['task'],
    'artifact_sha256': candidate['sha256'],
}
{'manifest': manifest, 'manifest_text': json.dumps(manifest, sort_keys=True, ensure_ascii=False, separators=(',', ':'))}
"""

FILE_DIGEST = """import hashlib
file = args['file']
encoded = args['text'].encode('utf-8')
if not encoded or len(encoded) != file['byte_size']:
    raise ValueError('MANIFEST_BYTES_MISMATCH')
{'sha256': hashlib.sha256(encoded).hexdigest(), 'byte_size': len(encoded), 'file_id': file['file_id']}
"""

QA_PROPOSAL = """import json
packet = args['packet']
manifest = args['manifest']
sha = args['manifest_sha256']
cases = packet['records']['intake']['data']['acceptance']
steps = {key: {'text': '', 'source': ''} for key in ('enter', 'act', 'advance', 'settle', 'restart')}
record = {
    'candidate_sha256': manifest['artifact_sha256'],
    'qa': {
        'build_id': manifest['build_id'], 'manifest_sha256': sha,
        'steps': steps, 'source': '',
        'case_results': [
            {'id': row['id'], 'observed': '', 'source': '', 'verdict': ''}
            for row in cases
        ],
    },
}
{'proposal': json.dumps(record, ensure_ascii=False),
 'details': '打开本版 Workbench 试玩入口 ' + manifest['entry_url'] +
            '；按五步闭环和 01 已签验收编号记录实际观察。候选 SHA-256：' + manifest['artifact_sha256']}
"""

QA_CHECK = """import json
record = json.loads(args['final'])
manifest = args['manifest']
packet = args['packet']
if (args['decision'] != 'approved' or args['actor_id'] != args['qa_user_id']
        or not args['decided_at'] or not isinstance(args['note'], str) or not args['note'].strip()):
    raise ValueError('QA_ACTOR_MISMATCH: actual QA account must approve this candidate')
if set(record) != {'candidate_sha256', 'qa'} or record['candidate_sha256'] != manifest['artifact_sha256']:
    raise ValueError('QA_CANDIDATE_MISMATCH')
qa = record['qa']
if set(qa) != {'build_id', 'manifest_sha256', 'steps', 'source', 'case_results'}:
    raise ValueError('QA_RECORD_INVALID')
if qa['build_id'] != manifest['build_id'] or qa['manifest_sha256'] != args['manifest_sha256']:
    raise ValueError('QA_VERSION_MISMATCH')
if not isinstance(qa['source'], str) or not qa['source'].strip():
    raise ValueError('QA_SOURCE_MISSING')
steps = qa['steps']
if set(steps) != {'enter', 'act', 'advance', 'settle', 'restart'}:
    raise ValueError('QA_LOOP_INCOMPLETE')
for step in steps.values():
    if set(step) != {'text', 'source'} or not all(isinstance(step[k], str) and step[k].strip() for k in step):
        raise ValueError('QA_LOOP_OBSERVATION_MISSING')
expected = {item['id'] for item in packet['records']['intake']['data']['acceptance']}
observed = qa['case_results']
if not isinstance(observed, list) or len(observed) != len(expected) or {row.get('id') for row in observed} != expected:
    raise ValueError('QA_ACCEPTANCE_INCOMPLETE')
for row in observed:
    if (set(row) != {'id', 'observed', 'source', 'verdict'} or row['verdict'] != 'pass'
            or not row['observed'].strip() or not row['source'].strip()):
        raise ValueError('QA_ACCEPTANCE_NOT_PASSED')
{'qa': qa, 'actor_id': args['actor_id'], 'decided_at': args['decided_at'], 'note': args['note']}
"""

PLAY_PROPOSAL = """import json
manifest = args['manifest']
sha = args['manifest_sha256']
qa = args['qa']['qa']
draft = {
    'manifest': manifest, 'manifest_sha256': sha, 'qa': qa,
    'feedback': {'build_id': manifest['build_id'], 'manifest_sha256': sha, 'text': '', 'source': ''},
    'open_issues': [],
}
proposal = {'draft': draft, 'blockers': [], 'evidence_refs': [
    'project/playtest#' + manifest['artifact_sha256'],
]}
{'proposal': json.dumps(proposal, ensure_ascii=False),
 'details': '本版 Workbench 试玩入口 ' + manifest['entry_url'] +
            '；请填写本人的试玩反馈原文和出处，再确认。候选 SHA-256：' + manifest['artifact_sha256']}
"""

PLAY_FINALIZE = """import json
# Bind the producer's editable submission to the separate QA approval event.
qa_actual = args.pop('qa_actual')
real_sha = args.pop('real_artifact_sha256')
submitted = json_value(args['draft'])
if set(submitted) != {'draft', 'blockers', 'evidence_refs'}:
    raise ValueError('PLAY_SUBMISSION_INVALID')
data = json_value(submitted['draft'])
if data['qa'] != qa_actual['qa']:
    raise ValueError('PLAY_QA_RECEIPT_CHANGED: producer cannot edit the QA result')
if data['manifest']['artifact_sha256'] != real_sha:
    raise ValueError('PLAY_CANDIDATE_CHANGED: final submission differs from original bytes')
result = run_action('play', args)
result['records']['play']['qa_approval'] = {
    'actor_id': qa_actual['actor_id'],
    'decided_at': qa_actual['decided_at'],
    'note': qa_actual['note'],
}
result['hashes']['play'] = seal('play', result['records']['play'], result['hashes']['scope'])
result
"""

PARENT_PACKET = """import json
payload = args['payload']
brief = payload['brief']
if not isinstance(brief, str) or not brief.strip():
    raise ValueError('EMPTY_GAME_IDEA')
brief = '制作人原文：\\n' + brief
reference = payload.get('reference')
if reference:
    brief += '\\n参考材料：' + (reference if isinstance(reference, str) else json.dumps(reference, ensure_ascii=False))
scope = json.loads(args['scope_json'])
if payload['project_id'] != scope['project_id']:
    raise ValueError('PARENT_PROJECT_MISMATCH')
scope['brief'] = brief
scope
"""

PRODUCTION_PACKET = PARENT_PACKET.replace(
    "scope['brief'] = brief",
    "scope['brief'] = brief\nscope['round_id'] = args.get('parent_run_id') or scope['round_id']",
)

KICKOFF_GATE = """decision = args['decision']
if (decision['decision'] != 'approved' or decision['decided_by_user_id'] != args['producer']
        or not decision['decided_at'] or not isinstance(decision['note'], str)
        or not decision['note'].strip()):
    raise ValueError('KICKOFF_ASSIGNMENT_REQUIRED: 记录制作人指定的接收项目、版本与开工委托原话')
{'packet': args['packet'], 'producer_id': decision['decided_by_user_id'],
 'decided_at': decision['decided_at'], 'assignment': decision['note']}
"""

PRODUCT_SCOPE_CHECK = """
        if packet["mode"] in ("production", "rehearsal"):
            shape(data, ("choices", "loop", "structure_update"), "product scope")
            changes = False
            checked = []
            for choice in data["choices"]:
                shape(choice, ("id", "question", "blocking", "answer", "source", "options",
                               "answer_status", "blocked_stage", "changes_structure"), "product choice")
                require(isinstance(choice["options"], list), "CHOICE_OPTIONS_INVALID")
                for option in choice["options"]:
                    clean(option, "choice option")
                clean(choice["blocked_stage"], "blocked stage")
                require(type(choice["changes_structure"]) is bool, "CHOICE_SCOPE_CHANGE_INVALID")
                expected = "answered" if choice["answer"].strip() else "pending"
                require(choice["answer_status"] == expected, "CHOICE_ANSWER_STATUS_MISMATCH")
                if choice["blocking"]:
                    require(expected == "answered", "BLOCKING_CHOICE_NOT_ANSWERED")
                if expected == "answered":
                    sources = (packet["brief"], args.get("note") or "")
                    require(any(choice["answer"].strip() in source for source in sources),
                            "CHOICE_ANSWER_NOT_IN_PRODUCER_SOURCE")
                changes = changes or choice["changes_structure"]
                checked.append({key: choice[key] for key in ("id", "question", "blocking", "answer", "source")})
            update = shape(data["structure_update"], ("text", "source"), "effective structure")
            if changes:
                statement(update, "confirmed structure update")
            else:
                require(update == {"text": "", "source": ""}, "UNDECLARED_STRUCTURE_CHANGE")
            scope({"choices": checked, "loop": data["loop"]})
        else:
            scope(data)"""

PRODUCT_CHOICE_TEMPLATE = '''    if action == "scope":
        return {
            "choices": [{
                "id": "", "question": "", "blocking": None, "answer": "", "source": "",
                "options": [""], "answer_status": "", "blocked_stage": "",
                "changes_structure": False,
            }],
            "structure_update": {"text": "", "source": ""},
            "loop": loop,'''

PRODUCT_DRAFT_SOURCE_GUIDANCE = '''    if action in ("pack", "prd", "review"):
        instructions += (
            "从项目主线进入时，predecessors 是平台核验后的正式输入，"
            "可和 brief、当前 version 共同作为起草与审校依据。"
            "provided_record 是可选的补充原始资料，只有实际缺少必需证据时才列出阻断。"
            "立项材料只覆盖已签的同版原型与验收范围；源文件缺失或超出本次范围的内容保留为待验证。"
            "所有 evidence_refs、source、sources 和 evidence 都必须沿用材料中的可定位引用，"
            "例如 input/brief#验收观察。引用前序记录自身时使用 packet/records/pack#structure 等可定位写法，"
            "不得使用 predecessors.pack.structure 一类仅带点的标识。"
        )
    if action == "prd":
        instructions += (
            "需求编号与验收编号分开。acceptance[].covers 必须是实际引用该验收编号的需求 ID，"
            "不能填写验收 ID 自己。例如需求 R1 的 acceptance_ids 含 T1，则验收 T1 的 covers 含 R1。"
            "提交前逐条比较两个方向的关联，且至少各一项有依据的工作能派给 art、server、client。"
            "未验证的实施、真机与其他模式只列为待验证事项，不能写为这次已经做完。"
        )
'''

PACK_FILE_PROOF = """import hashlib
import json
packet = json.loads(json.dumps(args['packet']))
if packet['step'] != 'pack':
    raise ValueError('PACK_STAGE_MISMATCH')
files = {}
for index, name in enumerate(('structure', 'rationale', 'playable')):
    file = args['file' + str(index)]
    encoded = args['text' + str(index)].encode('utf-8')
    if not encoded or len(encoded) != file['byte_size']:
        raise ValueError('PACK_FILE_BYTES_MISMATCH: ' + name)
    files[name] = {
        'file_id': file['file_id'], 'byte_size': len(encoded),
        'sha256': hashlib.sha256(encoded).hexdigest(),
    }
packet['records']['pack']['material_files'] = files
record = packet['records']['pack']
seal_input = {'action': 'pack', 'previous_sha256': packet['hashes']['play'], 'record': record}
packet['hashes']['pack'] = hashlib.sha256(
    json.dumps(seal_input, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
).hexdigest()
packet
"""


def _sources(production: bool = False) -> tuple[str, str]:
    """Keep the source packet contract while naming the actual execution system."""
    validator = (BENCHMARK / "validators.py").read_text(encoding="utf-8").split("# Host-only API", 1)[0]
    adapter = (BENCHMARK / "adapters.py").read_text(encoding="utf-8").split("# Host-only API", 1)[0]
    validator = validator.replace("befancy_conversation_url", "workbench_task_ref")
    before = '''    for key in ("entry_url", "workbench_task_ref"):
        require(
            re.match(r"^https?://[^/\\s]+(?:/|$)", clean(manifest[key], key)),
            key + " must be an HTTP URL",
        )'''
    after = '''    require(clean(manifest["entry_url"], "entry_url").startswith("/game-playtest?"),
            "Candidate must use the project playtest entry")
    clean(manifest["workbench_task_ref"], "workbench_task_ref")'''
    if before not in validator:
        raise ValueError("Benchmark play manifest validator changed; review the Workbench adaptation")
    validator = validator.replace(before, after)
    intake_before = '''    if action == "intake":
        intake(data)'''
    intake_after = '''    if action == "intake":
        intake(data)
        original = " ".join(packet["brief"].split())
        quotes = set()
        for label, row in data["five"].items():
            quote = " ".join(row["quote"].split())
            require(quote in original, "FIVE_QUOTE_NOT_IN_ORIGINAL: " + label)
            require(quote not in quotes, "FIVE_QUOTE_REUSED: " + label)
            quotes.add(quote)
            require(
                row["source"] == "input/brief#" + label or row["source"] in original,
                "FIVE_SOURCE_NOT_IN_INPUT: " + label,
            )
        video_lines = [
            line for line in packet["brief"].splitlines()
            if re.search(r"\\.(?:mp4|webm|mov)(?:\\b|$)|youtu\\.be/|youtube\\.com/|bilibili\\.com/video/", line, re.I)
        ]
        for video in video_lines:
            require(
                re.search(r"[0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?|待验证|原件未提供|原件缺", video) is not None,
                "VIDEO_REFERENCE_NEEDS_TIME_OR_PENDING",
            )
        if video_lines and any("原件未提供" in line or "原件缺" in line for line in video_lines):
            require(
                re.search(r"待验证|待实测|未核实|未提供", data["five"]["reference_image"]["text"]) is not None,
                "MISSING_VIDEO_MUST_REMAIN_UNVERIFIED",
            )'''
    if intake_before not in validator:
        raise ValueError("Benchmark intake validator changed; review original-quote policy")
    validator = validator.replace(intake_before, intake_after)
    adapter = adapter.replace("befancy_conversation_url", "workbench_task_ref")
    adapter = adapter.replace("BeFancy", "Workbench")
    marker = '    if action == "review":\n        instructions += ('
    intake_guidance = '''    if action == "intake":
        instructions += (
            "五格必须各引制作人输入中的不同原话片段，不得复制同一短句充数。"
            "五格 source 分别用 input/brief#direction、input/brief#reference_image、"
            "input/brief#gameplay、input/brief#reference_game、input/brief#structure；"
            "player、hypothesis、pace 和验收项的 source/evidence 用 input/brief#相应标题或编号。"
            "参考视频只有文件名而没有原件时，视觉结论标待验证；不能写成已观察。"
            "仅五格原话或可定位依据缺失才作为本步阻断；实现参数未知列为下一步范围抉择，"
            "不要把未定参数伪装成已确定，也不要因它们阻止保存完整五格。"
        )
'''
    if marker not in adapter:
        raise ValueError("Benchmark agent prompt changed; review intake source guidance")
    adapter = adapter.replace(marker, intake_guidance + marker, 1)
    if production:
        validator = validator.replace('    elif action == "scope":\n        scope(data)', '    elif action == "scope":' + PRODUCT_SCOPE_CHECK)
        adapter = adapter.replace(marker, PRODUCT_DRAFT_SOURCE_GUIDANCE + marker, 1)
        adapter = adapter.replace(
            '''    if action == "scope":
        return {
            "choices": [{"id": "", "question": "", "blocking": None, "answer": "", "source": ""}],
            "loop": loop,''',
            PRODUCT_CHOICE_TEMPLATE,
        )
        adapter = adapter.replace(marker, '''    if action == "scope":
        instructions += (
            "保留每题原始问法、选项、原答、出处、答复状态和受阻环节。"
            "answer_status 只用 answered 或 pending；没有制作人原话时留空答案。"
            "范围变更须标记 changes_structure，并形成有来源的已核定结构要点。"
            "若无范围变更，structure_update 的两个字段留空。"
        )
''' + marker, 1)
    return validator, adapter


def _phase_two(qa_user_id: str) -> dict:
    flow = Flow("02")
    packet = flow.entry()
    agent = flow.agent("producer", "scope", "producer-partner", packet, "制作人伙伴 · 归并设计抉择")
    gate = flow.approval("scope_confirm", "scope", packet, agent, "制作人确认本轮范围与阻断抉择", agent)
    scope = flow.signed("scope", "scope", packet, gate, "核验已答抉择及完整闭环")
    prompt = flow.script("workbench_prompt", "形成 Workbench 原型任务", WORKBENCH_PROMPT)
    flow.bind(prompt, "args/packet", scope, ["result"])
    flow.edge(scope, prompt)
    candidate = flow.node("candidate", "workbench.prototype", "Workbench · 生成同版可玩候选")
    flow.bind(candidate, "brief", prompt, ["result"])
    flow.edge(prompt, candidate)
    read = flow.node("read_candidate", "file.read", "读取本次 Workbench 候选原件", {"parse_as": "text", "max_bytes": 25_000_000})
    flow.bind(read, "file", candidate, ["file"])
    flow.edge(candidate, read)
    digest = flow.script("candidate_digest", "核对实际候选字节与 Workbench 指纹", CANDIDATE_DIGEST)
    flow.bind(digest, "args/file", candidate, ["file"])
    flow.bind(digest, "args/candidate", candidate)
    flow.bind(digest, "args/text", read, ["text"])
    flow.edge(read, digest)
    manifest = flow.script("manifest", "登记本项目同版候选入口", MANIFEST)
    flow.bind(manifest, "args/candidate", candidate)
    flow.bind(manifest, "args/packet", scope, ["result"])
    flow.edge(digest, manifest)
    manifest_file = flow.node("manifest_file", "convert.text_to_file", "保留候选原始清单", {"filename": "02-workbench-candidate.json"})
    flow.bind(manifest_file, "text", manifest, ["result", "manifest_text"])
    flow.edge(manifest, manifest_file)
    manifest_read = flow.node("manifest_read", "file.read", "读取同次候选清单", {"parse_as": "text", "max_bytes": 1_000_000})
    flow.bind(manifest_read, "file", manifest_file, ["file"])
    flow.edge(manifest_file, manifest_read)
    manifest_digest = flow.script("manifest_digest", "计算实际候选清单指纹", FILE_DIGEST)
    flow.bind(manifest_digest, "args/file", manifest_file, ["file"])
    flow.bind(manifest_digest, "args/text", manifest_read, ["text"])
    flow.edge(manifest_read, manifest_digest)
    qa_proposal = flow.script("qa_proposal", "准备同版 QA 复验记录", QA_PROPOSAL)
    flow.bind(qa_proposal, "args/packet", scope, ["result"])
    flow.bind(qa_proposal, "args/manifest", manifest, ["result", "manifest"])
    flow.bind(qa_proposal, "args/manifest_sha256", manifest_digest, ["result", "sha256"])
    flow.edge(manifest_digest, qa_proposal)
    qa_gate = flow.node("qa_gate", "human.approval", "游戏 QA · 同版整局复验", {"title": "游戏 QA · 同版整局复验", "editable": True, "proposal_label": "五步闭环和逐项实测", "proposal_format": "text"})
    flow.bind(qa_gate, "proposal", qa_proposal, ["result", "proposal"])
    flow.bind(qa_gate, "details", qa_proposal, ["result", "details"])
    flow.literal(qa_gate, "approvers", [qa_user_id])
    flow.edge(qa_proposal, qa_gate)
    qa_rejected = flow.node("qa_rejected", "error.raise", "退回 · 同版 QA 复验", {"code": "QA_RETURNED", "message": "QA 已退回，候选和原始观察保留；修改后需以新指纹重测。"})
    flow.edge(qa_gate, qa_rejected, "rejected")
    qa_checked = flow.script("qa_checked", "核验 QA 账号、同版指纹和全部原始观察", QA_CHECK)
    for field, path in (("final", "final"), ("decision", "decision"), ("actor_id", "decided_by_user_id"), ("decided_at", "decided_at"), ("note", "note")):
        flow.bind(qa_checked, "args/" + field, qa_gate, [path], "approved")
    flow.bind(qa_checked, "args/manifest", manifest, ["result", "manifest"])
    flow.bind(qa_checked, "args/manifest_sha256", manifest_digest, ["result", "sha256"])
    flow.bind(qa_checked, "args/packet", scope, ["result"])
    flow.literal(qa_checked, "args/qa_user_id", qa_user_id)
    flow.edge(qa_gate, qa_checked, "approved")
    producer_proposal = flow.script("play_proposal", "准备制作人同版试玩反馈", PLAY_PROPOSAL)
    flow.bind(producer_proposal, "args/manifest", manifest, ["result", "manifest"])
    flow.bind(producer_proposal, "args/manifest_sha256", manifest_digest, ["result", "sha256"])
    flow.bind(producer_proposal, "args/qa", qa_checked, ["result"])
    flow.edge(qa_checked, producer_proposal)
    play_gate = flow.node("play_confirm", "human.approval", "制作人 · 本版试玩反馈确认", {"title": "制作人 · 本版试玩反馈确认", "editable": True, "proposal_label": "试玩反馈原文", "proposal_format": "text"})
    flow.bind(play_gate, "proposal", producer_proposal, ["result", "proposal"])
    flow.bind(play_gate, "details", producer_proposal, ["result", "details"])
    flow.bind(play_gate, "approvers", scope, ["result", "producer_approver_ids"])
    flow.edge(producer_proposal, play_gate)
    producer_rejected = flow.node("producer_rejected", "error.raise", "退回 · 制作人试玩反馈", {"code": "PLAYTEST_RETURNED", "message": "制作人已退回本版试玩；候选与反馈保留，修改后重新 QA。"})
    flow.edge(play_gate, producer_rejected, "rejected")
    play = flow.validator("play", "play", "核验同版整局、候选原件与反馈", scope)
    for field, path in (("draft", "final"), ("decision", "decision"), ("actor_id", "decided_by_user_id"), ("decided_at", "decided_at"), ("note", "note")):
        flow.bind(play, "args/" + field, play_gate, [path], "approved")
    flow.bind(play, "args/manifest_text", manifest_read, ["text"])
    for name, node in (("artifact", digest), ("manifest", manifest_digest)):
        for key in ("sha256", "byte_size", "file_id"):
            flow.bind(play, "args/" + name + "_" + key, node, ["result", key])
    flow.bind(play, "args/qa_actual", qa_checked, ["result"])
    flow.bind(play, "args/real_artifact_sha256", digest, ["result", "sha256"])
    flow.edge(play_gate, play, "approved")
    flow.export(play, [("playable_md", "02-同版候选与试玩.md"), ("packet_json", "02-试玩基线.json")], extra_files=[candidate, manifest_file])
    return flow.data


def _phase_three() -> dict:
    """Bind both producer votes to the three actual files shown for review."""
    graph = phase_three()
    for node in graph["nodes"]:
        if node["key"] == "materials_returned":
            node["config"] = {
                "code": "MATERIALS_RETURNED",
                "message": "立项材料票已退回。保留本版候选和试玩反馈，修订结构框图与立项逻辑后重新送审；本轮不锁包、不进入 04。",
            }
        elif node["key"] == "feel_returned":
            node["config"] = {
                "code": "FEEL_RETURNED",
                "message": "手感票已退回。保留本轮立项材料和试玩原话，回到 02 修订并复验同版候选；本轮不锁包、不进入 04。",
            }
    last_preview = "preview_pack_file_2"
    proposal = "materials_proposal"
    graph["edges"] = [
        edge for edge in graph["edges"]
        if edge != [last_preview, "out", proposal]
    ]
    previous = last_preview
    for index, name in enumerate(("结构框图", "立项逻辑", "可玩指针")):
        key = f"read_pack_file_{index}"
        graph["nodes"].append({
            "key": key, "definition_id": "file.read",
            "label": f"读回送审原件 · {name}",
            "config": {"parse_as": "text", "max_bytes": 1_000_000},
        })
        graph["bindings"].append({
            "target": key, "field": "file",
            "source": f"preview_pack_file_{index}", "path": ["file"], "port": "out",
        })
        graph["edges"].append([previous, "out", key])
        previous = key
    graph["nodes"].append({
        "key": "freeze_pack_files", "definition_id": "code.python.simple",
        "label": "按实际三份送审文件冻结材料指纹",
        "config": {"code": PACK_FILE_PROOF},
    })
    graph["bindings"].append({
        "target": "freeze_pack_files", "field": "args/packet",
        "source": "pack", "path": ["result"], "port": "out",
    })
    for index in range(3):
        graph["bindings"].extend([
            {
                "target": "freeze_pack_files", "field": f"args/file{index}",
                "source": f"preview_pack_file_{index}", "path": ["file"], "port": "out",
            },
            {
                "target": "freeze_pack_files", "field": f"args/text{index}",
                "source": f"read_pack_file_{index}", "path": ["text"], "port": "out",
            },
        ])
    graph["edges"].extend([
        [previous, "out", "freeze_pack_files"],
        ["freeze_pack_files", "out", proposal],
    ])
    for item in graph["bindings"]:
        if item["target"] in {proposal, "material_vote"} and item["field"] == "args/packet":
            item["source"] = "freeze_pack_files"
    # The final run output retains the exact files behind both native votes.
    for index in range(3):
        graph["bindings"].append({
            "target": "collect", "field": f"args/file{9 + index}",
            "source": f"preview_pack_file_{index}", "path": ["file"], "port": "out",
        })
    return graph


def _phase_one(deployment: dict) -> dict:
    """Verify the parent's raw project input before adding fixed pilot scope."""
    graph = phase_one()
    product_approval = deployment.get("product_approval") or deployment["mode"] == "production"
    scope = {
        name: deployment[name]
        for name in (
            "project_id", "mode", "version", "round_id", "supersedes_run_id",
            "producer_user_id", "recipient_user_ids",
        )
    }
    graph["nodes"].append({
        "key": "enriched", "definition_id": "code.python.simple",
        "label": "核对项目原始输入并绑定本轮具名范围",
        "config": {"code": PRODUCTION_PACKET if product_approval else PARENT_PACKET},
    })
    next_nodes = [
        target for source, _, target in graph["edges"]
        if source == "verified_packet"
    ]
    graph["edges"] = [
        edge for edge in graph["edges"] if edge[0] != "verified_packet"
    ]
    graph["edges"].append(["verified_packet", "out", "enriched"])
    graph["edges"].extend([["enriched", "out", target] for target in next_nodes])
    graph["bindings"].extend([
        {
            "target": "enriched", "field": "args/payload",
            "source": "verified_packet", "path": ["result"], "port": "out",
        },
        {"target": "enriched", "field": "args/scope_json", "literal": json.dumps(scope, ensure_ascii=False)},
    ])
    if product_approval:
        graph["bindings"].append({
            "target": "enriched", "field": "args/parent_run_id", "source": "verify_handoff",
            "path": ["parent_run_id"],
        })
    for item in graph["bindings"]:
        if item.get("source") == "verified_packet" and item["target"] != "enriched":
            item["source"] = "enriched"
            item["path"] = ["result"]
    return graph


def _parent(deployment: dict) -> dict:
    flow = Flow("main")
    product_approval = deployment.get("product_approval") or deployment["mode"] == "production"
    entry = flow.node("entry", "trigger.manual", "从项目页发起产品立项", {"input_schema": {"type": "object", "properties": {"project_id": {"type": "string", "format": "uuid", "title": "当前项目 ID"}, "brief": {"type": "string", "minLength": 1, "title": "游戏想法原文"}, "reference": {"type": "string", "title": "参考材料"}}, "required": ["project_id", "brief"], "additionalProperties": False}})
    previous = entry
    for phase in ("01", "02", "03", "04"):
        if product_approval and phase == "04":
            gate = flow.node(
                "kickoff_assignment",
                "human.approval",
                "制作人指定开工接收任务",
                {"title": "制作人指定开工接收任务"},
            )
            flow.literal(gate, "approvers", [deployment["producer_user_id"]])
            flow.literal(gate, "details", "核对本项目的双票锁包。请在审批备注中记录接收项目、版本及开工委托原话。")
            flow.edge(previous, gate)
            rejected = flow.node(
                "kickoff_not_assigned", "error.raise", "留存锁包，等待另行派单",
                {"code": "KICKOFF_NOT_ASSIGNED", "message": "已锁包，制作人尚未指定开工任务。"},
            )
            flow.edge(gate, rejected, "rejected")
            assignment = flow.script("assignment", "核验制作人开工委托原话", KICKOFF_GATE)
            flow.bind(assignment, "args/packet", previous, ["output", "structured", "packet"])
            flow.bind(assignment, "args/decision", gate, port="approved")
            flow.literal(assignment, "args/producer", deployment["producer_user_id"])
            flow.edge(gate, assignment, "approved")
            previous = assignment
        child = flow.node("phase_" + phase, "workflow.run", phase + " · 产品阶段", {"workflow_id": {"$workflow": phase}, "wait": True})
        if product_approval and phase == "04":
            path = ["result", "packet"]
        else:
            path = ["payload"] if phase == "01" else ["output", "structured", "packet"]
        flow.bind(child, "input/packet", previous, path)
        flow.edge(previous, child)
        previous = child
    output = flow.node(
        "output", "core.output",
        "封存产品立项与开工回执" if product_approval else "留存 01–04 与现有 05 的运行证据",
    )
    flow.bind(output, "text", previous, ["output", "text"])
    flow.bind(output, "structured/packet", previous, ["output", "structured", "packet"])
    for phase in ("01", "02", "03", "04"):
        flow.bind(output, "structured/stage_" + phase + "_run_id", "phase_" + phase, ["run_id"])
    if product_approval:
        flow.bind(output, "structured/kickoff_assignment", "assignment", ["result", "assignment"])
    else:
        flow.bind(output, "structured/implementation_run_id", previous, ["output", "structured", "implementation_run_id"])
    flow.edge(previous, output)
    return flow.data


def build_graphs(deployment: dict, node_versions: dict[str, int]) -> dict[str, dict]:
    """Compile four native graphs without publishing or starting any workflow."""
    product_approval = deployment.get("product_approval") or deployment["mode"] == "production"
    validator, adapter = _sources(product_approval)
    graphs = {}
    phases = {"01": _phase_one(deployment), "02": _phase_two(deployment["qa_user_id"]), "03": _phase_three(), "main": _parent(deployment)}
    resources = {
        "agents": deployment["agents"],
        "workflows": deployment["workflows"],
        "node_versions": node_versions,
    }
    if product_approval:
        node = next(node for node in phases["02"]["nodes"] if node["key"] == "producer")
        draft = node["config"]["structured_output_schema"]["properties"]["draft"]
        properties = draft["properties"]["choices"]["items"]
        fields = {
            "options": {"type": "array", "items": {"type": "string"}},
            "answer_status": {"type": "string", "enum": ["answered", "pending"]},
            "blocked_stage": {"type": "string"},
            "changes_structure": {"type": "boolean"},
        }
        properties["properties"].update(fields)
        properties["required"].extend(fields)
        draft["properties"]["structure_update"] = {
            "type": "object",
            "properties": {"text": {"type": "string"}, "source": {"type": "string"}},
            "required": ["text", "source"],
            "additionalProperties": False,
        }
        draft["required"].append("structure_update")
    for phase, blueprint in phases.items():
        blueprint.update(validator_source=validator, adapter_source=adapter)
        graphs[phase] = compile_blueprint(blueprint, resources | {"workflow_id": deployment["workflows"][phase]})["graph"]
    play = next(node for node in graphs["02"]["nodes"] if node["label"] == "核验同版整局、候选原件与反馈")
    play["config"]["code"] = validator + "\n" + PLAY_FINALIZE
    return graphs
