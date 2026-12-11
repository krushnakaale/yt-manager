const KEY = "ytm.theme";

const PALETTES = {
  light: {
    bg: "#f6f7fb", surface: "#ffffff", text: "#1a2134", muted: "#505c73",
    accent: "#33459d", ink: "#ffffff", danger: "#b4232f", ok: "#147242", warn: "#805600",
  },
  dark: {
    bg: "#141724", surface: "#1d2233", text: "#eef1fa", muted: "#acb5ce",
    accent: "#b0beff", ink: "#192653", danger: "#ff8794", ok: "#70daa4", warn: "#ffd278",
  },
};

export const DEFAULT_THEME = { preset: "system", reducedMotion: false };

export function applyTheme(theme) {
  const root = document.documentElement;
  const mode = theme.preset === "system"
    ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
    : theme.preset;
  const palette = PALETTES[mode] || PALETTES.light;
  for (const [name, color] of Object.entries(palette)) {
    root.style.setProperty(name === "ink" ? "--accent-ink" : `--${name}`, color);
  }
  root.style.colorScheme = mode;
  root.dataset.motion = theme.reducedMotion ? "reduced" : "full";
}

export function loadTheme() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
    const preset = ["light", "dark", "system"].includes(saved.preset)
      ? saved.preset : saved.preset ? "dark" : DEFAULT_THEME.preset;
    return { preset, reducedMotion: !!saved.reducedMotion };
  } catch {
    return { ...DEFAULT_THEME };
  }
}

export function saveTheme(theme) {
  try { localStorage.setItem(KEY, JSON.stringify(theme)); } catch { /* storage unavailable */ }
}
