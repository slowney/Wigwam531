---
paths:
  - "src/db/{group,following,together,challenges,notices,push,seal,account,connection}.ts"
  - "src/engine/{card,challenges,notices,together}.ts"
  - "src/ui/screens/{Group,Challenges,FollowedProgram,Account}.tsx"
  - "src/ui/{GroupSection,ChallengeSection,NoticesSection,OthersSection,AccountSection}.tsx"
  - "src/ui/components/{DuelSheets,FollowSheet,JoinSheet}.tsx"
  - "src/ui/workout/{now.ts,useTogether.ts,Watching.tsx}"
  - "sender/**"
  - "public/push.js"
  - "tests/{group,following,together,challenges,notices,card,two-phones}.test.ts"
---

# The group: sharing, training together, challenges, notifications

`docs/SYNC.md` has the rules and what the server does. Read the section you're changing.

- **The group's tables get transactions of their own.** The server refuses a save whole, so a refused share would take someone's sets with it. The tests check.
- **Who sees what** is the table under that heading in `docs/SYNC.md`. A new field on a card, or in what someone's training right now (`src/ui/workout/now.ts`), needs the user's yes.
- **The group** is `src/db/group.ts` (who's in it, and `keepGroup`, which shares and takes over changes while the app is open) and `src/db/following.ts`. Members can only write a new table once the leader's phone has the update, so say so on screen until then.
- **Following the group** is `ProgramRow.followsGroup`: `program` is the leader's as last taken, `overrides` is what's theirs, and `seen` is the version before the changes they haven't been told about. So `row.program` isn't what they run; use `loadProgram`. `editProgram` refuses for them; use `overrideSlot`.
- **Training together never shares a workout.** Each phone logs its own and keeps one row in the group (`nowTraining`) of what its person is doing, which nobody else writes. Rules in `src/engine/together.ts`, saving in `src/db/together.ts`, and `useTogether` puts it on the workout screen. "Joining a workout" in `docs/SYNC.md` says why. Alone, sets stay out of the row, so logging sends nothing extra.
- **Someone can keep their training to themselves** ("Show when I'm training", `quietTraining` on the profile). `shows` in `lookAround` decides, and whoever trains with them still sees them, or they couldn't.
- **Following along** is doing someone's day at your own weights: `NowTraining.plan` is the day as they do it, `EntryRow.follow` what the workout keeps of it, `src/engine/follow.ts` the rules and `src/db/followDay.ts` the saving. It's nothing to do with following the group's program. The row says whose TM a percentage is of, never the TM.
- **The same accessory on two phones** shares a pick id or started as the same exercise (`knownAs`). So a swap (`swapAccessory`) keeps the id and stays private, while changed sets and reps (`AccessoryPick.sized`, `newSize`) still reach it.
- **Challenges** are one row per person in `challenges`, which only their own phone writes; `keepChallenges` keeps it up to date while the app is open, and every phone works out the same state from the rows (`src/engine/challenges.ts`). How one ended goes in `results`, which is the person's own and in backups, keyed on the other's `profileId`, never their account.
- **Notifications** are sent by whoever's phone something happens on: `tell` (`src/db/notices.ts`) puts one with what's waiting, and `keepNotices` sends it through `sender/worker.ts`. The sender is a pass-through: it keeps nothing and can't read messages. Its key is only on Cloudflare, and replacing it would turn everyone's notifications off.
- **They're hidden in the live app** until the user has put the sender on Cloudflare (`node sender/setup.mjs`) and its address is in `SENDER` (`src/db/connection.ts`). Then an iPhone has to try one. For the dev build run `node sender/setup.mjs local`; the desktop app's browser pane can't sign up for them, but a headless Edge with its own profile can.
- **Seeing two phones talk:** the `two-phones` skill.
