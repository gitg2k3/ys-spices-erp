# Desktop design system

The ERP's desktop pages follow Apple's [Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines) for macOS. Tokens live in `src/main.css`, shared pieces in `src/ui/shared/`. They apply only while `<html>` has `data-desktop`, so the phone screen (`#/field`) and printed documents keep their own look.

Values marked † are ours: the HIG gives no number for them.

## Type

macOS text styles. Body is 13 px, nothing is smaller than 10 px. Hierarchy comes from size and weight, never from colour alone.

| Class | HIG style | Size / line | Use |
|---|---|---|---|
| `text-3xl font-semibold` | Title 1 | 22 / 26 | Key figures |
| `text-xl font-semibold` | Title 2 | 17 / 22 | Page title, dialog title |
| `text-lg font-semibold` | Title 3 | 15 / 20 | Card title (`Block`) |
| `font-semibold` | Headline | 13 / 16 | Group heading inside a card |
| `text-base` (default) | Body | 13 / 16 | Text, table cells, controls |
| `text-p-base` | Body, wrapping | 13 / 19† | Sentences |
| `text-sm`, `text-p-sm` | Callout | 12 / 15, 17† | Field labels, hints, second lines |
| `text-xs` | Subheadline | 11 / 14 | Table headings, badges |
| `text-2xs` | Caption | 10 / 13 | Counts only |

Weights: regular, `font-medium`, `font-semibold`. No `font-bold`. The font is San Francisco on a Mac and Inter elsewhere.

## Colour

Use the meaning, not the shade. Both themes and Increase Contrast come from the same class.

| Role | Class | |
|---|---|---|
| Primary label | `text-ink-gray-9` | Titles, values |
| Text | `text-ink-gray-8` | Default |
| Secondary label | `text-ink-gray-6` | Hints, second lines, field labels |
| Tertiary label | `text-ink-gray-5` | Table headings, units, icons |
| Link | `text-ink-blue-link` | Links only |
| Accent | set by the control | The primary action, ticked boxes, focus |
| Good / warning / bad | `green-7` / `amber-7` / `red-7` ink on its `-2` surface | Always with words or an icon too |
| Window | body background | Under everything |
| Content | `bg-surface-base` | Cards, tables, title bar |
| Hairline | `border-outline-gray-2` | Card edges and dividers |

The accent is system blue in its Increase Contrast value (`#1E6EF4`), because white text on the default blue is below 4.5:1. Text must reach 4.5:1 on what is behind it. No raw colour values in screens.

## Space and shape

- 4 px grid†: 8 between controls, 16 between fields and inside cards, 20 between cards and around the page.
- Corners nest: small parts 6 (`rounded-3`), controls 8 (`rounded-4`), cards 12 (`rounded-6`), dialogs 16 (`rounded-7`).
- Controls are 28 px high, never under 20. Icons are 16 px (`size-4`).
- Cards have a hairline and no shadow. Shadows are for things that float: menus, dialogs, tooltips.

## Components

- **Buttons.** One `variant="solid"` per page or dialog: the likeliest next step, last in its group. Everything else is the default grey; `ghost` is for actions inside a row. A destructive action is `theme="red"` and never solid beside another primary.
- **Title bar.** Way back and title on the left; page actions, then notifications and account on the right, as separate groups.
- **Sidebar.** Two levels at most. The current page is a filled row with an accent icon.
- **Tables** (`DataTable`). Short noun headings. Columns of amounts line up on the right by themselves. More than five columns get alternating rows, fewer get dividers.
- **Forms.** Label above the field, fields sized to what goes in them and lined up in a grid. The hint goes under the field.
- **Dialogs.** Cancel, then the action, bottom right. One at a time.
- **Status.** `StatusLabel`: a word on a tint, never a colour alone.
- **Focus.** Every control shows the blue ring; don't remove it.
- **Motion.** Only to explain a change, and it stops when the person asks for reduced motion.
