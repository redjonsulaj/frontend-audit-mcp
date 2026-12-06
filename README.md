# frontend-audit

[![npm](https://img.shields.io/npm/v/frontend-audit)](https://www.npmjs.com/package/frontend-audit)
[![license](https://img.shields.io/npm/l/frontend-audit)](LICENSE)

Find performance problems and client-side security risks in a frontend app, and get a plan to fix them.

Point it at a React, Next.js, Angular, Vue, Nuxt, Svelte, or React Native project. It detects the framework and version, checks the code against known problems for that stack, and writes a visual HTML report plus a step-by-step remediation plan. It runs from the terminal, or as an MCP server inside Cursor, Claude Code, Claude Desktop, and GitHub Copilot in VS Code.

It is not added to the app, and your source code never leaves your machine. The only network call is the dependency check, which sends package names and versions from your lockfile to the npm registry, the same data `npm audit` sends. Turn it off with `--no-deps`.

```bash
npx frontend-audit audit --dir .
```

## Who it is for

- **Frontend developers** catching render loops, leaking subscriptions, and heavy imports before review.
- **Product engineers** who need a clear list of what is slowing a page down, and why.
- **QA and test automation engineers** who want a repeatable audit with HTML and JSON output.
- **Tech leads and reviewers** looking at a codebase they did not write, including monorepos with several apps.
- **Anyone using an AI coding assistant** who wants the assistant to run a real audit instead of guessing.

## Install

```bash
npm install -g frontend-audit
```

Or run it without installing:

```bash
npx frontend-audit audit --dir .
```

Node 20 or newer. Lighthouse is an optional dependency and needs Node 22.19 or newer. On older Node the report says Lighthouse was skipped, and everything else still runs.

## Audit modes

| Mode | Command | What runs | Edits files |
|------|---------|-----------|-------------|
| Full | `frontend-audit audit --dir <path>` | Every detected app, plus the open Chrome tab if one is attached. 5 minute budget. | Only with `--fix` |
| Quick | `frontend-audit audit --dir <path> --quick` | Source only, 1 minute budget, smaller file cap. Good for one component, route, or folder. | Only with `--fix` |
| Live | `frontend-audit audit --dir <path> --live [url]` | The open Chrome tab and Lighthouse. Source is read only to match slow requests to files. | Never |

## Vulnerable dependencies

Full audits also check every package in the lockfile against the npm advisory database. `package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml`, and `yarn.lock` are supported, and the package manager does not need to be installed.

Each vulnerable package is one finding with:

- the installed version and the vulnerable range from each advisory
- whether it is a direct or transitive dependency, and whether it is dev-only
- the advisory severity (critical and high are reported as high, moderate as medium)
- the line in the lockfile, and links to the advisories

It is skipped in quick and live mode, and when focus is performance. `--deps` runs it in any mode, and `--no-deps` turns it off. If the registry cannot be reached, the report says so and the rest of the audit still runs.

## Safe fixes

`--fix` adds `rel="noopener noreferrer"` on `target="_blank"` links and removes leftover `debugger` statements, then scans those files again. Everything else is a suggestion with a fix, a doc link, and a short plan. Security findings are never auto-edited.

```bash
frontend-audit audit --dir . --fix --dry-run
frontend-audit audit --dir . --fix
```

## Commands

- `frontend-audit audit --dir <path> --focus performance|security|all` narrows the scan.
- `frontend-audit audit --dir <path> --fix --dry-run` lists the safe edits and writes nothing.
- `frontend-audit audit --dir <path> --no-deps` skips the vulnerable-dependency check.
- `frontend-audit audit --dir <path> --lighthouse [url]` adds Lighthouse to a full audit.
- `frontend-audit audit "find performance problems for src/app/checkout"` reads the sentence and scans that folder.
- `frontend-audit watch --dir <path>` reads the open Chrome tab without Lighthouse.
- `frontend-audit export --dir <path> --format html|md|json|pdf` prints a report path. PDF is written only on request.
- `frontend-audit guide` prints the playbook. An audit does not need this.
- `frontend-audit mcp [--root <workspace>]` starts the MCP server.

`--budget 5m` changes the time budget. When it runs out, the report includes whatever finished.

## Reports

`<repo>/.frontend-audit/` is gitignored:

- `report.html` is a single file with no external assets: severity counts, filters, findings by app, applied fixes, checks that came back clean, and items to review by hand.
- `report.md` is the same report in markdown.
- `plan.md` is the ordered remediation plan.
- `report.json` is the same data for scripts.
- `report.pdf` is created only by `export --format pdf`.

Secret values are not written anywhere. A finding records the file, the line, and the kind of secret, and the value is `[redacted]`.

## MCP clients

The server speaks stdio, so any MCP client can run it. Clients differ in one way that matters: whether they tell the server which folder is open.

The server picks the folder in this order:

1. The `path` in the tool call. A relative path is resolved against the next item.
2. The workspace root the client shares. Cursor and VS Code share it.
3. `--root` on the server command, or the `FRONTEND_AUDIT_ROOT` environment variable.

If none of those exist, the tool asks for an absolute path. It never scans its own install folder.

The configs below use `npx`, so nothing needs to be installed first. With a global install, use `"command": "frontend-audit"` and drop `"-y", "frontend-audit"` from `args`.

On Windows, if a client cannot start `npx`, use `"command": "cmd"` with `"args": ["/c", "npx", "-y", "frontend-audit", "mcp"]`.

### Cursor

`.cursor/mcp.json` in the project, or `~/.cursor/mcp.json` for every project:

```json
{
  "mcpServers": {
    "frontend-audit": {
      "command": "npx",
      "args": ["-y", "frontend-audit", "mcp"]
    }
  }
}
```

### GitHub Copilot in VS Code

`.vscode/mcp.json`:

```json
{
  "servers": {
    "frontend-audit": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "frontend-audit", "mcp", "--root", "${workspaceFolder}"]
    }
  }
}
```

Use Copilot Chat in agent mode. The prompts below show up as `/mcp.frontend-audit.quick_audit` and similar.

### Claude Code

From the project folder:

```bash
claude mcp add frontend-audit -- npx -y frontend-audit mcp --root .
```

Add `--scope project` to write a `.mcp.json` that is shared with everyone who works on the repo. The prompts show up as `/mcp__frontend-audit__quick_audit` and similar.

### Claude Desktop

Claude Desktop does not share a workspace, so give the server a root in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "frontend-audit": {
      "command": "npx",
      "args": ["-y", "frontend-audit", "mcp", "--root", "C:\\work\\shop"]
    }
  }
}
```

Or leave `--root` out and give an absolute path in the request.

### Tools and prompts

Tools: `audit_path` (with `mode` full, quick, or live), `audit_request`, `watch_page`, `export_report`, and `guide`. None of them take a framework name.

Prompts: `full_audit`, `quick_audit`, `live_audit`, and `safe_fix`. `safe_fix` previews the edits and applies them only after the user confirms.

## How apps are detected

A single `package.json` with a framework dependency is one app. A monorepo is several: npm/pnpm/nx workspaces, `angular.json` projects, and `apps/*`, `packages/*`, `projects/*`. The root package is skipped when it has no framework. Each app is named in the report, including the installed version. Angular 17 and newer is told to use `@for` and `track`. Older Angular keeps `trackBy`. React 19 is told to check the React Compiler before adding manual `memo`.

## What it looks for

Shipped chapters: React, Next.js, Angular, Vue, Nuxt, Svelte, React Native, RxJS, NgRx, Redux Toolkit, TanStack Query, lodash, and Moment.

The scan is heuristic. It flags effect/state loops, render-time fetches, missing list identity, and full lodash or Moment imports. For memory leaks, it flags subscriptions that never tear down, `useEffect` calls that start a timer, listener, subscription, socket, or observer without returning a cleanup, and Angular, Vue, or Svelte components that add listeners or intervals and never remove them. For security, it flags DOM sinks, `eval`, Angular `bypassSecurityTrust*`, hardcoded secrets, `postMessage` without an origin check, open redirects, and vulnerable dependencies.

Tests, Storybook, Cypress, e2e, and generated files are skipped. A committed `frontend-audit.ignore` at the repo root dismisses a rule, or a rule plus a path:

```text
security.eval
react.missing-key apps/web/src/legacy/**
```

## Chrome and Lighthouse

Start Chrome yourself:

```bash
chrome --remote-debugging-port=9222
```

On Windows that executable is usually `C:\Program Files\Google\Chrome\Application\chrome.exe`.

Full and live audits read the open tab when that port accepts a connection. If it does not, the report says Chrome was not attached, and a full audit still returns the source findings. The tool does not launch a second browser. Lighthouse uses that same Chrome.

## What this version does not do

- The dependency check uses the npm advisory database only. It does not see private advisories, and it does not tell whether the vulnerable code is actually reachable in your app.
- It does not time backend APIs except for calls visible on the open Chrome tab.
- It does not find memory leaks that are not an obvious missed teardown.
- It does not find security bugs outside the known browser sinks in the playbook.
- It does not fail CI on new findings.
- It does not review UX, layout, or visual design.

## Develop

```bash
git clone git@github.com:redjonsulaj/frontend-audit-mcp.git
cd frontend-audit-mcp
npm install
npm test
npm run build
node dist/cli.mjs audit --dir <path>
```

`npm run build` compiles the workspaces and bundles them into `dist/cli.mjs`, which is the only code file published to npm.

### Releases

Every push to `main` and every pull request runs the tests and the build on Node 20, 22, and 24 ([CI workflow](.github/workflows/ci.yml)).

To release, bump the version and push the tag:

```bash
npm version patch
git push --follow-tags
```

The [publish workflow](.github/workflows/publish.yml) runs on `v*` tags. It checks that the tag matches `package.json`, runs the tests and the build, and publishes to npm with [trusted publishing](https://docs.npmjs.com/trusted-publishers). No npm token is stored in the repository, and each release gets a provenance statement linking it to the commit and workflow run that built it.
