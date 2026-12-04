import { createTranslator } from "next-intl";
import { expect, it } from "vitest";

import zh from "../../../messages/zh.json";
import { healthDetail } from "./health-detail";

const t = createTranslator({ locale: "zh", messages: zh.pages.admin.healthDetails });
const translate = (key: string, detail: string) =>
  healthDetail({ key, status: "healthy", latency_ms: null, detail }, t);

it.each([
  ["database", "SELECT 1 answered", "数据库已响应 SELECT 1 查询。"],
  ["redis", "PING answered", "Redis 已响应 PING。"],
  [
    "vector_store",
    "pgvector 0.8.6 installed, 12 collection table(s) with embeddings",
    "已安装 pgvector 0.8.6，含向量列的集合表有 12 张。",
  ],
  [
    "model_access",
    "3 model profile(s) with an active key across 2 organization(s); no provider was called",
    "2 个组织中共有 3 项模型配置关联了有效密钥。本次检查未调用模型服务。",
  ],
  [
    "scheduler",
    "2 worker(s) alive; every minute schedule fired within 5 intervals",
    "在线 Worker：2 个。所有按分钟调度的任务都在最近 5 个调度周期内触发过。",
  ],
  [
    "map_tiles",
    "VISUAL_MAP_TILES is not set, so maps in visuals are drawn as an outline",
    "未设置 VISUAL_MAP_TILES，地图仅显示轮廓。",
  ],
  ["scheduler", "not checked: the database probe failed", "数据库检查失败，已跳过此项检查。"],
  ["redis", "PING failed: ConnectionError", "PING failed: ConnectionError"],
  ["unknown", "PING answered", "PING answered"],
])("shows the diagnostic reported by %s", (key, detail, expected) => {
  expect(translate(key, detail)).toBe(expected);
});
