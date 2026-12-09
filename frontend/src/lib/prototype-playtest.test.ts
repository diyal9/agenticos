import { createHash, webcrypto } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readProjectBytes } from "@/lib/projects-api";
import { readVerifiedPrototype } from "./prototype-playtest";

vi.mock("@/lib/projects-api", () => ({ readProjectBytes: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("crypto", webcrypto);
});

describe("a stored Workbench candidate", () => {
  it("opens only the HTML whose bytes match the candidate fingerprint", async () => {
    const html = "<!doctype html><title>Game</title>";
    const sha = createHash("sha256").update(html).digest("hex");
    vi.mocked(readProjectBytes).mockResolvedValue(new Blob([html]));
    await expect(readVerifiedPrototype("project", sha)).resolves.toBe(html);
    expect(readProjectBytes).toHaveBeenCalledWith("project", `prototype-${sha}.html`);
  });

  it("refuses changed bytes and does not load an invalid file path", async () => {
    vi.mocked(readProjectBytes).mockResolvedValue(new Blob(["different build"]));
    await expect(readVerifiedPrototype("project", "a".repeat(64))).rejects.toThrow(
      "PROTOTYPE_FINGERPRINT_MISMATCH",
    );
    await expect(readVerifiedPrototype("project", "../other.html")).rejects.toThrow(
      "INVALID_PROTOTYPE_VERSION",
    );
    expect(readProjectBytes).toHaveBeenCalledTimes(1);
  });
});
