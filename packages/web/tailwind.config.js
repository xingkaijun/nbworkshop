/**
 * Tailwind is used only by the HR pages, which are ported from HR2 (HR2 is built with Tailwind 3).
 * Its output is scoped under .hr2 by postcss.config.js, so it never touches the board, ships or activity pages.
 * @type {import('tailwindcss').Config}
 */
export default {
  content: ['./src/hr/**/*.{ts,tsx}'],
  theme: { extend: {} },
  plugins: [],
};
