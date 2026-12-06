import fs from "node:fs";
import path from "node:path";
import semver from "semver";
import type { DocLink, Draft, Severity } from "./types.js";

const LOCKFILES = ["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock"];
const ADVISORY_URL = "https://registry.npmjs.org/-/npm/v1/security/advisories/bulk";
const CHUNK = 400;
const MAX_FINDINGS = 50;

export interface LockedPackage {
  name: string;
  version: string;
  dev: boolean;
  line: number;
}

export interface Advisory {
  id: number;
  url: string;
  title: string;
  severity: "info" | "low" | "moderate" | "high" | "critical";
  vulnerable_versions: string;
}

export type AdvisoryFetcher = (body: Record<string, string[]>, timeoutMs: number) => Promise<Record<string, Advisory[]>>;

export interface DependencyCheck {
  ran: boolean;
  detail: string;
  drafts: Draft[];
}

export function findLockfile(appRoot: string, repoRoot: string): string | undefined {
  let current = appRoot;
  for (;;) {
    for (const name of LOCKFILES) {
      const file = path.join(current, name);
      if (fs.existsSync(file)) return file;
    }
    if (current === repoRoot) return undefined;
    const parent = path.dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

export function readLockfile(file: string): LockedPackage[] {
  const text = fs.readFileSync(file, "utf8");
  const base = path.basename(file);
  const packages = base === "pnpm-lock.yaml" ? readPnpm(text) : base === "yarn.lock" ? readYarn(text) : readNpm(text);
  const seen = new Set<string>();
  return packages.filter((item) => {
    const key = `${item.name}@${item.version}`;
    if (seen.has(key) || !semver.valid(item.version)) return false;
    seen.add(key);
    return true;
  });
}

function readNpm(text: string): LockedPackage[] {
  const json = JSON.parse(text) as {
    packages?: Record<string, { version?: string; dev?: boolean; devOptional?: boolean; link?: boolean }>;
    dependencies?: Record<string, NpmV1Dependency>;
  };
  const lines = text.split(/\r?\n/);
  const lineOf = (needle: string) => {
    const index = lines.findIndex((line) => line.includes(needle));
    return index >= 0 ? index + 1 : 1;
  };
  if (json.packages) {
    return Object.entries(json.packages)
      .filter(([key, value]) => key.includes("node_modules/") && value.version && !value.link)
      .map(([key, value]) => ({
        name: key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length),
        version: value.version as string,
        dev: Boolean(value.dev || value.devOptional),
        line: lineOf(`"${key}": {`),
      }));
  }
  const out: LockedPackage[] = [];
  const walk = (deps: Record<string, NpmV1Dependency> | undefined) => {
    for (const [name, value] of Object.entries(deps ?? {})) {
      if (value.version) out.push({ name, version: value.version, dev: Boolean(value.dev), line: lineOf(`"${name}": {`) });
      walk(value.dependencies);
    }
  };
  walk(json.dependencies);
  return out;
}

interface NpmV1Dependency {
  version?: string;
  dev?: boolean;
  dependencies?: Record<string, NpmV1Dependency>;
}

function readPnpm(text: string): LockedPackage[] {
  const out: LockedPackage[] = [];
  const lines = text.split(/\r?\n/);
  let inPackages = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\S/.test(line)) {
      inPackages = /^(packages|snapshots):/.test(line);
      continue;
    }
    if (!inPackages) continue;
    const match = line.match(/^ {2}'?\/?((?:@[^/\s']+\/)?[^@/\s'(]+)[@/](\d[^\s:'(]*)/);
    if (match) out.push({ name: match[1], version: match[2], dev: false, line: index + 1 });
  }
  return out;
}

function readYarn(text: string): LockedPackage[] {
  const out: LockedPackage[] = [];
  const lines = text.split(/\r?\n/);
  let pending: { name: string; line: number } | undefined;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^[^\s#]/.test(line) && line.trimEnd().endsWith(":")) {
      const spec = line.split(",")[0].replace(/^"|"?:?$/g, "").replace(/"$/, "");
      const at = spec.lastIndexOf("@");
      pending = at > 0 ? { name: spec.slice(0, at), line: index + 1 } : undefined;
      continue;
    }
    const version = line.match(/^\s+version:?\s+"?([^"\s]+)"?/);
    if (pending && version) {
      out.push({ name: pending.name, version: version[1], dev: false, line: pending.line });
      pending = undefined;
    }
  }
  return out;
}

