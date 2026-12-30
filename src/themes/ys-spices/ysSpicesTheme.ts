import { defineTheme } from '@astryxdesign/core/theme';
import { themePalette } from '@astryxdesign/core/palette';
import { neutralTheme } from '@astryxdesign/theme-neutral';

/**
 * YS Spices brand, taken from ysspices.com: red #FF0000 primary, navy #00234D secondary,
 * Poppins type. The palette lets Astryx pick readable shades of them for light and dark.
 */
export const ysSpicesTheme = defineTheme({
  name: 'ys-spices',
  extends: neutralTheme,
  palette: themePalette({ accent: '#FF0000', neutral: '#00234D', danger: '#C81E1E', recipe: 'astryx-oklch-v2' }),
  tokens: {
    // Brand red fill with white text, as on the website; #E00000 instead of #FF0000 so white text passes 4.5:1.
    '--color-accent': ['#E00000', '#E00000'],
    '--color-on-accent': ['#FFFFFF', '#FFFFFF'],
    // The site's off-white page background; navy in dark mode comes from the palette.
    '--color-background-body': ['#F8F8F6', '#001A3A'],
  },
  typography: {
    scale: { base: 14, ratio: 1.2 },
    body: {
      family: 'Poppins',
      fallbacks: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    },
    heading: {
      family: 'Poppins',
      fallbacks: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    },
  },
  components: {
    // The sidebar still scrolls on short windows; its scrollbar is hidden (scrollbar-color is inherited by the inner scroller).
    'side-nav': { base: { scrollbarColor: 'transparent transparent' } },
    // Strong dividers are the brand-red rules of printed documents (the PO); everyday separators stay subtle.
    divider: { 'variant:strong': { '--color-border-emphasized': 'var(--color-accent)' } },
    // Brand red is reserved for alerts (overdue, rejected, work waiting); in-progress statuses use info blue instead.
    'status-dot': { 'variant:accent': { backgroundColor: 'var(--color-icon-info)' } },
    // Tabs are the field screen's bottom dock: icon above a small label, so six fit on a phone.
    tab: { base: { flexDirection: 'column', gap: 'var(--spacing-0-5)', height: 'auto', paddingBlock: 'var(--spacing-1)', paddingInline: 'var(--spacing-0-5)', fontSize: 'var(--font-size-xs)' } },
  },
});
