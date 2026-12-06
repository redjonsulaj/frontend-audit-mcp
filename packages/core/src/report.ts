import fs from "node:fs";
import path from "node:path";
import { renderHtml } from "./html.js";
import { BLIND_SPOTS } from "./limits.js";
import { writeTextPdf } from "./pdf.js";
import type { AppReport, AuditResult, Finding, Severity } from "./types.js";

const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

export function writeAuditReports(result: AuditResult, secrets: string[]): AuditResult {
  fs.mkdirSync(result.reportDir, { recursive: true });
  const markdown = scrub(renderMarkdown(result), secrets);
  const plan = scrub(renderPlan(result), secrets);
  const json = scrub(JSON.stringify(toJson(result), null, 2), secrets);
  const html = scrub(renderHtml(result), secrets);
  const summary = scrub(renderSummary(result), secrets);
  fs.writeFileSync(path.join(result.reportDir, "report.md"), markdown);
  fs.writeFileSync(path.join(result.reportDir, "plan.md"), plan);
  fs.writeFileSync(path.join(result.reportDir, "report.json"), json);
  fs.writeFileSync(path.join(result.reportDir, "report.html"), html);
  return { ...result, summary };
}

export function exportReport(dir: string, format: "md" | "json" | "html" | "pdf"): string {
  const reportDir = path.join(path.resolve(dir), ".frontend-audit");
  const markdown = path.join(reportDir, "report.md");
  const json = path.join(reportDir, "report.json");
  if (!fs.existsSync(markdown) || !fs.existsSync(json)) {
    throw new Error(`No audit report in ${reportDir}. Run frontend-audit audit first.`);
  }
  if (format === "md") return markdown;
  if (format === "json") return json;
  if (format === "html") return path.join(reportDir, "report.html");
  const pdf = path.join(reportDir, "report.pdf");
  writeTextPdf(pdf, fs.readFileSync(markdown, "utf8"));
  return pdf;
}

export function renderSummary(result: AuditResult): string {
  const findings = result.apps.flatMap((app) => app.findings);
  const applied = result.apps.reduce((sum, app) => sum + app.applied.length, 0);
  const counts = count(findings);
  const lines = [
    `${capitalize(result.mode)} audit. Detected ${result.apps.length} app${result.apps.length === 1 ? "" : "s"}.`,
    ...result.apps.map((app) => app.label),
    `Open findings: ${counts.high} high, ${counts.medium} medium, ${counts.low} low.`,
    `Applied fixes: ${applied}.`,
    `Chrome: ${result.chrome.detail}`,
    `Lighthouse: ${result.lighthouse.detail}`,
    `Dependencies: ${result.dependencies.detail}`,
  ];
  if (result.budgetExceeded) lines.push("The time budget ended before every app was fully scanned.");
  const top = [...findings].sort(bySeverity).slice(0, 5);
  if (top.length > 0) {
    lines.push("Top findings:");
    for (const finding of top) {
      const label = finding.file.startsWith("(") && finding.detail ? ` — ${finding.detail.split(":")[0]}` : "";
      lines.push(`- ${finding.severity} ${finding.ruleId} ${location(finding)}${label}`);
    }
  }
  lines.push(`Report: ${path.join(result.reportDir, "report.html")}`);
  lines.push(`Markdown: ${path.join(result.reportDir, "report.md")}`);
  return lines.join("\n");
}

