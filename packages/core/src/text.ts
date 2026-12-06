import type { Focus } from "./types.js";

export function parseAuditText(text: string): { focus: Focus; relativeDir?: string; lighthouse: boolean } {
  const lower = text.toLowerCase();
  const performance = lower.includes("performance");
  const security = lower.includes("security");
  let focus: Focus = "all";
  if (performance && !security) focus = "performance";
  if (security && !performance) focus = "security";
  const match = text.match(/(?:^|[\s"'`])((?:\.\.\/|\.\/|apps\/|packages\/|projects\/|libs\/|src\/)[^\s"'`]*)/);
  return {
    focus,
    ...(match?.[1] ? { relativeDir: match[1] } : {}),
    lighthouse: lower.includes("lighthouse"),
  };
}
