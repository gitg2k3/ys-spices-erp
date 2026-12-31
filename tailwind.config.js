import preset, { content } from 'frappe-ui/tailwind';

/** @type {import('tailwindcss').Config} */
export default {
  presets: [preset],
  theme: { extend: { colors: { 'ys-red': '#E00000' } } },
  content: [...content, './index.html', './src/**/*.{ts,tsx}'],
};
