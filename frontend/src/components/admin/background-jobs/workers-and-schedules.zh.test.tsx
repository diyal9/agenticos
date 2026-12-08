import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";

import messages from "../../../../messages/zh.json";
import type { BackgroundWorker } from "@/types/background-jobs";
import { WorkersAndSchedules } from "./workers-and-schedules";

vi.unmock("next-intl");

it("separates task pool names and shows the visible range before the total", () => {
  const now = new Date().toISOString();
  const workers: BackgroundWorker[] = Array.from({ length: 11 }, (_, index) => ({
    id: String(index),
    hostname: "host",
    pools: ["agent", "eval", "system"],
    started_at: now,
    heartbeat_at: now,
  }));
  render(
    <NextIntlClientProvider locale="zh" messages={messages} timeZone="Asia/Shanghai">
      <WorkersAndSchedules workers={workers} schedules={[]} />
    </NextIntlClientProvider>,
  );
  expect(screen.getAllByText(/任务池：智能体运行、评测运行、系统/)).toHaveLength(10);
  expect(screen.getByText("第 1–10 条，共 11 条")).toBeInTheDocument();
});
