export const THEME_STORAGE_KEY = "pastor-knowledge-theme";

export const THEME_PREFERENCES = ["system", "light", "dark"];

/**
 * @typedef {"system" | "light" | "dark"} ThemePreference
 */

/**
 * @param {unknown} value
 * @returns {value is ThemePreference}
 */
export function isThemePreference(value) {
  return THEME_PREFERENCES.includes(value);
}

/**
 * @param {ThemePreference} preference
 * @param {boolean} systemPrefersDark
 * @returns {"light" | "dark"}
 */
export function resolveTheme(preference, systemPrefersDark) {
  if (preference === "light" || preference === "dark") return preference;
  return systemPrefersDark ? "dark" : "light";
}

/**
 * @param {ThemePreference} preference
 * @returns {ThemePreference}
 */
export function nextThemePreference(preference) {
  const index = THEME_PREFERENCES.indexOf(preference);
  return THEME_PREFERENCES[(index + 1) % THEME_PREFERENCES.length];
}

/**
 * @param {ThemePreference} preference
 * @param {{
 *   root: HTMLElement | { dataset: Record<string, string>, style: { colorScheme?: string } },
 *   storage?: Pick<Storage, "setItem" | "removeItem">,
 *   systemPrefersDark: boolean,
 *   persist?: boolean
 * }} options
 * @returns {"light" | "dark"}
 */
export function applyThemePreference(
  preference,
  { root, storage, systemPrefersDark, persist = true },
) {
  const selectedPreference = isThemePreference(preference)
    ? preference
    : "system";
  const theme = resolveTheme(selectedPreference, systemPrefersDark);

  root.dataset.themePreference = selectedPreference;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;

  if (persist) {
    try {
      if (selectedPreference === "system") {
        storage?.removeItem(THEME_STORAGE_KEY);
      } else {
        storage?.setItem(THEME_STORAGE_KEY, selectedPreference);
      }
    } catch {
      // The selected theme still applies when browser storage is unavailable.
    }
  }

  return theme;
}

export const THEME_BOOTSTRAP_SCRIPT = `(()=>{var r=document.documentElement,p="system";try{var s=localStorage.getItem("${THEME_STORAGE_KEY}");if(s==="light"||s==="dark")p=s}catch{}var d=window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches;r.dataset.themePreference=p;var t=p==="system"?(d?"dark":"light"):p;r.dataset.theme=t;r.style.colorScheme=t})()`;
