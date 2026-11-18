/** @type {import('tailwindcss').Config} */
// Every colour points at a CSS variable in src/theme.css, so the whole UI follows
// the light/dark theme. Semantic names (ink, muted, faint, surface, raised, border,
// strong, accent, success, warning, danger) are for new work. The legacy Tailwind
// palettes (zinc, cyan, rose, amber, emerald, sky) are remapped onto the same
// tokens so existing components theme correctly until each is migrated.
const v = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;
const same = (name, shades) => Object.fromEntries(shades.map((s) => [s, v(name)]));

export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      // Mouse and trackpad only: compact sizes there, 44px targets for touch at any width.
      screens: { fine: { raw: "(pointer: fine)" } },
      colors: {
        // semantic (new work)
        ink: v("ink"),
        muted: v("muted"),
        faint: v("faint"),
        surface: v("surface"),
        raised: v("raised"),
        strong: v("strong"),
        accent: { DEFAULT: v("accent"), hover: v("accent-hover"), soft: v("accent-soft"), fg: v("accent-fg") },
        focus: v("focus"),
        success: v("success"),
        warning: v("warning"),
        danger: v("danger"),
        wash: v("wash"), // hover wash: white in dark, ink in light
        // legacy names, remapped
        canvas: v("desk"),
        desk: v("desk"),
        border: v("border"),
        edge: v("border"),
        panel: v("desk"),
        win: v("surface"),
        bar: v("raised"),
        charcoal: v("surface"),
        coral: v("danger"), // retired as an accent; means "problem" now
        zinc: {
          50: v("ink"),
          100: v("ink"),
          200: v("z200"),
          300: v("z300"),
          400: v("z400"),
          500: v("muted"),
          600: v("faint"),
          700: v("strong"),
          800: v("border"),
          900: v("raised"),
        },
        cyan: { 100: v("accent-hover"), 200: v("accent"), 300: v("focus"), 400: v("focus") },
        sky: same("accent", [300, 400]),
        emerald: same("success", [200, 300, 400]),
        amber: same("warning", [100, 200, 300, 400]),
        rose: same("danger", [100, 200, 300, 400]),
      },
      fontFamily: {
        display: ['"Space Grotesk"', "sans-serif"],
        body: ['"Plus Jakarta Sans"', "sans-serif"],
        mono: ['"JetBrains Mono"', "monospace"],
      },
      borderRadius: {
        sm: "4px",
        md: "6px",
      },
      transitionTimingFunction: {
        sluice: "cubic-bezier(0.2, 0, 0, 1)",
      },
    },
  },
  plugins: [],
};
