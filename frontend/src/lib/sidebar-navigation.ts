import type { NavGroup } from "@/lib/nav-sections";

/** Configuration destinations share one More panel; their canonical route groups stay intact. */
export function isMoreNavigationGroup(group: NavGroup): boolean {
  return ["build", "knowledge", "monitoring", "connections"].includes(group.labelKey ?? "");
}
