# Several phones: accounts, the group and training together

**Status:** built and live, on [Dexie Cloud](https://dexie.org/cloud): automatic backup, the
garage's group, training together and challenges. Notifications are built too, and hidden until
their sender is on Cloudflare. What still needs a try with real people is in
[ROADMAP.md](ROADMAP.md).

> **Critical, before anyone but close friends uses this:** the server doesn't keep
> private rows as private as it should (found on the trial, December 2026). The
> details are kept out of this public repo. The user knows, and accepts it while
> only close friends use the app. **Before opening it up:** check it again on the
> trial, report it to Dexie, and don't go further until it's fixed, private rows
> are encrypted, or the server is another one.

Each phone logs one person. An account keeps a copy of their training off the phone, and a group
lets the people who train together see each other's numbers and sets. Two things come before
all of it: **the app works with no signal, and it never loses a logged set.** Everything is
written to the phone first, and sent when there's a connection.

One phone used to log the whole garage. The screens that needed (Compare, the follower's program
editor, picking who's training) are in the `multi-profile` tag.

## Joining a workout

**Everyone keeps their own workout,** private and saved as it always was. While they train, their
phone also keeps one row in the group (`nowTraining`) saying what they're doing right now, worked
out from their screen. Only their own phone writes it; the others read it. So two phones can't log
the same set, nothing depends on the phone that started, different versions and programs don't matter, and
a refused save can't take a set with it. It holds no TMs, notes, RPE or older sets.

### What people see

1. **Start** as always. Home on the others' phones says who's training, with **Join**.
2. **Join:** pick your day (theirs is preselected if it's still to do), and whether to
   do the same accessories. Two people who each started by themselves can still
   join up: the other one is a dashed tab at the top, **Train together**.
3. **Train.** Your phone stays on you. The others are tabs, with how far along they are
   and their rest. Tap one to see their sets. "Up" is whose go it is on the bar, and
   when it's someone else's, it says what to change it to.
4. **Finish** your own. The others carry on, and your tab says "done".

### How it works

- **The rules** are in `src/engine/together.ts`, the saving in `src/db/together.ts`, and
  what goes in the row in `src/ui/workout/now.ts`.
- **Who's together** is a chain of who joined whose workout (`SessionRow.joined`), read
  whichever way round. It holds when whoever started it leaves, and when two people
  join each other at the same moment.
- **Alone, the sets stay out of the row,** so training by yourself sends nothing extra
  with each set. They go in once someone trains with you, and the row goes when
  everyone's done. A row that hasn't changed for three hours counts as over.
- **Whose turn it is** isn't stored: it's whoever comes after the last person to lift,
  in the order they started, among those still on their main lifts.
- **Newer versions:** the row has a version. A phone that's too old for one says so
  instead of guessing.
- **No connection:** everyone keeps logging, and after ten seconds it says the others'
  sets may be behind.
- **The live connection** is on whenever the app is open in an account. The add-on drops it
  after three minutes without a touch, which is one long rest, so `stayLive` keeps it
  up while training together.

**Measured on the trial with pretend people:** a set shows on the other phone in about
0.25 seconds. It costs two syncs, one for the set and one for the row, so ten in five
minutes at a set a minute; the free plan slows down from 25.

**Not built:** the leader logging for someone else. It could be a request the other
phone picks up, but that phone would have to be open to do it. The leader would also need that
person's restrictions and history, which are private.

### Next: following along

**Status:** a plan, nothing built. Asked for in December 2026, and it comes before any new program:
without it, a partner who picks a push/pull/legs program can't do your workout with you any more.

**Wanted:** everyone runs whatever program they like on their own. Joining someone, they choose between
their own workout and that person's, worked out at their own weights.

**Today** joining always means one of your own days, so two people only lift the same things if they're
on the same program.

**What people see**

1. **Join** offers the other person's day ("Do Ned's Day 1 at your weights") and your own days, as now.
   Theirs comes first, unless a day of yours still to do has the same lifts.
2. **What it's worked out from** is there before you start, lift by lift: "185, from your TM", or "from
   95 × 8 on Dec 3". Each can be changed. A lift there's nothing on asks for a set you know.
3. **Counts as** one of your days still to do, with the closest one picked, or comes on top of your week.
4. After that it's a workout like any other, with swaps, skips, Go lighter and the same accessories.

**The weights**

- **Main lifts** take the other person's sets, reps, percentages and cycle week, off your own numbers:
  your TM if your program uses it, or 90% of your best e1RM of the last 12 weeks (`bestRecentE1rm`),
  or the set you typed in. A TM your program doesn't use may be months old, so it's left out. A lift
  that hasn't been done for weeks loses what time off takes (`timeOff.ts`).
- **Rep-range lifts and accessories** go by your own last time, as always.
- **An easy week stays easy:** your own deload goes before their normal week.

**Your own program**

- **A day it counts as** is done. On top, it's an extra day.
- **TMs only move the way your program moves them.** With the same kind of 1+ set in both, it counts.
  Otherwise the lift was skipped that week, and its TM holds.
- **Everything else counts:** e1RMs, PRs, goals, sets per muscle and milestones.

**What the group sees more of:** the day itself, from the start of a workout. That's its lifts, sets, reps
and percentages, and whose TM each uses. Not the TMs, which are on the group's page already.

**For whoever builds it**

- **The day goes in the row** (`NowTraining`) as an extra field, so `TOGETHER_VERSION` stays. Someone on an
  older version doesn't send it, and Join then says their phone needs the update.
- **The entry keeps all of it:** the day, its schemes, the week type and cycle week, whose it was, the
  numbers worked out, and what it counts as. Then a reload, or a change to the other program, changes
  nothing. The numbers have to be kept, because an e1RM moves with every set logged.
- **It's an extra day with main lifts** (`extra.ts`). That already keeps it out of the week and away from
  the program. `WeekRow.days` only ever gets the person's own days.
- **Look at every `isExtraDay`.** `alike` in `together.ts` keeps an extra day's accessories apart, and here
  they belong together. `planEntry` leaves percentage sets out of an extra day's history.
  `finishSession` has to mark the day it counts as. Challenges leave extra days out.

**Done when** someone on 5/3/1 has followed an nSuns day on the trial, as one of their days and on top of
their week, with a lift they had no TM for and in a deload, and the Start Week after each makes sense.

**For the user to decide**

1. **Does it take the place of one of your own days?** Suggested: it asks, with the closest one picked.
2. **May the group see the day's lifts, sets and percentages?** Following along can't work without.

## Shared exercises

- **Picks go to everyone in the workout.** "Picks also go to…" marks them as shared in
  the row, and the others' phones add them, at each person's own usual sets and
  reps. A pick keeps its id everywhere, so it's only taken once and stays gone
  once removed. The same exercise picked twice is one. Extra days stay apart. A pick of a custom
  exercise carries the exercise with it.
- **Changed sets and reps go to everyone** (`sizes` in the row), whoever changes them, and
  the latest change counts. That goes for accessories that come with the day too, and for
  whoever joins later. Unticking "Also for…" keeps a change to yourself, and then the others'
  changes leave that accessory alone. A change never drops a set someone has done, and an
  easy week stays easy. What someone changed before joining is their own.
- **Swapping an accessory is only ever for yourself,** and it stays the same accessory: the
  others keep theirs, and changed sets and reps keep reaching both. Cables for one and
  dumbbells for the other are still the same 4 × 12.
- **Personal fit:** a pick that goes against someone's restrictions, or that
  they've hidden, arrives as a suggestion to accept, not an addition. The
  sender isn't told.

Ratings, hidden exercises and targets stay personal.

## Friendly competition

Nobody is in anything without saying yes, and the group has to exist first. The rules are in
`src/engine/challenges.ts`, saving in `src/db/challenges.ts`.

### What's built

**A challenge is made of parts.** The server only lets a member change their own rows,
so there's no single row for a duel. Each person has a part of their own in the
shared table `challenges`, and only their phone writes it. Every phone reads the same
parts and works out the same state from them.

**How it ended is each person's own.** The result also goes in the private table
`results`, which is in backups and stays after the group is gone. It's saved because fixing an old
set later shouldn't quietly change who won.

**Goal duel**

- Pick a lift, a friend and an end date, and each set a goal weight. It starts when the other one says
  yes: both starting e1RMs are saved then, and they pick their own goal with the first one's in view.
- **The fairness check** compares how big a stretch each goal is, not how heavy: the gain it asks for ÷ the
  gain expected by the end date. 1.0 is right on pace, and a duel is even when both are close. It offers a more
  even goal, and anyone can ignore it. Someone with only a few weeks of history gets the plan's pace, and is told it's rougher.
- What counts is the best e1RM from planned main lifts since the start: no extra days,
  deloads or accessories. It's sent after a workout, not during. Nobody has to max out.
- **It's settled on the end date.** If only one made their goal, that's a win. If both did, or neither did, it's a tie.
  Each phone writes down how its person finished. If one isn't heard from, the
  others wait a week and then go by the last they knew.
- **Quitting is a loss** and a win for the other. **Pausing** costs nothing, and moves the end back by
  as long as it lasts. After 8 weeks paused it's off, with no result.
- Someone leaving the group ends it with no result.
- It runs 2 weeks at least. Two people can have one duel going on each lift.

**Group week**

- It keeps going: join once with a number of workouts a week, and it counts every Monday to
  Sunday until you leave. A deload week asks for no more than its own days. Extra days don't count.
- The streak is weeks in a row that everyone made theirs. Sitting out doesn't
  break it, and neither does joining partway through a week.

**Call your shot**

- While training together, anyone can say how many reps they'll get on their own + set. What the others
  called shows once you've called yours.
- The closest wins, and more reps wins when it's equally close. It only counts at the called weight or heavier.

Duels and shots are counted apart, in total and against each friend.

### Rules for anything built here

- **Score people against themselves.** Never raw weight or total pounds:
  those reward size, junk sets and risky attempts.
- **Following the plan counts as success.** Deloads, planned rest and lighter
  TMs score full marks.
- **An injury never costs anything.** Either person can pause a duel. Skipped days pause a streak; they don't break it.
- **Count weeks, not days.** Daily streaks punish rest.
- **More isn't better.** Extra days and extra sets don't score.
- **Opt in each time, leave any time,** and nobody is shown as last.
- **Share scores, not data.** Each phone works out its own person's score and
  sends only that.

### Ideas not built

- **Percent race:** biggest % gain on one lift. Newer lifters gain faster, so it needs the fairness check.
- **Weak-link duel:** each brings up their own weakest lift.
- **Best of five:** over a cycle, win the most of days done, % gain, reps over target, accessories, PRs.
- **Mock meet:** three attempts at each lift on a chosen day, built on 1RM days, with a deload after.
- **Garage total or boss fight:** the group reaches a target together.
- **Two on two,** and **seasons** of a cycle each.

**What the research suggests** is mixed. In one trial of about 800 people, competing groups went to far more
classes than the control group
([Penn](https://penntoday.upenn.edu/research/online-competition-not-online-social-support-motivates-people-to-exercise)).
Others found cooperation better at keeping people going
([Göttingen](https://www.uni-goettingen.de/de/document/download/667a3a4f8069f383e554a71a4dc07d35.pdf/IJRM-D-19-00500_manuscript_preprint.pdf),
[HealthyTogether](https://hai.ics.uci.edu/papers/HealthyTogether.pdf)). That's from summaries, and none was about a
lifting program. It supports having both kinds.

## Notifications

iPhones allow them from iOS 16.4 for home-screen apps, after the person taps to agree
([WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados)).
Each is off until someone turns it on, on their own phone, in this group.

| Notification | Who gets it |
|---|---|
| **A challenge:** you're asked, answered, or the other one quits; your duel is over; how it ended | Only the other one in the duel |
| **A new best** on a main lift, as the lifter's own summary would call an e1RM PR | The group, except whoever trained along. One a workout, however many there are |

Nothing for someone starting to train, or for rest being over: not wanted, by the user's
choice. Never for guilt ("you haven't trained in 3 days"). New bests go out by themselves, and each
person can stop theirs (`ProfileRow.quietBests`).

### How it works

1. **An address.** A phone that wants them asks Apple for an address and puts it in the
   group (`phones`), with what it wants to hear about. Only that phone writes the row. The
   address lets someone send to that phone, and nothing else.
2. **Whoever's phone it happens on tells the others.** It writes the message, scrambles it
   for each phone (`src/db/seal.ts`, the standard way), and hands it to the sender. What
   doesn't get through waits in settings and is tried again: two days for a challenge,
   twelve hours for a best.
3. **The sender** (`sender/worker.ts`) signs it and passes it to Apple. That's all it's for:
   Apple only takes messages from a signed server, and never from a web page. It keeps
   nothing, and can't read what it passes on.
4. **The phone shows it.** Newer iPhones do that from the message alone (18.4 and up). For the
   rest there's `public/push.js`, part of the service worker.

**There's no clock on the server.** A duel ends when someone's phone notices, which is the
next time either opens the app. The first one there tells the other that it's over; the
second tells the first how it ended.

**iPhones sometimes drop an address without saying so.** The app looks at every launch, and
asks for a new one by itself. If that doesn't work, the group's page says so.

### The sender on Cloudflare

- The free plan is far more than enough: 100,000 messages a day, and past that they fail
  instead of costing anything ([limits](https://developers.cloudflare.com/workers/platform/limits/)).
- `node sender/setup.mjs` signs in, puts it up and prints its address, which goes in `SENDER`
  in `src/db/connection.ts`. Empty hides notifications. After a change to the sender, run it again.
- **Its key is made once and only Cloudflare has it.** Every phone agreed to messages signed by
  that key, so a new one means everyone has to turn notifications on again. The script never
  replaces one that's there.
- It only takes messages from the app's own address, and only passes them to push
  services. Someone who pretends to be the app still needs a phone's address to reach it.

**Measured** with two throwaway browsers and made-up people, through a real push service, with the
receiving app closed: 0.3 to 0.5 seconds. An iPhone hasn't been tried yet.

## Who sees what

| | Seen by |
|---|---|
| Name, colour, program, finished weeks | Your group |
| e1RMs, TMs and PRs | Your group |
| While you train: the day, the accessories you picked, and the ones whose sets and reps you changed | Your group, unless you turn that off on its page. Whoever trains with you always sees it |
| Your sets, while someone trains with you | Your group. The app only shows them to whoever is in it |
| In a challenge: your goal, where you started and how you're doing; workouts done and planned in a group week; what you called and got | Your group. The app says so before anyone says yes |
| The address your phone gets notifications at, and which it wants, once you turn them on | Your group, though the app doesn't show it |
| Missed sets, other workouts, goals outside a challenge | Only you |
| Bodyweight, DOTS, restrictions, notes | Only you |

**Everyone logs only for themselves.** Anything new that others would see needs the user's yes first.

The server has to enforce all of this. Hiding things on screen isn't enough:
the repo is public, and so are the keys inside the app. **It doesn't fully yet:**
see the critical note at the top.

## The garage's group

One person starts it and leads it, and invites the others by email. Everyone sees everyone's card;
anyone can follow the leader's program.

**What's shared is five kinds of row, and nothing else:**

- **A card** for each person (`cards`): name, color, program name, finished
  weeks, and each main lift's TM, e1RM and best set. Their own phone works it out
  (`src/engine/card.ts`) and only sends that, so the training itself never leaves
  their account. It goes out a few seconds after a change, but not during a workout.
- **The leader's program** (`sharedPrograms`), with the custom exercises and
  schemes it uses.
- **What they're training right now** (`nowTraining`), while they do. "Show when I'm training" turns
  it off (`quietTraining` on the profile), except with whoever they train with. See "Joining a
  workout".
- **Their parts of challenges** (`challenges`). See "What's built" under "Friendly competition".
- **Their phones** (`phones`), for those who want notifications. See "Notifications".

None of them go into backups. **Never save one of them together with someone's own
rows:** the server refuses a save whole, and a set could go with it. The tests
fail if it happens.

**Following** (`src/db/following.ts`):

- A follower keeps a copy of the program, so it works with no signal and survives
  the group. Their changes to single lifts, and accessory groups of their own, sit
  on top and stay when the leader changes the rest.
- A new version is taken straight away, but never during a workout. Home then says
  what changed, worked out from the copy they last saw.
- If it needs an exercise or scheme this version of the app doesn't have, it waits
  for the update instead.
- Stopping, leaving, being taken out and the group ending all come to the same:
  the program as it was, now their own.
- Moving to a phone without the group (a person's file, a backup, turning automatic
  backup off) does that too.

**What the server does,** measured on the trial with pretend people:

- It adds whoever makes a group to the members by itself. A second row made by
  hand can't be deleted.
- Someone invited sees the group's name and its members, with email addresses,
  before they answer. Cards and the program only come after. **Members can always
  look up each other's email,** which the app says before anyone joins.
- A member can change their own card, what they're training, their own part of a challenge and their own phone, and nothing else: not another's, the
  program, the group's name, or who's in it.
- It emails an invitation of its own. Its link says yes without opening the app,
  so the app asks again and shares nothing until **Join** is tapped there. Real
  emails haven't been tried, as pretend people have no inbox.
- It lists your own row among the invitations, so that one has to be hidden.
- Leaving and being taken out remove everything shared from that phone. A card
  written before it heard is dropped, and their training isn't.
- Changes from others arrive as they happen while the app is open.
- What members may add is on their member row, which only the leader can change. So after an update with
  something new to share, **the leader's phone has to update and be opened first**; until then the others are told so.

**Left for later:** handing the group to someone else. The server allows it, but the
new leader's own changes to the program would become everyone's.

## Merging changes from different phones

**One person's rows are written by one phone, theirs,** so two phones rarely change the same thing. It
still happens when someone has two phones, or an old one that comes back.

**Dexie Cloud does the merging,** as measured in the trial:

| Two phones... | What happens |
|---|---|
| add rows (sets, TMs, bodyweights) | All are kept |
| change different fields, or different items of one map | Both are kept |
| change the same field | The later one to reach the server wins |
| delete a row and change it | It stays deleted. Undo still brings it back |
| add a row with the same id | The first to reach the server wins, and the other's whole save is dropped |

So the app's part is to write in a way that merges: one item at a time, not the
whole map or row. A program is the exception. It's saved whole, since only its
owner edits it.

**Start Week must not count twice.** If two phones start the same person's
week, there would be two weeks and two raises. So the week and its TM changes
get ids worked out from the person, the week number and how many times it's
been restarted. (Number alone isn't enough: a restarted week keeps its
number.) The second phone's Start Week is then dropped whole, and what it
logged since still belongs to the week. Older weeks keep their random ids.

**Restoring a backup** on a connected phone replaces that person's copy on the
server and on any other phone of theirs, which is what a restore is for. It must
never touch what the group shares.

**Habits for new features:**

- Give new rows random ids, and never reuse one. An id is taken for
  everyone, not only for one person.
- Store choices, not results.
- Keep "what this phone is showing" out of rows that describe training.
- Change one field or item at a time, not a whole row from the screen.
- Put everything one tap writes in one transaction. It also saves syncs.
- Keep all reads and writes in `src/db/`.

## Before a phone connects

> **A save is taken whole or not at all.** If one row in it has an id that
> someone else already has, the server refuses the lot, and the phone then
> quietly drops everything in that save. Connecting for the first time is one
> save of everything on the phone. Every phone calls its garage `home`, so the
> second person to connect would have lost their whole history.

That's what these are for. All are built:

1. **Only its owner's training is on it.** Anyone else's would go into the
   wrong account, and then their own phone would be refused. So the screen
   won't connect a phone with other people on it, and only the owner's part goes
   in (`forAccount` in `src/db/person.ts`).
2. **No id that someone else has.** The garage (`home`), custom exercises,
   schemes, saved programs and saved days get ids starting with `#`, which the
   server keeps apart for each person. Only `ownTable` in `src/db/db.ts` knows;
   everything else, and every file, has the plain ids. A workout two people did
   together on one old phone gets the person's id on the end.
3. **The phone's own database isn't touched.** The account has a separate one
   (`wigwam531-account`). It's filled, sent, and compared with the phone row by
   row. Only then does the phone switch to it. If the server refuses anything,
   nothing has changed.
4. **Settings stay on the phone.** They say whose phone it is and what it's
   showing. Rest times and warm-ups are on the garage's row, so they're in the
   copy too.
5. **A new phone signs in before it makes a profile,** or there would be two.
   It's on the welcome screen.
6. **No going back to a version without sync.** An older version opens the
   phone's own database, as it was the day it connected. Turning automatic
   backup off brings everything back to it first.

**What else the server and the add-on turned out to do** (all in
`src/db/account.ts`):

- The add-on writes its own fields on the rows it's handed. Copy them first.
- It won't sign in again while something is waiting to be sent, and can't send
  it without signing in. And while signed out it doesn't note changes at all,
  so they'd never be sent. So signing in again happens in a separate, empty
  database, and the new sign-in is copied over.
- After an error it waits up to 15 minutes before trying again. A fresh start of
  the app tries straight away.
- Signing in as someone else empties the phone. The app never lets it get there.
- An unknown or old code is a 403.
- **Fetch once after an update that adds tables** (`hasNewTables`). Until then the
  add-on thinks something is waiting to be sent but sends nothing, so a push that waits never
  comes back, and what others already put in the new table doesn't show.

## The server

Dexie Cloud, chosen because it's made for the database library the app uses. The app itself stays on
GitHub Pages.

- **Price:** free for 3 people, which is the garage today. Past that it's about €3
  a month for up to 25, though the pricing page isn't consistent.
- **Each new person starts on a trial** (30 days of use) and needs one of the 3
  permanent places before it ends. After that the app carries on, but nothing is
  sent. The app shows the days left and says when it has stopped. The owner gives
  out places in the [Dexie Cloud Manager](https://manager.dexie.cloud), or with
  `POST /users` and `type: "prod"` ([docs](https://dexie.org/docs/cloud/rest-api)).
  It isn't automatic.
- **Syncing is limited** to 50 per person every 5 minutes, and the add-on slows down from halfway.
- **The data is in the US,** under each person's email address, and whoever owns
  the database can read it. The sign-up screen says so.
- **The free plan has no backups of its own.** `npx dexie-cloud export` makes one.
- **If it ever stops being right,** the fallback is
  [Cloudflare Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing): free, or $5 a month
  at worst, but the sync and the sign-in would be ours to write. Not Supabase: its free plan pauses after a
  week unused, and the paid one is $25 a month.

### Trial results

A throwaway app on Dexie Cloud with made-up data
([code](https://github.com/slowney/wigwam-trial)), December 2026. It passed
with pretend people on one computer, and then on two real iPhones. The times
below are from the computer.

| Pass mark | Result |
|---|---|
| A set shows within 2 seconds | About 0.15 s, slowest 0.34 s |
| A workout with no signal arrives complete | 41 of 41, 0.6 s after the signal came back, with the app closed and reopened in between |
| The same set on both phones | One shows on both phones, the other is kept |
| Private things can't be read | In the app, yes, and nobody can change another's sets or join uninvited. **A later check of the server found a gap** (the critical note at the top) |
| The data can be taken out | Every set |

Two years of one person's sets (14,000) went up in 7 s and reached a new
phone in 2 s. The app's own database was tried too, with six months of made-up training: nothing went
missing, and Undo, Restore and corrections all travel.

## Testing

- **Merging,** in Node (`tests/two-phones.test.ts`): random edits on two pretend
  phones, synced in either order, end up identical and never drop a set. The
  pretend server (`tests/phones.ts`) follows the rules measured on the real one.
- **The group** (`tests/group.test.ts`): joining, leaving, following and what's on a
  card, against a pretend server that holds to what the real one did
  (`tests/garage.ts`).
- **Training together** (`tests/together.test.ts`): against the same pretend server, with
  each phone doing what its workout screen would.
- **Challenges** (`tests/challenges.test.ts`): the rules on their own, then duels, group weeks
  and shots between pretend phones on the same server.
- **Notifications** (`tests/notices.test.ts`): the scrambling against the standard's own example, the
  sender, the service worker's part, and who hears what between pretend phones.
- **Accounts** (`tests/account.test.ts`): what goes in, what a refusal does,
  leaving, and restoring. The pretend account writes on rows as the add-on does.
- **Privacy:** ask the trial server for another member's private data directly, and expect a refusal.
- **Against the real thing:** the dev build uses the trial database and lets in
  its made-up people (`@demo.local`) with any code. Allow `http://localhost:5173`
  on it first with `npx dexie-cloud whitelist`, and take it off again after. **Never test on the real
  database.**
- **On real phones:** airplane mode mid-workout; the first phone switched off; one person finishing
  early; a workout deleted on one phone while the other is offline.

## Decisions

Settled with the user in December 2026:

1. **The garage comes first.** Groups that only share progress, for friends elsewhere on their own
   programs, and other gyms are later.
2. **Who logs for whom:** everyone for themselves. The leader for anyone, if it's ever cheap to build.
3. **What the group sees:** the table under "Who sees what".
4. **Competition:** shared and head-to-head, with a fairness check and a record against each friend. A duel can
   be a tie. The whole group sees a challenge. A group week keeps going until you leave it. Whoever quits a duel
   loses it, and pausing is the way out for an injury or a trip.
5. **Cost:** as close to free as possible, and never $10 a month or more.
6. **Backup files** once the server has a copy: a reminder about once a month
   instead of every week. A mistake on the phone reaches the account too, and a
   file is the way back from that.
7. **Notifications:** for challenges and new bests only. New bests are told by themselves, with
   a switch to keep yours quiet. Sent through Cloudflare's free plan.
