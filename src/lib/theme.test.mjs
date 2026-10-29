import assert from "node:assert/strict";
import vm from "node:vm";
import test from "node:test";
import {
  applyThemePreference,
  nextThemePreference,
  resolveTheme,
  THEME_BOOTSTRAP_SCRIPT,
  THEME_PREFERENCES,
  THEME_STORAGE_KEY,
} from "./theme.mjs";

test("resolves explicit and operating-system theme preferences", () => {
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("dark", false), "dark");
  assert.equal(resolveTheme("system", false), "light");
  assert.equal(resolveTheme("system", true), "dark");
});

test("cycles through system, light, and dark preferences", () => {
  assert.deepEqual(THEME_PREFERENCES, ["system", "light", "dark"]);
  assert.equal(nextThemePreference("system"), "light");
  assert.equal(nextThemePreference("light"), "dark");
  assert.equal(nextThemePreference("dark"), "system");
});

test("applies and persists explicit preferences, and clears system preference", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const root = { dataset: {}, style: {} };

  assert.equal(
    applyThemePreference("dark", {
      root,
      storage,
      systemPrefersDark: false,
    }),
    "dark",
  );
  assert.equal(root.dataset.themePreference, "dark");
  assert.equal(root.dataset.theme, "dark");
  assert.equal(root.style.colorScheme, "dark");
  assert.equal(values.get(THEME_STORAGE_KEY), "dark");

  applyThemePreference("system", {
    root,
    storage,
    systemPrefersDark: false,
  });
  assert.equal(root.dataset.theme, "light");
  assert.equal(values.has(THEME_STORAGE_KEY), false);
});

test("system preference follows operating-system changes without being persisted", () => {
  const values = new Map();
  const storage = {
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const root = { dataset: {}, style: {} };

  applyThemePreference("system", {
    root,
    storage,
    systemPrefersDark: false,
  });
  assert.equal(root.dataset.theme, "light");

  applyThemePreference("system", {
    root,
    storage,
    systemPrefersDark: true,
    persist: false,
  });
  assert.equal(root.dataset.theme, "dark");
  assert.equal(values.has(THEME_STORAGE_KEY), false);
});

test("still applies the theme when browser storage throws", () => {
  const root = { dataset: {}, style: {} };
  const storage = {
    setItem() {
      throw new Error("storage unavailable");
    },
  };

  assert.equal(
    applyThemePreference("light", {
      root,
      storage,
      systemPrefersDark: true,
    }),
    "light",
  );
  assert.equal(root.dataset.themePreference, "light");
});

function runBootstrap({ storedPreference, systemPrefersDark }) {
  const root = { dataset: {}, style: {} };
  const context = {
    document: { documentElement: root },
    window: {
      matchMedia: () => ({ matches: systemPrefersDark }),
    },
    localStorage: {
      getItem: () => storedPreference,
    },
  };

  vm.runInNewContext(THEME_BOOTSTRAP_SCRIPT, context);
  return root;
}

test("pre-paint bootstrap uses system preference on first visit", () => {
  const lightRoot = runBootstrap({
    storedPreference: null,
    systemPrefersDark: false,
  });
  const darkRoot = runBootstrap({
    storedPreference: null,
    systemPrefersDark: true,
  });

  assert.equal(lightRoot.dataset.themePreference, "system");
  assert.equal(lightRoot.dataset.theme, "light");
  assert.equal(darkRoot.dataset.theme, "dark");
});

test("pre-paint bootstrap restores valid explicit preferences", () => {
  const root = runBootstrap({
    storedPreference: "dark",
    systemPrefersDark: false,
  });

  assert.equal(root.dataset.themePreference, "dark");
  assert.equal(root.dataset.theme, "dark");
  assert.equal(root.style.colorScheme, "dark");
});

test("pre-paint bootstrap falls back to system for invalid or unavailable storage", () => {
  const invalidRoot = runBootstrap({
    storedPreference: "invalid",
    systemPrefersDark: true,
  });
  const storageFailureRoot = {
    dataset: {},
    style: {},
  };
  const context = {
    document: { documentElement: storageFailureRoot },
    window: { matchMedia: () => ({ matches: false }) },
    localStorage: {
      getItem() {
        throw new Error("storage unavailable");
      },
    },
  };

  vm.runInNewContext(THEME_BOOTSTRAP_SCRIPT, context);
  assert.equal(invalidRoot.dataset.themePreference, "system");
  assert.equal(invalidRoot.dataset.theme, "dark");
  assert.equal(storageFailureRoot.dataset.theme, "light");
});
