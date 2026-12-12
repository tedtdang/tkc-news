import { useEffect, useState } from "react";

// Giao diện Noel và tuyết rơi: mỗi người tự bật/tắt, ghi nhớ trên máy.
const KEY = "tkc.theme";

export type ThemePrefs = { noel: boolean; snow: boolean };
const DEFAULT: ThemePrefs = { noel: true, snow: true };

function read(): ThemePrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (v && typeof v === "object") return { noel: v.noel !== false, snow: v.snow !== false };
  } catch {
    /* bỏ qua */
  }
  return DEFAULT;
}

export function useTheme() {
  const [prefs, setPrefs] = useState<ThemePrefs>(read);
  useEffect(() => {
    document.documentElement.dataset.theme = prefs.noel ? "noel" : "";
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch {
      /* bỏ qua */
    }
  }, [prefs]);
  return [prefs, (p: Partial<ThemePrefs>) => setPrefs((cur) => ({ ...cur, ...p }))] as const;
}
