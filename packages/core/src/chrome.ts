import type { ChromeInfo, Draft } from "./types.js";

export interface UrlHit {
  file: string;
  line: number;
  value: string;
}

interface ResourceTiming {
  name: string;
  duration: number;
}

interface PageTarget {
  type?: string;
  url?: string;
  webSocketDebuggerUrl?: string;
}

export async function inspectChrome(
  port: number,
  remainingMs: number,
  urls: UrlHit[],
): Promise<{ info: ChromeInfo; drafts: Draft[] }> {
  if (remainingMs < 3_000) {
    return { info: { attached: false, detail: "Chrome was not checked because the time budget was almost gone." }, drafts: [] };
  }
  let pages: PageTarget[] = [];
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(800) });
    if (!response.ok) throw new Error(`Chrome responded with ${response.status}`);
    pages = (await response.json()) as PageTarget[];
  } catch {
    return {
      info: { attached: false, detail: `Chrome was not attached. Start it with --remote-debugging-port=${port} and open the page you want checked.` },
      drafts: [],
    };
  }
  const page = pages.find((target) => target.type === "page" && target.webSocketDebuggerUrl && target.url && !target.url.startsWith("chrome") && !target.url.startsWith("devtools"));
  if (!page?.webSocketDebuggerUrl || !page.url) {
    return { info: { attached: false, detail: "Chrome is running, but no page tab is open." }, drafts: [] };
  }
  try {
    const sample = await evaluate(page.webSocketDebuggerUrl);
    return { info: { attached: true, detail: "Read the active Chrome tab.", pageUrl: page.url }, drafts: toDrafts(sample, urls) };
  } catch {
    return { info: { attached: true, detail: "Chrome is open, but the tab timings could not be read.", pageUrl: page.url }, drafts: [] };
  }
}

async function evaluate(wsUrl: string): Promise<{ resources: ResourceTiming[]; longtasks: ResourceTiming[] }> {
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), 2_000);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      resolve();
    });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("socket"));
    });
  });
  try {
    const value = await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout")), 4_000);
      ws.addEventListener("message", (event) => {
        const message = JSON.parse(String(event.data)) as { id?: number; result?: { result?: { value?: unknown } } };
        if (message.id !== 1) return;
        clearTimeout(timer);
        resolve(message.result?.result?.value);
      });
      ws.send(JSON.stringify({
        id: 1,
        method: "Runtime.evaluate",
        params: {
          returnByValue: true,
          expression: `(() => {
            const resources = performance.getEntriesByType("resource").map((entry) => ({ name: entry.name, duration: entry.duration })).sort((a, b) => b.duration - a.duration).slice(0, 15);
            const longtasks = performance.getEntriesByType("longtask").map((entry) => ({ name: entry.name, duration: entry.duration })).slice(0, 5);
            return { resources, longtasks };
          })()`,
        },
      }));
    });
    const sample = value as { resources?: ResourceTiming[]; longtasks?: ResourceTiming[] } | undefined;
    return { resources: sample?.resources ?? [], longtasks: sample?.longtasks ?? [] };
  } finally {
    ws.close();
  }
}

function toDrafts(sample: { resources: ResourceTiming[]; longtasks: ResourceTiming[] }, urls: UrlHit[]): Draft[] {
  const drafts: Draft[] = [];
  for (const resource of sample.resources) {
    if (resource.duration < 300) continue;
    const hit = urls.find((item) => resource.name.includes(item.value) || item.value.includes(pathOf(resource.name)));
    drafts.push({
      ruleId: "chrome.slow-request",
      line: hit?.line ?? 1,
      file: hit?.file ?? "(open tab)",
      detail: hit
        ? `${Math.round(resource.duration)}ms on ${resource.name}, matched ${hit.file}`
        : `${Math.round(resource.duration)}ms on ${resource.name}. Attribution unknown.`,
    });
    if (drafts.length >= 8) break;
  }
  for (const task of sample.longtasks) {
    if (task.duration < 50) continue;
    drafts.push({
      ruleId: "chrome.long-task",
      line: 1,
      file: "(open tab)",
      detail: `${Math.round(task.duration)}ms long task. Attribution unknown.`,
    });
  }
  return drafts;
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

export async function activePageUrl(port: number): Promise<string | undefined> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(800) });
    const pages = (await response.json()) as PageTarget[];
    return pages.find((target) => target.type === "page" && target.url && !target.url.startsWith("chrome"))?.url;
  } catch {
    return undefined;
  }
}
