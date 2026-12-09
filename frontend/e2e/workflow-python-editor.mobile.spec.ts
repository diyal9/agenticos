import type { Locator, Page } from "@playwright/test";

import type { WorkflowDetail, WorkflowList } from "@/lib/workflows/types";

import { expect, test } from "./fixtures";
import {
  AUTH_STATE,
  PYTHON_EDITOR_CODE,
  PYTHON_EDITOR_STEP,
  PYTHON_EDITOR_WORKFLOW,
} from "./helpers";

test.use({
  storageState: AUTH_STATE,
  viewport: { width: 320, height: 740 },
  reducedMotion: "reduce",
});

async function openStep(page: Page): Promise<Locator> {
  const path = "/api/workflows";
  // Let the browser's API client refresh an expired shared session. A direct
  // page.request GET bypasses that refresh and can replay the seed's old cookie.
  await page.goto("/workflows");
  const listing = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === "GET" &&
      response.status() !== 401,
  );
  await page.getByRole("link", { name: "Manage workflows", exact: true }).click();
  const listed = await listing;
  expect(listed.ok(), `${path} answered ${listed.status()}`).toBe(true);
  const workflows: WorkflowList = await listed.json();
  const workflow = workflows.items.find((item) => item.name === PYTHON_EDITOR_WORKFLOW);
  expect(workflow, "the seeded Python editor workflow").toBeDefined();
  const detailPath = `${path}/${workflow!.id}`;
  const reading = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === detailPath &&
      response.request().method() === "GET" &&
      response.status() !== 401,
  );
  await page.goto(`/workflows/${workflow!.id}`);
  const read = await reading;
  expect(read.ok(), `${detailPath} answered ${read.status()}`).toBe(true);
  const detail: WorkflowDetail = await read.json();
  const step = detail.draft_graph?.nodes.find((node) => node.label === PYTHON_EDITOR_STEP);
  expect(step, "the seeded script step").toBeDefined();
  await page.locator(`[data-node-id="${step!.id}"] [data-slot="node-header"]`).tap();
  const quickEdit = page.getByRole("complementary", { name: "Quick edit" });
  await quickEdit.getByRole("button", { name: "Open full editor" }).tap();
  await expect(quickEdit).toHaveAttribute("data-expanded", "true");
  await quickEdit.getByRole("tab", { name: "Configuration", exact: true }).tap();
  await expect(quickEdit.getByRole("textbox", { name: "Code", exact: true })).toHaveValue(
    PYTHON_EDITOR_CODE,
  );
  return quickEdit;
}

function caretPoint(highlight: Locator, offset: number) {
  return highlight.evaluate((layer, offset) => {
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const { length } = node as Text;
      if (offset >= length) {
        offset -= length;
        continue;
      }
      const range = document.createRange();
      range.setStart(node, offset);
      range.collapse(true);
      const rect = range.getBoundingClientRect();
      return { x: rect.left, y: rect.top + rect.height / 2 };
    }
    throw new Error("The highlight does not contain the selected character");
  }, offset);
}

test("tapping highlighted Python places the caret at that character on a phone", async ({
  page,
}) => {
  const step = await openStep(page);
  await expect(step.getByRole("button", { name: "Full view", exact: true })).toHaveCount(0);
  const code = step.getByRole("textbox", { name: "Code", exact: true });
  const offset = 16;
  const point = await caretPoint(step.locator("pre.hljs"), offset);
  const bounds = await code.boundingBox();
  if (bounds === null) throw new Error("The code field has no visible bounds");
  await code.tap({ position: { x: point.x - bounds.x, y: point.y - bounds.y } });
  await expect
    .poll(() => code.evaluate((area: HTMLTextAreaElement) => area.selectionStart))
    .toBe(offset);
});
