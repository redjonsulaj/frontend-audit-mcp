import fs from "node:fs";
import path from "node:path";
import { inspectChrome, activePageUrl, type UrlHit } from "./chrome.js";
import { checkDependencies, findLockfile } from "./deps.js";
import { describeApp, resolveAuditScope, type DiscoveredApp } from "./discover.js";
import { applySafeFixes, ensureAuditGitignore } from "./fix.js";
import { isIgnored, loadIgnore } from "./ignore.js";
import { DEFAULT_BUDGET_MS, DEFAULT_CHROME_PORT, QUICK_BUDGET_MS, QUICK_MAX_FILES } from "./limits.js";
import { runLighthouse } from "./lighthouse.js";
import { playbook } from "./playbook.js";
import { writeAuditReports } from "./report.js";
import { extractUrls, fileRules } from "./rules.js";
import type { AdvisoryFetcher } from "./deps.js";
import type {
  AppliedFix,
  AppReport,
  AuditOptions,
  AuditResult,
  Category,
  DependencyInfo,
  Draft,
  Finding,
  Focus,
  RuleContext,
  WatchItem,
} from "./types.js";
import { entryMatches, selectEntry } from "./version.js";
import { listSourceFiles, toPosix } from "./walk.js";

const MAX_FILES = 4_000;
const MAX_BYTES = 500_000;

