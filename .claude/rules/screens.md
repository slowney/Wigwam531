---
paths:
  - "src/ui/**"
  - "index.html"
---

# Screens

## Layout and touch

- **The page itself never scrolls.** `.app` is pinned to the viewport and `.scroller` scrolls inside it, with the tab bar as an ordinary flex child. iOS misplaces `position: fixed` bars after the keyboard closes or the app resumes, so don't pin new bars to the screen. Overlays (sheets, toasts) are the exception.
- Dark theme, touch targets of 48px or more, safe-area insets respected, and nothing that only works on hover.
- Hash routing, because GitHub Pages has no fallback route for single-page apps.
- **Double taps:** buttons that log, delete or confirm use `useTapGuard` (sheets and `ConfirmButton` already do), because the second half of a double tap lands on whatever just appeared.
- **A crash must never hide the backup button.** `ScreenGuard` wraps the screens and `AppGuard` the app (`CrashScreen.tsx`).

## Look

- `docs/LOOK.md` has the why. The tokens are at the top of `styles.css`: type sizes in rem (`--fs-*`, which follow the iPhone's text size through Dynamic Type), spacing `--s1`–`--s5`, radii `--r-*`, surfaces up to `--surface-3`, and colour roles (amber `--accent` only for primary actions, `--warning` for warnings). Use them, not raw values.
- Numbers use `.num` / `--font-num` (SF Pro Rounded). Icons come from `icons.tsx`. The mark is `Mark.tsx`, which shares its shapes with `scripts/make-icons.mjs`.
- **Charts** are hand-drawn SVG (`charts/`), no library. Series colours are `--chart-1` and `--chart-2`, validated for colour-blind separation on `--surface`; text stays in text colours.
- The dev build has a style page at `#/style`. The look before the redesign is tagged `pre-redesign`.

## Parts used all over, so don't write another

`Back` / `BackLink`, `ToggleChips`, `MoveButtons` (`components/forms.tsx`), `StarPicker` (`components/RatingSheet.tsx`), `Chev` and `Fold` (`icons.tsx`), `RangePicker` (`charts/`), `clock` (`format.ts`), `dayKey` (`src/engine/calendar.ts`). Things are only exported when another file uses them, so the build can point out unused code.

## Data

- Screens never import `db` or read a table. Each has a loader in `src/db/`, read with `useLive` from `hooks.ts`, never `useLiveQuery` (`.claude/rules/saving.md` says why).
- **Whose phone it is** comes from `useMe()`, inside the `Mine` route in `App.tsx`. `/session`, `/sessions/:id`, `/plan/:id` and Settings sit outside it, because a workout never waits for "Whose phone is this?".
- Program edits go through `editProgram`, or `overrideSlot` for followers.
- No state library: `useLive` for what's saved, React state for the rest. Nothing about a workout in progress lives only in React state.

The `phone-look` skill shows a screen at iPhone size.
