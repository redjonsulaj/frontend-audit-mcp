import type { Draft, FileRule, RuleContext } from "./types.js";

const SECRET_PATTERNS: { kind: string; re: RegExp }[] = [
  { kind: "aws-access-key", re: /\b(AKIA[0-9A-Z]{16})\b/g },
  { kind: "stripe-live-key", re: /\b(sk_live_[0-9A-Za-z]{16,})\b/g },
  { kind: "github-token", re: /\b(gh_pat_[0-9A-Za-z_]{20,})\b/g },
  { kind: "private-key", re: /(-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/g },
  { kind: "jwt", re: /\b(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g },
];

export const fileRules: FileRule[] = [
  { id: "react.effect-state-loop", run: effectLoops },
  { id: "react.effect-missing-cleanup", run: effectMissingCleanup },
  { id: "memory.listener-leak", run: listenerLeak },
  { id: "memory.timer-leak", run: timerLeak },
  { id: "react.render-fetch", run: renderFetch },
  { id: "react.context-identity", run: contextIdentity },
  { id: "react.missing-key", run: missingKey },
  { id: "react.manual-memo", run: manualMemo },
  { id: "next.img-element", run: nextImage },
  { id: "next.client-heavy-import", run: clientHeavyImport },
  { id: "angular.template-call", run: templateCall },
  { id: "angular.list-track", run: listTrack },
  { id: "angular.subscribe-leak", run: subscribeLeak },
  { id: "vue.watch-self", run: vueWatchSelf },
  { id: "vue.v-for-key", run: vueForKey },
  { id: "vue.deep-watch", run: vueDeepWatch },
  { id: "nuxt.plugin-component", run: nuxtPluginComponent },
  { id: "svelte.reactive-loop", run: svelteReactiveLoop },
  { id: "svelte.each-key", run: svelteEachKey },
  { id: "rn.scrollview-list", run: scrollViewList },
  { id: "rn.inline-style", run: inlineStyle },
  { id: "rxjs.nested-subscribe", run: nestedSubscribe },
  { id: "rxjs.missing-teardown", run: (source, _file, stacks) => (stacks.includes("angular") ? [] : missingTeardown(source)) },
  { id: "ngrx.select-store", run: ngrxSelectStore },
  { id: "redux.selector-object", run: reduxSelectorObject },
  { id: "tanstack.no-staletime", run: tanstackStaleTime },
  { id: "lodash.full-import", run: lodashImport },
  { id: "moment.full-import", run: momentImport },
  { id: "security.dangerously-set-html", run: (source) => lineHits(source, "security.dangerously-set-html", /dangerouslySetInnerHTML/) },
  { id: "security.inner-html", run: (source) => lineHits(source, "security.inner-html", /\.innerHTML\b|\binnerHTML\s*=/) },
  { id: "security.eval", run: (source) => lineHits(source, "security.eval", /\beval\s*\(/) },
  { id: "security.new-function", run: (source) => lineHits(source, "security.new-function", /\bnew\s+Function\s*\(/) },
  { id: "security.bypass-trust", run: (source) => lineHits(source, "security.bypass-trust", /bypassSecurityTrust[A-Za-z]*/) },
  { id: "security.postmessage", run: postMessage },
  { id: "security.open-redirect", run: openRedirect },
  { id: "security.secret", run: secrets },
  { id: "security.target-blank", run: targetBlank },
  { id: "security.debugger", run: debuggerStatement },
];

export function scannerRuleIds(): string[] {
  return [
    ...new Set([...fileRules.map((rule) => rule.id), "chrome.slow-request", "chrome.long-task", "lighthouse.opportunity", "deps.vulnerable-package"]),
  ];
}

function effectLoops(source: string): Draft[] {
  const drafts: Draft[] = [];
  const re = /useEffect\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const open = source.indexOf("(", match.index);
    const close = matchingParen(source, open);
    if (close < 0) continue;
    const body = source.slice(open, close + 1);
    const deps = body.match(/\[([\s\S]*)\]\s*\)\s*$/);
    if (!deps) continue;
    const depNames = deps[1].split(",").map((part) => part.trim().split(".")[0]?.replace(/[^A-Za-z0-9_$]/g, "") ?? "");
    for (const setCall of body.matchAll(/\bset([A-Z][A-Za-z0-9]*)\s*\(/g)) {
      const name = setCall[1];
      const state = name.charAt(0).toLowerCase() + name.slice(1);
      if (depNames.includes(state)) {
        drafts.push({ ruleId: "react.effect-state-loop", line: lineOf(source, match.index) });
        break;
      }
    }
    if (drafts.length >= 10) break;
  }
  return drafts;
}

function renderFetch(source: string, file: string): Draft[] {
  if (!/\.(tsx|jsx)$/.test(file) && !file.endsWith(".vue")) return [];
  const masked = maskCalls(source, /use(?:Effect|Callback|Memo)\s*\(/g);
  const re = /\bfetch\s*\(|\baxios\.(?:get|post|put|delete|request)\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    if (masked[match.index]) continue;
    if (isComment(lineText(source, match.index))) continue;
    return [{ ruleId: "react.render-fetch", line: lineOf(source, match.index) }];
  }
  return [];
}

function contextIdentity(source: string, file: string): Draft[] {
  if (!/\.(tsx|jsx)$/.test(file)) return [];
  return capped(source, "react.context-identity", /value=\{\{/g, 3);
}

function missingKey(source: string, file: string): Draft[] {
  if (!/\.(tsx|jsx)$/.test(file)) return [];
  const drafts: Draft[] = [];
  const re = /\.map\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const window = source.slice(match.index, match.index + 300);
    if (window.includes("<") && !window.includes("key=")) {
      drafts.push({ ruleId: "react.missing-key", line: lineOf(source, match.index) });
    }
    if (drafts.length >= 5) break;
  }
  return drafts;
}

function manualMemo(source: string): Draft[] {
  const match = source.match(/\b(?:useMemo|memo)\s*\(/);
  if (!match || match.index === undefined) return [];
  if (isComment(lineText(source, match.index))) return [];
  return [{ ruleId: "react.manual-memo", line: lineOf(source, match.index) }];
}

function nextImage(source: string, file: string): Draft[] {
  if (!/\.(tsx|jsx)$/.test(file)) return [];
  return capped(source, "next.img-element", /<img\b/g, 5);
}

function clientHeavyImport(source: string): Draft[] {
  if (!/["']use client["']/.test(source)) return [];
  const match = source.match(/from\s+["'](?:lodash|moment|chart\.js)["']/);
  if (!match || match.index === undefined) return [];
  return [{ ruleId: "next.client-heavy-import", line: lineOf(source, match.index) }];
}

const SIGNAL_FACTORY =
  /(?:readonly\s+)?([A-Za-z_$][\w$]*)\s*[:=][^;\n]*?\b(?:signal|computed|linkedSignal|input|model|toSignal|viewChild|viewChildren|contentChild|contentChildren|resource|httpResource|rxResource)(?:\.required)?\s*[<(]/g;

function signalNames(source: string): Set<string> {
  const names = new Set<string>();
  for (const match of source.matchAll(SIGNAL_FACTORY)) names.add(match[1]);
  return names;
}

function templateCall(source: string, file: string, _stacks: readonly string[], context: RuleContext): Draft[] {
  if (!file.endsWith(".html") && !file.endsWith(".ts")) return [];
  const component = file.endsWith(".html") ? context.sibling(".ts") ?? "" : source;
  const signals = signalNames(component);
  const drafts: Draft[] = [];
  const lines = source.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (isComment(line) || line.includes("@for") || line.includes("*ngFor")) continue;
    const expressions = [
      ...[...line.matchAll(/\{\{([^{}]*)\}\}/g)].map((match) => match[1]),
      ...[...line.matchAll(/\[[^\]]+\]\s*=\s*"([^"]*)"/g)].map((match) => match[1]),
    ];
    const costly = expressions.some((expression) =>
      [...expression.matchAll(/([A-Za-z_$][\w$]*)\s*\(([^()]*)\)/g)].some(([, name, args]) => {
        if (name === "$any") return false;
        return !(args.trim() === "" && signals.has(name));
      }),
    );
    if (costly) drafts.push({ ruleId: "angular.template-call", line: index + 1 });
    if (drafts.length >= 10) break;
  }
  return drafts;
}

const EFFECT_RESOURCE =
  /\bsetInterval\s*\(|\baddEventListener\s*\(|\.subscribe\s*\(|\bnew\s+(?:WebSocket|EventSource|BroadcastChannel|ResizeObserver|IntersectionObserver|MutationObserver)\s*\(|\.on\(\s*["'`]/;

function effectMissingCleanup(source: string, file: string): Draft[] {
  if (!/\.(tsx|jsx|ts|js)$/.test(file)) return [];
  const drafts: Draft[] = [];
  const re = /\buse(?:Layout)?Effect\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const open = source.indexOf("(", match.index);
    const close = matchingParen(source, open);
    if (close < 0) continue;
    const args = source.slice(open + 1, close);
    const arrow = args.indexOf("=>");
    if (arrow < 0) continue;
    const afterArrow = args.slice(arrow + 2).trimStart();
    if (!afterArrow.startsWith("{")) continue;
    const bodyStart = args.indexOf("{", arrow);
    const bodyEnd = matchingBrace(args, bodyStart);
    if (bodyEnd < 0) continue;
    const body = args.slice(bodyStart + 1, bodyEnd);
    const resource = body.match(EFFECT_RESOURCE);
    if (!resource || resource.index === undefined) continue;
    if (returnsCleanup(body)) continue;
    drafts.push({
      ruleId: "react.effect-missing-cleanup",
      line: lineOf(source, open + 1 + bodyStart + 1 + resource.index),
      detail: `${resource[0].replace(/[\s(]+$/, "").replace(/^\./, "")} is started in an effect that returns no cleanup.`,
    });
    if (drafts.length >= 10) break;
  }
  return drafts;
}

function returnsCleanup(body: string): boolean {
  let depth = 0;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (char === "{") depth += 1;
    else if (char === "}") depth -= 1;
    else if (depth === 0 && body.startsWith("return", index) && !/[\w$]/.test(body[index - 1] ?? " ")) {
      const rest = body.slice(index + 6).trimStart();
      if (rest.startsWith(";") || rest.startsWith("}") || rest === "") continue;
      return true;
    }
  }
  return false;
}

function isReactComponentFile(file: string, stacks: readonly string[]): boolean {
  return /\.(tsx|jsx)$/.test(file) && (stacks.includes("react") || stacks.includes("next") || stacks.includes("react-native"));
}

function listenerLeak(source: string, file: string, stacks: readonly string[]): Draft[] {
  if (isReactComponentFile(file, stacks) || /\buse(?:Layout)?Effect\s*\(/.test(source)) return [];
  if (!/\.(ts|js|vue|svelte)$/.test(file)) return [];
  if (/removeEventListener\s*\(/.test(source) || /AbortController|signal\s*:/.test(source)) return [];
  return lineHits(source, "memory.listener-leak", /\b(?:window|document|this\.[\w$.]+|[\w$]+)\.addEventListener\s*\(/).slice(0, 5);
}

function timerLeak(source: string, file: string, stacks: readonly string[]): Draft[] {
  if (isReactComponentFile(file, stacks) || /\buse(?:Layout)?Effect\s*\(/.test(source)) return [];
  if (!/\.(ts|js|vue|svelte)$/.test(file)) return [];
  if (/clearInterval\s*\(/.test(source)) return [];
  if (!/@Component|@Directive|defineComponent|<script|onMounted|onMount|ngOnInit|export default\s*\{/.test(source)) return [];
  return lineHits(source, "memory.timer-leak", /\bsetInterval\s*\(/).slice(0, 5);
}

function matchingBrace(source: string, open: number): number {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function listTrack(source: string): Draft[] {
  const drafts: Draft[] = [];
  for (const match of source.matchAll(/\*ngFor\s*=\s*"([^"]*)"/g)) {
    if (!match[1].includes("trackBy") && match.index !== undefined) {
      drafts.push({ ruleId: "angular.list-track", line: lineOf(source, match.index) });
    }
  }
  for (const match of source.matchAll(/@for\s*\(([\s\S]*?)\)\s*\{/g)) {
    if (!/\btrack\b/.test(match[1]) && match.index !== undefined) {
      drafts.push({ ruleId: "angular.list-track", line: lineOf(source, match.index) });
    }
  }
  return drafts.slice(0, 10);
}

interface SubscribeCall {
  index: number;
  close: number;
}

function subscribeCalls(source: string): SubscribeCall[] {
  const calls: SubscribeCall[] = [];
  for (const match of source.matchAll(/\.subscribe\s*\(/g)) {
    if (match.index === undefined) continue;
    const open = source.indexOf("(", match.index);
    calls.push({ index: match.index, close: matchingParen(source, open) });
  }
  return calls;
}

function nestedOuters(calls: SubscribeCall[]): SubscribeCall[] {
  return calls.filter((outer) => outer.close > 0 && calls.some((inner) => inner.index > outer.index && inner.index < outer.close));
}

/** Subscribe calls that are neither nested inside another subscribe nor the outer call of a nested pair. */
function standaloneSubscriptions(source: string): SubscribeCall[] {
  const calls = subscribeCalls(source);
  const outers = nestedOuters(calls);
  return calls.filter(
    (call) => !outers.includes(call) && !calls.some((outer) => outer.close > 0 && call.index > outer.index && call.index < outer.close),
  );
}

const TEARDOWN = /unsubscribe\s*\(|takeUntil(?:Destroyed)?\s*\(|firstValueFrom\s*\(|lastValueFrom\s*\(|\btake\s*\(\s*1\s*\)|\bfirst\s*\(\s*\)/;

function subscribeLeak(source: string, _file: string, stacks: readonly string[]): Draft[] {
  if (!stacks.includes("angular") || TEARDOWN.test(source)) return [];
  return standaloneSubscriptions(source)
    .slice(0, 5)
    .map((call) => ({ ruleId: "angular.subscribe-leak", line: lineOf(source, call.index) }));
}

function missingTeardown(source: string): Draft[] {
  if (TEARDOWN.test(source)) return [];
  return standaloneSubscriptions(source)
    .slice(0, 5)
    .map((call) => ({ ruleId: "rxjs.missing-teardown", line: lineOf(source, call.index) }));
}

function nestedSubscribe(source: string): Draft[] {
  return nestedOuters(subscribeCalls(source))
    .slice(0, 5)
    .map((call) => ({ ruleId: "rxjs.nested-subscribe", line: lineOf(source, call.index) }));
}

function vueWatchSelf(source: string): Draft[] {
  const re = /watch\s*\(\s*(?:\(\s*\)\s*=>\s*)?([A-Za-z_][A-Za-z0-9_]*)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const name = match[1];
    const slice = source.slice(match.index, match.index + 400);
    if (new RegExp(`\\b${name}\\.value\\s*=`).test(slice)) {
      return [{ ruleId: "vue.watch-self", line: lineOf(source, match.index) }];
    }
  }
  return [];
}

function vueForKey(source: string): Draft[] {
  return capped(source, "vue.v-for-key", /<[^>]*\bv-for=(?:["'][^"']*["']|\{[^}]*\})[^>]*>/g, 10).filter((draft) => {
    const line = source.split(/\r?\n/)[draft.line - 1] ?? "";
    return !line.includes(":key") && !line.includes("v-bind:key");
  });
}

function vueDeepWatch(source: string, file: string): Draft[] {
  if (!file.endsWith(".vue") && !file.endsWith(".ts") && !file.endsWith(".js")) return [];
  return capped(source, "vue.deep-watch", /deep\s*:\s*true/g, 5);
}

function nuxtPluginComponent(source: string, file: string): Draft[] {
  if (!file.replaceAll("\\", "/").includes("/plugins/")) return [];
  const match = source.match(/import\s+[^;]*\.vue["']/);
  if (!match || match.index === undefined) return [];
  return [{ ruleId: "nuxt.plugin-component", line: lineOf(source, match.index) }];
}

function svelteReactiveLoop(source: string, file: string): Draft[] {
  if (!file.endsWith(".svelte")) return [];
  const match = source.match(/\$:\s*([A-Za-z_][\w]*)\s*=[\s\S]{0,80}?\b\1\b/);
  if (!match || match.index === undefined) return [];
  return [{ ruleId: "svelte.reactive-loop", line: lineOf(source, match.index) }];
}

function svelteEachKey(source: string, file: string): Draft[] {
  if (!file.endsWith(".svelte")) return [];
  const drafts: Draft[] = [];
  for (const match of source.matchAll(/\{#each\s+[^}]+\}/g)) {
    if (!match[0].includes("(") && match.index !== undefined) {
      drafts.push({ ruleId: "svelte.each-key", line: lineOf(source, match.index) });
    }
  }
  return drafts.slice(0, 10);
}

function scrollViewList(source: string): Draft[] {
  if (!source.includes("ScrollView") || !source.includes(".map(")) return [];
  if (source.includes("FlatList") || source.includes("FlashList")) return [];
  return [{ ruleId: "rn.scrollview-list", line: lineOf(source, source.indexOf("ScrollView")) }];
}

function inlineStyle(source: string): Draft[] {
  if (!source.includes("FlatList") && !source.includes("FlashList")) return [];
  return capped(source, "rn.inline-style", /style=\{\{/g, 3);
}

function ngrxSelectStore(source: string): Draft[] {
  return capped(source, "ngrx.select-store", /\.select\(\s*\(?\s*state\s*\)?\s*=>\s*state\b/g, 5);
}

function reduxSelectorObject(source: string): Draft[] {
  return capped(source, "redux.selector-object", /useSelector\(\s*\(?\s*state\s*\)?\s*=>\s*\(?\s*\{/g, 5);
}

function tanstackStaleTime(source: string): Draft[] {
  const drafts: Draft[] = [];
  const re = /useQuery\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const open = source.indexOf("(", match.index);
    const close = matchingParen(source, open);
    const body = close > open ? source.slice(open, close + 1) : source.slice(open, open + 400);
    if (!body.includes("staleTime")) drafts.push({ ruleId: "tanstack.no-staletime", line: lineOf(source, match.index) });
    if (drafts.length >= 5) break;
  }
  return drafts;
}

function lodashImport(source: string): Draft[] {
  return capped(source, "lodash.full-import", /import\s+(?:\*\s+as\s+\w+|[_$]\w*|\w+)\s+from\s+["']lodash["']/g, 5);
}

function momentImport(source: string): Draft[] {
  return capped(source, "moment.full-import", /(?:from\s+["']moment["']|require\(\s*["']moment["']\s*\))/g, 5);
}

function postMessage(source: string): Draft[] {
  const lines = source.split(/\r?\n/);
  const drafts: Draft[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!/addEventListener\(\s*["']message["']/.test(lines[index])) continue;
    const window = lines.slice(index, index + 20).join("\n");
    if (!window.includes("origin")) drafts.push({ ruleId: "security.postmessage", line: index + 1 });
    if (drafts.length >= 5) break;
  }
  return drafts;
}

function openRedirect(source: string): Draft[] {
  const drafts: Draft[] = [];
  const lines = source.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (isComment(line)) continue;
    if (/location(?:\.href)?\s*=/.test(line) && !/=\s*["'`]https?:/.test(line) && !/=\s*["'`]\/[^"'`]*["'`]/.test(line)) {
      drafts.push({ ruleId: "security.open-redirect", line: index + 1 });
    }
  }
  return drafts.slice(0, 5);
}

function secrets(source: string): Draft[] {
  const drafts: Draft[] = [];
  for (const pattern of SECRET_PATTERNS) {
    pattern.re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.re.exec(source))) {
      if (isComment(lineText(source, match.index))) continue;
      drafts.push({
        ruleId: "security.secret",
        line: lineOf(source, match.index),
        secretKind: pattern.kind,
        secretValue: match[1],
        detail: pattern.kind,
      });
      if (drafts.length >= 10) return drafts;
    }
  }
  return drafts;
}

function targetBlank(source: string): Draft[] {
  const drafts: Draft[] = [];
  for (const match of source.matchAll(/<a\b[^>]*>/gi)) {
    const tag = match[0];
    if (/target\s*=\s*["']_blank["']/.test(tag) && !/noopener/.test(tag) && match.index !== undefined) {
      drafts.push({ ruleId: "security.target-blank", line: lineOf(source, match.index) });
    }
  }
  return drafts.slice(0, 20);
}

function debuggerStatement(source: string): Draft[] {
  const drafts: Draft[] = [];
  const lines = source.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].trim() === "debugger;") drafts.push({ ruleId: "security.debugger", line: index + 1 });
  }
  return drafts.slice(0, 10);
}

function lineHits(source: string, ruleId: string, pattern: RegExp): Draft[] {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const re = new RegExp(pattern.source, flags);
  const drafts: Draft[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    if (isComment(lineText(source, match.index))) continue;
    drafts.push({ ruleId, line: lineOf(source, match.index) });
    if (drafts.length >= 10) break;
  }
  return drafts;
}

function capped(source: string, ruleId: string, pattern: RegExp, limit: number): Draft[] {
  return lineHits(source, ruleId, pattern).slice(0, limit);
}

export function lineOf(source: string, index: number): number {
  let line = 1;
  for (let cursor = 0; cursor < index && cursor < source.length; cursor += 1) {
    if (source.charCodeAt(cursor) === 10) line += 1;
  }
  return line;
}

function lineText(source: string, index: number): string {
  const start = source.lastIndexOf("\n", index - 1) + 1;
  const end = source.indexOf("\n", index);
  return source.slice(start, end === -1 ? source.length : end);
}

function isComment(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*") || trimmed.startsWith("<!--");
}

function matchingParen(source: string, open: number): number {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function maskCalls(source: string, pattern: RegExp): boolean[] {
  const masked = new Array<boolean>(source.length).fill(false);
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source))) {
    const open = source.indexOf("(", match.index);
    const close = matchingParen(source, open);
    if (close < 0) continue;
    for (let index = match.index; index <= close; index += 1) masked[index] = true;
  }
  return masked;
}

export function extractUrls(source: string, file: string): { file: string; line: number; value: string }[] {
  const hits: { file: string; line: number; value: string }[] = [];
  const re = /["'`](\/api\/[^"'`\s]+)["'`]|["'`](https?:\/\/[^"'`\s]+)["'`]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const value = match[1] ?? match[2];
    if (!value) continue;
    hits.push({ file, line: lineOf(source, match.index), value });
    if (hits.length >= 50) break;
  }
  return hits;
}
