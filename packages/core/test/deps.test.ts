import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { readLockfile, type Advisory } from "../src/deps.ts";
import { runAudit } from "../src/index.ts";

function tempRepo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "frontend-audit-deps-"));
  fs.mkdirSync(path.join(root, ".git"));
  return root;
}

const advisories: Record<string, Advisory[]> = {
  lodash: [
    { id: 1, url: "https://github.com/advisories/GHSA-test-1", title: "Prototype Pollution in lodash", severity: "high", vulnerable_versions: "<4.17.21" },
  ],
  minimist: [
    { id: 2, url: "https://github.com/advisories/GHSA-test-2", title: "Prototype Pollution in minimist", severity: "critical", vulnerable_versions: "<1.2.6" },
  ],
  "@scope/tool": [
    { id: 3, url: "https://github.com/advisories/GHSA-test-3", title: "ReDoS in tool", severity: "moderate", vulnerable_versions: ">=2.0.0 <2.1.0" },
  ],
};

test("reads npm, pnpm, and yarn lockfiles", () => {
  const root = tempRepo();
  fs.writeFileSync(
    path.join(root, "pnpm-lock.yaml"),
    "lockfileVersion: '9.0'\n\npackages:\n\n  lodash@4.17.15:\n    resolution: {integrity: x}\n\n  '@scope/tool@2.0.5':\n    resolution: {integrity: y}\n\nsnapshots:\n\n  lodash@4.17.15: {}\n",
  );
  assert.deepEqual(
    readLockfile(path.join(root, "pnpm-lock.yaml")).map((item) => `${item.name}@${item.version}`),
    ["lodash@4.17.15", "@scope/tool@2.0.5"],
  );

  fs.writeFileSync(
    path.join(root, "yarn.lock"),
    '# yarn lockfile v1\n\n"@scope/tool@^2.0.0":\n  version "2.0.5"\n\nlodash@^4.17.0, lodash@^4.17.15:\n  version "4.17.15"\n',
  );
  assert.deepEqual(
    readLockfile(path.join(root, "yarn.lock")).map((item) => `${item.name}@${item.version}`),
    ["@scope/tool@2.0.5", "lodash@4.17.15"],
  );
});

test("flags vulnerable lockfile packages with advisory severity and direct or transitive", async () => {
  const root = tempRepo();
  fs.writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ dependencies: { react: "19.3.1", lodash: "^4.17.15" }, devDependencies: { "@scope/tool": "^2.0.0" } }),
  );
  fs.writeFileSync(
    path.join(root, "package-lock.json"),
    JSON.stringify(
      {
        lockfileVersion: 3,
        packages: {
          "": { name: "app" },
          "node_modules/react": { version: "19.3.1" },
          "node_modules/lodash": { version: "4.17.15" },
          "node_modules/@scope/tool": { version: "2.0.5", dev: true },
          "node_modules/@scope/tool/node_modules/minimist": { version: "1.2.5", dev: true },
          "node_modules/minimist": { version: "1.2.8" },
        },
      },
      null,
      2,
    ),
  );
  const sent: Record<string, string[]>[] = [];
  const result = await runAudit({
    dir: root,
    chrome: "off",
    advisoryFetcher: async (body) => {
      sent.push(body);
      return Object.fromEntries(Object.keys(body).filter((name) => advisories[name]).map((name) => [name, advisories[name]]));
    },
  });
  assert.equal(result.dependencies.ran, true);
  assert.match(result.dependencies.detail, /Checked 5 packages from package-lock\.json.*3 vulnerable/);
  assert.deepEqual(sent[0].minimist.sort(), ["1.2.5", "1.2.8"]);

  const deps = result.apps[0].findings.filter((item) => item.ruleId === "deps.vulnerable-package");
  const byPackage = Object.fromEntries(deps.map((item) => [item.detail?.split(",")[0], item]));
  assert.equal(Object.keys(byPackage).length, 3);
  assert.equal(byPackage["minimist@1.2.5"].severity, "high");
  assert.match(byPackage["minimist@1.2.5"].detail ?? "", /transitive dev dependency/);
  assert.equal(byPackage["lodash@4.17.15"].severity, "high");
  assert.match(byPackage["lodash@4.17.15"].detail ?? "", /direct dependency/);
  assert.equal(byPackage["@scope/tool@2.0.5"].severity, "medium");
  assert.equal(byPackage["lodash@4.17.15"].file, "package-lock.json");
  assert.ok(byPackage["lodash@4.17.15"].line > 1);
  assert.equal(byPackage["lodash@4.17.15"].docs[0].url, "https://github.com/advisories/GHSA-test-1");
  assert.equal(deps.some((item) => item.detail?.startsWith("minimist@1.2.8")), false);

  const html = fs.readFileSync(path.join(result.reportDir, "report.html"), "utf8");
  assert.match(html, /Dependencies: Checked 5 packages/);
});

test("dependency check is off in quick mode and reports an unreachable registry without failing", async () => {
  const root = tempRepo();
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { react: "19.3.1" } }));
  fs.writeFileSync(path.join(root, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: { "node_modules/react": { version: "19.3.1" } } }));
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    throw new Error("offline");
  };
  const quick = await runAudit({ dir: root, mode: "quick", advisoryFetcher: fetcher });
  assert.equal(calls, 0);
  assert.match(quick.dependencies.detail, /not used in quick mode/);

  const full = await runAudit({ dir: root, chrome: "off", advisoryFetcher: fetcher });
  assert.equal(calls, 1);
  assert.equal(full.dependencies.ran, false);
  assert.match(full.dependencies.detail, /Could not reach the npm advisory database \(offline\)/);
});
