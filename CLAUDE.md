# Wigwam531

5/3/1 training log for a garage gym. It's a PWA installed on an iPhone home
screen, and each phone logs one person. It starts from nSuns 4-day, but every
part of the program can be edited.

The design is in `docs/PLAN.md`. The build order and each phase's spec are in
`docs/PHASES.md`. Read the spec for the phase you're working on before
writing code.

**Status:**
- Phase 0 is done and was verified on the phone.
- Phase 1 (engine) is done. The user compared a printed week with their real TMs against the nSuns app and it matched.
- Phase 2 (profiles, library, backup) is done. A backup was saved and restored on the phone.
- Phase 3 (workout flow) is done. A real garage session went well.
- Follow-ups from that session are built and pushed: day labels, foldable exercises, the workout rating, and the week-end backup prompt.
- Phase 4 (accessory suggestions) is built and has had real use. A "focus" (extra accessory sets for chosen muscles) was added after it.
- Phase 5 (program editor and custom programs) is built and was clicked through in the phone-size preview. It's waiting on the user restructuring something real and training a week on it.
- Phase 5b (feedback from the garage) is built and was clicked through in the phone-size preview. On the phone, the user still needs to check that the tab bar stays put after a workout resumes, and that the set editor fits.
- Phase 6 (progress and metrics) is built and was checked in the phone-size preview against six months of demo data. It's waiting on the user looking at their real data on the phone, plus the trimmed space under the tab bar.
- Phase 7 (skipping sets, accessory groups, deload and TM-test suggestions, workout and weekly numbers, comparing on exercise pages) is built and was checked in the preview. It's waiting on real use. Phase 8 (5/3/1 waves with BBB and BBS) is built and tested, waiting on a real cycle.
- Day focus (accessories follow each day's Upper/Lower/Posterior lean) is built and checked in the preview, waiting on a real week.
- T2s are a ramp plus 3 × 6–8, PRs need a beaten prescription, and BBB has alternates and a build-up scheme. All checked in the preview, waiting on real use.
- Supersets (accessories only), skipping a day, and goals (target e1RMs with on-plan and at-your-pace estimates) are built and checked in the preview, waiting on real use.
- 5/3/1 deloads (Forever / 40/50/60 / 3 × 10 styles, 2–4 days, preset accessories) are built and checked in the preview, waiting on a real deload week.
- Restart this week (undo Start Week), Line up (cycle week and next day) and the Start Week cycle picker are built and checked in the preview, waiting on real use.
- Planning a day ahead (Plan on Home and the week page) is built and checked in the preview, waiting on real use.
- 1RM days (a T1 / main lift swapped for a build-up to singles, for one day) and the stricter TM test pass mark (5 reps) are built and checked in the preview, waiting on real use.
- Extra days (a workout on top of the program, with saved days to reuse) and the shorter 1RM build-up are built and checked in the preview, waiting on real use.
- A full audit is in `docs/AUDIT.md`. Every gap in it is fixed and checked in the preview, except more than one gym, which the user put off. The last batch (5/3/1 cycles judged on every + set, fixing past sets, garage equipment, rest and warm-up settings, the shorter screens) is waiting on real use.
- The workout screen rework (next set kept in place, plates per side, who's next, one ⋯ menu per exercise, Undo on the set, faster logging), day names on Home, and clearing old double-tap copies in Settings are built and checked in the preview, waiting on real use.
- One person per phone (the several-profiles screens are gone; "Whose phone is this?", a file to move each partner to their own phone) is built and checked in the preview, waiting on the user's phone and a partner's.
- The ten approved ideas (`docs/PHASES.md`) are built and checked in the preview, waiting on real use: the workout screen (reps to beat, lighter after a miss, the ghost, short on time), conditioning, and looking back (early deload hint, cycle review, milestones, calendar, spreadsheet). On the phone, the spreadsheet's share sheet still needs a try.
- The server trial for `docs/SYNC.md` (a throwaway app in its own repo, `wigwam-trial`) passed, on two real iPhones too. Step 5, automatic backup (`dexie-cloud-addon`, approved), is built, checked in the preview against the trial server, and live on the real database. The user's phone is connected; it's waiting on a real workout or two before the partners' phones and step 6. The dev build only ever talks to the trial (`SERVER` in `src/db/connection.ts`), and the real database holds real people's training, so never test on it. Database keys are in `Documents/wigwam-trial` and `Documents/wigwam-cloud`, outside the repos: never print, copy or commit them.
- Step 6, the garage's group (invite by email, everyone's numbers side by side, following the leader's program from another phone), is built and checked in the preview against the trial server, waiting on the partners' phones and a real invitation email.
- Step 7, training together (join from Home or mid-workout, everyone's sets live, whose turn it is, shared picks), is built and checked in the preview against the trial server, waiting on two phones in the garage. The leader logging for others isn't built.
- From using it in the garage: changed sets and reps reach everyone training along, accessories can be swapped for today (just for yourself), and the group has its own tab. Built and checked between two pretend phones on the trial server, waiting on a real workout together.
- Step 8, challenges (goal duels, the group week, calling your shot, and a record against each friend), is built and checked in the preview against the trial server, waiting on the partners' phones. The leader's phone has to have the update and be opened first.
- Step 9, notifications (challenges and new bests), is built and checked against the trial server with real push services and two throwaway browsers. It's hidden in the live app until the user has put the sender on Cloudflare (`node sender/setup.mjs`) and its address is in `SENDER` (`src/db/connection.ts`). Then an iPhone has to try one.
- **Critical, before anyone but close friends uses the app:** the server doesn't keep private rows as private as it should. The user accepted this for now. If opening the app up comes up, raise it first; see the note at the top of `docs/SYNC.md`. The details never go in this public repo (Claude's memory has them).
- **Demo data:** in the dev build only, Progress and the first-run screen have "Load demo data" (`src/db/demo.ts`), six months of made-up training for a Demo profile, which takes over the phone. It's imported only behind `import.meta.env.DEV`, so it never ships.

## Hard rules

**Plans are calculated, logs are stored.** Never save a day's prescribed
sets ahead of time. Work them out from program + TMs + week type every time
they're shown. A logged set stores both the prescribed and the actual
numbers, so program edits never rewrite history. This is the core of the
app, because the nSuns app's need to "start a new week before a change
applies" is the main thing it fixes.

**`src/engine/` is pure.** No React, no Dexie, no `window`, no `Date.now()`
inside logic; pass the time in. That's what lets the engine be tested in
Node. If the engine needs data, the caller passes it in.

**`src/db/` is the only code that touches IndexedDB.** Screens never import
`db` or read tables: each has a loader (`overview.ts` for Home, Start and the
week pages, `progress.ts`, `history.ts`, `workout.ts`, `profiles.ts`, `conditioning.ts`, `review.ts`, `milestones.ts`, `spreadsheet.ts`, `challenges.ts`, `notices.ts`), and reads
it with `useLive` from `src/ui/hooks.ts`, never `useLiveQuery`. Dexie only keeps
track of a query across awaits when it's handed an `async` function; without
that a screen silently stops updating. A new loader gets a line in
`tests/live.test.ts`.

**Never lose a logged set.** Write every set to IndexedDB the moment it's
logged. Nothing about an in-progress workout lives only in React state. A
reload, a crash or an update mid-workout must resume exactly where it was.

**Nobody's training is deleted by itself.** A phone can still hold other people
from when one phone logged everyone. `removePerson` refuses until their file
has been saved, and only the user starts it.

**Every set is saved once.** `logSet` refuses a second row for the same entry,
slot and index, and returns undefined. Buttons that log, delete or confirm
use `useTapGuard` (sheets and `ConfirmButton` already do), because the second
half of a double tap lands on whatever just appeared.

**A crash must never hide the backup button.** `ScreenGuard` wraps the screens
and `AppGuard` the app (`src/ui/CrashScreen.tsx`). When a table or a field a
screen can't do without is added, add it to `SHAPES` in `src/db/backup.ts`,
but never one that older backups lack.

**Schema changes add; they never rename or repurpose.**
- Dexie versions only add tables or indexes. Never edit a version that has shipped; add a new one.
- Exercise IDs are permanent once shipped, because logged sets reference them. Change the display name, never the ID.
- Exports carry a schema version. Importing an older export must keep working.

**Write so that two phones can merge.** Change one item of a map with
`items('days', { d1: 'done' })` (`src/db/db.ts`), never by writing the whole map
back. Everything one tap saves goes in one transaction. A server refuses a whole
save over one id that's taken, and the phone then drops it, so an id must never
be shared by two people. `tests/two-phones.test.ts` checks this with two pretend
phones. Read "Before a phone connects" in `docs/SYNC.md` before changing how one does.

**Never save something shared together with someone's own rows.** The group's
tables (`GROUP_TABLES`: `cards`, `sharedPrograms`, `nowTraining`, `challenges`, `phones`, plus the add-on's `realms` and
`members`) get transactions of their own, because the server refuses a save whole.
What goes on a card, or in what someone's training right now (`src/ui/workout/now.ts`), is the table under "Who sees what" in `docs/SYNC.md`; a new
field on it needs the user's yes. The tests check both.

**Garages, custom exercises, schemes, saved programs and saved days go through
`ownTable`** (`src/db/db.ts`), never `db.gyms` and so on. In an account their ids
start with `#`, and one that doesn't can cost someone a whole save. A test checks.

**Never force an update.** `registerType: 'prompt'` is deliberate. An update
must not reload the page under someone mid-set.

**Pushing deploys.** Every push to `main` goes live at
https://slowney.github.io/Wigwam531/, and the repo is public. The user's
standing rule is to push when a phase's tests pass, and to say what went up.
Never commit anyone's bodyweight or export files. Ask before committing real
lifting numbers as fixtures; use made-up ones otherwise.

## Verification

- `npm test` runs Vitest: engine tests, plus db tests on `fake-indexeddb`.
- `npm run build` typechecks with `tsc` and builds.
- Run both after every change. A new rule isn't done until a test covers it.
- The desktop app's browser pane can run the dev server at phone size: `wigwam-dev` in `.claude/launch.json`, URL `http://localhost:5173/Wigwam531/`.
  - If `preview_start` can't find that config (a session that began in another folder), run Vite in the background and open the URL with `preview_start`'s `url` instead.
  - The pane has no share sheet. "Save a backup" falls back to a download there, so test restore by handing the file input a `File` through `DataTransfer`.
- You can't test on the iPhone. That covers installing, launching offline, screen wake lock, sound, and the share sheet. When a change needs the phone, say so explicitly; don't claim it works.
- The planning engine has been checked against the user's nSuns app, set by set. `tests/fixtures/nsuns-4day-week.txt` is now its correctness check, so treat a fixture mismatch as an engine bug, not a fixture to regenerate. The exception is a deliberate program change: the T2 lines were regenerated when the user moved the T2s to a ramp plus 3 × 6–8 (T1 lines unchanged).

## Conventions

- **TypeScript:** strict, with `noUncheckedIndexedAccess`. React function components. Dexie `useLiveQuery` for reactive reads; no state library.
- **Imports:** relative imports carry their `.ts`/`.tsx` extension, and type-only imports use `import type`. Node runs the engine directly by stripping types (`npm run week`), and `verbatimModuleSyntax` / `erasableSyntaxOnly` keep it that way. So no enums or namespaces.
- **`npm run week -- bench=225 squat=275 ohp=135 deadlift=315`** prints a planned week. Add `row=135` for the heavy-row preset, and `deload` or `tmTest` for those week types. It renders the same way as `tests/fixtures/nsuns-4day-week.txt`.
- **Weights:** pounds, stored as numbers. Round prescribed weights with the engine's rounding helper, never inline.
- **Comments:** explain *why*, not *what*.
- **Dependencies:** none added without asking. Versions are pinned exactly (`npm install --save-exact`).
- **Toolchain:** newer than you may expect: TypeScript 7 (native `tsc`), Vite 8, React 19.3, React Router 8, Vitest 5, vite-plugin-pwa 2. Check the typings in `node_modules` before assuming an API.
- **Node:** installed in `C:\Program Files\nodejs`. A shell started before it was installed needs it added to PATH.
- **Routing:** hash routing, because GitHub Pages has no fallback route for single-page apps.
- **UI:** dark theme, touch targets of 48px or more, safe-area insets respected, nothing that only works on hover.
- **Layout:** the page itself never scrolls. `.app` is pinned to the viewport and `.scroller` scrolls inside it, with the tab bar as an ordinary flex child. iOS misplaces `position: fixed` bars after the keyboard closes or the app resumes, so don't pin new bars to the screen; overlays (sheets, toasts) are the exception.

## The workout screen

- **Layout:** `src/ui/screens/Session.tsx` is the screen and what its buttons do; the pieces are in `src/ui/workout/`. `view.ts` works out what one person sees, `LiftCard.tsx` and `SetLine.tsx` draw it, `sheets.tsx` has every sheet, and rarely used actions go in its ⋯ menu, not on the card.
- **One plan builder:** every screen gets a day's plan from `planFor` in `src/engine/planner.ts`. Don't assemble a plan context by hand.
- **Logging stays fast** because reads are split in `src/db/workout.ts`: `loadWorkout` (today, reruns on every set) and `loadPast` (history, loaded once per workout). Don't read history in the first. Dexie counts a range's end as inside it even with `below` / `above`, which is why `loadPast` stops just short of the session's id.
- **The next set stays put:** `useKeepInPlace` scrolls it to the same spot when the next set or lifter changes. Anything that changes height above it belongs above the `LIFTS_ID` marker, which is how it's scrolled back out. Something new to notice mid-workout goes in the header: the rest of the top is scrolled away. Only `RestBar` and the tabs tick every second, not the whole screen.
- **Writes** are split by job: `sessions.ts` (start, finish, skip), `logging.ts` (sets, rest, swaps, 1RM), `accessories.ts`, `plans.ts` (planned and extra days).

## iPhone PWA gotchas

- **Separate storage.** Home-screen apps don't share storage with Safari, and deleting the icon deletes the data. That's why backups matter.
- **Rest timer limits.** There are no background timers, no local notifications, and no `navigator.vibrate`. The rest timer can only alert while the app is open, so keep the screen awake with the Wake Lock API.
- **No sound, by the user's choice.** The rest timer is visual only. Don't add audio.
- **Icons.** iOS ignores SVG home-screen icons, so `scripts/make-icons.mjs` draws PNGs. Run `npm run icons` after changing it.
- **Base path.** The app is served from `/Wigwam531/`, which is why asset URLs in `index.html` are relative.

## Domain notes

- **TMs.** A TM is 90% of a 1RM. nSuns T2 lifts take their percentages from a *different* lift's TM: incline uses bench, sumo uses deadlift, front squat uses squat. A slot's TM source handles this.
- **Progression** comes from the 95% 1+ set, never the last AMRAP set. `tmDrivers` lists which lifts move which TMs. A 5/3/1 lift is judged on every + set of its cycle (`cycleResults`): a miss holds the TM until the user raises it, and two missed cycles are a stall.
- **Weight moved** is always `tonnage(sets, loadOf(...))`: both dumbbells of a pair, and a share of bodyweight (`oneDumbbell` and `bodyShare` on the exercise say which).
- **Day names in history** come from `EntryRow.label`, saved when a workout finishes, so a program change never renames the past. Older entries are named from their sets (`src/db/history.ts`).
- **Rest times, warm-ups and equipment** belong to the garage, not the person: all three are on its row (`src/db/defaults.ts`, `src/db/gyms.ts`; older versions kept the first two in settings). Pass them in; nothing reads the constants in `src/engine/defaults.ts` directly. `Gym.edited` stops a launch-time correction from undoing the user's own change.
- **Weeks.** Days aren't tied to the calendar. A skipped lift keeps its TM.
- **Day focus.** Accessory suggestions lean toward a day's muscles (`dayFocus` in `src/engine/program.ts`): from the first main lift unless set by hand. It orders, never hides.
- **Supersets** live on the workout entry as lists of accessory pick ids. `setOrder` / `nextSet` go round by round, and `backToBack` decides when there's no rest. Groups store them by item position.
- **5/3/1 deloads** store only the style and day count on the week (`WeekRow.deload`). `weekProgram` in `src/engine/deload.ts` works out that week's days (folded ids like "d3+d4", no supplemental), so anything that lists or finds a week's days goes through `programFor` / `loadWeekProgram`, and history lookups use `findDay`.
- **1RM days** store only the choice (`EntryRow.maxOut`, slot id → optional goal); `planEntry` works out the sets (`src/engine/maxout.ts`). Logged sets carry `maxOut: 'build' | 'attempt'`. `maxResults` feeds Start Week, where a 1RM day can only lower a TM.
- **Lighter after a miss** stores only where it starts and by how much (`EntryRow.lighter`); `lighterFrom` in `src/engine/session.ts` works out the sets and takes the plus off, because a light set must never raise a TM.
- **Short on time** (`src/engine/time.ts`) works everything out from the whole workout; `EntryRow.trim` remembers which skips and supersets it added, so undoing it leaves the ones made by hand. Pace comes from past workouts only, so it isn't recalculated with every set.
- **The ghost** (`src/engine/ghost.ts`) matches slot, exercise and scheme, and looks further back when a week doesn't have them. Like everything else that compares, it takes live weeks only.
- **Conditioning** is planned like the sets: `planConditioning` in `src/engine/conditioning.ts` works it out from the week's days, and only sessions done are stored (`conditioning` rows, by `weekId`). It must never finish a week, hold one up or move a TM. Activity ids (`src/data/conditioning.ts`) are permanent, like exercise ids.
- **Fatigue signs** (`src/engine/fatigue.ts`) only ever change what Start Week preselects, and it takes two. They need three normal weeks in a row, and leave out 1RM days, which are meant to end in a miss.
- **Cycle reviews and milestones** are worked out when shown, never stored, so fixing an old set fixes them. `reviewBlocks` decides what a review covers: a whole 5/3/1 cycle, or four normal weeks.
- **The spreadsheet** is for reading only and never counts as a backup. Text goes through `csvCell`, which stops a note that starts with `=` from running as a formula.
- **Automatic backup** is a second database, not a change to the first: `db` is the phone's own or the account's, picked at launch (`src/db/connection.ts`). `src/db/account.ts` signs in, fills the account, checks every row and only then switches, always followed by a reload. Nothing may call `db.cloud.logout()` or sign in on `db` itself: the first empties the phone, the second can lose what's waiting. What goes into an account or a person's file is worked out from a backup in `src/db/person.ts`.
- **Tables with a `profileId`** must be listed in `PERSONAL` in `src/db/person.ts`, or a person's file leaves them out. A test checks.
- **Plans** are entries with status `planned` and an empty `sessionId` (`planDay` in `src/db/plans.ts`); `startSession` adopts them. Anything reading a person's entries must skip `planned` ones unless it wants plans, and anything that loops over "everyone in this session" must not run for an empty `sessionId`.
- **Extra days** are entries whose `dayId` starts with `extra:` (`isExtraDay`). No program has them, so nothing may write one into `WeekRow.days`, and labels go through `findDay(program, dayId, entry.extra?.name)`.
- **Week ids** and the ids of Start Week's TM changes are worked out (`weekId`, `weekTmId` in `src/engine/week.ts`), so the same week started on two phones is one week. Older weeks have random ids.
- **What this phone is showing** (open tab, Rotate, folded exercises) is in `src/db/screen.ts`, saved in settings. The old fields on sessions and entries are only read as a fallback.
- **A new table** goes in `TABLES` (`src/db/db.ts`) as well, or backups leave it out; one the group shares goes in `GROUP_TABLES`, which backups must leave out, and in `MAY` (`src/db/group.ts`) if members write it. A test checks the lists. Members can only write it once the leader's phone has the update, so say so on screen until then.
- **The garage's group** is `src/db/group.ts` (who's in it, and `keepGroup`, which shares and takes over changes while the app is open) and `src/db/following.ts`. "The garage's group" in `docs/SYNC.md` has the rules and what the server does.
- **Training together** never shares a workout: each phone logs its own and keeps one row in the group (`nowTraining`) of what its person is doing, which nobody else writes. Rules in `src/engine/together.ts`, saving in `src/db/together.ts`, and `useTogether` puts it on the workout screen. "Joining a workout" in `docs/SYNC.md` says why. Alone, sets stay out of the row, so logging sends nothing extra. An accessory is the same one on two phones if it shares a pick id or started as the same exercise (`knownAs`), so a swap (`swapAccessory`) keeps the id and stays private while changed sets and reps (`AccessoryPick.sized`, `newSize`) still reach it.
- **Challenges** are made of parts: one row per person in `challenges`, which only their own phone writes, and every phone works out the same state from them (`src/engine/challenges.ts`). So nothing in one phone's part may depend on something the others can't see. `keepChallenges` in `src/db/challenges.ts` keeps this person's parts up to date while the app is open. How it ended goes in `results`, which is the person's own and in backups, and is keyed on the other's `profileId`, never their account. Scores compare people with themselves, and nobody is shown as last.
- **Notifications** are sent by whoever's phone something happens on: `tell` in `src/db/notices.ts` puts one with what's waiting, and `keepNotices` sends it through `sender/worker.ts`. The wording and what counts as news are in `src/engine/notices.ts`. The sender stays a pass-through: it keeps nothing and can't read messages. Its key is only on Cloudflare, and replacing it would turn everyone's notifications off. For the dev build run `node sender/setup.mjs local`; the preview pane can't sign up for them, but a headless Edge with its own profile can.
- **Following the group** is `ProgramRow.followsGroup`: `program` is the leader's as last taken, `overrides` is what's theirs, and `seen` is the version before the changes they haven't been told about. So `row.program` isn't what they run; use `loadProgram`. `editProgram` refuses for them; use `overrideSlot`.
- **Restarted weeks** (`restartedAt`) stay in the table so their sets keep a home, but they don't count. Read a person's weeks with `loadWeeks` / `currentWeek` or filter with `liveWeeks`, except for deload ids (`deloadWeekIds` takes every week, so a restarted deload's light sets still never carry over). A week's `wave` puts it on a cycle week by hand; `waveIndex` counts on from it.
- **Goals** are target e1RMs on the profile (`goals`); the forecasts are worked out in `src/engine/goals.ts` every time they're shown.
- **One person per phone.** Whose it is lives in `settings` (`owner`), and `src/db/owner.ts` has everything about it. Screens get them from `useMe()`, inside the `Mine` route in `App.tsx`; `/session`, `/sessions/:id`, `/plan/:id` and Settings sit outside it, because a workout never waits for "Whose phone is this?". Rows still carry a `profileId`, so always filter by it: other people's may be in the same tables.
- **Followers on the same phone (`followsProfileId`) and shared workouts** have no way in from the screens any more, but `followProfile`, `overrideSlot`, several participants in a session, and the workout screen's tabs and Rotate all stay: old backups hold them, and a group workout can be running when the update arrives. Training together from several phones uses the same tabs, but not several participants. The removed screens are in the `multi-profile` tag.
- **Custom exercises** live in IndexedDB. `setCustomExercises` keeps a copy where `findExercise` sees it: `App` refreshes it on every change, and `addCustomExercise` does too. So use `findExercise` and `allExercises()`, never `EXERCISES` alone, anywhere a user's own exercise could turn up.
- **Look:** the design tokens live at the top of `src/ui/styles.css`: type sizes in rem (`--fs-*`, which follow the iPhone's text size through Dynamic Type), spacing `--s1`–`--s6`, radii `--r-*`, surfaces up to `--surface-3`, and colour roles (amber `--accent` only for primary actions; `--warning` for warnings). Use them, not raw values. Numbers use `.num` / `--font-num` (SF Pro Rounded). Icons come from `src/ui/icons.tsx`; the mark from `src/ui/Mark.tsx`, which shares its shapes with `scripts/make-icons.mjs`. The dev build has a style page at `#/style`. The pre-redesign look is tagged `pre-redesign` (see `docs/LOOK.md`).
- **Charts** are hand-drawn SVG (`src/ui/charts/`), no chart library. Series colours are `--chart-1` and `--chart-2`, validated for colour-blind separation on `--surface`; text stays in text colours.
- **Custom schemes** work the same way: `setCustomSchemes`, `findScheme` and `allSchemes()`, never `SCHEMES` alone.
- **Program edits** go through `editProgram` (it applies the change to the stored program inside a transaction, so quick taps can't undo each other) or `overrideSlot` for followers. Both check today's workout: nothing may remove a day someone is partway through, or drop or change a lift they've logged sets on.
- **The garage** has one pair each of 45/35/25/15/10/5/2.5 plates, so 320 lb is the most a 45 lb barbell can hold.
