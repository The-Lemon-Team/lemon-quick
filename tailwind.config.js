/** @type {import('tailwindcss').Config} */
const lemonPreset = require('@lemon/themes/tailwind');

module.exports = {
  presets: [lemonPreset.default ?? lemonPreset],
  content: [
    './src/**/*.{html,ts}',
    '../lemon-universal/packages/universe-ui/src/**/*.{html,ts}',
  ],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Plus Jakarta Sans"', 'Nunito', 'Inter', 'system-ui', 'sans-serif'],
        body: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['"Spline Sans Mono"', 'JetBrains Mono', 'monospace'],
      },
      borderRadius: {
        '4xl': '2rem',
      },
    },
  },
  plugins: [],
};