/** Runtime findings have no source line, so they show only their origin. */
export function location(finding: Finding): string {
  return finding.file.startsWith("(") ? finding.file : `${finding.file}:${finding.line}`;
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function renderMarkdown(result: AuditResult): string {
  const lines = ["# Frontend audit", "", `Mode: ${result.mode}.`, `Budget: ${result.budgetMs}ms.`, `Chrome: ${result.chrome.detail}`, `Lighthouse: ${result.lighthouse.detail}`, `Dependencies: ${result.dependencies.detail}`, ""];
  if (result.chrome.pageUrl) lines.push(`Page: ${result.chrome.pageUrl}`, "");
  for (const app of result.apps) lines.push(...renderApp(app));
  lines.push("## Limits", "", ...BLIND_SPOTS.map((item) => `- ${item}`), "");
  return lines.join("\n");
}

function renderApp(app: AppReport): string[] {
  const lines = [`## ${app.id}`, "", app.label, ""];
  if (app.skipped) lines.push("This app was not scanned because the time budget ran out.", "");
  if (app.truncated) lines.push("File walk stopped at the file cap. Results are partial.", "");
  lines.push("### Open findings", "");
  if (app.findings.length === 0) lines.push("None.", "");
  for (const severity of ["high", "medium", "low"] as const) {
    const group = app.findings.filter((finding) => finding.severity === severity);
    if (group.length === 0) continue;
    lines.push(`#### ${severity}`, "");
    for (const finding of group) lines.push(...renderFinding(finding), "");
  }
  lines.push("### Applied", "");
  if (app.applied.length === 0) lines.push("None.", "");
  for (const fix of app.applied) lines.push(`- \`${fix.ruleId}\` ${fix.file}:${fix.line} — ${fix.title}`);
  if (app.pendingFixes.length > 0) {
    lines.push("", "### Safe fixes available", "");
    for (const fix of app.pendingFixes) lines.push(`- \`${fix.ruleId}\` ${fix.file}:${fix.line} — ${fix.title}`);
  }
  lines.push("", "### Checked with no findings", "");
  if (app.clean.length === 0) lines.push("None.", "");
  for (const item of app.clean) lines.push(`- ${item.title} (\`${item.id}\`)`);
  lines.push("", "### Review by hand", "");
  if (app.watchNext.length === 0) lines.push("None.", "");
  for (const item of app.watchNext) {
    const docs = item.docs.map((doc) => doc.url).join(", ");
    lines.push(`- **${item.title}** (\`${item.id}\`) — ${item.why} ${docs}`);
  }
  lines.push("");
  return lines;
}

function renderFinding(finding: Finding): string[] {
  const lines = [
    `- **${finding.severity}** \`${finding.ruleId}\` ${location(finding)}`,
    `  ${finding.why}`,
    `  **Fix:** ${finding.fix}`,
    `  **Plan:** ${finding.plan.map((step, index) => `${index + 1}. ${step}`).join(" ")}`,
    `  **Docs:** ${finding.docs.map((doc) => doc.url).join(", ")}`,
    `  **Safety:** ${finding.safety}`,
  ];
  if (finding.secretKind) lines.push(`  **Secret:** ${finding.secretKind} [redacted]`);
  if (finding.detail) lines.push(`  **Detail:** ${finding.detail}`);
  return lines;
}

function renderPlan(result: AuditResult): string {
  const lines = ["# Remediation plan", ""];
  for (const app of result.apps) {
    lines.push(`## ${app.id}`, "", app.label, "");
    if (app.applied.length > 0) {
      lines.push("### Already applied", "");
      for (const fix of app.applied) lines.push(`- ${fix.file}:${fix.line} \`${fix.ruleId}\` ${fix.title}`);
      lines.push("");
    }
    const open = [...app.findings].sort(bySeverity);
    lines.push("### Open", "");
    if (open.length === 0) lines.push("None.", "");
    open.forEach((finding, index) => {
      lines.push(`${index + 1}. **${finding.severity}** ${location(finding)} — ${finding.title}`);
      finding.plan.forEach((step) => lines.push(`   - ${step}`));
      lines.push(`   - Docs: ${finding.docs.map((doc) => doc.url).join(", ")}`);
    });
    lines.push("", "### Review by hand", "");
    for (const item of app.watchNext) lines.push(`- ${item.title}: ${item.why}`);
    lines.push("");
  }
  return lines.join("\n");
}

function toJson(result: AuditResult) {
  return {
    version: 1,
    mode: result.mode,
    repoRoot: result.repoRoot,
    budgetMs: result.budgetMs,
    budgetExceeded: result.budgetExceeded,
    chrome: result.chrome,
    lighthouse: result.lighthouse,
    dependencies: result.dependencies,
    apps: result.apps.map((app) => ({
      id: app.id,
      name: app.name,
      label: app.label,
      stacks: app.stacks,
      versions: app.versions,
      skipped: app.skipped,
      truncated: app.truncated,
      findings: app.findings,
      applied: app.applied,
      pendingFixes: app.pendingFixes,
      clean: app.clean.map((item) => item.id),
      watchNext: app.watchNext,
    })),
  };
}

function count(findings: Finding[]): Record<Severity, number> {
  return {
    high: findings.filter((finding) => finding.severity === "high").length,
    medium: findings.filter((finding) => finding.severity === "medium").length,
    low: findings.filter((finding) => finding.severity === "low").length,
  };
}

function bySeverity(left: Finding, right: Finding): number {
  return SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity];
}

export function scrub(text: string, secrets: string[]): string {
  let output = text;
  for (const secret of secrets) {
    if (secret.length < 8) continue;
    output = output.split(secret).join("[redacted]");
  }
  return output;
}
