---
paths:
  - "src/db/**"
  - "tests/live.test.ts"
  - "tests/two-phones.test.ts"
---

# Saving and reading

## Reading

- **Every screen has a loader** in `src/db/`, usually under its own name (`overview.ts` serves Home, Start and the week pages), and reads it with `useLive` (`src/ui/hooks.ts`), never `useLiveQuery`. Dexie only keeps track of a query across awaits when it's handed an `async` function; without that a screen silently stops updating. A new loader gets a line in `tests/live.test.ts`.
- **Weeks:** read a person's with `loadWeeks` / `currentWeek`, or filter with `liveWeeks`. Restarted ones (`restartedAt`) stay in the table so their sets keep a home, but don't count. `deloadWeekIds` is the exception: it takes every week, so a restarted deload's light sets still never carry over.
- **Plans are entries too,** with status `planned` and an empty `sessionId` (`planDay` in `plans.ts`); `startSession` adopts them. Skip them when you read a person's entries, unless you want plans, and never loop over "everyone in this session" for an empty `sessionId`.
- **Day names in history** come from `EntryRow.label`, saved when a workout finishes, so a program change never renames the past. Older entries are named from their sets (`history.ts`).
- **Whose phone it is** lives in `settings` (`owner`); `owner.ts` has everything about it. Always filter rows by `profileId`: a phone can still hold other people from when one phone logged everyone.
- **What this phone is showing** (open tab, Rotate, folded exercises) is in `screen.ts`, saved in settings. The old fields on sessions and entries are only read as a fallback.
- Dexie counts a range's end as inside it, even with `below` / `above`.

## Schema

- Only add. Never edit a Dexie version that has shipped; add a new one. Never rename or repurpose a field, or change an id.
- Exports carry a schema version, and importing an older one must keep working.
- **A new table** goes in `TABLES` (`db.ts`), or backups leave it out. One the group shares goes in `GROUP_TABLES`, which backups must leave out, and in `MAY` (`group.ts`) if members write it. One with a `profileId` goes in `PERSONAL` (`person.ts`), or a person's file leaves it out. Tests check all of these.
- **Something a screen can't do without** goes in `SHAPES` (`backup.ts`), so a backup without it is refused instead of crashing the app. Never add one that older backups lack.

## Writing

- Everything one tap saves goes in one transaction, except what the group shares: `GROUP_TABLES` (`cards`, `sharedPrograms`, `nowTraining`, `challenges`, `phones`, plus the add-on's `realms` and `members`) get transactions of their own, because the server refuses a save whole.
- **Write so that two phones can merge.** Change one item of a map with `items('days', { d1: 'done' })` (`db.ts`), never by writing the whole map back. The server also refuses a whole save over one id that's taken, and the phone then drops it, so an id must never be shared by two people. `tests/two-phones.test.ts` checks this with two pretend phones.
- **Garages, custom exercises, schemes, saved programs and saved days go through `ownTable`** (`db.ts`), never `db.gyms` and so on. In an account their ids start with `#`, and one that doesn't can cost someone a whole save.
- **Week ids** and the ids of Start Week's TM changes are worked out (`weekId`, `weekTmId` in `src/engine/week.ts`), so the same week started on two phones is one week. Older weeks have random ids. Week 1 starts with `ensureFirstWeek`, called before a bigger save and never inside one: if another phone started it already, the server turns down everything saved with it.
- **Every set is saved once.** `logSet` refuses a second row for the same entry, slot and index, and returns undefined.
- **Program edits** go through `editProgram`, which applies the change to the stored program inside a transaction, so quick taps can't undo each other, or `overrideSlot` for followers. Both check today's workout: nothing may remove a day someone is partway through, or drop or change a lift they've logged sets on.
- Nothing may write an extra day into `WeekRow.days`: no program has it. Someone else's day that counts as one of theirs marks that one, through `weekDay` (`extra.ts`).
- `Gym.edited` stops a launch-time correction from undoing the user's own change.
- `setCustomExercises` and `setCustomSchemes` keep copies where the engine sees them. `App` refreshes them on every change, and `addCustomExercise` does too.
- **Deleting people:** `removePerson` refuses until their file has been saved, and only the user starts it.

## Backups and files

- **Automatic backup is a second database,** not a change to the first: `db` is the phone's own or the account's, picked at launch (`connection.ts`). `account.ts` signs in, fills the account, checks every row and only then switches, always followed by a reload. Nothing may call `db.cloud.logout()` or sign in on `db` itself: the first empties the phone, the second can lose what's waiting. Read "Before a phone connects" in `docs/SYNC.md` before changing how one does.
- What goes into an account or a person's file is worked out from a backup in `person.ts`.
- **The spreadsheet** is for reading only and never counts as a backup. Text goes through `csvCell`, which stops a note that starts with `=` from running as a formula.
- **Demo data** (`demo.ts`) is imported only behind `import.meta.env.DEV`, so it never ships.

## Kept for old phones

Followers on the same phone (`followsProfileId`) and shared workouts have no way in from the screens any more, but `followProfile`, `overrideSlot`, several participants in a session, and the workout screen's tabs and Rotate all stay: old backups hold them, and a group workout can be running when the update arrives. The removed screens are in the `multi-profile` tag.
