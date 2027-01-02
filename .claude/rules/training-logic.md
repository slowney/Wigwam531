---
paths:
  - "src/engine/**"
  - "src/data/**"
  - "scripts/week.mjs"
  - "tests/fixtures/**"
---

# Training logic

`npm run week -- bench=225 squat=275 ohp=135 deadlift=315` prints a planned week the way `tests/fixtures/nsuns-4day-week.txt` has it. Add `row=135` for the heavy-row preset, and `deload` or `tmTest` for those weeks.

That fixture was checked against the user's nSuns app, set by set, so a mismatch is a bug in the engine. Only a deliberate program change regenerates lines of it, as when the user moved the T2s to a ramp plus 3 × 6–8.

## Plans

- **One plan builder.** Every screen gets a day's plan from `planFor` (`planner.ts`). Don't put a plan context together by hand.
- **Weights** are pounds, stored as numbers. Round a prescribed one with the engine's helper, never inline. The garage has one pair each of 45/35/25/15/10/5/2.5 plates, so 320 lb is the most a 45 lb barbell can hold.
- **Rest times, warm-ups and equipment** belong to the garage, not the person: all three are on its row (`src/db/gyms.ts`). Pass them in; nothing reads the constants in `src/engine/defaults.ts` directly.
- **Days.** Every preset calls its days d1 to d4, with different lifts. `sameProgram` says whether two programs are versions of one, or a switch that starts the week over.
- **Weeks** aren't tied to the calendar, and a skipped lift keeps its TM. A week's `wave` puts it on a cycle week by hand; `waveIndex` counts on from it.
- **5/3/1 deloads** store only the style and day count on the week (`WeekRow.deload`). `weekProgram` (`deload.ts`) works out that week's days (folded ids like "d3+d4", no supplemental), so anything that lists or finds a week's days goes through `programFor` / `loadWeekProgram`, and history lookups use `findDay`.
- **Supplemental work** (BBB's 5 × 10, BBS's 10 × 5) is on the lift's own day or another. Nothing stores which: `supplementalWork` (`programEdit.ts`) reads it off the program, and `moveSupplemental` moves the slots, ids and all.
- **Extra days** have a `dayId` that starts with `extra:` (`isExtraDay`). No program has them, so labels go through `findDay(program, dayId, entry.extra?.name)`. Someone else's day (`entry.follow`) is one too, with main lifts: use `weekDay(entry)` for the program day a workout does, `isApart(entry)` for one that's only picked exercises, and `dayOf` / `schemesOf` (`view.ts`) for its lifts.
- **The user's own exercises and schemes** aren't in the code. Use `findExercise` and `allExercises()`, `findScheme` and `allSchemes()`, never `EXERCISES` or `SCHEMES` alone.
- **Ids are permanent once shipped,** for exercises and for conditioning activities (`src/data/conditioning.ts`): logged sets point at them. Change the name shown, never the id.
- **Day focus.** Accessory suggestions lean toward a day's muscles (`dayFocus` in `program.ts`), from the first main lift unless set by hand. It orders, never hides.

## Training maxes

- A TM is 90% of a 1RM. nSuns T2s take their percentages from a *different* lift's TM: incline from bench, sumo from deadlift, front squat from squat. The slot's TM source handles it.
- **Progression** comes from the 95% 1+ set, never the last AMRAP set. `tmDrivers` lists which lifts move which TMs. A 5/3/1 lift is judged on every + set of its cycle (`cycleResults`): a miss holds the TM until the user raises it, and two missed cycles are a stall.
- **T2s raise themselves:** percent sets that are all alike with open reps, like 3 × 6–8 (`beatableRange`), go up once every set made the top (`earnedWeight` in `session.ts`). They're never under the TM's share, come down with the TM, and only do it in normal weeks. It goes from what was planned last time, not the heaviest set: one mistyped weight must never raise the next workout.
- **Someone else's day** only moves a TM your own program moves the same way, at the TM itself (`movedTms`). Its other sets carry `holdsTm`, and anything that reads a TM's results has to skip those. A number typed or lightened for that day is `offTm`, and never sets the next T2.
- **Time off** (`timeOff.ts`) runs from the last set or the week's start, whichever is later, so the same weeks never come off twice, and leaves alone a TM changed by hand since. It takes the place of raises, and counts as a deload: `lastBeforeTimeOff` is where the weeks and sets that can suggest another one begin. A test that logs in the past passes `THEN` (`tests/helpers.ts`) as now, or it looks like years off.
- **What tests strength** (`testsStrength` in `records.ts`) is a + set at 80% of the TM or more, a TM test or a 1RM attempt. It gets the long rest before it. The e1RM lines leave out a lighter day of a lift that has one of these, unless it went up anyway.
- **1RM days** store only the choice (`EntryRow.maxOut`, slot id → optional goal); `planEntry` works out the sets (`maxout.ts`). Logged sets carry `maxOut: 'build' | 'attempt'`. `maxResults` feeds Start Week, where a 1RM day can only lower a TM.
- **Lighter after a miss** stores only where it starts and by how much (`EntryRow.lighter`). `lighterFrom` (`session.ts`) works out the sets and takes the plus off, because a light set must never raise a TM.
- **Big steps:** a jump of 40% or more (light dumbbells) waits for a set of 20 (`BIG_STEP`). The slot then carries `reach`, and `setAt` gives the set at the weight about to be lifted. Use it wherever a set still to do is shown.
- **Goals** are target e1RMs on the profile (`goals`); `goals.ts` works out the forecasts every time they're shown.

## During a workout

- **The order of today's accessories** is the order `EntryRow.accessories` holds them in. The plan, `setOrder` and `nextSet` follow it, and `moveAccessory` changes it. A superset goes where its first exercise is, and moves as one.
- **Supersets** are lists of accessory pick ids on the workout entry. `setOrder` / `nextSet` go round by round, and `backToBack` decides when there's no rest. Groups store them by item position.
- **Short on time** (`time.ts`) works everything out from the whole workout. `EntryRow.trim` remembers which skips and supersets it added, so undoing it leaves the ones made by hand. Pace comes from past workouts only, so it isn't recalculated with every set.

## Comparing and looking back

- Never compare a light day with a heavy one, or a deload with a normal week.
- **The ghost** (`ghost.ts`) matches slot, exercise and scheme, and looks further back when a week doesn't have them. Like everything that compares, it takes live weeks only.
- **Weight moved** is always `tonnage(sets, loadOf(...))`: both dumbbells of a pair, and a share of bodyweight (`oneDumbbell` and `bodyShare` on the exercise say which).
- **Cycle reviews and milestones** are worked out when shown, never stored, so fixing an old set fixes them. `reviewBlocks` decides what a review covers: a whole 5/3/1 cycle, or four normal weeks.
- **Fatigue signs** (`fatigue.ts`) only change what Start Week preselects, and it takes two. They need three normal weeks in a row, and leave out 1RM days, which are meant to end in a miss.
- **Conditioning** is planned like the sets: `planConditioning` works it out from the week's days, and only sessions done are stored (`conditioning` rows, by `weekId`). It must never finish a week, hold one up or move a TM.

## Shared by several phones

- **Challenges** (`challenges.ts`) are made of parts, one row per person, and every phone works out the same state from them. So nothing in one phone's part may depend on something the others can't see. Scores compare people with themselves, and nobody is shown as last.
- **Training together** has its rules in `together.ts`, and what counts as news is in `notices.ts`. `.claude/rules/group.md` has the rest.
