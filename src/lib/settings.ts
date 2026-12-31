import { useEffect, useState, useCallback } from "react";

export type Theme = "auto" | "paper" | "sepia" | "night" | "ink";
export type Face = "serif" | "sans" | "mono";

export type Settings = {
  theme: Theme;
  face: Face;
  size: number; // px
  width: number; // characters (measure)
  leading: number; // line height
  outline: boolean;
  justify: boolean;
  hyphenate: boolean;
  voice: string; // local voice URI
  rate: number;
  sounds: boolean;
};

export const defaults: Settings = {
  theme: "auto",
  face: "serif",
  size: 19,
  width: 68,
  leading: 1.65,
  outline: true,
  justify: false,
  hyphenate: false,
  voice: "",
  rate: 1,
  sounds: true,
};

const KEY = "markova.settings.v1";

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaults;
    const v = JSON.parse(raw);
    return { ...defaults, ...(v && typeof v === "object" ? v : {}) };
  } catch {
    return defaults;
  }
}

const listeners = new Set<(s: Settings) => void>();
let current = load();

export function getSettings() {
  return current;
}

export function setSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  current.size = Math.min(32, Math.max(13, current.size));
  current.width = Math.min(110, Math.max(44, current.width));
  current.leading = Math.min(2.2, Math.max(1.3, current.leading));
  localStorage.setItem(KEY, JSON.stringify(current));
  listeners.forEach((l) => l(current));
}

export function useSettings(): [Settings, (p: Partial<Settings>) => void] {
  const [s, set] = useState(current);
  useEffect(() => {
    listeners.add(set);
    return () => void listeners.delete(set);
  }, []);
  return [s, useCallback((p: Partial<Settings>) => setSettings(p), [])];
}

export const THEMES: { id: Theme; label: string }[] = [
  { id: "auto", label: "Match system" },
  { id: "paper", label: "Paper" },
  { id: "sepia", label: "Sepia" },
  { id: "night", label: "Night" },
  { id: "ink", label: "Ink" },
];

export function resolvedTheme(t: Theme): Exclude<Theme, "auto"> {
  if (t !== "auto") return t;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "night" : "paper";
}
