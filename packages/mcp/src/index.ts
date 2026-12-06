import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { exportReport, parseAuditText, renderGuide, runAudit } from "@frontend-audit/core";
import { z } from "zod";

export interface ServerOptions {
  /** Workspace used when a call has no path and the client shares no root. */
  root?: string;
}

const NEXT_STEPS =
  "Then summarize the result for the user in plain language: the detected apps and versions, open findings by severity with file and line, applied fixes, and whether Chrome and Lighthouse ran. Give the path to report.html. Do not paste secret values. Offer next steps: explain a finding, run a safe fix, or apply one of the suggested fixes by hand after the user agrees.";

export async function startServer(options: ServerOptions = {}): Promise<void> {
  const server = new McpServer({ name: "frontend-audit", version: "0.1.0" });
  const fallbackRoot = options.root ?? process.env.FRONTEND_AUDIT_ROOT;

  server.registerTool(
    "audit_path",
    {
      description:
        "Audit a frontend repo, folder, or file for performance and client-side security issues. Detects the framework and version. Writes report.html, report.md, plan.md, and report.json to .frontend-audit in the repo. mode full is the default; quick is source-only with a 1 minute budget; live reads the open Chrome tab and runs Lighthouse, and never edits files.",
      inputSchema: {
        path: z.string().optional().describe("Repo, directory, or file. Defaults to the open workspace."),
        mode: z.enum(["full", "quick", "live"]).optional(),
        focus: z.enum(["performance", "security", "all"]).optional(),
        budgetMs: z.number().int().nonnegative().optional().describe("Wall-clock budget in milliseconds."),
        fix: z.enum(["off", "dry-run", "safe"]).optional().describe("safe applies mechanical edits, then scans those files again. Ignored in live mode."),
        lighthouse: z.enum(["off", "tab", "url"]).optional(),
        url: z.string().optional().describe("Page for Lighthouse in live mode, or with lighthouse url."),
        deps: z
          .boolean()
          .optional()
          .describe("Check lockfile packages against the npm advisory database. Sends package names and versions, never source. On by default in full mode."),
      },
    },
    async (args) =>
      tool(async () => {
        const result = await runAudit({
          dir: await resolveDir(server, fallbackRoot, args.path),
          ...(args.mode ? { mode: args.mode } : {}),
          ...(args.focus ? { focus: args.focus } : {}),
          ...(args.budgetMs !== undefined ? { budgetMs: args.budgetMs } : {}),
          ...(args.fix ? { fix: args.fix } : {}),
          ...(args.deps !== undefined ? { deps: args.deps } : {}),
          ...(args.lighthouse ? { lighthouse: args.lighthouse } : args.url ? { lighthouse: "url" as const } : {}),
          ...(args.url ? { lighthouseUrl: args.url } : {}),
        });
        return result.summary;
      }),
  );

  server.registerTool(
    "audit_request",
    {
      description: "Audit from a sentence such as \"find performance problems for src/app/checkout\". The framework is detected from the project.",
      inputSchema: {
        text: z.string(),
        path: z.string().optional().describe("Workspace or repo root. Defaults to the open workspace."),
        budgetMs: z.number().int().nonnegative().optional(),
        fix: z.enum(["off", "dry-run", "safe"]).optional(),
      },
    },
    async (args) =>
      tool(async () => {
        const root = await resolveDir(server, fallbackRoot, args.path);
        const request = parseAuditText(args.text);
        const quick = /\bquick\b/i.test(args.text);
        const live = /\blive\b/i.test(args.text);
        const result = await runAudit({
          dir: request.relativeDir ? path.resolve(root, request.relativeDir) : root,
          mode: live ? "live" : quick ? "quick" : "full",
          focus: request.focus,
          ...(args.budgetMs !== undefined ? { budgetMs: args.budgetMs } : {}),
          ...(args.fix ? { fix: args.fix } : {}),
          ...(request.lighthouse ? { lighthouse: "tab" as const } : {}),
        });
        return result.summary;
      }),
  );

  server.registerTool(
    "watch_page",
    {
      description: "Read performance and network timing for the Chrome tab already open on port 9222 and correlate slow calls with project files. Report only.",
      inputSchema: {
        path: z.string().optional(),
        port: z.number().int().optional(),
      },
    },
    async (args) =>
      tool(async () => {
        const result = await runAudit({
          dir: await resolveDir(server, fallbackRoot, args.path),
          mode: "live",
          lighthouse: "off",
          ...(args.port ? { chromePort: args.port } : {}),
        });
        return result.summary;
      }),
  );

  server.registerTool(
    "export_report",
    {
      description: "Return the path of an audit report. html, md, and json already exist after an audit. A PDF is written only when format is pdf.",
      inputSchema: {
        path: z.string().optional(),
        format: z.enum(["html", "md", "json", "pdf"]),
      },
    },
    async (args) => tool(async () => exportReport(await resolveDir(server, fallbackRoot, args.path), args.format)),
  );

  server.registerTool(
    "guide",
    {
      description: "Print the shipped playbook. Audits do not need this. Pass a path to limit the chapters to the detected project.",
      inputSchema: {
        path: z.string().optional(),
      },
    },
    async (args) => tool(async () => renderGuide(args.path)),
  );

  server.registerPrompt(
    "full_audit",
    {
      title: "Full frontend audit",
      description: "Source scan of every detected app, plus the open Chrome tab when available. Report only.",
      argsSchema: { path: z.string().optional() },
    },
    (args) => prompt(`Call the frontend-audit tool audit_path with mode "full"${pathArg(args.path)}. ${NEXT_STEPS}`),
  );

  server.registerPrompt(
    "quick_audit",
    {
      title: "Quick frontend audit",
      description: "Source-only scan with a 1 minute budget. Good for a component, route, or folder.",
      argsSchema: { path: z.string().optional() },
    },
    (args) => prompt(`Call the frontend-audit tool audit_path with mode "quick"${pathArg(args.path)}. ${NEXT_STEPS}`),
  );

  server.registerPrompt(
    "live_audit",
    {
      title: "Live page audit",
      description: "Read the open Chrome tab and run Lighthouse. Never edits files.",
      argsSchema: { url: z.string().optional() },
    },
    (args) =>
      prompt(
        `Call the frontend-audit tool audit_path with mode "live"${args.url ? ` and url "${args.url}"` : ""}. If the summary says Chrome was not attached, tell the user to start Chrome with --remote-debugging-port=9222 and open the page, and do not guess runtime results. ${NEXT_STEPS}`,
      ),
  );

  server.registerPrompt(
    "safe_fix",
    {
      title: "Apply safe fixes",
      description: "Preview the mechanical edits, then apply them after the user confirms.",
      argsSchema: { path: z.string().optional() },
    },
    (args) =>
      prompt(
        `Call the frontend-audit tool audit_path with fix "dry-run"${pathArg(args.path)} and show the user which files would change. Only after the user confirms, call it again with fix "safe". ${NEXT_STEPS}`,
      ),
  );

  await server.connect(new StdioServerTransport());
}

