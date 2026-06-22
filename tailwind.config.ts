import type { Config } from "tailwindcss";

export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        // Technical grotesque for display, monospace "readout" chrome, clean body.
        display: ["var(--font-display)", "ui-sans-serif", "system-ui", "sans-serif"],
        sans: ["var(--font-body)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      colors: {
        // Optical-bench palette — deep desaturated blue-black, not pure black.
        optical: {
          950: "#070A11",
          900: "#0A0E17",
          800: "#0F141F",
          700: "#161C2A",
          600: "#1E2738",
        },
        beam: {
          // Sodium-lamp amber — the "inspection light" accent.
          DEFAULT: "#FFB454",
          soft: "#FFC97A",
          deep: "#E0871B",
        },
        phosphor: "#5FE3C0", // cool secondary readout glow
      },
      keyframes: {
        "fade-up": {
          "0%": { opacity: "0", transform: "translateY(10px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "bracket-in": {
          "0%": { opacity: "0", transform: "scale(1.08)" },
          "100%": { opacity: "1", transform: "scale(1)" },
        },
        scan: {
          "0%": { transform: "translateY(-110%)", opacity: "0" },
          "10%": { opacity: "1" },
          "90%": { opacity: "1" },
          "100%": { transform: "translateY(1100%)", opacity: "0" },
        },
        "led-pulse": {
          "0%,100%": { opacity: "1", boxShadow: "0 0 0 0 currentColor" },
          "50%": { opacity: "0.55", boxShadow: "0 0 0 3px transparent" },
        },
        "reticle-pulse": {
          "0%,100%": { opacity: "0.35" },
          "50%": { opacity: "0.7" },
        },
      },
      animation: {
        "fade-up": "fade-up 0.4s cubic-bezier(0.2,0.7,0.2,1) both",
        "bracket-in": "bracket-in 0.45s cubic-bezier(0.2,0.7,0.2,1) both",
        scan: "scan 1.1s cubic-bezier(0.4,0,0.2,1) infinite",
        "led-pulse": "led-pulse 1.8s ease-in-out infinite",
        "reticle-pulse": "reticle-pulse 3s ease-in-out infinite",
      },
    },
  },
  plugins: [],
} satisfies Config;
