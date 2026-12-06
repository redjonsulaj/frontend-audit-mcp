import fs from "node:fs";
import path from "node:path";

export function applySafeFixes(source: string): { text: string; changed: boolean } {
  let text = source.replace(/<a\b[^>]*>/gi, fixAnchor);
  const lines = text.split(/\r?\n/);
  let removed = false;
  const next = lines.filter((line) => {
    if (line.trim() === "debugger;") {
      removed = true;
      return false;
    }
    return true;
  });
  if (removed) text = next.join("\n");
  return { text, changed: text !== source };
}

export function ensureAuditGitignore(repoRoot: string): boolean {
  const file = path.join(repoRoot, ".gitignore");
  const entry = ".frontend-audit/";
  const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  if (current.split(/\r?\n/).some((line) => line.trim() === entry || line.trim() === ".frontend-audit")) return false;
  const suffix = current.length > 0 && !current.endsWith("\n") ? "\n" : "";
  fs.writeFileSync(file, `${current}${suffix}${entry}\n`);
  return true;
}

function fixAnchor(tag: string): string {
  if (!/target\s*=\s*["']_blank["']/.test(tag) || /noopener/.test(tag)) return tag;
  if (/rel\s*=\s*"([^"]*)"/.test(tag)) {
    return tag.replace(/rel\s*=\s*"([^"]*)"/, (_full, rel: string) => `rel="${mergeRel(rel)}"`);
  }
  if (/rel\s*=\s*'([^']*)'/.test(tag)) {
    return tag.replace(/rel\s*=\s*'([^']*)'/, (_full, rel: string) => `rel="${mergeRel(rel)}"`);
  }
  return tag.replace(/>$/, ' rel="noopener noreferrer">');
}

function mergeRel(rel: string): string {
  const parts = new Set(rel.split(/\s+/).filter(Boolean));
  parts.add("noopener");
  parts.add("noreferrer");
  return [...parts].join(" ");
}