export async function runAudit(options: AuditOptions): Promise<AuditResult> {
  const input = path.resolve(options.dir);
  if (!fs.existsSync(input)) throw new Error(`Path does not exist: ${input}`);
  const scope = resolveAuditScope(input);
  const repoRoot = scope.root;
  const mode = options.mode ?? "full";
  const focus = options.focus ?? (mode === "live" ? "performance" : "all");
  const budgetMs = options.budgetMs ?? (mode === "quick" ? QUICK_BUDGET_MS : DEFAULT_BUDGET_MS);
  const maxFiles = mode === "quick" ? QUICK_MAX_FILES : MAX_FILES;
  const collectStatic = mode !== "live";
  const started = Date.now();
  const expired = () => budgetMs === 0 || Date.now() >= started + budgetMs;
  const ignore = loadIgnore(repoRoot);
  const secrets = new Set<string>();
  const urls: UrlHit[] = [];
  let budgetExceeded = false;
  const apps = scope.apps;
  const reports: AppReport[] = [];

  for (const app of apps) {
    if (expired()) {
      budgetExceeded = true;
      reports.push(emptyApp(app));
      continue;
    }
    const scope = scopeFor(app, input);
    const walked = listSourceFiles(app.root, scope, maxFiles);
    const findings: Finding[] = [];
    for (const file of walked.files) {
      if (expired()) {
        budgetExceeded = true;
        break;
      }
      let source = "";
      try {
        const stat = fs.statSync(file);
        if (stat.size > MAX_BYTES) continue;
        source = fs.readFileSync(file, "utf8");
      } catch {
        continue;
      }
      const relative = toPosix(path.relative(repoRoot, file));
      if (collectStatic) findings.push(...scanSource(source, relative, app, focus, ignore, secrets, file));
      if (urls.length < 2_000) urls.push(...extractUrls(source, relative));
    }
    const report = finishApp(app, findings, walked.truncated || budgetExceeded && walked.files.length > 0 && expired(), focus, collectStatic);
    reports.push(report);
  }

  const fixMode = mode === "live" ? "off" : options.fix ?? "off";
  if (fixMode === "dry-run") {
    for (const report of reports) report.pendingFixes = report.findings.filter((finding) => finding.safety === "auto").map(toApplied);
  } else if (fixMode === "safe") {
    for (const report of reports) applyAppFixes(report, repoRoot, focus, ignore, secrets);
  }

  for (const report of reports) {
    report.findings = sortFindings(report.findings.filter((finding) => !isIgnored(ignore, finding.ruleId, finding.file)));
    report.clean = cleanChecks(report, focus, collectStatic);
  }

  const dependencies = await auditDependencies(reports, repoRoot, {
    enabled: options.deps ?? mode === "full",
    mode,
    focus,
    remainingMs: () => budgetMs - (Date.now() - started),
    secrets,
    ...(options.advisoryFetcher ? { fetcher: options.advisoryFetcher } : {}),
  });

  let chrome = { attached: false, detail: mode === "quick" ? "Chrome is not used in quick mode." : "Chrome was not checked." };
  const chromeMode = mode === "quick" ? "off" : options.chrome ?? "auto";
  if (chromeMode === "auto" && focus !== "security") {
    const inspected = await inspectChrome(options.chromePort ?? DEFAULT_CHROME_PORT, budgetMs - (Date.now() - started), urls);
    chrome = inspected.info;
    const host = reports[0];
    if (host && inspected.drafts.length > 0) {
      host.findings.push(...draftsToFindings(inspected.drafts, host, focus, secrets));
      host.findings = sortFindings(host.findings);
    }
  }

  let lighthouse = { ran: false, detail: mode === "quick" ? "Lighthouse is not used in quick mode." : "Lighthouse was not requested." };
  const lighthouseMode = mode === "quick" ? "off" : options.lighthouse ?? (mode === "live" ? (options.lighthouseUrl ? "url" : "tab") : "off");
  if (lighthouseMode !== "off" && focus !== "security") {
    const port = options.chromePort ?? DEFAULT_CHROME_PORT;
    const url = lighthouseMode === "url" ? options.lighthouseUrl : await activePageUrl(port);
    if (!url) {
      lighthouse = { ran: false, detail: "Lighthouse was skipped because no Chrome tab was available." };
    } else {
      const run = await runLighthouse(url, port, options.lighthouseCategories ?? ["performance", "best-practices"], budgetMs - (Date.now() - started));
      lighthouse = run.info;
      const host = reports[0];
      if (host && run.drafts.length > 0) {
        host.findings.push(...draftsToFindings(run.drafts, host, focus, secrets));
        host.findings = sortFindings(host.findings);
      }
    }
  }

  if (ensureAuditGitignore(repoRoot)) {
    const host = reports[0];
    host?.applied.push({
      ruleId: "project.gitignore",
      appId: host.id,
      file: ".gitignore",
      line: 1,
      title: "Keep .frontend-audit out of git",
    });
  }

  const result: AuditResult = {
    mode,
    repoRoot,
    apps: reports,
    chrome,
    lighthouse,
    dependencies,
    budgetMs,
    budgetExceeded,
    reportDir: path.join(repoRoot, ".frontend-audit"),
    summary: "",
  };
  return writeAuditReports(result, [...secrets]);
}

async function auditDependencies(
  reports: AppReport[],
  repoRoot: string,
  options: {
    enabled: boolean;
    mode: string;
    focus: Focus;
    remainingMs: () => number;
    secrets: Set<string>;
    fetcher?: AdvisoryFetcher;
  },
): Promise<DependencyInfo> {
  if (!options.enabled) {
    return { ran: false, detail: options.mode === "full" ? "Dependency check was turned off." : `Dependency check is not used in ${options.mode} mode. Add --deps to run it.` };
  }
  if (options.focus === "performance") return { ran: false, detail: "Dependency check is skipped when focus is performance." };
  const details: string[] = [];
  const checked = new Set<string>();
  let ran = false;
  for (const report of reports) {
    if (report.skipped) continue;
    const lockfile = findLockfile(report.root, repoRoot);
    if (!lockfile || checked.has(lockfile)) continue;
    checked.add(lockfile);
    const remaining = options.remainingMs();
    if (remaining < 2_000) {
      details.push("Dependency check was skipped because the time budget was almost gone.");
      break;
    }
    const result = await checkDependencies({
      lockfile,
      relativeLockfile: toPosix(path.relative(repoRoot, lockfile)) || path.basename(lockfile),
      appRoot: report.root,
      timeoutMs: Math.min(remaining, 30_000),
      ...(options.fetcher ? { fetcher: options.fetcher } : {}),
    });
    ran ||= result.ran;
    details.push(result.detail);
    if (result.drafts.length > 0) {
      report.findings = sortFindings([...report.findings, ...draftsToFindings(result.drafts, report, "security", options.secrets)]);
    }
  }
  if (checked.size === 0) return { ran: false, detail: "No lockfile found, so dependencies were not checked." };
  return { ran, detail: details.join(" ") };
}

