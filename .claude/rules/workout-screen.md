---
paths:
  - "src/ui/workout/**"
  - "src/ui/screens/Session.tsx"
  - "src/db/{workout,logging,sessions}.ts"
---

# The workout screen

- **Layout:** `src/ui/screens/Session.tsx` is the screen and what its buttons do; the pieces are in `src/ui/workout/`. `view.ts` works out what one person sees, `LiftCard.tsx` and `SetLine.tsx` draw it, `sheets.tsx` has every sheet. Rarely used actions go in its ⋯ menu, not on the card.
- **Never lose a set.** Each one is written the moment it's logged. A reload, a crash or an update mid-workout must resume exactly where it was.
- **Logging stays fast** because reads are split in `src/db/workout.ts`: `loadWorkout` (today, reruns on every set) and `loadPast` (history, loaded once per workout). Don't read history in the first. Dexie counts a range's end as inside it, which is why `loadPast` stops just short of the session's id.
- **The next set stays put:** `useKeepInPlace` scrolls it to the same spot when the next set or lifter changes, and when the accessories are put in another order. With a main lift up, that shows the accessories from the first instead. Anything that changes height above it belongs above the `LIFTS_ID` marker, which is how it's scrolled back out. Something new to notice mid-workout goes in the header, because the rest of the top is scrolled away.
- **Undo for a lift's last set** is the one thing that comes and goes right above the next card (`undoSpot`). `leadOver` makes room for it, and `useOnceReady` has it change together with the set, or the next set would jump twice.
- **The set box's styles** hang together: which line a button lands on depends on how long the weight is. After changing them, look at `#/style`, which has the next set in every shape.
- Only `RestBar` and the tabs tick every second, not the whole screen.
- **Writes** are split by job: `sessions.ts` (start, finish, skip), `logging.ts` (sets, rest, swaps, 1RM), `accessories.ts`, `plans.ts` (planned and extra days).
- `/session` never waits for "Whose phone is this?".
- **Tabs and Rotate** serve training together from several phones, and old workouts with several participants. Those two aren't the same thing (`.claude/rules/group.md`).
- A set still to do is shown through `setAt`, so a big step is shown at the weight about to be lifted.
