import fs from "node:fs";
import path from "node:path";

const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".git",
  ".next",
  ".nuxt",
  ".angular",
  ".svelte-kit",
  "out",
  ".frontend-audit",
  "android",
  "ios",
  "cypress",
  "e2e",
  ".storybook",
  "generated",
  "__tests__",
  "__mocks__",
  "storybook-static",
]);

const SOURCE_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".vue", ".html", ".svelte"]);

export function listSourceFiles(root: string, scope: string, maxFiles: number): { files: string[]; truncated: boolean } {
  const files: string[] = [];
  const start = scope.startsWith(root) ? scope : root;
  if (fs.existsSync(start) && fs.statSync(start).isFile()) {
    return isSource(start) ? { files: [start], truncated: false } : { files: [], truncated: false };
  }
  const truncated = walk(start, files, maxFiles);
  return { files, truncated };
}

function walk(directory: string, files: string[], maxFiles: number): boolean {
  if (files.length >= maxFiles) return true;
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    if (files.length >= maxFiles) return true;
    if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (walk(full, files, maxFiles)) return true;
      continue;
    }
    if (isSource(full)) files.push(full);
  }
  return false;
}

function isSource(file: string): boolean {
  const base = path.basename(file);
  if (base.endsWith(".d.ts") || base.endsWith(".min.js")) return false;
  if (/\.(spec|test|stories)\.[cm]?[jt]sx?$/.test(base)) return false;
  return SOURCE_EXT.has(path.extname(base));
}

export function toPosix(file: string): string {
  return file.replaceAll("\\", "/");
}
