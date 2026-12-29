---
name: phone-look
description: Look at the app at iPhone size, tap through it and check a screen. Use after changing anything under src/ui, and when the user asks how a screen looks or whether something works in the app.
argument-hint: "[screen or what to try]"
---

# Look at the app at iPhone size

`npm run look` opens the app on a pretend iPhone without a window, does what you say and saves a picture. It loads six months of made-up training the first time, and starts the app itself if it isn't running. It works the same in the desktop app, VS Code and a terminal.

```bash
npm run -s look -- progress
npm run -s look -- fresh start-week tap="Start Week" workout tap="Start" scroll=500
```

Every word after `--` is a step, done in order. `npm run -s look` by itself lists them all. Open the pictures it names with Read.

## What to check

1. **What changed,** in the state you changed it for. Tap to get there, don't just open the screen.
2. **The lines under each picture:** things too small to tap, wider than the screen or cut short, and errors. Nothing listed means none were found.
3. **The awkward cases,** if the layout changed: a phone with nothing on it (`empty`), a small one (`size=375x667`), and large text (`js="document.documentElement.style.fontSize='22px'"`).
4. **Against `docs/LOOK.md`,** if it's a new screen or part.

Fix what you find and look once more. After two rounds, stop and say what's left.

## Good to know

- Week 26 of the demo is done, so a normal workout needs `start-week` first, as above. The demo suggests a deload.
- `tap` finds buttons by their words. When it can't, it lists what's there.
- A button that asks twice ("Tap again to…") is two steps: `tap="End the group" tap="Tap again"`.
- Name the phone (`phone=second`) when two runs go at once, and use `phone=…` twice in one run to have both open.
- A phone keeps its storage between runs. `fresh` starts it over.

## What it can't show

The iPhone itself: Safari's own drawing, the keyboard, the share sheet, installing, starting offline and keeping the screen awake. Say which of those needs a try on the phone.

In the desktop app, the user can watch along in the browser pane: `preview_start` with `wigwam-dev`, or with the address http://localhost:5173/Wigwam531/ if it can't find that. The pane has no share sheet, so "Save a backup" downloads a file there. To try restoring one, hand the file input a `File` through `DataTransfer`.
