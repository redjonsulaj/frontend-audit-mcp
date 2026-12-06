export const BLIND_SPOTS = [
  "The dependency check covers npm packages in the lockfile against the npm advisory database, the same data npm audit uses. It does not check private advisories or packages outside the lockfile.",
  "It does not time backend APIs except for calls visible on the open Chrome tab.",
  "It does not find memory leaks that are not an obvious missed teardown.",
  "It does not find security bugs outside the known browser sinks in the playbook.",
  "It does not fail CI on new findings.",
];

export const DEFAULT_BUDGET_MS = 5 * 60 * 1000;
export const QUICK_BUDGET_MS = 60 * 1000;
export const QUICK_MAX_FILES = 1_500;
export const DEFAULT_CHROME_PORT = 9222;
