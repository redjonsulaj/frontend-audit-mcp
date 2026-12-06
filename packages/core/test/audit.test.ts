import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { playbook, playbookIds, renderGuide, runAudit, scannerRuleIds, selectEntry } from "../src/index.ts";

function tempRepo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "frontend-audit-"));
  fs.mkdirSync(path.join(root, ".git"));
  return root;
}

function write(root: string, file: string, text: string): void {
  const full = path.join(root, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
}

test("playbook covers every scanner rule and every detector has an entry", () => {
  const advisory = new Set(playbook.filter((entry) => entry.advisory).map((entry) => entry.id));
  for (const id of scannerRuleIds()) assert.ok(playbookIds().includes(id), id);
  for (const id of playbookIds()) {
    if (!advisory.has(id)) assert.ok(scannerRuleIds().includes(id), id);
  }
  for (const entry of playbook) {
    assert.ok(entry.fix.length > 0, entry.id);
    assert.ok(entry.docs.length > 0 && entry.docs[0].url.startsWith("https://"), entry.id);
    assert.ok(entry.plan.length > 0, entry.id);
  }
});

test("version gates Angular list advice and React 19 memo", () => {
  const modern = selectEntry(playbook, "angular.list-track", ["angular"], { "@angular/core": [19, 1, 0] });
  const legacy = selectEntry(playbook, "angular.list-track", ["angular"], { "@angular/core": [16, 2, 0] });
  assert.ok(modern?.fix.startsWith("Use @for"));
  assert.ok(legacy?.fix.startsWith("Add trackBy"));
  assert.equal(selectEntry(playbook, "react.manual-memo", ["react"], { react: [18, 3, 1] }), undefined);
  assert.ok(selectEntry(playbook, "react.manual-memo", ["react"], { react: [19, 0, 0] }));
});

test("detects a monorepo app and uses the installed Angular version", async () => {
  const root = tempRepo();
  write(root, "package.json", JSON.stringify({ name: "root", private: true }));
  write(root, "apps/web/package.json", JSON.stringify({ name: "web", dependencies: { "@angular/core": "19.1.0", rxjs: "7.8.1" } }));
  write(root, "apps/web/src/app.component.html", "@for (item of items) {\n  <div>{{ item }}</div>\n}\n");
  const result = await runAudit({ dir: root, chrome: "off" });
  assert.equal(result.apps.length, 1);
  assert.equal(result.apps[0].id, "apps/web");
  assert.match(result.apps[0].label, /Angular 19\.1\.0/);
  const finding = result.apps[0].findings.find((item) => item.ruleId === "angular.list-track");
  assert.ok(finding);
  assert.ok(finding.fix.startsWith("Use @for"));
  const guide = renderGuide(root);
  assert.match(guide, /Use @for/);
  assert.doesNotMatch(guide, /Effect updates state it depends on/);
});

test("older Angular keeps trackBy advice", async () => {
  const root = tempRepo();
  write(root, "package.json", JSON.stringify({ dependencies: { "@angular/core": "16.2.0" } }));
  write(root, "src/app.component.html", '<div *ngFor="let item of items">{{ item }}</div>\n');
  const result = await runAudit({ dir: root, chrome: "off" });
  const finding = result.apps[0].findings.find((item) => item.ruleId === "angular.list-track");
  assert.ok(finding?.fix.startsWith("Add trackBy"));
});

test("finds a React effect loop and a Vue watcher", async () => {
  const root = tempRepo();
  write(root, "package.json", JSON.stringify({ dependencies: { react: "18.3.1" } }));
  write(root, "src/Counter.tsx", `import { useEffect, useState } from "react";
export function Counter() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    setCount(count + 1);
  }, [count]);
  return <div>{count}</div>;
}
`);
  const result = await runAudit({ dir: root, chrome: "off" });
  assert.ok(result.apps[0].findings.some((item) => item.ruleId === "react.effect-state-loop"));

  const vue = tempRepo();
  write(vue, "package.json", JSON.stringify({ dependencies: { vue: "3.5.0" } }));
  write(vue, "src/App.vue", `<script setup>
import { ref, watch } from "vue";
const count = ref(0);
watch(count, () => {
  count.value = count.value + 1;
});
</script>
`);
  const vueResult = await runAudit({ dir: vue, chrome: "off" });
  assert.ok(vueResult.apps[0].findings.some((item) => item.ruleId === "vue.watch-self"));
});

test("does not copy a secret into the report", async () => {
  const root = tempRepo();
  const token = ["sk", "live", "FAKESECRETVALUE123456"].join("_");
  write(root, "package.json", JSON.stringify({ dependencies: { react: "18.3.1" } }));
  write(root, "src/keys.ts", `export const token = "${token}";\n`);
  const result = await runAudit({ dir: root, chrome: "off" });
  const markdown = fs.readFileSync(path.join(result.reportDir, "report.md"), "utf8");
  const json = fs.readFileSync(path.join(result.reportDir, "report.json"), "utf8");
  const html = fs.readFileSync(path.join(result.reportDir, "report.html"), "utf8");
  assert.equal(markdown.includes(token), false);
  assert.equal(json.includes(token), false);
  assert.equal(html.includes(token), false);
  assert.equal(result.summary.includes(token), false);
  assert.match(markdown, /stripe-live-key/);
  assert.match(markdown, /\[redacted\]/);
});

test("skips specs and honors the ignore file", async () => {
  const root = tempRepo();
  write(root, "package.json", JSON.stringify({ dependencies: { react: "18.3.1" } }));
  write(root, "frontend-audit.ignore", "security.eval\n");
  write(root, "src/bad.spec.ts", 'eval("1");\n');
  write(root, "src/bad.ts", 'eval("1");\n');
  const result = await runAudit({ dir: root, chrome: "off" });
  assert.equal(result.apps[0].findings.some((item) => item.ruleId === "security.eval"), false);
});

test("applies a safe anchor fix and leaves a security bypass untouched", async () => {
  const root = tempRepo();
  write(root, "package.json", JSON.stringify({ dependencies: { react: "18.3.1" } }));
  write(root, "src/index.html", '<a href="https://example.com" target="_blank">Docs</a>\n');
  write(root, "src/sanitize.ts", "sanitize.bypassSecurityTrustHtml(value);\n");
  const before = fs.readFileSync(path.join(root, "src/sanitize.ts"), "utf8");
  const dry = await runAudit({ dir: root, chrome: "off", fix: "dry-run" });
  assert.match(fs.readFileSync(path.join(root, "src/index.html"), "utf8"), /target="_blank"/);
  assert.equal(fs.readFileSync(path.join(root, "src/index.html"), "utf8").includes("noopener"), false);
  assert.ok(dry.apps[0].pendingFixes.some((item) => item.ruleId === "security.target-blank"));

  const result = await runAudit({ dir: root, chrome: "off", fix: "safe" });
  assert.match(fs.readFileSync(path.join(root, "src/index.html"), "utf8"), /noopener/);
  assert.equal(fs.readFileSync(path.join(root, "src/sanitize.ts"), "utf8"), before);
  assert.equal(result.apps[0].findings.some((item) => item.ruleId === "security.target-blank"), false);
  assert.ok(result.apps[0].applied.some((item) => item.ruleId === "security.target-blank"));
  assert.ok(result.apps[0].findings.some((item) => item.ruleId === "security.bypass-trust"));
  assert.match(fs.readFileSync(path.join(root, ".gitignore"), "utf8"), /\.frontend-audit\//);
});

test("html report escapes source text and lists clean checks", async () => {
  const root = tempRepo();
  write(root, "package.json", JSON.stringify({ dependencies: { react: "18.3.1" } }));
  write(root, "src/a&b.ts", 'eval("1");\n');
  const result = await runAudit({ dir: root, chrome: "off" });
  const html = fs.readFileSync(path.join(result.reportDir, "report.html"), "utf8");
  assert.match(html, /src\/a&amp;b\.ts/);
  assert.equal(html.includes("src/a&b.ts"), false);
  assert.match(html, /Checked with no findings/);
  assert.ok(result.apps[0].clean.some((item) => item.id === "react.effect-state-loop"));
  assert.equal(result.apps[0].clean.some((item) => item.id === "security.eval"), false);
});

test("quick mode skips Chrome and live mode never edits or reports source rules", async () => {
  const root = tempRepo();
  write(root, "package.json", JSON.stringify({ dependencies: { react: "18.3.1" } }));
  write(root, "src/index.html", '<a href="https://example.com" target="_blank">Docs</a>\n');
  const quick = await runAudit({ dir: root, mode: "quick" });
  assert.equal(quick.mode, "quick");
  assert.equal(quick.budgetMs, 60_000);
  assert.match(quick.chrome.detail, /not used in quick mode/);
  assert.ok(quick.apps[0].findings.some((item) => item.ruleId === "security.target-blank"));

  const live = await runAudit({ dir: root, mode: "live", fix: "safe", chromePort: 1 });
  assert.equal(live.apps[0].findings.length, 0);
  assert.equal(live.chrome.attached, false);
  assert.equal(fs.readFileSync(path.join(root, "src/index.html"), "utf8").includes("noopener"), false);
});

test("a zero budget reports the app and does not scan files", async () => {
  const root = tempRepo();
  write(root, "package.json", JSON.stringify({ dependencies: { react: "18.3.1" } }));
  write(root, "src/main.ts", 'eval("1");\n');
  const result = await runAudit({ dir: root, chrome: "off", budgetMs: 0 });
  assert.equal(result.budgetExceeded, true);
  assert.equal(result.apps[0].findings.length, 0);
  assert.equal(result.apps[0].skipped, true);
});
