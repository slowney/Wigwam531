# Audit: December 2026

A check of the whole app against what [PLAN.md](PLAN.md) and
[PHASES.md](PHASES.md) promise: every feature, whether it holds up, what's
missing, and how the code is laid out. The gaps are numbered so they can be
picked from.

**All of it is done:** gaps 1 to 21, layout items 1 to 6, and U1 to U14. The
one part left for later on purpose is more than one gym (10).

**How it was checked:** all of the engine and database code and nearly all
the screens were read, suspected bugs were run as throwaway tests or clicked
through at phone size, and the built app was timed with up to two years of
made-up data. Each gap says whether it was **seen** (reproduced) or **read**
(clear from the code, not reproduced). Baseline: 383 tests pass and the
build is clean.

**Since then:** the app went to one person per phone, so what's here about
several people on one phone, Compare and following is history.

## Gaps, worst first

### High

**1. A double tap on ✓ can log a set nobody did.** *Seen. Fixed.*
With Rotate on, the second tap landed on the next lifter's ✓ and logged
their set. Nothing in the database stops one set being saved twice either:
two quick saves made two rows, and the screen only ever shows one of them,
while volume and weight moved count both. Undo covers only the last tap.
*Fixed:* one row per set, enforced where it's saved. Buttons that have just
appeared ignore taps for 0.4 s, which covers ✓, the rep buttons, warm-ups and
anything in a sheet. Two related problems turned up and were fixed with it:
one double tap could both arm and fire "Delete workout", and a set that
failed to save said so at the top of the screen, out of sight.
*Old copies:* Settings offers to remove any saved before the fix, once a new
backup is saved. Only exact repeats logged within 10 seconds count, and the
first of each stays. The card isn't there when there are none.

**2. A crash locks everyone out.** *Seen. Fixed.*
There's no error screen. One bad record blanked the whole app, tab bar
included, and because a relaunch goes straight back to the workout, it
blanked again. The data is safe, but there's no way to reach "Save a
backup" to get it out. Unlikely, but the worst thing that could happen
here. Restoring a backup can cause it, since only the file's outline is
checked.
*Fixed:* a crashed screen now shows Try again, Home, Save a backup and
Restore, and the tab bar stays. Reopening to a broken workout is no longer a
trap, so the app still resumes it. A backup's contents are checked before it
replaces anything: damage is a warning, not a refusal, since a damaged backup
may be the only one.

