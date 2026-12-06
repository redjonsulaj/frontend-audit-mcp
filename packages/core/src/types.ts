import type { AdvisoryFetcher } from "./deps.js";

export type Severity = "high" | "medium" | "low";
export type Safety = "auto" | "assist";
export type Category = "performance" | "security" | "lighthouse";
export type Focus = "performance" | "security" | "all";
export type FixMode = "off" | "dry-run" | "safe";
export type ChromeMode = "off" | "auto";
export type LighthouseMode = "off" | "tab" | "url";
export type AuditMode = "full" | "quick" | "live";

export interface DocLink {
  title: string;
  url: string;
}

export interface PlaybookEntry {
  id: string;
  stacks: string[];
  category: Category;
  severity: Severity;
  safety: Safety;
  title: string;
  why: string;
  fix: string;
  docs: DocLink[];
  plan: string[];
  /** Package name whose version gates this entry, for example `@angular/core`. */
  versionOf?: string;
  since?: [number, number, number];
  /** Exclusive upper bound. */
  until?: [number, number, number];
  /** When the package version cannot be read. Legacy entries should say `no`. */
  onUnknown?: "yes" | "no";
  /** Shown in the watch-next briefing when this run did not fire the rule. */
  headline?: boolean;
  /** Briefing only. There is no source detector. */
  advisory?: boolean;
}

export interface Finding {
  ruleId: string;
  appId: string;
  file: string;
  line: number;
  severity: Severity;
  safety: Safety;
  category: Category;
  title: string;
  why: string;
  fix: string;
  docs: DocLink[];
  plan: string[];
  secretKind?: string;
  detail?: string;
}

export interface AppliedFix {
  ruleId: string;
  appId: string;
  file: string;
  line: number;
  title: string;
}

export interface WatchItem {
  id: string;
  title: string;
  why: string;
  docs: DocLink[];
}

export interface AppReport {
  id: string;
  name: string;
  root: string;
  label: string;
  stacks: string[];
  versions: Record<string, string>;
  skipped: boolean;
  truncated: boolean;
  findings: Finding[];
  applied: AppliedFix[];
  pendingFixes: AppliedFix[];
  /** Detectors that ran on this app and found nothing. */
  clean: WatchItem[];
  /** Playbook items the scanner cannot detect from source. */
  watchNext: WatchItem[];
}

export interface ChromeInfo {
  attached: boolean;
  detail: string;
  pageUrl?: string;
}

export interface LighthouseInfo {
  ran: boolean;
  detail: string;
}

export interface DependencyInfo {
  ran: boolean;
  detail: string;
}

export interface AuditResult {
  mode: AuditMode;
  repoRoot: string;
  apps: AppReport[];
  chrome: ChromeInfo;
  lighthouse: LighthouseInfo;
  dependencies: DependencyInfo;
  budgetMs: number;
  budgetExceeded: boolean;
  reportDir: string;
  summary: string;
}

export interface AuditOptions {
  dir: string;
  mode?: AuditMode;
  focus?: Focus;
  budgetMs?: number;
  fix?: FixMode;
  chrome?: ChromeMode;
  lighthouse?: LighthouseMode;
  lighthouseUrl?: string;
  lighthouseCategories?: string[];
  chromePort?: number;
  /** Check lockfile packages against the npm advisory database. Defaults to on in full mode only. */
  deps?: boolean;
  /** Replaces the network call in tests. */
  advisoryFetcher?: AdvisoryFetcher;
}

export interface RuleContext {
  /** Reads the file next to this one with another extension, such as a component's .ts next to its .html. */
  sibling: (extension: string) => string | undefined;
}

export interface FileRule {
  id: string;
  run: (source: string, file: string, stacks: readonly string[], context: RuleContext) => Draft[];
}

export interface Draft {
  ruleId: string;
  line: number;
  file?: string;
  /** Overrides the playbook severity, for findings rated by an outside source such as an advisory. */
  severity?: Severity;
  /** Shown before the playbook docs. */
  docs?: DocLink[];
  detail?: string;
  secretKind?: string;
  secretValue?: string;
}
