import fs from "node:fs";
import path from "node:path";
import { parseVersion, type Semver } from "./version.js";

const FRAMEWORKS: Record<string, string> = {
  react: "react",
  "react-native": "react-native",
  next: "next",
  "@angular/core": "angular",
  vue: "vue",
  nuxt: "nuxt",
  svelte: "svelte",
};

const LIBRARIES: Record<string, string> = {
  rxjs: "rxjs",
  "@ngrx/store": "ngrx",
  "@reduxjs/toolkit": "redux",
  "@tanstack/react-query": "tanstack-query",
  "@tanstack/vue-query": "tanstack-query",
  "@tanstack/angular-query-experimental": "tanstack-query",
  lodash: "lodash",
  moment: "moment",
};

const CHILD_DIRS = ["apps", "packages", "projects", "libs"];

export interface DiscoveredApp {
  id: string;
  name: string;
  root: string;
  stacks: string[];
  versions: Record<string, string>;
  parsedVersions: Record<string, Semver | undefined>;
}

interface PackageInfo {
  name?: string;
  deps: Record<string, string>;
}

export function resolveRepoRoot(input: string): string {
  const start = fs.existsSync(input) && fs.statSync(input).isDirectory() ? path.resolve(input) : path.dirname(path.resolve(input));
  let current = start;
  for (;;) {
    if (
      fs.existsSync(path.join(current, ".git")) ||
      fs.existsSync(path.join(current, "pnpm-workspace.yaml")) ||
      fs.existsSync(path.join(current, "nx.json"))
    ) {
      return current;
    }
    const packageFile = path.join(current, "package.json");
    if (fs.existsSync(packageFile)) {
      const info = readPackage(packageFile);
      if (info && Array.isArray(readWorkspaces(packageFile))) return current;
    }
    const parent = path.dirname(current);
    if (parent === current) return start;
    current = parent;
  }
}

export function discoverApps(repoRoot: string): DiscoveredApp[] {
  const packageFiles = new Set<string>();
  const rootPackage = path.join(repoRoot, "package.json");
  if (fs.existsSync(rootPackage)) packageFiles.add(rootPackage);

  for (const folder of CHILD_DIRS) {
    collectPackages(path.join(repoRoot, folder), packageFiles, 2);
  }

  const workspaceGlobs = [
    ...readWorkspaceGlobs(repoRoot),
    ...readPnpmGlobs(path.join(repoRoot, "pnpm-workspace.yaml")),
  ];
  for (const glob of workspaceGlobs) expandGlob(repoRoot, glob, packageFiles);

  for (const projectRoot of readAngularProjects(path.join(repoRoot, "angular.json"))) {
    const candidate = path.join(repoRoot, projectRoot, "package.json");
    if (fs.existsSync(candidate)) packageFiles.add(candidate);
  }

  let apps = [...packageFiles]
    .map((file) => toApp(repoRoot, file))
    .filter((app): app is DiscoveredApp => app !== undefined && app.stacks.length > 0);

  apps = apps.filter((app) => !apps.some((other) => other.root !== app.root && other.root.startsWith(app.root + path.sep)));
  apps.sort((left, right) => left.id.localeCompare(right.id));

  if (apps.length === 0) {
    return [
      {
        id: ".",
        name: path.basename(repoRoot),
        root: repoRoot,
        stacks: [],
        versions: {},
        parsedVersions: {},
      },
    ];
  }
  return apps;
}

const FRAMEWORK_LABELS: [string, string, string][] = [
  ["angular", "@angular/core", "Angular"],
  ["react-native", "react-native", "React Native"],
  ["next", "next", "Next.js"],
  ["nuxt", "nuxt", "Nuxt"],
  ["vue", "vue", "Vue"],
  ["svelte", "svelte", "Svelte"],
  ["react", "react", "React"],
];