async function resolveDir(server: McpServer, fallbackRoot: string | undefined, requested?: string): Promise<string> {
  if (requested && requested.trim() !== "") {
    if (path.isAbsolute(requested)) return requested;
    const base = (await clientRoot(server)) ?? fallbackRoot;
    if (base) return path.resolve(base, requested);
    throw new Error(`"${requested}" is relative, and this client did not share a workspace. Pass an absolute path, or start the server with --root.`);
  }
  const root = (await clientRoot(server)) ?? fallbackRoot;
  if (root) return root;
  throw new Error(
    "Pass an absolute path. This client did not share a workspace, and the server was started without --root or FRONTEND_AUDIT_ROOT. It does not scan its own install folder.",
  );
}

async function clientRoot(server: McpServer): Promise<string | undefined> {
  if (!server.server.getClientCapabilities()?.roots) return undefined;
  try {
    const listed = await server.server.listRoots();
    const uri = listed.roots.find((root) => root.uri.startsWith("file:"))?.uri;
    return uri ? fileURLToPath(uri) : undefined;
  } catch {
    return undefined;
  }
}

function pathArg(value?: string): string {
  return value ? ` and path "${value}"` : "";
}

function prompt(text: string) {
  return { messages: [{ role: "user" as const, content: { type: "text" as const, text } }] };
}

async function tool(work: () => Promise<string>): Promise<{ content: { type: "text"; text: string }[]; isError?: boolean }> {
  try {
    return { content: [{ type: "text", text: await work() }] };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Audit failed";
    return { isError: true, content: [{ type: "text", text: message }] };
  }
}
