/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: "class",
  content: ["./app/**/*.{js,jsx}", "./components/**/*.{js,jsx}"],
  theme: {
    extend: {
      fontFamily: { sans: ["var(--font-sans)", "system-ui", "sans-serif"] },
      colors: { brand: { 400: "#a78bfa", 500: "#8b5cf6", 600: "#7c3aed" } },
    },
  },
  plugins: [],
};