**3. Logging slows down as history grows.** *Seen. Fixed.*
Time from tapping ✓ to seeing it, three people, built app, on this desktop
(the iPhone hasn't been timed):

| History | Time per tap |
|---|---|
| 6 months | about 0.15 s |
| 1 year | about 0.3 s |
| 2 years | about 0.7 s |

Every tap reloads everyone's entire history and re-checks every PR ever set.
The PR check grows with the square of the history: 4 ms a person at 1,000
sets, over 300 ms at 12,000. A slower screen also widens the window for gap 1, and
live updates from other phones would trigger the same reload.
*Fixed:* PRs are checked in one pass, past training is loaded once per
workout, and a logged set reloads only today's. The same tap, timed in both
builds one after the other on the same made-up data (two years, three people,
24,000 sets, a bigger set of data than the table's):

| | Before | After |
|---|---|---|
| ✓ to the next lifter's set | about 1.3 s | about 0.06 s |
| Start workout to the first set | about 1.7 s | about 0.55 s |

*Found on the way, and fixed:* an accessory's "last set's weight" could come
from an earlier set of the day, because today's sets were read in no
particular order.

### Medium

**4. A set from a past week can't be corrected.** *Read. Fixed.*
PLAN.md says any past session can be edited. In practice a workout can be
reopened only until the next week starts; after that the only choice is
deleting all of it. A 500 typed for a 50 stays as a PR and bends the charts
and goals for good.
*Fixed:* a past workout's summary has "See or fix the sets". Any set can be
changed or deleted, and PRs, charts and goals follow. Sets can't be added, and
a TM that Start Week already set stays as it is.

**5. A 5/3/1 lift that keeps failing is never offered a lower TM.** *Seen. Fixed.*
Three cycles in a row at 0 reps: the TM held each time and nothing was
suggested. nSuns lifts get a 10% reset after two bad weeks, and two stalled
lifts bring up a deload. Neither rule sees 5/3/1 lifts. The TM test is the
only thing that would catch it.
*Fixed:* two cycles running that fell short offer a TM 10% lower, and count as
a stall for the deload suggestion.

**6. "Every 1+ set made" isn't what's checked.** *Seen. Fixed.*
One rep on both the 5+ and 3+ weeks still ended in "5/3/1 cycle done, every
1+ set made: +5". Only the last week's sets are looked at. PLAN.md says
that's the rule.
*Fixed:* the whole cycle is checked. If a 5+, 3+ or 1+ set fell short, Start
Week says which and holds the TM, with "Raise it anyway" beside it.

**7. Old workouts lose their names after a program switch.** *Seen. Fixed.*
Labels come from the current program, so after switching, past workouts read
"a day no longer in the program". Renaming a day renames its past too. The
sets themselves are fine.
*Fixed:* a workout keeps its day's name from when it was finished. Older ones
are named from what was logged.

**8. Skipped sets still count as coming up.** *Seen. Fixed.*
With six of nine bench sets skipped, the week's projection still counted all
nine, so accessory suggestions think chest is covered.

**9. The workout note is only saved when you leave the box.** *Read. Fixed.*
If iOS closes the app mid-note, the note is gone. That breaks the rule that
nothing about a workout lives only on screen.
*Fixed:* it saves half a second after each pause in typing, and on leaving.

**10. One gym, and it can't be changed.** *Read. Fixed for the garage.*
PLAN.md promises editable equipment, more gyms, and picking the gym at Start
workout. Settings only shows the Home gym. Every new plate or dumbbell needs
a code change.
*Fixed:* Settings has the garage's plates, dumbbells, kettlebell, cable steps
and kit. Other gyms come later, by choice.

**11. Swapping a lift ignores restrictions.** *Read. Fixed.*
A restricted main lift gets a warning and a Swap button, but the list that
opens includes other lifts the same restriction covers, unmarked.
*Fixed:* they're in a group of their own at the bottom, "Covered by your
restriction". Lifts the garage can't do are grouped the same way.

### Low

All fixed.

| # | Gap | |
|---|---|---|
| 12 | Duplicating a day drops an accessory focus set by hand | Seen |
| 13 | Rest times and warm-up defaults aren't in Settings, as promised; they're fixed in code | Read |
| 14 | The 5/3/1 step (+5 / +10 a cycle) can't be changed; nSuns increases can | Read |
| 15 | The workout summary explains what an nSuns 1+ set means for the TM, but says nothing for 5/3/1 | Read |
| 16 | A plain deload still offers three open accessory slots; PLAN.md says two | Read |
| 17 | The "lower back, squat day next" note never shows before a 5/3/1 squat day | Read |
| 18 | No weekly tonnage on exercise pages, as promised | Read |
| 19 | "lb moved" counts one dumbbell, not the pair, and nothing for bodyweight work. Fine against yourself, unfair between people | Read |
| 20 | Switching programs leaves plans for the old days behind, hidden until the next Start Week | Seen |
| 21 | Stale words: PLAN.md still says "once Phase 0 ships", 10 lb cable steps and "sound cues"; a code comment says 3–5 reps passes a TM test (it's 5) | Read |

**Also found, checking the finished work.** After reads moved into `src/db/`,
the workout screen stopped noticing new sets: they were saved, but the screen
still asked for them. The database library only follows what a query reads if
the function it's given is marked `async`. Every screen now goes through one
hook that guarantees it, and a test changes something behind each screen's
data and checks that it's loaded again. This never went live.

## Every feature

**OK** means the code was read, it does what PLAN.md says, and tests cover
its rules. Numbers are the gaps above, all fixed since. Things only the
iPhone can show are listed at the end.

| Area | Feature | State |
|---|---|---|
| **Program** | nSuns 4-day, with or without the heavy row | OK, matches the nSuns app set by set |
| | 5/3/1 waves with BBB or BBS, alternates, BBB build-up | OK |
| | Program editor: days, lifts, schemes, TM sources, warm-ups, pins, open slots | OK, 12 |
| | Edits apply straight away; today's workout is protected; history untouched | OK, 7 |
| | My programs, custom schemes, switch program | OK, 20 |
| **Group** | Following a leader, own TMs, per-lift changes, unfollow | OK |
| | Everyone on one phone, a tab and rest countdown each, Rotate | OK, 1 |
| | Accessory picks shared with followers | OK |
| **Weeks** | Skipping, any order, End Week, Start Week for several people | OK |
| | Restart this week, Line up, cycle week picker | OK |
| | Deloads (plain and three 5/3/1 styles, 2–4 days) | OK, 16 |
| | TM test, 1RM days | OK |
| | Plan ahead, extra days, saved days | OK |
| **Progression** | nSuns weekly increases, editable per lift; stalls and resets | OK |
| | 5/3/1 cycle increases | OK, 5, 6, 14 |
| | Deload and TM-test suggestions | OK, 5 |
| | Double progression on rep ranges | OK |
| **Workout** | Logging, misses, rep buttons, weight nudges, RPE, set notes | OK, 1 |
| | Every set saved at once; resumes after a restart | OK, 2, 9 |
| | Warm-ups, rest countdown, screen stays awake | OK, 13 |
| | Swaps, make permanent, supersets, skipping sets, folding | OK, 8, 11 |
| | Summary, PRs, workout rating, reopen or delete | OK, 4, 7, 15 |
| **Accessories** | Suggestions, targets, focus, day focus, Fill all, groups | OK, 8, 17 |
| | Ratings, hiding, presets, adding exercises | OK |
| | Restrictions | OK, 11 |
| **Progress** | Charts, PR board, volume, bodyweight, DOTS, compare, goals | OK, 18, 19 |
| **Phone** | Offline, updates wait for a tap, backup and restore, reminders | OK, 2 |
| | Gyms and equipment | OK for the garage, 10 |

**Waiting on the phone, not checked here:** the tab bar after resuming, the
set editor's fit, the share sheet, staying awake, tap speed, and real use of
everything CLAUDE.md lists as waiting.

## How it's laid out

**What's right and should stay:** the engine has no React, database or
clock in it. No screen writes to the database directly. Plans are
calculated everywhere, and nothing prescribed is stored early. The app is
190 kB to download.

**What was changed** (all done):

1. **Split `Session.tsx` (1,900 lines)** into loading, the set and lift
   cards, the sheets, and the screen. It's the riskiest file to edit, and
   the one live workouts would touch most.
2. **Build the plan in one place.** The workout screen, the week page and
   the test helper each assemble the same dozen inputs by hand. Missing one
   shows different weights on different screens.
3. **Split `sessions.ts` (857 lines)** into starting and finishing, logging,
   accessories, and planned or extra days.
4. **Move reads into `src/db/`.** Screens read tables directly in about 70
   places across 22 files. It works today, but sync needs one place to
   decide what's visible. *Now:* none do. Each screen has a loader.
5. **Fold the redesign into `styles.css` (2,252 lines).** The new look sits
   on top of the old rules, so some things are styled twice. *Now:* one
   rule each.
6. **Small tidying:** helpers copied between screens (`nameOf` five times,
   `primaryMuscle` three), two near-identical lift lists in the engine, five
   functions only tests or nothing use (`nextDay`, `loadFocuses`,
   `saveProgram`, `saveOverrides`, `removeAccessoryGroup`), and two unused
   styles.

## What's next

Nothing on this list. Real use will bring the next one, and
[SYNC.md](SYNC.md) has the plan for other phones joining in, which this work
was also the groundwork for.

## The screens

Every main screen, looked at in the phone-size preview (375 × 812) with six
months of made-up training.

**What holds up:** text contrast passes on every screen, nothing runs off
the side, and nearly every button is at least 48 px. The base is good. The
problems are what's in reach, and how much is on screen at once.

### Biggest wins

**U1. The next ✓ runs off the screen.** Logging nine sets each for two
people without scrolling: from set 5 the next ✓ was under the Undo bar, and
from set 7 it was off the bottom. That's 10 of 18 sets where you have to
scroll with chalky hands.
*Fixed:* the next set is kept in the same place, finished sets fold into one
line, and Undo is on the set just logged. Eighteen sets in a row for two
people needed no scrolling, on a 375 × 667 screen too.

**U2. It doesn't say which plates to load.** With one pair of each plate,
that's the question before every set, and with Rotate on, between every
lifter. The app already works out plate combinations to round weights.
*Fixed:* "45 + 25 + 2.5 a side" under the set, and who's up next with theirs.

**U3. Home cuts off the one thing you open it for.** "Day 2: Squat/S…",
because Plan and Skip take the space. The day list on Start workout does the
same.
*Fixed:* the day on its own line, with Plan and Skip behind a tap on it.

### Worth doing

All done.

| # | Now | Better |
|---|---|---|
| U4 | "Make this a 1RM day" sits above every main lift's sets, though it's rarely used. Swap, Remove, Change and Superset also take a row each | One ⋯ menu per exercise |
| U5 | Finish, Skip and Cancel are three equal buttons, each on two lines | Finish on its own, amber once everything's done. The others in a menu |
| U6 | Progress is six screens long, and past workouts are at the very bottom | A Workouts tab beside One person and Compare. Four small lift charts, tap to open |
| U7 | The accessory picker spends half its first screen on filters, so three exercises show | The best five first, filters in one sideways row |
| U8 | The program editor shows 87 buttons, mostly arrows | One line per day, open one at a time, arrows only while reordering |
| U9 | Exercise ratings is 545 stars over nine screens, each 30 px wide and easy to mis-tap | Names and current ratings only. Tap one to rate it |
| U10 | Deleting a logged set happens at once, with no way back | The same Undo as logging |

### Small

All done.

- **U11.** The week page keeps finished days at full size, and starts with
  Line up, which is rarely needed.
- **U12.** "±0%" shows in green as if it were a gain. Lines on the PR board
  break in the middle of "245 × 1".
- **U13.** "Start Week 27" on Start workout is an unstyled browser link, 21 px
  tall. The profile colour dots are 40 px.
- **U14.** The profile page mixes daily things (TMs, bodyweight) with set-once
  things (restrictions, muscle targets).

## Languages and platform

**Front end: stay with TypeScript and React, as a home-screen web app.
Back end, when there is one: TypeScript too.**

**Why TypeScript on both ends.** The rules (sets, weights, progression, and
later merging) are 3,400 lines that run in the app, in Node and on a server
without changes. A server in another language would need its own copy, and two
copies drift apart. The likely servers all take it:
[Supabase's functions](https://supabase.com/docs/guides/functions) are
written in it, and
[Cloudflare's](https://developers.cloudflare.com/workers/languages/index.md)
support it directly.

**Speed isn't a reason to change.** The slow part is how PRs are checked, not
the language: 12,000 sets took about 510 ms, and take 2 ms now it's done in
one pass, both in TypeScript.

| Choice | Gains | Costs |
|---|---|---|
| **Stay as it is** | Free, updates on push, no app store | No alert with the screen off until there's a server. No vibration |
| **Wrap it with [Capacitor](https://capacitorjs.com/)** | Rest alerts with the screen off, without a server. Vibration. Same code | [$99 a year](https://developer.apple.com/support/enrollment/) to Apple, app builds and installs to manage |
| **React Native** | Truly native screens | About 9,400 lines of screens rewritten, plus the $99 |
| **Swift** | The most iPhone features (lock screen, watch, Health) | Everything rewritten, rules included, and it needs a Mac |

**When to change:** if rest alerts with the screen off, a lock-screen timer or
a watch app become must-haves. Wrapping would come first, since it keeps the
code. Moving would need care: a wrapped app has its own storage, so the data
goes across as a backup.

**One risk of staying:** iOS decides what to clear when storage runs low.
Home-screen apps are
[more likely to be kept](https://webkit.org/?p=14403), and the app asks for
that, but it isn't a promise. Backups cover it now, and a server's copy would
later.
