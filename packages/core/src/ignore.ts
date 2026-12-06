import fs from "node:fs";
import path from "node:path";

export interface IgnoreRule {
  id: string;
  glob?: string;
}

export function loadIgnore(repoRoot: string): IgnoreRule[] {
  const file = path.join(repoRoot, "frontend-audit.ignore");
  if (!fs.existsSync(file)) return [];
  const rules: IgnoreRule[] = [];
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const [id, ...rest] = trimmed.split(/\s+/);
    rules.push(rest.length > 0 ? { id, glob: rest.join(" ") } : { id });
  }
  return rules;
}

export function isIgnored(rules: IgnoreRule[], ruleId: string, relativeFile: string): boolean {
  const file = relativeFile.replaceAll("\\", "/");
  return rules.some((rule) => (rule.id === ruleId || rule.id === "*") && (!rule.glob || matchGlob(rule.glob, file)));
}

function matchGlob(glob: string, file: string): boolean {
  const source = glob.replaceAll("\\", "/");
  let pattern = "";
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === "*" && source[index + 1] === "*") {
      pattern += ".*";
      index += 1;
      if (source[index + 1] === "/") index += 1;
      continue;
    }
    if (char === "*") {
      pattern += "[^/]*";
      continue;
    }
    pattern += /[.+^${}()|[\]\\]/.test(char) ? `\\${char}` : char;
  }
  return new RegExp(`^${pattern}$`).test(file);
}
