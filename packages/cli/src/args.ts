type Focus = "performance" | "security" | "all";
type FixMode = "off" | "dry-run" | "safe";
type LighthouseMode = "off" | "tab" | "url";
type AuditMode = "full" | "quick" | "live";

const DEFAULT_CHROME_PORT = 9222;
const MODES = new Set(["full", "quick", "live"]);
const FORMATS = new Set(["md", "json", "html", "pdf"]);

export interface ParsedArgs {
  command: "audit" | "watch" | "export" | "guide" | "mcp" | "help";
  mode: AuditMode;
  dir?: string;
  root?: string;
  focus?: Focus;
  budgetMs?: number;
  fix: FixMode;
  lighthouse?: LighthouseMode;
  lighthouseUrl?: string;
  lighthouseCategories: string[];
  port: number;
  format: "md" | "json" | "html" | "pdf";
  text?: string;
  deps?: boolean;
}

const COMMANDS = new Set(["audit", "watch", "export", "guide", "mcp", "help"]);

export function parseArgs(argv: string[]): ParsedArgs {
  const args = [...argv];
  let command: ParsedArgs["command"] = "audit";
  if (args[0] && COMMANDS.has(args[0])) command = args.shift() as ParsedArgs["command"];
  else if (args[0] === "--help" || args[0] === "-h") command = "help";

  const parsed: ParsedArgs = {
    command,
    mode: "full",
    fix: "off",
    lighthouseCategories: ["performance", "best-practices"],
    port: DEFAULT_CHROME_PORT,
    format: "md",
  };

  const text: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--audit") continue;
    if (arg === "--help" || arg === "-h") {
      parsed.command = "help";
      continue;
    }
    if (arg === "--fix") {
      if (parsed.fix !== "dry-run") parsed.fix = "safe";
      continue;
    }
    if (arg === "--dry-run") {
      parsed.fix = "dry-run";
      continue;
    }
    if (arg === "--deps" || arg === "--no-deps") {
      parsed.deps = arg === "--deps";
      continue;
    }
    if (arg === "--quick") {
      parsed.mode = "quick";
      continue;
    }
    if (arg === "--live") {
      parsed.mode = "live";
      const next = args[index + 1];
      if (next && !next.startsWith("--")) {
        parsed.lighthouseUrl = next;
        index += 1;
      }
      continue;
    }
    if (arg === "--mode") {
      const value = required(args, ++index, arg);
      if (!MODES.has(value)) throw new Error(`--mode must be full, quick, or live`);
      parsed.mode = value as AuditMode;
      continue;
    }
    if (arg === "--dir") {
      parsed.dir = required(args, ++index, arg);
      continue;
    }
    if (arg === "--root") {
      parsed.root = required(args, ++index, arg);
      continue;
    }
    if (arg === "--focus") {
      parsed.focus = required(args, ++index, arg) as Focus;
      continue;
    }
    if (arg === "--budget") {
      parsed.budgetMs = parseBudget(required(args, ++index, arg));
      continue;
    }
    if (arg === "--port") {
      parsed.port = Number(required(args, ++index, arg));
      continue;
    }
    if (arg === "--format") {
      const value = required(args, ++index, arg);
      if (!FORMATS.has(value)) throw new Error(`--format must be md, json, html, or pdf`);
      parsed.format = value as ParsedArgs["format"];
      continue;
    }
    if (arg === "--lighthouse-categories") {
      parsed.lighthouseCategories = required(args, ++index, arg).split(",").map((item) => item.trim()).filter(Boolean);
      continue;
    }
    if (arg === "--lighthouse") {
      const next = args[index + 1];
      if (next && !next.startsWith("--")) {
        parsed.lighthouse = "url";
        parsed.lighthouseUrl = next;
        index += 1;
      } else {
        parsed.lighthouse = "tab";
      }
      continue;
    }
    if (arg.startsWith("--")) throw new Error(`Unknown option ${arg}`);
    text.push(arg);
  }

  if (text.length > 0) parsed.text = text.join(" ");
  if (parsed.command === "watch") {
    parsed.mode = "live";
    if (!parsed.lighthouse) parsed.lighthouse = "off";
  }
  if (parsed.mode === "live" && parsed.lighthouseUrl && !parsed.lighthouse) parsed.lighthouse = "url";
  return parsed;
}

export function parseBudget(value: string): number {
  const match = value.match(/^(\d+)(ms|s|m)?$/);
  if (!match) throw new Error(`Cannot read budget "${value}". Use 5m, 30s, or milliseconds.`);
  const amount = Number(match[1]);
  if (match[2] === "m") return amount * 60_000;
  if (match[2] === "s") return amount * 1_000;
  return amount;
}

function required(args: string[], index: number, flag: string): string {
  const value = args[index];
  if (!value || value.startsWith("--")) throw new Error(`${flag} needs a value`);
  return value;
}

export const HELP = `frontend-audit

Scan a frontend repo for performance and client-side security issues.

Modes
  frontend-audit audit --dir <path>                 full audit (default, 5 minute budget)
  frontend-audit audit --dir <path> --quick         source only, 1 minute budget, no Chrome
  frontend-audit audit --dir <path> --live [url]    open Chrome tab plus Lighthouse, report only

Options
  --fix                     apply safe mechanical edits, then scan those files again
  --fix --dry-run           list those edits and write nothing
  --no-deps                 skip the npm vulnerability check (on by default in full mode)
  --deps                    run the npm vulnerability check in quick or live mode
  --focus performance|security|all
  --lighthouse [url]        run Lighthouse in a full audit
  --budget 5m               wall-clock budget (ms, s, or m)
  --port 9222               Chrome remote debugging port

Other commands
  frontend-audit --audit --dir <path> --fix
  frontend-audit audit "find performance problems for src/app"
  frontend-audit watch --dir <path>
  frontend-audit export --dir <path> --format html|md|json|pdf
  frontend-audit guide
  frontend-audit mcp [--root <workspace>]

The framework is detected from the project. You do not pass a framework name.
Reports go to <repo>/.frontend-audit: report.html, report.md, plan.md, report.json.
`;
