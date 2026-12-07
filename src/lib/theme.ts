import { create } from "zustand";
import { safeStorage } from "./safe-storage.ts";

/**
 * Light / dark theme. The colours live in global.css (`:root` is dark, `.light`
 * overrides it); this module only toggles the class on <html> and remembers the
 * choice on this device.
 */

export type Theme = "dark" | "light";

export const THEME_KEY = "oc:theme";

function readTheme(): Theme {
  return safeStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
}

function applyTheme(theme: Theme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("light", theme === "light");
  root.style.colorScheme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme === "light" ? "#ffffff" : "#0a0a0a");
}

interface ThemeState {
  theme: Theme;
  setTheme: (t: Theme) => void;
  toggleTheme: () => void;
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: readTheme(),
  setTheme: (theme) => {
    safeStorage.setItem(THEME_KEY, theme);
    applyTheme(theme);
    set({ theme });
  },
  toggleTheme: () => get().setTheme(get().theme === "dark" ? "light" : "dark"),
}));

/** Apply the saved theme before the first paint. */
export function initTheme(): void {
  applyTheme(useThemeStore.getState().theme);
}

export const useIsDark = () => useThemeStore((s) => s.theme === "dark");