export async function checkDependencies(options: {
  lockfile: string;
  relativeLockfile: string;
  appRoot: string;
  timeoutMs: number;
  fetcher?: AdvisoryFetcher;
}): Promise<DependencyCheck> {
  let packages: LockedPackage[];
  try {
    packages = readLockfile(options.lockfile);
  } catch {
    return { ran: false, detail: `Could not read ${options.relativeLockfile}.`, drafts: [] };
  }
  if (packages.length === 0) return { ran: false, detail: `No packages found in ${options.relativeLockfile}.`, drafts: [] };

  const manifest = readManifest(path.join(options.appRoot, "package.json"));
  const byName = new Map<string, LockedPackage[]>();
  for (const item of packages) byName.set(item.name, [...(byName.get(item.name) ?? []), item]);

  const fetcher = options.fetcher ?? fetchAdvisories;
  const names = [...byName.keys()];
  const advisories: Record<string, Advisory[]> = {};
  const deadline = Date.now() + options.timeoutMs;
  try {
    for (let index = 0; index < names.length; index += CHUNK) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error("timed out");
      const body = Object.fromEntries(
        names.slice(index, index + CHUNK).map((name) => [name, [...new Set((byName.get(name) ?? []).map((item) => item.version))]]),
      );
      Object.assign(advisories, await fetcher(body, remaining));
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : "request failed";
    return { ran: false, detail: `Could not reach the npm advisory database (${reason}). The source audit still ran.`, drafts: [] };
  }

  const drafts: Draft[] = [];
  let vulnerable = 0;
  for (const [name, list] of Object.entries(advisories)) {
    for (const item of byName.get(name) ?? []) {
      const hits = list.filter((advisory) => satisfies(item.version, advisory.vulnerable_versions));
      if (hits.length === 0) continue;
      vulnerable += 1;
      hits.sort((left, right) => rank(right.severity) - rank(left.severity));
      const direct = manifest.prod.has(name) || manifest.dev.has(name);
      const dev = item.dev || (manifest.dev.has(name) && !manifest.prod.has(name));
      const kind = `${direct ? "direct" : "transitive"}${dev ? " dev" : ""} dependency`;
      const titles = hits.map((advisory) => `${advisory.title} (${advisory.severity}, ${advisory.vulnerable_versions})`).join("; ");
      drafts.push({
        ruleId: "deps.vulnerable-package",
        line: item.line,
        file: options.relativeLockfile,
        severity: toSeverity(hits[0].severity),
        detail: `${name}@${item.version}, ${kind}. ${hits.length} advisor${hits.length === 1 ? "y" : "ies"}: ${titles}`,
        docs: hits.slice(0, 3).map((advisory) => ({ title: advisory.title, url: advisory.url }) satisfies DocLink),
      });
    }
  }
  drafts.sort((left, right) => rank(fromSeverity(right.severity)) - rank(fromSeverity(left.severity)));
  const shown = drafts.slice(0, MAX_FINDINGS);
  const more = drafts.length > shown.length ? ` Showing the ${shown.length} most severe.` : "";
  return {
    ran: true,
    detail: `Checked ${packages.length} packages from ${options.relativeLockfile} against the npm advisory database. ${vulnerable} vulnerable.${more}`,
    drafts: shown,
  };
}

async function fetchAdvisories(body: Record<string, string[]>, timeoutMs: number): Promise<Record<string, Advisory[]>> {
  const response = await fetch(ADVISORY_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(Math.min(timeoutMs, 20_000)),
  });
  if (!response.ok) throw new Error(`registry responded ${response.status}`);
  return (await response.json()) as Record<string, Advisory[]>;
}

function readManifest(file: string): { prod: Set<string>; dev: Set<string> } {
  try {
    const json = JSON.parse(fs.readFileSync(file, "utf8")) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    return { prod: new Set(Object.keys(json.dependencies ?? {})), dev: new Set(Object.keys(json.devDependencies ?? {})) };
  } catch {
    return { prod: new Set(), dev: new Set() };
  }
}

function satisfies(version: string, range: string): boolean {
  try {
    return semver.satisfies(version, range, { includePrerelease: true });
  } catch {
    return false;
  }
}

function rank(severity: Advisory["severity"]): number {
  return { info: 0, low: 1, moderate: 2, high: 3, critical: 4 }[severity] ?? 0;
}

function toSeverity(severity: Advisory["severity"]): Severity {
  if (severity === "critical" || severity === "high") return "high";
  if (severity === "moderate") return "medium";
  return "low";
}

function fromSeverity(severity: Severity | undefined): Advisory["severity"] {
  return severity === "high" ? "high" : severity === "medium" ? "moderate" : "low";
}
