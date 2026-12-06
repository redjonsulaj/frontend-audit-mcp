#!/usr/bin/env node
import path from "node:path";
import { exportReport, parseAuditText, renderGuide, runAudit } from "@frontend-audit/core";
import { HELP, parseArgs } from "./args.js";

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.command === "help") {
    process.stdout.write(HELP);
    return;
  }
  if (parsed.command === "mcp") {
    const { startServer } = await import("@frontend-audit/mcp");
    await startServer({ ...(parsed.root ? { root: path.resolve(parsed.root) } : {}) });
    return;
  }

  const cwd = process.cwd();
  let dir = parsed.dir ? path.resolve(cwd, parsed.dir) : cwd;
  let focus = parsed.focus;
  let lighthouse = parsed.lighthouse;

  if (parsed.text) {
    const request = parseAuditText(parsed.text);
    if (!focus && request.focus !== "all") focus = request.focus;
    if (request.lighthouse && !lighthouse) lighthouse = "tab";
    if (request.relativeDir) dir = path.resolve(dir, request.relativeDir);
  }

  if (parsed.command === "guide") {
    process.stdout.write(renderGuide(dir));
    return;
  }
  if (parsed.command === "export") {
    process.stdout.write(`${exportReport(dir, parsed.format)}\n`);
    return;
  }

  const result = await runAudit({
    dir,
    mode: parsed.mode,
    ...(focus ? { focus } : {}),
    ...(parsed.budgetMs !== undefined ? { budgetMs: parsed.budgetMs } : {}),
    fix: parsed.fix,
    ...(parsed.deps !== undefined ? { deps: parsed.deps } : {}),
    chrome: "auto",
    ...(lighthouse ? { lighthouse } : {}),
    ...(parsed.lighthouseUrl ? { lighthouseUrl: parsed.lighthouseUrl } : {}),
    lighthouseCategories: parsed.lighthouseCategories,
    chromePort: parsed.port,
  });
  process.stdout.write(`${result.summary}\n`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "frontend-audit failed";
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
