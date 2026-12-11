import { describe, expect, it } from "vitest";
import { projectSection, resolveProjectView } from "./project-workspace-navigation";

describe("project task-oriented navigation", () => {
  it("opens progress by default and for unknown old values", () => {
    expect(resolveProjectView(null, true)).toBe("progress");
    expect(resolveProjectView("missing", true)).toBe("progress");
  });
  it.each([
    ["production", "progress"],
    ["tasks", "progress"],
    ["taskTable", "progress"],
    ["legacyChats", "chats"],
    ["runs", "workflow"],
    ["apps", "files"],
    ["resources", "settings"],
    ["access", "settings"],
  ] as const)("preserves the %s deep link under %s", (legacy, section) => {
    expect(resolveProjectView(legacy, true)).toBe(legacy === "tasks" ? "progress" : legacy);
    expect(projectSection(legacy)).toBe(section);
  });
  it("opens read-only execution history without a project use grant", () => {
    expect(resolveProjectView("workflow", false)).toBe("runs");
    expect(resolveProjectView("workflow", true)).toBe("workflow");
    expect(resolveProjectView("runs", false)).toBe("runs");
  });
});