const LIBRARY_LABELS: [string, string, string][] = [
  ["rxjs", "rxjs", "RxJS"],
  ["ngrx", "@ngrx/store", "NgRx"],
  ["redux", "@reduxjs/toolkit", "Redux Toolkit"],
  ["tanstack-query", "@tanstack/react-query", "TanStack Query"],
  ["lodash", "lodash", "lodash"],
  ["moment", "moment", "Moment"],
];

export function describeApp(app: DiscoveredApp): string {
  const parts: string[] = [];
  for (const [stack, pkg, label] of FRAMEWORK_LABELS) {
    if (app.stacks.includes(stack)) parts.push(`${label} ${app.versions[pkg] ?? "unknown"}`);
  }
  for (const [stack, pkg, label] of LIBRARY_LABELS) {
    if (!app.stacks.includes(stack)) continue;
    const version = app.versions[pkg] ?? app.versions["@tanstack/vue-query"] ?? app.versions["@tanstack/angular-query-experimental"];
    parts.push(`${label} ${version ?? "unknown"}`);
  }
  return parts.length > 0 ? parts.join(", ") : "stack not recognized";
}

/**
 * Chooses the folder reports are written to and the apps to scan. An app nested in a larger
 * repo that does not list it as a workspace is audited on its own, rooted at its package.json.
 */
export function resolveAuditScope(input: string): { root: string; apps: DiscoveredApp[] } {
  const repoRoot = resolveRepoRoot(input);
  const discovered = discoverApps(repoRoot);
  const nearest = nearestFrameworkPackage(input, repoRoot);
  if (nearest && !discovered.some((app) => app.root === path.dirname(nearest))) {
    const standalone = toApp(path.dirname(nearest), nearest);
    if (standalone) return { root: standalone.root, apps: [standalone] };
  }
  return { root: repoRoot, apps: filterApps(discovered, repoRoot, input) };
}

