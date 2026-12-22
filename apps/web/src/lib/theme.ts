"use client";

import { flushSync } from "react-dom";

export const THEME_STORAGE_KEY = "sp_theme";
export const THEME_COOKIE_MAX_AGE = 31536000; // 1 year

function writeThemeCookie(mode: "dark" | "light"): void {
  try {
    document.cookie = `${THEME_STORAGE_KEY}=${mode}; path=/; max-age=${THEME_COOKIE_MAX_AGE}; SameSite=Lax`;
  } catch {}
}

export function isDarkThemeActive(): boolean {
  if (typeof document === "undefined") return true;
  if (document.documentElement.classList.contains("dark-mode")) return true;
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light") return false;
    if (stored === "dark") return true;
  } catch {}
  return false;
}

export function applyTheme(nextDark: boolean, options?: { animate?: boolean; syncReact?: () => void }): void {
  if (typeof document === "undefined") return;
  const mode = nextDark ? "dark" : "light";
  const apply = () => {
    if (options?.syncReact) {
      flushSync(options.syncReact);
    }
    document.documentElement.classList.toggle("dark-mode", nextDark);
    document.documentElement.style.colorScheme = mode;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {}
    writeThemeCookie(mode);
    window.dispatchEvent(new CustomEvent("spThemeChange", { detail: { dark: nextDark } }));
  };

  if (options?.animate !== false) {
    const doc = document as Document & { startViewTransition?: (cb: () => void) => void };
    try {
      if (doc.startViewTransition) {
        doc.startViewTransition(apply);
        return;
      }
    } catch {}
  }
  apply();
}

export function toggleThemePreference(options?: { animate?: boolean; syncReact?: (nextDark: boolean) => void }): boolean {
  const currentlyDark =
    typeof document !== "undefined"
      ? document.documentElement.classList.contains("dark-mode")
      : isDarkThemeActive();
  const nextDark = !currentlyDark;
  applyTheme(nextDark, {
    animate: options?.animate,
    syncReact: options?.syncReact ? () => options.syncReact?.(nextDark) : undefined,
  });
  return nextDark;
}

export function subscribeThemeChange(onChange: (dark: boolean) => void): () => void {
  if (typeof document === "undefined") return () => {};

  const syncFromDomOrStorage = () => {
    let dark = document.documentElement.classList.contains("dark-mode");
    try {
      const stored = localStorage.getItem(THEME_STORAGE_KEY);
      if (stored === "light") dark = false;
      else if (stored === "dark") dark = true;
      if (document.documentElement.classList.contains("dark-mode") !== dark) {
        document.documentElement.classList.toggle("dark-mode", dark);
        document.documentElement.style.colorScheme = dark ? "dark" : "light";
      }
      writeThemeCookie(dark ? "dark" : "light");
    } catch {}
    onChange(dark);
  };

  syncFromDomOrStorage();

  const onCustom = (ev: Event) => {
    const detail = (ev as CustomEvent<{ dark?: boolean }>).detail;
    if (typeof detail?.dark === "boolean") onChange(detail.dark);
    else onChange(document.documentElement.classList.contains("dark-mode"));
  };

  const onStorage = (ev: StorageEvent) => {
    if (!ev.key || ev.key === THEME_STORAGE_KEY) {
      syncFromDomOrStorage();
    }
  };

  const onPageShow = () => syncFromDomOrStorage();

  const obs = new MutationObserver(() => {
    onChange(document.documentElement.classList.contains("dark-mode"));
  });
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

  window.addEventListener("spThemeChange", onCustom);
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", onPageShow);

  return () => {
    obs.disconnect();
    window.removeEventListener("spThemeChange", onCustom);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", onPageShow);
  };
}
