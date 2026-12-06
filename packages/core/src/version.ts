import type { PlaybookEntry } from "./types.js";

export type Semver = [number, number, number];

export function parseVersion(raw: string | undefined): Semver | undefined {
  if (!raw) return undefined;
  const match = raw.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

export function compareSemver(left: Semver, right: Semver): number {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

export function formatSemver(version: Semver | undefined): string {
  if (!version) return "unknown";
  return `${version[0]}.${version[1]}.${version[2]}`;
}

export function entryMatches(
  entry: PlaybookEntry,
  stacks: string[],
  versions: Record<string, Semver | undefined>,
): boolean {
  if (!entry.stacks.includes("shared") && !entry.stacks.some((stack) => stacks.includes(stack))) {
    return false;
  }
  if (!entry.versionOf && !entry.since && !entry.until) return true;
  const version = entry.versionOf ? versions[entry.versionOf] : undefined;
  if (!version) return entry.onUnknown !== "no" && entry.until === undefined;
  if (entry.since && compareSemver(version, entry.since) < 0) return false;
  if (entry.until && compareSemver(version, entry.until) >= 0) return false;
  return true;
}

export function selectEntry(
  entries: PlaybookEntry[],
  ruleId: string,
  stacks: string[],
  versions: Record<string, Semver | undefined>,
): PlaybookEntry | undefined {
  const matches = entries.filter((entry) => entry.id === ruleId && entryMatches(entry, stacks, versions));
  if (matches.length === 0) return undefined;
  return matches.sort((left, right) => stackMatch(right) - stackMatch(left) || specificity(right) - specificity(left))[0];
}

function stackMatch(entry: PlaybookEntry): number {
  return entry.stacks.includes("shared") ? 0 : 1;
}

function specificity(entry: PlaybookEntry): number {
  if (!entry.since) return 0;
  return entry.since[0] * 10_000 + entry.since[1] * 100 + entry.since[2];
}
