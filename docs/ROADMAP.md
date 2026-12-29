# Where things stand, and what's next

**Status, December 2026:** everything in [PLAN.md](PLAN.md) and [SYNC.md](SYNC.md) is built
and live, except what's on this page. It replaces the old phase list and the audit, which
are both finished. Git still has them: `git show 1faf434:docs/PHASES.md` and
`git show 1faf434:docs/AUDIT.md`.

**How to use it:** delete a line once it's settled. New work gets a short spec of its own, not a
longer list here.

## Next, and later

| | What | Plan |
|---|---|---|
| **Next** | Other ways to train: push/pull/legs, strength or size, running, then a step that suggests a program | [SCHEMES.md](SCHEMES.md) |
| **Later** | An iPhone app | [IPHONE.md](IPHONE.md) |

## Waiting on a real try

Built and tested, but nobody has used them for real yet.

**On your phone**

- [ ] The tab bar stays put when the app comes back mid-workout, and the space under it looks right
- [ ] The set editor fits on the screen
- [ ] Progress and a cycle review make sense with your own numbers
- [ ] "Save as a spreadsheet" opens the share sheet
- [ ] Automatic backup, after a real workout or two

**With your partners**

- [ ] Each one: their file on their own phone, automatic backup, a permanent place, then the emailed
      invitation (see "The garage's group" in SYNC.md). Your phone updates and opens first
- [ ] A workout together on two phones, with a swap and changed sets
- [ ] A duel, a group week and a Call your shot
- [ ] Notifications, once their sender is up

**In training**

- [ ] The T2s at 3 × 6–8, and PR badges only for sets that beat the plan
- [ ] Changing something real in the program and training a week on it
- [ ] A whole BBB or BBS cycle with a week on dumbbells, and the Start Week after it
- [ ] A 5/3/1 deload week
- [ ] A 1RM day, and the Start Week after it
- [ ] Supersets, an accessory group, a skipped set and a skipped day
- [ ] A day planned ahead, an extra day, and one from a saved day
- [ ] Restart this week, and Line up
- [ ] Whether the suggestions fit each day
- [ ] Go lighter, the ghost, reps to beat and Short on time
- [ ] Conditioning, and a goal, for a few weeks each
- [ ] A set fixed in an old workout, and a look over the garage's equipment
- [ ] From the December review: 3:00 before a set that decides something, light dumbbells that wait for
      a set of 20, and "Leave it out today"

## Training choices to make

What the app does now next to what the research says. Each changes what you lift, so each needs your
yes.

| | Now | Why change | Suggested |
|---|---|---|---|
| **Your + sets** | "Reps to beat" invites going to failure | Stopping short of failure builds strength at least as well ([Wu 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC13377779/)) | Say "stop with a rep or two left" on every + set but a TM test |
| **BBB and BBS** | Each lift once a week, all on one day | Strength likes each lift twice a week or more ([ACSM 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC12965823/), [Pelland 2026](https://doi.org/10.1007/s40279-025-02344-w)) | A switch that puts the 5 × 10 on another day: bench's on OHP day, squat's on deadlift day |
| **T2s** | About 63% of a max for 6–8 reps, and they only go up when the T1 does | That's easy: people average 14 reps with 70% on the bench ([Nuzzo 2024](https://pmc.ncbi.nlm.nih.gov/articles/PMC10933212)) | Let three sets of 8 raise the T2 by itself |
| **Sets per muscle** | Every working set counts the same | By estimate, about three quarters of the main sets in nSuns are easy, and more in BBB and BBS | Count only the hard ones. Size programs need it first |
| **Time off** | The TMs carry on as if you'd never been away | Strength holds for about three weeks, then drops faster ([review of trained athletes](https://pubmed.ncbi.nlm.nih.gov/23529287/)) | After three weeks away, Start Week offers lighter TMs |

## Undecided

- **Notifications** wait on the free Cloudflare account and `node sender/setup.mjs`.
- **The privacy problem** at the top of [SYNC.md](SYNC.md): fixed before anyone but close friends joins.
  It hasn't been reported to Dexie yet.
- **A fourth person** ends the free server plan (about €3 a month after that).
- **Showing what you're training** starts by itself in a group. A switch to turn it off was offered,
  with no answer yet.
- **Code for several people on one phone** (about 200 lines, and 500 of tests) can go once every phone
  runs a current version. So can the "Repeated sets" clean-up in Settings, once no phone shows it.

## Found in the December review, not built

- **Coming back after time off,** as above.
- **Setting up from a set you know,** like 185 × 5, instead of a max. The math is already there.
- **How to do an exercise.** There are names only: no words, no pictures.
- **Screens have no automatic tests.** The rules and the saving do. Screens are checked by hand in the
  preview.
- **Every push goes straight to everyone's phone.** There's no preview version to try first.
- **A crash on a partner's phone** shows them a screen, and tells nobody.
- **The starting conditioning plan** is less than the
  [150 minutes a week](https://pmc.ncbi.nlm.nih.gov/articles/PMC7719906/) usually advised for health.
- **Small things:**
  - band external rotation counts as rear-delt work
  - dips have no shoulder warning
  - the cycle review reads every set several times (`src/db/review.ts`)
- **Most tangled files,** worth splitting when next touched: `Session.tsx`, and `ProgramEditor.tsx` with
  `FollowedProgram.tsx`, which repeat each other.

## Later, when asked for

Kept because they were wanted at some point:

- the leader logging for someone else (only if it's cheap)
- handing the group to a new leader
- groups that only share progress, for friends elsewhere
- more than one gym
- kilograms
- Apple Health, which needs the iPhone app

## Turned down

So they don't come back by accident: any sound; notifications for rest being over or someone starting;
a daily streak or reminders that nag; warnings for stuck accessories; Call your shot on your own;
sending a program as a file; typing in old TMs.
