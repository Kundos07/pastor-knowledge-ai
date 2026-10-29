"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";
import {
  applyThemePreference,
  isThemePreference,
  nextThemePreference,
  THEME_STORAGE_KEY,
} from "../../lib/theme.mjs";

type ThemePreference = "system" | "light" | "dark";
const THEME_CHANGE_EVENT = "pastor-theme-change";

function getStorage() {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function getCurrentPreference(): ThemePreference {
  const preference = document.documentElement.dataset.themePreference;
  return isThemePreference(preference) ? preference : "system";
}

function getServerPreference(): ThemePreference {
  return "system";
}

function subscribeToTheme(onChange: () => void) {
  function onStorageChange(event: StorageEvent) {
    if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
    const nextPreference =
      event.newValue === null
        ? "system"
        : isThemePreference(event.newValue)
          ? event.newValue
          : null;
    if (!nextPreference) return;

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    applyThemePreference(nextPreference, {
      root: document.documentElement,
      storage: getStorage(),
      systemPrefersDark: mediaQuery.matches,
      persist: false,
    });
    onChange();
  }

  window.addEventListener(THEME_CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorageChange);
  return () => {
    window.removeEventListener(THEME_CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorageChange);
  };
}

export default function ThemeToggle() {
  const preference = useSyncExternalStore(
    subscribeToTheme,
    getCurrentPreference,
    getServerPreference,
  );

  useLayoutEffect(() => {
    const root = document.documentElement;
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const currentPreference = getCurrentPreference();

    applyThemePreference(currentPreference, {
      root,
      systemPrefersDark: mediaQuery.matches,
      persist: false,
    });

    function onSystemThemeChange(event: MediaQueryListEvent) {
      if (getCurrentPreference() !== "system") return;
      applyThemePreference("system", {
        root,
        systemPrefersDark: event.matches,
        persist: false,
      });
      window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
    }

    mediaQuery.addEventListener("change", onSystemThemeChange);
    return () => {
      mediaQuery.removeEventListener("change", onSystemThemeChange);
    };
  }, []);

  const nextPreference = nextThemePreference(preference);
  const icon =
    preference === "light" ? (
      <svg aria-hidden="true" className="size-4" fill="none" viewBox="0 0 20 20">
        <circle cx="10" cy="10" r="3.25" stroke="currentColor" strokeWidth="1.5" />
        <path d="M10 2.5v1.25m0 12.5v1.25m7.5-7.5h-1.25m-12.5 0H2.5m12.8-5.3-.88.88m-8.84 8.84-.88.88m11.2 0-.88-.88m-8.84-8.84-.88-.88" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" />
      </svg>
    ) : preference === "dark" ? (
      <svg aria-hidden="true" className="size-4" fill="none" viewBox="0 0 20 20">
        <path d="M16.4 12.2A7.1 7.1 0 0 1 7.8 3.6a7.25 7.25 0 1 0 8.6 8.6Z" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
      </svg>
    ) : (
      <svg aria-hidden="true" className="size-4" fill="none" viewBox="0 0 20 20">
        <rect x="3" y="3.75" width="14" height="9.5" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
        <path d="M7 16.25h6m-3-3v3" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" />
      </svg>
    );

  function changeTheme() {
    const root = document.documentElement;
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    applyThemePreference(nextPreference, {
      root,
      storage: getStorage(),
      systemPrefersDark: mediaQuery.matches,
    });
    window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
  }

  return (
    <button
      aria-label={`Color theme: ${preference}. Activate to switch to ${nextPreference}.`}
      className="theme-toggle"
      onClick={changeTheme}
      title={`Theme: ${preference}. Switch to ${nextPreference}.`}
      type="button"
    >
      {icon}
      <span className="theme-toggle-label">{preference}</span>
    </button>
  );
}
