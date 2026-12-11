/** Preserve deep links while keeping four task-oriented project sections. */
export const PROJECT_VIEWS = [
  "progress",
  "production",
  "tasks",
  "taskTable",
  "legacyChats",
  "chats",
  "workflow",
  "runs",
  "files",
  "apps",
  "settings",
  "resources",
  "access",
] as const;
export type ProjectView = (typeof PROJECT_VIEWS)[number];

export function resolveProjectView(value: string | null, canUse: boolean): ProjectView {
  const selected = PROJECT_VIEWS.find((entry) => entry === value) ?? "progress";
  if (selected === "tasks") return "progress";
  return selected === "workflow" && !canUse ? "runs" : selected;
}

export function projectSection(view: ProjectView) {
  if (view === "production" || view === "tasks" || view === "taskTable") return "progress";
  if (view === "legacyChats") return "chats";
  if (view === "runs") return "workflow";
  if (view === "apps") return "files";
  if (view === "access" || view === "resources") return "settings";
  return view;
}