function applyAppFixes(report: AppReport, repoRoot: string, focus: Focus, ignore: ReturnType<typeof loadIgnore>, secrets: Set<string>): void {
  const groups = new Map<string, Finding[]>();
  for (const finding of report.findings) {
    if (finding.safety !== "auto") continue;
    const group = groups.get(finding.file) ?? [];
    group.push(finding);
    groups.set(finding.file, group);
  }
  for (const [relative, oldFindings] of groups) {
    const absolute = path.join(repoRoot, relative);
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) continue;
    const updated = applySafeFixes(fs.readFileSync(absolute, "utf8"));
    if (!updated.changed) continue;
    fs.writeFileSync(absolute, updated.text);
    const app = {
      id: report.id,
      name: report.name,
      root: "",
      stacks: report.stacks,
      versions: report.versions,
      parsedVersions: {},
    } satisfies DiscoveredApp;
    const parsed = report.versions;
    app.parsedVersions = Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, parseLoose(value)]));
    const rescanned = scanSource(updated.text, relative, app, focus, ignore, secrets, absolute);
    report.findings = report.findings.filter((finding) => finding.file !== relative).concat(rescanned);
    const remaining = new Set(rescanned.filter((finding) => finding.safety === "auto").map((finding) => finding.ruleId));
    for (const finding of oldFindings) {
      if (!remaining.has(finding.ruleId)) report.applied.push(toApplied(finding));
    }
  }
}

