# How it looks, and why

A garage tool that reads at a glance between sets, with chalky hands. Redesigned in
October 2026; this page keeps the rules it follows. The values are at the top of
`src/ui/styles.css`, and `#/style` in the dev build shows every piece.

## What stays

- **Dark only,** high contrast, readable at arm's length.
- **Touch targets of 48px or more.** Nothing that only works on hover.
- **Nothing from the network, and no new dependencies:** it has to look the same offline.
  The font is the iPhone's own (SF Pro), with its rounded kind for numbers.
- **Text follows the phone's text-size setting** (Dynamic Type), so sizes are in rem.
- **No sound.** Movement is small and quick, and off with Reduce Motion.
- **Words over icons** where a word is clearer. Icons always have a label.

## The pieces

| | |
|---|---|
| **Type** | Six sizes (`--fs-*`): 13, 15, 17, 20, 28, and a big one for numbers |
| **Numbers** | `.num`: rounded and evenly spaced, so they don't jiggle as they count |
| **Spacing** | `--s1` to `--s5`: 4, 8, 12, 16, 24 |
| **Corners** | Three (`--r-*`): 8 for chips and inputs, 12 for buttons and rows, 16 for cards and sheets |
| **Surfaces** | Background, card, raised. Raised is for the next set and for sheets |

**Each color means one thing:**

- **Amber:** the main button, and where you are. Never a warning.
- **Its own warning color** for restrictions, missing TMs and short sets.
- **Green:** done, and PRs.
- **Red:** deleting, and nothing else.
- **A person's own color:** their tab, dots and name.
- **Charts** have two colors of their own, checked for color blindness.

## What matters most on a screen

- **Workout:** the next set, with big numbers and a big ✓. Everything else is a compact line.
- **Home:** today's day, with one Start button.
- Rarely used actions go behind ⋯ or a tap, not on the card.

The look before the redesign is in the `pre-redesign` tag, to look at. Too much has been built on the
new one to go back by reverting.
