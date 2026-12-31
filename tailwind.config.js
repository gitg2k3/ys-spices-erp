import preset, { content } from 'frappe-ui/tailwind';
import { fontSize } from 'frappe-ui/tailwind/tokens';

// Every text size reads a --type-* variable first. src/main.css sets them for the desktop ERP only;
// the phone screen and printed documents keep frappe-ui's own sizes.
const type = Object.fromEntries(
  Object.entries(fontSize).map(([key, { fontSize: size, lineHeight, letterSpacing, ...rest }]) => [
    key,
    [`var(--type-${key}, ${size})`, { ...rest, lineHeight: `var(--type-${key}-lh, ${lineHeight})`, letterSpacing: `var(--type-${key}-ls, ${letterSpacing})` }],
  ]),
);

/** @type {import('tailwindcss').Config} */
export default {
  presets: [preset],
  theme: { extend: { colors: { 'ys-red': '#E00000' }, fontSize: type } },
  content: [...content, './index.html', './src/**/*.{ts,tsx}'],
};