function nearestFrameworkPackage(input: string, repoRoot: string): string | undefined {
  const resolved = path.resolve(input);
  let current = fs.existsSync(resolved) && fs.statSync(resolved).isFile() ? path.dirname(resolved) : resolved;
  for (;;) {
    const file = path.join(current, "package.json");
    if (fs.existsSync(file)) {
      const info = readPackage(file);
      if (info && Object.keys(info.deps).some((name) => FRAMEWORKS[name])) return file;
    }
    if (current === repoRoot) return undefined;
    const parent = path.dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

export function filterApps(apps: DiscoveredApp[], repoRoot: string, input: string): DiscoveredApp[] {
  const target = path.resolve(input);
  const exists = fs.existsSync(target);
  const isFile = exists && fs.statSync(target).isFile();
  const scope = isFile ? path.dirname(target) : target;
  if (path.resolve(scope) === path.resolve(repoRoot)) return apps;
  const scoped = apps.filter((app) => scope === app.root || scope.startsWith(app.root + path.sep) || app.root.startsWith(scope + path.sep));
  return scoped.length > 0 ? scoped : apps;
}

function toApp(repoRoot: string, packageFile: string): DiscoveredApp | undefined {
  const info = readPackage(packageFile);
  if (!info) return undefined;
  const root = path.dirname(packageFile);
  const versions: Record<string, string> = {};
  const parsedVersions: Record<string, Semver | undefined> = {};
  const stacks = new Set<string>();
  for (const [name, range] of Object.entries(info.deps)) {
    const stack = FRAMEWORKS[name] ?? LIBRARIES[name];
    if (!stack) continue;
    stacks.add(stack);
    const resolved = resolveVersion(root, name, range);
    versions[name] = resolved.raw;
    parsedVersions[name] = resolved.parsed;
  }
  if (stacks.has("next")) stacks.add("react");
  if (stacks.has("nuxt")) stacks.add("vue");
  if (stacks.has("react-native")) stacks.add("react");
  const id = path.relative(repoRoot, root).replaceAll("\\", "/") || ".";
  return {
    id,
    name: info.name || path.basename(root),
    root,
    stacks: [...stacks],
    versions,
    parsedVersions,
  };
}

function resolveVersion(appRoot: string, name: string, range: string): { raw: string; parsed: Semver | undefined } {
  const parsed = parseVersion(range);
  if (parsed) return { raw: trimRange(range), parsed };
  let current = appRoot;
  for (;;) {
    const installed = path.join(current, "node_modules", name, "package.json");
    if (fs.existsSync(installed)) {
      const info = readPackage(installed);
      const version = info?.deps.version ?? readVersionField(installed);
      const installedParsed = parseVersion(version);
      if (installedParsed && version) return { raw: version, parsed: installedParsed };
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return { raw: "unknown", parsed: undefined };
}

function trimRange(range: string): string {
  const match = range.match(/(\d+\.\d+(?:\.\d+)?)/);
  return match ? match[1] : range;
}

function readVersionField(file: string): string | undefined {
  try {
    const json = JSON.parse(fs.readFileSync(file, "utf8")) as { version?: string };
    return json.version;
  } catch {
    return undefined;
  }
}

function readPackage(file: string): (PackageInfo & { deps: Record<string, string> }) | undefined {
  try {
    const json = JSON.parse(fs.readFileSync(file, "utf8")) as {
      name?: string;
      version?: string;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    return {
      name: json.name,
      deps: { ...(json.dependencies ?? {}), ...(json.devDependencies ?? {}), ...(json.version ? { version: json.version } : {}) },
    };
  } catch {
    return undefined;
  }
}

function readWorkspaces(file: string): string[] | undefined {
  try {
    const json = JSON.parse(fs.readFileSync(file, "utf8")) as { workspaces?: string[] | { packages?: string[] } };
    if (!json.workspaces) return undefined;
    if (Array.isArray(json.workspaces)) return json.workspaces;
    return json.workspaces.packages;
  } catch {
    return undefined;
  }
}

function readWorkspaceGlobs(repoRoot: string): string[] {
  const file = path.join(repoRoot, "package.json");
  return fs.existsSync(file) ? readWorkspaces(file) ?? [] : [];
}

function readPnpmGlobs(file: string): string[] {
  if (!fs.existsSync(file)) return [];
  const globs: string[] = [];
  let inPackages = false;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (/^packages\s*:/.test(line)) {
      inPackages = true;
      continue;
    }
    if (!inPackages) continue;
    const match = line.match(/^\s*-\s*["']?([^"'#]+?)["']?\s*$/);
    if (match) globs.push(match[1].trim());
    else if (line.trim() && !line.trim().startsWith("#")) inPackages = false;
  }
  return globs;
}

function readAngularProjects(file: string): string[] {
  if (!fs.existsSync(file)) return [];
  try {
    const json = JSON.parse(fs.readFileSync(file, "utf8")) as { projects?: Record<string, { root?: string }> };
    return Object.values(json.projects ?? {})
      .map((project) => project.root ?? "")
      .filter((root) => root !== "");
  } catch {
    return [];
  }
}

function expandGlob(repoRoot: string, glob: string, into: Set<string>): void {
  const normalized = glob.replaceAll("\\", "/").replace(/\/package\.json$/, "");
  const parts = normalized.split("/");
  walkGlob(repoRoot, parts, into);
}

function walkGlob(directory: string, parts: string[], into: Set<string>): void {
  if (!fs.existsSync(directory)) return;
  if (parts.length === 0) {
    const file = path.join(directory, "package.json");
    if (fs.existsSync(file)) into.add(file);
    return;
  }
  const [head, ...rest] = parts;
  if (head === "**" || head === "*") {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === "node_modules") continue;
      walkGlob(path.join(directory, entry.name), rest, into);
      if (head === "**") walkGlob(path.join(directory, entry.name), parts, into);
    }
    return;
  }
  walkGlob(path.join(directory, head), rest, into);
}

function collectPackages(directory: string, into: Set<string>, depth: number): void {
  if (depth < 0 || !fs.existsSync(directory)) return;
  const own = path.join(directory, "package.json");
  if (fs.existsSync(own)) into.add(own);
  if (depth === 0) return;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    collectPackages(path.join(directory, entry.name), into, depth - 1);
  }
}
