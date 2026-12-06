import { BLIND_SPOTS } from "./limits.js";
import type { AppReport, AuditResult, Finding } from "./types.js";

export function renderHtml(result: AuditResult): string {
  const findings = result.apps.flatMap((app) => app.findings);
  const counts = {
    high: findings.filter((finding) => finding.severity === "high").length,
    medium: findings.filter((finding) => finding.severity === "medium").length,
    low: findings.filter((finding) => finding.severity === "low").length,
  };
  const applied = result.apps.reduce((sum, app) => sum + app.applied.length, 0);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Frontend audit</title>
<style>${CSS}</style>
</head>
<body>
<header>
  <h1>Frontend audit</h1>
  <p class="meta">${esc(result.mode)} audit · ${esc(result.repoRoot)}</p>
  <div class="stats">
    <div class="stat high"><span>${counts.high}</span>high</div>
    <div class="stat medium"><span>${counts.medium}</span>medium</div>
    <div class="stat low"><span>${counts.low}</span>low</div>
    <div class="stat applied"><span>${applied}</span>applied</div>
  </div>
  <p class="meta">Chrome: ${esc(result.chrome.detail)}${result.chrome.pageUrl ? ` (${esc(result.chrome.pageUrl)})` : ""}</p>
  <p class="meta">Lighthouse: ${esc(result.lighthouse.detail)}</p>
  <p class="meta">Dependencies: ${esc(result.dependencies.detail)}</p>
  ${result.budgetExceeded ? `<p class="warn">The time budget ended before every app was fully scanned.</p>` : ""}
  <nav class="filters" aria-label="Filter by severity">
    <label><input type="checkbox" data-sev="high" checked> high</label>
    <label><input type="checkbox" data-sev="medium" checked> medium</label>
    <label><input type="checkbox" data-sev="low" checked> low</label>
  </nav>
</header>
<main>
${result.apps.map(renderApp).join("\n")}
<section class="limits">
  <h2>What this version does not do</h2>
  <ul>${BLIND_SPOTS.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>
</section>
</main>
<script>
document.querySelectorAll("[data-sev]").forEach(function (box) {
  box.addEventListener("change", function () {
    document.querySelectorAll(".finding.sev-" + box.dataset.sev).forEach(function (row) {
      row.hidden = !box.checked;
    });
  });
});
</script>
</body>
</html>
`;
}

function renderApp(app: AppReport): string {
  return `<section class="app">
  <h2>${esc(app.id)}</h2>
  <p class="meta">${esc(app.label)}</p>
  ${app.skipped ? `<p class="warn">Not scanned. The time budget ran out first.</p>` : ""}
  ${app.truncated ? `<p class="warn">The file walk stopped at the file cap. Results are partial.</p>` : ""}
  <h3>Open findings</h3>
  ${app.findings.length === 0 ? `<p class="empty">None.</p>` : app.findings.map(renderFinding).join("\n")}
  ${list("Applied fixes", app.applied.map((fix) => `<code>${esc(fix.file)}:${fix.line}</code> ${esc(fix.title)}`))}
  ${list("Safe fixes available with --fix", app.pendingFixes.map((fix) => `<code>${esc(fix.file)}:${fix.line}</code> ${esc(fix.title)}`))}
  ${app.clean.length > 0 ? `<details class="clean"><summary>Checked with no findings (${app.clean.length})</summary><ul>${app.clean.map((item) => `<li>${esc(item.title)} <code>${esc(item.id)}</code></li>`).join("")}</ul></details>` : ""}
  ${app.watchNext.length > 0 ? `<details><summary>Review by hand (${app.watchNext.length})</summary><ul>${app.watchNext.map((item) => `<li><strong>${esc(item.title)}</strong> — ${esc(item.why)} ${item.docs.map(link).join(" ")}</li>`).join("")}</ul></details>` : ""}
</section>`;
}

function renderFinding(finding: Finding): string {
  return `<article class="finding sev-${finding.severity}">
  <div class="head">
    <span class="badge ${finding.severity}">${finding.severity}</span>
    <strong>${esc(finding.title)}</strong>
    <span class="safety">${finding.safety === "auto" ? "safe fix" : "needs review"}</span>
  </div>
  <p class="where"><code>${esc(finding.file.startsWith("(") ? finding.file : `${finding.file}:${finding.line}`)}</code> · <code>${esc(finding.ruleId)}</code></p>
  ${finding.secretKind ? `<p class="secret">Secret type: ${esc(finding.secretKind)}. Value [redacted].</p>` : ""}
  ${finding.detail ? `<p class="detail">${esc(finding.detail)}</p>` : ""}
  <p>${esc(finding.why)}</p>
  <p><strong>Fix:</strong> ${esc(finding.fix)}</p>
  <ol>${finding.plan.map((step) => `<li>${esc(step)}</li>`).join("")}</ol>
  <p class="docs">${finding.docs.map(link).join(" · ")}</p>
</article>`;
}

function list(title: string, items: string[]): string {
  if (items.length === 0) return "";
  return `<h3>${esc(title)}</h3><ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>`;
}

function link(doc: { title: string; url: string }): string {
  return `<a href="${esc(doc.url)}" rel="noopener noreferrer" target="_blank">${esc(doc.title)}</a>`;
}

export function esc(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

const CSS = `
:root { color-scheme: light dark; --bg: #f7f7f8; --card: #fff; --text: #1d1d1f; --muted: #6e6e73; --line: #e2e2e6;
  --high: #c62828; --medium: #b26a00; --low: #2e6db4; --ok: #2e7d32; }
@media (prefers-color-scheme: dark) { :root { --bg: #121214; --card: #1c1c1f; --text: #f2f2f4; --muted: #a1a1a8; --line: #2c2c31; } }
* { box-sizing: border-box; }
body { margin: 0; font: 15px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--text); }
header, main { max-width: 980px; margin: 0 auto; padding: 24px; }
h1 { margin: 0 0 4px; font-size: 28px; }
h2 { margin: 0 0 4px; font-size: 20px; }
h3 { margin: 20px 0 8px; font-size: 15px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); }
.meta { margin: 2px 0; color: var(--muted); font-size: 13px; }
.warn { padding: 8px 12px; border-left: 3px solid var(--medium); background: var(--card); }
.stats { display: flex; gap: 12px; margin: 16px 0; flex-wrap: wrap; }
.stat { min-width: 110px; padding: 12px 14px; border-radius: 10px; background: var(--card); border: 1px solid var(--line); color: var(--muted); font-size: 12px; text-transform: uppercase; }
.stat span { display: block; font-size: 28px; font-weight: 700; color: var(--text); }
.stat.high span { color: var(--high); } .stat.medium span { color: var(--medium); } .stat.low span { color: var(--low); } .stat.applied span { color: var(--ok); }
.filters { display: flex; gap: 16px; margin-top: 12px; font-size: 14px; }
.app { margin-bottom: 28px; padding: 20px; border-radius: 12px; background: var(--card); border: 1px solid var(--line); }
.finding { margin: 10px 0; padding: 14px 16px; border-radius: 10px; border: 1px solid var(--line); border-left: 4px solid var(--low); }
.finding.sev-high { border-left-color: var(--high); } .finding.sev-medium { border-left-color: var(--medium); }
.finding p { margin: 6px 0; } .finding ol { margin: 6px 0; padding-left: 20px; }
.head { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.badge { padding: 1px 8px; border-radius: 999px; color: #fff; font-size: 12px; text-transform: uppercase; }
.badge.high { background: var(--high); } .badge.medium { background: var(--medium); } .badge.low { background: var(--low); }
.safety { margin-left: auto; color: var(--muted); font-size: 12px; }
.where, .docs, .detail { font-size: 13px; color: var(--muted); }
.secret { font-size: 13px; color: var(--high); }
code { font: 12px ui-monospace, SFMono-Regular, Consolas, monospace; }
details { margin-top: 12px; } summary { cursor: pointer; color: var(--muted); }
.clean summary { color: var(--ok); }
.empty { color: var(--ok); }
a { color: var(--low); }
.limits { color: var(--muted); font-size: 13px; }
`;
