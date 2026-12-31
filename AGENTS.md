# AGENTS.md

Project-specific guidance for AI coding agents.

YS Spices ERP is a browser-only prototype: mock data in localStorage, no backend.

- UI: Vue 3 `.tsx` screens in `src/ui/`, built on [frappe-ui](https://github.com/frappe/frappe-ui). Reuse the pieces in `src/ui/shared/` first, then frappe-ui components, then Tailwind classes from its preset (`ink-*`, `surface-*`, `outline-*`). `ys-red` is only for printed documents.
- Desktop look: follow `docs/design-system.md` (Apple's HIG for macOS). Its tokens are in `src/main.css` and apply only while `App.tsx` sets `data-desktop` on `<html>`; the phone screen (`#/field`) and printed documents keep their own look.
- Read `useDb()`, `useRole()` and `useCan()` inside the render function, and keep form state in `shallowRef` with new objects on change. A deep `ref` puts proxies in the data and breaks saving.
- Rules live in `src/domain/services/`: check the permission and the input, change the draft `db`, then `audit` (and `notify` the next role). Screens call them through `useAction().run`, which passes `(db, role, me)`; `me` is the employee signed in on the device and `role` is theirs, which only the Owner sets; there is no other way to pick a role. `Gate` in `src/ui/App.tsx` puts the ERP sign-in in front of every address except the phone screen (`#/field`), which has its own; field staff can't open the ERP. The sign-in is not real yet: the OTP is a demo, made and shown on the screen. Staff act only for themselves (`assertFor`) and nobody decides about themselves (`assertDecider`).
- New fields and lists need a backfill in `src/domain/seed.ts`, so data already saved in a browser still loads.
- ERPNext is a reference for features only. It is GPL-3.0: copy none of its code.
- Before you finish: `npm test`, `npm run typecheck` and `npm run build`.
