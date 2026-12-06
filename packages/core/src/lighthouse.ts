import type { Draft, LighthouseInfo } from "./types.js";

/** Lighthouse is an optional dependency that npm skips on Node older than 22.19, so it is resolved only at runtime. */
const LIGHTHOUSE_MODULE: string = "lighthouse";

interface LighthouseAudit {
  title?: string;
  description?: string;
  score?: number | null;
  numericValue?: number;
  scoreDisplayMode?: string;
}

export async function runLighthouse(
  url: string,
  port: number,
  categories: string[],
  remainingMs: number,
): Promise<{ info: LighthouseInfo; drafts: Draft[] }> {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 19)) {
    return { info: { ran: false, detail: `Lighthouse needs Node 22.19 or newer. This is Node ${process.versions.node}.` }, drafts: [] };
  }
  if (remainingMs < 60_000) {
    return { info: { ran: false, detail: "Lighthouse was skipped because less than 60 seconds remained in the budget." }, drafts: [] };
  }
  try {
    const imported = (await import(LIGHTHOUSE_MODULE).catch(() => {
      throw new Error("the lighthouse package is not installed");
    })) as { default?: (target: string, flags: unknown, config: unknown) => Promise<{ lhr?: { audits?: Record<string, LighthouseAudit> } }> };
    const lighthouse = imported.default;
    if (!lighthouse) throw new Error("Lighthouse did not load");
    const result = await lighthouse(url, { port, logLevel: "error", output: "json" }, {
      extends: "lighthouse:default",
      settings: { onlyCategories: categories },
    });
    const audits = result.lhr?.audits ?? {};
    const drafts: Draft[] = [];
    for (const audit of Object.values(audits)) {
      if (audit.score === null || audit.score === undefined || audit.score >= 0.9) continue;
      if (audit.scoreDisplayMode === "informative" || audit.scoreDisplayMode === "manual" || audit.scoreDisplayMode === "notApplicable") continue;
      const description = strip(audit.description ?? "");
      drafts.push({
        ruleId: "lighthouse.opportunity",
        line: 1,
        detail: `${audit.title ?? "Lighthouse"}: ${description}`.slice(0, 500),
      });
      if (drafts.length >= 15) break;
    }
    const local = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?\//.test(url);
    const note = local
      ? " This is a local URL. A dev server ships unminified code, so payload, minify, and unused-code results will not match production. Score a production build for real numbers (for example vite preview or a served ng build)."
      : "";
    return { info: { ran: true, detail: `Lighthouse ran on ${url}.${note}` }, drafts };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Lighthouse failed";
    return { info: { ran: false, detail: `Lighthouse did not finish: ${message}` }, drafts: [] };
  }
}

function strip(value: string): string {
  return value
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/\s*Learn (?:more|how)[^.]*\.?\s*$/i, "")
    .trim();
}
