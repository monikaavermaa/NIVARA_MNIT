import type { Config } from "tailwindcss";
import colors from "tailwindcss/colors";
import plugin from "tailwindcss/plugin";

type Scale = Record<string, string>;
const SHADES = ["50", "100", "200", "300", "400", "500", "600", "700", "800", "900", "950"];

// Light surface scale: 950 = page background, 900 = card, 850 = input, 800 = subtle fill / hairline, 700 = border, 600 = strong border.
const INK_LIGHT: Scale = { 950: "#f3f5fa", 900: "#ffffff", 850: "#f8fafc", 800: "#eef2f8", 700: "#e3e8f1", 600: "#cfd8e6" };
const INK_DARK: Scale = { 950: "#0a0a0b", 900: "#141416", 850: "#1a1a1d", 800: "#212125", 700: "#2a2a2f", 600: "#3a3a40" };
// Accent: soft fintech blue in light mode, crimson in dark mode.
const BRAND_LIGHT: Scale = { 50: "#eef4ff", 100: "#dce7ff", 200: "#c0d4ff", 300: "#94b4fd", 400: "#6790fa", 500: "#4370f4", 600: "#3058e6", 700: "#2745c9", 800: "#253ca3", 900: "#243781", 950: "#1a234e" };
const BRAND_RED: Scale = { 50: "#fff1f2", 100: "#ffe0e2", 200: "#ffc5ca", 300: "#ff9aa2", 400: "#ff5f6c", 500: "#e8202f", 600: "#c71423", 700: "#a3101d", 800: "#860f1b", 900: "#70111c", 950: "#3f040a" };

// Every colour family the UI uses is a CSS variable. Dark mode mirrors each scale (50↔950, 100↔900 …),
// so "text-slate-900 on bg-ink-900" stays high-contrast in both themes without per-class dark: variants.
const mirror = (s: Scale): Scale => Object.fromEntries(SHADES.map((k, i) => [k, s[SHADES[SHADES.length - 1 - i]]]));
const FAMILIES: Record<string, { light: Scale; dark: Scale }> = {
  ink: { light: INK_LIGHT, dark: INK_DARK },
  brand: { light: BRAND_LIGHT, dark: mirror(BRAND_RED) },
  slate: { light: colors.slate, dark: mirror(colors.neutral) },
  ...Object.fromEntries(
    (["amber", "rose", "emerald", "sky", "orange", "violet", "yellow", "cyan", "fuchsia"] as const).map((f) => [f, { light: colors[f], dark: mirror(colors[f]) }]),
  ),
};

const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
};
const vars = (pick: "light" | "dark") =>
  Object.fromEntries(Object.entries(FAMILIES).flatMap(([f, s]) => Object.entries(s[pick]).map(([k, hex]) => [`--c-${f}-${k}`, rgb(hex)])));

export default {
  darkMode: "class",
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: Object.fromEntries(
        Object.entries(FAMILIES).map(([f, s]) => [f, Object.fromEntries(Object.keys(s.light).map((k) => [k, `rgb(var(--c-${f}-${k}) / <alpha-value>)`]))]),
      ),
      fontFamily: { sans: ["var(--font-sans)", "Inter", "ui-sans-serif", "system-ui", "Segoe UI", "Roboto", "sans-serif"], mono: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"] },
      boxShadow: {
        soft: "0 1px 2px rgba(16,24,40,0.04), 0 8px 24px -12px rgba(16,24,40,0.10)",
        lift: "0 2px 4px rgba(16,24,40,0.04), 0 24px 48px -20px rgba(16,24,40,0.18)",
      },
    },
  },
  plugins: [plugin(({ addBase }) => addBase({ ":root": vars("light"), ".dark": vars("dark") }))],
} satisfies Config;
