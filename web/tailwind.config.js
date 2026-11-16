/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#08080a",
        border: "#1c1c22",
        panel: "#0c0c0e",
        // UI v2 desk and windows
        desk: "#0a0a0d",
        win: "#121217",
        bar: "#17171d",
        edge: "#2a2a33",
        // Verdict report: quiet charcoal surfaces and one coral accent
        // (#ff8066 is 7.6:1 on charcoal, so it works as text too).
        charcoal: "#101013",
        surface: "#17171c",
        coral: "#ff8066",
        // Lighter than Tailwind's default zinc-500/600 so small grey text
        // passes WCAG AA (>= 4.5:1) on the dark canvas.
        zinc: { 500: "#a3a3ae", 600: "#8b8b96" },
      },
      fontFamily: {
        display: ['"Space Grotesk"', "sans-serif"],
        body: ['"Plus Jakarta Sans"', "sans-serif"],
        mono: ['"JetBrains Mono"', "monospace"],
      },
      borderRadius: {
        md: "5px",
      },
    },
  },
  plugins: [],
};
