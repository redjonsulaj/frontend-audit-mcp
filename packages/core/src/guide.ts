import fs from "node:fs";
import { describeApp, discoverApps, filterApps, resolveRepoRoot } from "./discover.js";
import { playbook } from "./playbook.js";
import type { PlaybookEntry } from "./types.js";
import { entryMatches } from "./version.js";

export function renderGuide(dir?: string): string {
  if (dir && fs.existsSync(dir)) {
    const root = resolveRepoRoot(dir);
    const apps = filterApps(discoverApps(root), root, dir);
    if (apps.every((app) => app.stacks.length === 0)) {
      return ["# Frontend audit guide", "", "No framework was detected in this folder. Showing every chapter.", "", renderGuide(), ""].join("\n");
    }
    const lines = ["# Frontend audit guide", ""];
    for (const app of apps) {
      lines.push(`## ${app.id} — ${describeApp(app)}`, "", `Chapters: ${app.stacks.length > 0 ? app.stacks.join(", ") : "shared security"}`, "");
      lines.push(...entriesFor(app.stacks, app.parsedVersions));
    }
    return lines.join("\n");
  }
  const lines = ["# Frontend audit guide", "", "No project was detected. These are the shipped chapters.", ""];
  const seen = new Set<string>();
  for (const entry of playbook) {
    if (seen.has(entry.id + entry.title)) continue;
    seen.add(entry.id + entry.title);
    lines.push(formatEntry(entry), "");
  }
  return lines.join("\n");
}

function entriesFor(stacks: string[], versions: Record<string, [number, number, number] | undefined>): string[] {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const entry of playbook) {
    if (seen.has(entry.id) || !entryMatches(entry, stacks, versions)) continue;
    seen.add(entry.id);
    lines.push(formatEntry(entry), "");
  }
  return lines;
}

function formatEntry(entry: PlaybookEntry): string {
  return [
    `### ${entry.title}`,
    "",
    `\`${entry.id}\` · ${entry.severity} · ${entry.safety}`,
    "",
    entry.why,
    "",
    `Fix: ${entry.fix}`,
    "",
    "Plan:",
    ...entry.plan.map((step, index) => `${index + 1}. ${step}`),
    "",
    ...entry.docs.map((doc) => `- ${doc.title}: ${doc.url}`),
  ].join("\n");
}