function parseLoose(value: string): [number, number, number] | undefined {
  const match = value.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

function scanSource(
  source: string,
  relative: string,
  app: DiscoveredApp,
  focus: Focus,
  ignore: ReturnType<typeof loadIgnore>,
  secrets: Set<string>,
  absolute: string,
): Finding[] {
  const findings: Finding[] = [];
  const context: RuleContext = {
    sibling: (extension) => {
      const file = absolute.slice(0, absolute.length - path.extname(absolute).length) + extension;
      try {
        return fs.statSync(file).size <= MAX_BYTES ? fs.readFileSync(file, "utf8") : undefined;
      } catch {
        return undefined;
      }
    },
  };
  for (const rule of fileRules) {
    const entry = selectEntry(playbook, rule.id, app.stacks, app.parsedVersions);
    if (!entry || entry.advisory || !allows(focus, entry.category)) continue;
    for (const draft of rule.run(source, relative, app.stacks, context)) {
      const chosen = selectEntry(playbook, draft.ruleId, app.stacks, app.parsedVersions);
      if (!chosen || !allows(focus, chosen.category) || isIgnored(ignore, draft.ruleId, relative)) continue;
      if (draft.secretValue) secrets.add(draft.secretValue);
      findings.push(toFinding(draft, chosen, app.id, draft.file ?? relative));
    }
  }
  return findings;
}

function draftsToFindings(drafts: Draft[], app: AppReport, focus: Focus, secrets: Set<string>): Finding[] {
  const versions = Object.fromEntries(Object.entries(app.versions).map(([key, value]) => [key, parseLoose(value)]));
  const findings: Finding[] = [];
  for (const draft of drafts) {
    const entry = selectEntry(playbook, draft.ruleId, app.stacks.length > 0 ? app.stacks : ["shared"], versions);
    if (!entry || !allows(focus, entry.category)) continue;
    if (draft.secretValue) secrets.add(draft.secretValue);
    findings.push(toFinding(draft, entry, app.id, draft.file ?? "(open tab)"));
  }
  return findings;
}

function toFinding(draft: Draft, entry: NonNullable<ReturnType<typeof selectEntry>>, appId: string, file: string): Finding {
  return {
    ruleId: draft.ruleId,
    appId,
    file,
    line: draft.line,
    severity: draft.severity ?? entry.severity,
    safety: entry.safety,
    category: entry.category,
    title: entry.title,
    why: entry.why,
    fix: entry.fix,
    docs: [...(draft.docs ?? []), ...entry.docs],
    plan: entry.plan,
    ...(draft.secretKind ? { secretKind: draft.secretKind } : {}),
    ...(draft.detail ? { detail: draft.detail } : {}),
  };
}

function toApplied(finding: Finding): AppliedFix {
  return { ruleId: finding.ruleId, appId: finding.appId, file: finding.file, line: finding.line, title: finding.title };
}

function finishApp(app: DiscoveredApp, findings: Finding[], truncated: boolean, focus: Focus = "all", collectStatic = true): AppReport {
  const report: AppReport = {
    id: app.id,
    name: app.name,
    root: app.root,
    label: `${app.id} — ${describeApp(app)}. Chapters: ${app.stacks.length > 0 ? app.stacks.join(", ") : "shared security"}.`,
    stacks: app.stacks,
    versions: app.versions,
    skipped: false,
    truncated,
    findings: sortFindings(findings),
    applied: [],
    pendingFixes: [],
    clean: [],
    watchNext: [],
  };
  report.clean = cleanChecks(report, focus, collectStatic);
  report.watchNext = watchNext(report, focus);
  return report;
}

function emptyApp(app: DiscoveredApp): AppReport {
  const report = finishApp(app, [], false, "all", false);
  report.skipped = true;
  return report;
}

function cleanChecks(app: AppReport, focus: Focus, collectStatic: boolean): WatchItem[] {
  if (!collectStatic || app.skipped) return [];
  const found = new Set(app.findings.map((finding) => finding.ruleId));
  const versions = Object.fromEntries(Object.entries(app.versions).map(([key, value]) => [key, parseLoose(value)]));
  const detectors = new Set(fileRules.map((rule) => rule.id));
  const items: WatchItem[] = [];
  for (const id of detectors) {
    if (found.has(id)) continue;
    const entry = selectEntry(playbook, id, app.stacks, versions);
    if (!entry || entry.advisory || !allows(focus, entry.category)) continue;
    items.push({ id: entry.id, title: entry.title, why: entry.why, docs: entry.docs });
  }
  return items;
}

function watchNext(app: AppReport, focus: Focus): WatchItem[] {
  const versions = Object.fromEntries(Object.entries(app.versions).map(([key, value]) => [key, parseLoose(value)]));
  const items: WatchItem[] = [];
  const seen = new Set<string>();
  for (const entry of playbook) {
    if (!entry.advisory || seen.has(entry.id) || !allows(focus, entry.category)) continue;
    if (!entryMatches(entry, app.stacks, versions)) continue;
    seen.add(entry.id);
    items.push({ id: entry.id, title: entry.title, why: entry.why, docs: entry.docs });
  }
  return items;
}

function sortFindings(findings: Finding[]): Finding[] {
  const rank = { high: 0, medium: 1, low: 2 };
  return [...findings].sort((left, right) => rank[left.severity] - rank[right.severity] || left.file.localeCompare(right.file) || left.line - right.line);
}

function allows(focus: Focus, category: Category): boolean {
  if (focus === "all") return true;
  if (focus === "performance") return category === "performance" || category === "lighthouse";
  return category === "security";
}

function scopeFor(app: DiscoveredApp, input: string): string {
  const target = path.resolve(input);
  if (!fs.existsSync(target)) return app.root;
  if (target === app.root || app.root.startsWith(target + path.sep)) return app.root;
  if (target.startsWith(app.root + path.sep) || target === app.root) return target;
  return app.root;
}
