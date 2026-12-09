import { test, expect } from "./fixtures";
import { PLAYTEST_FRAME_CSP } from "../src/lib/playtest-frame-policy";

test("runs candidate inline controls inside an opaque iframe without changing the console CSP", async ({
  page,
  baseURL,
}) => {
  const parent = await page.goto(`${baseURL}/zh/login`);
  expect(parent?.status()).toBe(200);
  const parentScriptPolicy = /script-src ([^;]+)/.exec(
    parent?.headers()["content-security-policy"] ?? "",
  )?.[1];
  expect(parentScriptPolicy).toContain("'nonce-");
  expect(parentScriptPolicy).not.toContain("'unsafe-inline'");

  await page.route("**/api/game-playtest/frame?*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      headers: {
        "Content-Security-Policy": PLAYTEST_FRAME_CSP,
        "X-Frame-Options": "SAMEORIGIN",
      },
      body: '<!doctype html><button id="launch" disabled>开战</button><script>document.getElementById("launch").disabled=false</script>',
    }),
  );
  await page.evaluate(() => {
    const frame = document.createElement("iframe");
    frame.title = "candidate";
    frame.sandbox.add("allow-scripts");
    frame.src = "/api/game-playtest/frame?candidate=verified";
    document.body.append(frame);
  });

  const candidate = page.frameLocator('iframe[title="candidate"]');
  await expect(candidate.getByRole("button", { name: "开战" })).toBeEnabled();
  expect(
    await page.evaluate(
      () =>
        (document.querySelector('iframe[title="candidate"]') as HTMLIFrameElement).contentDocument,
    ),
  ).toBeNull();
});
