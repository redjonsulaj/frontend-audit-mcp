import assert from "node:assert/strict";
import test from "node:test";
import { parseArgs, parseBudget } from "../src/args.ts";

test("parses the audit shorthand and a sentence", () => {
  const shorthand = parseArgs(["--audit", "--dir", "../apps/web", "--fix", "--dry-run"]);
  assert.equal(shorthand.command, "audit");
  assert.equal(shorthand.dir, "../apps/web");
  assert.equal(shorthand.fix, "dry-run");
  assert.equal(parseArgs(["--dry-run", "--fix"]).fix, "dry-run");

  const sentence = parseArgs(["audit", "find performance problems for src/app/checkout"]);
  assert.equal(sentence.command, "audit");
  assert.equal(sentence.text, "find performance problems for src/app/checkout");
  assert.equal(sentence.budgetMs, undefined);
  assert.equal(parseBudget("5m"), 300_000);
  assert.equal(parseArgs(["--lighthouse", "http://localhost:4200"]).lighthouse, "url");
  assert.equal(parseArgs(["--lighthouse"]).lighthouse, "tab");
});

test("parses modes, mcp root, and html export", () => {
  assert.equal(parseArgs(["audit", "--quick"]).mode, "quick");
  const live = parseArgs(["audit", "--live", "http://localhost:3000"]);
  assert.equal(live.mode, "live");
  assert.equal(live.lighthouse, "url");
  assert.equal(live.lighthouseUrl, "http://localhost:3000");
  assert.equal(parseArgs(["watch"]).mode, "live");
  assert.equal(parseArgs(["watch"]).lighthouse, "off");
  const mcp = parseArgs(["mcp", "--root", "C:/work/app"]);
  assert.equal(mcp.command, "mcp");
  assert.equal(mcp.root, "C:/work/app");
  assert.equal(parseArgs(["export", "--format", "html"]).format, "html");
  assert.throws(() => parseArgs(["--mode", "slow"]));
});
