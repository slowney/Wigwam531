# Several phones: sync, shared workouts and friendly competition

**Status:** the server trial passed, on two real iPhones too, so the server is
Dexie Cloud. One phone and the server (step 5, "Automatic backup") is built and
checked against the trial server with made-up people. The user's phone is
connected to the real database, with a permanent place. The garage's group (step 6)
and training together (step 7) are built and checked the same way; they're waiting
on the partners' phones. So are challenges (step 8). Notifications (step 9) are built, and
hidden until their sender is on Cloudflare. The main
choices were settled in December 2026 and are listed under "Decisions".
**The focus for now is the garage;** tracking groups come later.

> **Critical, before anyone but close friends uses this:** the server doesn't keep
> private rows as private as it should (found on the trial, December 2026). The
> details are kept out of this public repo. The user knows, and accepts it while
> only close friends use the app. **Before opening it up:** check it again on the
> trial, report it to Dexie, and don't go further until it's fixed, private rows
> are encrypted, or the server is another one.

Today each phone logs one person, and their data lives only on that phone
(plus backups). Phones know nothing of each other. This plan adds a group with
an account and a server, so people can start a workout that others join and
see each other's progress. Two things must survive it: the app works with no
signal, and it never loses a logged set.

One phone used to log the whole garage. That was removed in December 2026, as
everyone having their own replaces it. The screens it needed (Compare, the
follower's program editor, picking who's training) are in the `multi-profile`
tag. What's underneath stayed: following with per-lift changes, workouts with
several people in them, and the workout screen's tabs and Rotate.

## What it should do

- **Each person logs on their own phone,** and the leader can log for someone
  in a workout who hasn't got theirs.
- **Start a workout and have others join,** seeing each other's sets as
  they're logged.
- **Shared exercises:** one person's accessory picks can go to everyone in
  the workout, and custom exercises, schemes, saved days and programs reach
  every phone in the group.
- **A leader's program edits reach followers' phones.**
- **Offline first.** Everything is written to the phone first, as now, and
  sent when there's a connection.
- **A safe copy off the phone.** iOS can clear a home-screen app's storage,
  and deleting the icon deletes everything. The server's copy survives both.
- **Friendly competition that rewards training well,** not just lifting more.

## Two ways to train together

| | Garage workout | Tracking group |
|---|---|---|
| **When** | First | Later expansion |
| **Who** | The regulars, in the same room | Friends anywhere, each on their own program |
| **Shares** | One plan, accessory picks, live sets | e1RMs, TMs, PRs, finished weeks |
| **Lasts** | One workout | Until you leave |
| **Where it shows** | The workout screen | Progress, where group members can be picked in Compare |

They're separate on purpose. Being in a tracking group doesn't put you in
anyone's workout, and training together doesn't add you to a group.

Regulars follow the same program, so picks go to everyone in the workout by
default. The design still has to allow someone on a different plan: they get
the shared picks, and their own main lifts.

**A group's leader** owns it, invites people, and can hand it to someone
else.

## Joining a workout

Built in December 2026 (step 7), more simply than first planned. The plan had
phones share one workout and all write in it. Now that each phone logs only its
own person, that isn't needed.

**Everyone keeps their own workout,** private and saved as it always was. While
they train, their phone also keeps one row in the group (`nowTraining`) saying what
they're doing right now, worked out from their screen. Only their own phone
writes it; the others read it.

That settles most of what made this hard:

| Worry | Why it's gone |
|---|---|
| Two phones log the same set | Only your phone logs your sets |
| Phones on different versions, or programs, work out different sets | Each works out its own person's and sends how they look |
| The first phone dies | Nothing depends on it |
| Several workouts at once | Each phone still has one: its own |
| A refused save takes a set with it | The row is never saved together with training |
| What people share | Only what's in the row. No TMs, notes, RPE or older sets |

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

**Measured on the trial with pretend people:** a set shows on the other phone in about
0.25 seconds. It costs two syncs, one for the set and one for the row, so ten in five
minutes at a set a minute; the free plan slows down from 25. Nobody else in the group
can change or delete someone's row. A member needs permission for the new table: people
invited by an older version get it from the leader's phone, once that's updated and
opened.

**The live connection** is on whenever the app is open in an account. The add-on drops it
after three minutes without a touch, which is one long rest, so `stayLive` keeps it
up while training together.

**Not built:** the leader logging for someone else. It could be a request the other
phone picks up, but it would have to be open to do that.

## Shared exercises

Three separate things, all needed:

1. **The group's library:** custom exercises, schemes, saved days and saved
   programs. An exercise has to arrive before a pick that names it, so a
   shared pick carries the exercise with it.
2. **Picks during a workout. Built.** "Picks also go to…" marks them as shared in
   the row, and the others' phones add them, at each person's own usual sets and
   reps. A pick keeps its id everywhere, so it's only taken once and stays gone
   once removed. The same exercise picked twice is one. Extra days stay apart.
   - **Changed sets and reps go to everyone** (`sizes` in the row), whoever changes them, and
     the latest change counts. That goes for accessories that come with the day too, and for
     whoever joins later. Unticking "Also for…" keeps a change to yourself, and then the others'
     changes leave that accessory alone. A change never drops a set someone has done, and an
     easy week stays easy. What someone changed before joining is their own.
   - **Swapping an accessory is only ever for yourself,** and it stays the same accessory: the
     others keep theirs, and changed sets and reps keep reaching both. Cables for one and
     dumbbells for the other are still the same 4 × 12.
3. **Personal fit. Built.** A pick that goes against someone's restrictions, or that
   they've hidden, arrives as a suggestion to accept, not an addition. The
   sender isn't told.

Ratings, hidden exercises and targets stay personal.

## Friendly competition

Both kinds are wanted: goals the group shares, and head-to-head between
friends. Challenges can be ready-made or set up by hand.

### The main one: a goal duel

> "I challenge you to a bench press competition."

1. **Set it up.** Pick a lift, a friend and an end date. Each person sets
   their own goal weight.
2. **Fairness check.** The app compares how hard each goal is and offers a
   more even one. It's a suggestion; anyone can ignore it.
3. **Accept.** Nothing starts until the friend agrees. Both starting e1RMs
   are saved at that moment.
4. **Train as normal.** Progress is measured from planned sets, so nobody
   has to max out to compete.
5. **Finish.** It's settled on the end date. If only one of you made your
   goal, that's a win. If both did, or neither did, it's a tie. Getting
   there early doesn't end it: the other can still make it a tie.
6. **Record.** Your total wins, losses and ties, and your record against
   each friend.

**How fairness works.** What matters is how big a stretch each goal is, not
how heavy it is. The app already estimates how long a goal should take, on
plan and at your own pace. So:

- stretch = the gain the goal asks for ÷ the gain expected by the end date;
- 1.0 is right on pace. The duel is even when both stretches are close;
- the check says it plainly: "Your goal is right on pace. Theirs needs
  almost twice theirs. 205 instead of 215 would even it up."

Someone with only a few weeks of history has no pace of their own yet, so
the plan's pace is used, and the app says it's a rougher guess.

### More competitions

| Idea | How you win | Why it works | Watch for |
|---|---|---|---|
| **Percent race** | Biggest % gain in e1RM on one lift by a date | No goals to argue over | Newer lifters gain faster, so use the fairness check |
| **Call your shot** | Before a 1+ set, everyone guesses their own reps. Closest wins | Quick, funny, done in one workout, and rewards knowing yourself over grinding | Sandbagging: ties go to more reps |
| **Rep-out** | Same % of your own TM, most reps on the 1+ set | Uses a set that's already planned | Grinding, so stop counting at the reps the program can use |
| **Weak-link duel** | Each brings up their own weakest lift | Rewards fixing a gap, not favouring a strength | Needs all four lifts logged |
| **Best of five** | Over a cycle, win the most of: days done, % gain, reps over target, accessories finished, PRs | Different people win different parts | Only planned days and sets count |
| **Mock meet** | Three attempts each at squat, bench and deadlift on a chosen day | Builds on the 1RM days already in the app | Rare by design, with a deload after |
| **Ghost** | Beat yourself from last cycle, set by set | Works alone | |
| **Group week** | Everyone finishes their own planned week | Everyone counts the same, whatever they lift | Planned rest counts as done |
| **Garage total** | The group's e1RMs added up reach a target by a date | Everyone's gains help | |
| **Boss fight** | Together, beat target reps by 100 in a cycle | A shared goal with a countdown | Same cap as Rep-out |
| **Two on two** | Teams' average % gain | Fun with four or more | |
| **Seasons** | Points across all of these for one cycle, then start fresh | Nobody stays behind for long | |

**Built first:** Goal duel, Call your shot and Group week. They're one of
each kind: long, instant and shared. Ghost works without a group, and was there already.

### What's built

Built in December 2026 (step 8). It needs the garage's group, and nobody is in anything
without saying yes. The rules are in `src/engine/challenges.ts`, saving in `src/db/challenges.ts`.

**A challenge is made of parts.** The server only lets a member change their own rows,
so there's no single row for a duel. Each person has a part of their own in the
shared table `challenges`, and only their phone writes it. Every phone reads the same
parts and works out the same state from them.

**How it ended is each person's own.** The result also goes in the private table
`results`, which is in backups and stays after the group is gone.

**Goal duel**

- It starts when the other one says yes. Both starting e1RMs are saved then, and the one who said yes picks their
  own goal with the first one's in view.
- What counts is the best e1RM from planned main lifts since the start: no extra days,
  deloads or accessories. It's sent after a workout, not during.
- At the end, each phone writes down how its person finished. If one isn't heard from, the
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
- **An injury never costs anything.** Either person can pause a duel, and a
  paused one isn't a loss. Skipped days pause a streak; they don't break it.
- **Count weeks, not days.** Daily streaks punish rest.
- **More isn't better.** Extra days and extra sets don't score.
- **Opt in each time, leave any time,** and nobody is shown as last.
- **Share scores, not data.** Each phone works out its own person's score and
  sends only that.

**What's stored:** the challenge (what, who, goals, dates, starting e1RMs)
and, once it's over, the result. Each phone works out its own person's progress
and sends that. The result is saved because correcting an old set later shouldn't
quietly change who won.

**What the research suggests** is mixed. In one university trial of about
800 people, competing groups' attendance at classes was 90% higher than the
control group's
([Penn](https://penntoday.upenn.edu/research/online-competition-not-online-social-support-motivates-people-to-exercise)).
Another study found competition better for performance but cooperation better
at keeping people going
([Göttingen](https://www.uni-goettingen.de/de/document/download/667a3a4f8069f383e554a71a4dc07d35.pdf/IJRM-D-19-00500_manuscript_preprint.pdf)),
and in a third app, working together raised activity more than competing did
([HealthyTogether](https://hai.ics.uci.edu/papers/HealthyTogether.pdf)).
That's from summaries, not the full papers, and nothing I found was about
following a lifting program. It supports having both kinds.

## Notifications

Built in December 2026 (step 9). iPhones allow them from iOS 16.4 for
home-screen apps, after the person taps to agree
([WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados)).
Each is off until someone turns it on, on their own phone, in this group.

| Notification | Who gets it |
|---|---|
| **A challenge:** you're asked, answered, or the other one quits; your duel is over; how it ended | Only the other one in the duel |
| **A new best** on a main lift, as the lifter's own summary would call an e1RM PR | The group, except whoever trained along. One a workout, however many there are |

Nothing for someone starting to train, or for rest being over: not wanted, by the user's
choice. Never for guilt ("you haven't trained in 3 days").

**Telling others can be turned off.** New bests go out by themselves, and each person can
stop theirs (`ProfileRow.quietBests`).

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
| Name, colour, program, finished weeks | Your groups |
| e1RMs, TMs and PRs | Your groups. This is what a tracking group compares |
| While you train: the day, the accessories you picked, and the ones whose sets and reps you changed | Your group |
| Your sets, while someone trains with you | Your group. The app only shows them to whoever is in it |
| In a challenge: your goal, where you started and how you're doing; workouts done and planned in a group week; what you called and got | Your group. The app says so before anyone says yes |
| The address your phone gets notifications at, and which it wants, once you turn them on | Your group, though the app doesn't show it |
| Missed sets, other workouts, goals outside a challenge | Only you |
| Bodyweight, DOTS, restrictions, notes | Only you |

**Who can log:** the group's leader can log for anyone in the group. Everyone
else logs only for themselves.

**The catch:** planning someone's workout needs their restrictions and full
history, which are private. So the leader's phone gets them for the people it
logs for, and each member is told that when they join. The leader's screens
still don't show other people's bodyweight or notes.

The server has to enforce all of this. Hiding things on screen isn't enough:
the repo is public, and so are the keys inside the app. **It doesn't fully yet:**
see the critical note at the top.

## Merging changes from different phones

**One person's rows are written by one phone, theirs.** With leader logging left
out, that's nearly everything, so two phones rarely change the same thing. It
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

**Corrections to a logged set** don't keep the earlier version. That was
planned for the leader correcting other people's, which is left out for now.

**Start Week must not count twice.** If two phones start the same person's
week, there would be two weeks and two raises. So the week and its TM changes
get ids worked out from the person, the week number and how many times it's
been restarted. (Number alone isn't enough: a restarted week keeps its
number.) The second phone's Start Week is then dropped whole, and what it
logged since still belongs to the week. Weeks already logged keep their ids.

**Restoring a backup** on a connected phone replaces that person's copy on the
server and on any other phone of theirs, which is what a restore is for. It must
never touch what the group shares.

## Before a phone connects

Each of these comes from the danger above. All are built, and this is how:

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
   showing. Rest times and warm-ups moved to the garage's row, so they're in the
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

## The server

- GitHub Pages can't run one, so it's a separate service. The app stays put.
- A garage-sized group should fit a free or near-free tier. **Check prices
  when deciding.** The figures below were looked up in December 2026, and
  some couldn't be confirmed.

| Option | For | Against |
|---|---|---|
| **A. [Dexie Cloud](https://dexie.org/cloud)**, made for the database library the app uses | Least new code. Sign-in, private data and [shared groups](https://old.dexie.org/cloud/docs/access-control) are built in | Vendor tie. Its merge rules must fit ours. An older price page says 3 users free, then $0.12 a user a month; not confirmed as current |
| **B. Supabase**, plus a sync layer written here | Full control. Sign-in and live messages included: [200 connections and 100 messages a second](https://supabase.com/docs/guides/realtime/limits) on the free plan, far more than needed | The sync layer is the hard part, and it would be ours |
| **C. Cloudflare Durable Objects**, one small server object per workout | A natural fit for live workouts. [Included in the free plan](https://developers.cloudflare.com/durable-objects/platform/pricing) | Most work, and sign-in and security become our job |
| **D. Merge-anything libraries** (Automerge, Yjs) | Handles conflicts | A big change to how data is stored, for data that's mostly just added |

**Recommendation:** try **A** first and fall back to **B**. Joining live is
now a core need, so the trial has to cover it. A passes only if:

1. a set logged on one phone shows on another within about 2 seconds;
2. a whole workout logged with no signal arrives complete;
3. the same set logged on both phones ends up as one, with neither lost;
4. private things can't be read by other members, even outside the app;
5. all the data can be taken out again.

### Trial results (December 2026)

The trial is a throwaway app on Dexie Cloud with made-up data
([code](https://github.com/slowney/wigwam-trial)). The pass marks held
with pretend people on one computer, and then on two real iPhones. The times
below are from the computer.

| Pass mark | Result |
|---|---|
| 1. A set shows within 2 seconds | About 0.15 s, slowest 0.34 s |
| 2. A workout with no signal arrives complete | 41 of 41, 0.6 s after the signal came back, with the app closed and reopened in between |
| 3. The same set on both phones | One shows on both phones, the other is kept |
| 4. Private things can't be read | In the app, yes, and nobody can change another's sets or join uninvited. **A later check of the server found a gap** (the critical note at the top), so this one doesn't fully hold |
| 5. The data can be taken out | Every set |

Two years of one person's sets (14,000) went up in 7 s and reached a new
phone in 2 s.

**What the app has to do itself:**

- **Stay live through a long rest.** The add-on drops its live connection after
  about 3 minutes without a touch, and is slow to go live again after no
  signal. `src/live.ts` in the trial fixes both.
- **Log sets as rows that are only ever added,** and pick which one shows when
  reading. Two rows with the same id don't both survive.
- **Know who wins with worked-out ids.** If two phones make the same week, the
  first to reach the server wins and the other quietly takes its version,
  whichever was pressed first. Changes to different fields are both kept.
- **Sync sparingly.** The free plan allows 50 syncs per person every 5 minutes,
  and the add-on slows down from halfway. A logged set is one sync, so
  everything a tap writes should be saved in one go.
- **Hide your own row from invitations.** The server lists it with the real ones.
- **Fetch once after an update that adds tables** (`hasNewTables` in `src/db/account.ts`). Until then the
  add-on thinks something is waiting to be sent but sends nothing, so a push that waits never
  comes back, and what others already put in the new table doesn't show. Found while building step 8.

**Then the app's own database was tried against it,** with six months of made-up
training and pretend people. All of it reached a second phone with no rows missing,
and Undo, Restore and corrections all travel. It also found the biggest danger so far:

> **A save is taken whole or not at all.** If one row in it has an id that
> someone else already has, the server refuses the lot, and the phone then
> quietly drops everything in that save. Connecting for the first time is one
> save of everything on the phone. Every phone calls its garage `home`, so the
> second person to connect would have lost their whole history.

What step 5 has to do about it is listed under "Before a phone connects".

**Price:** free for 3 people, which is the garage today. Past that it's about €3
a month for up to 25, though the pricing page isn't consistent. New people start
as "evaluation" users for 30 active days, and then need one of the 3 seats.

**If it ever stops being right,** the fallback is C (Cloudflare: free, $5 a month at
worst) and not B. Supabase's free plan pauses after a week unused, and its paid
one is $25 a month.

## Accounts and the group

- **A group** has a leader and members, invited with a link or code.
- **Sign-in** is a one-time code by email, so no passwords.
- **"Who am I"** is already stored on each phone (`owner` in settings).
- **Joining with data already on the phone:** each phone brings its own
  person. Someone moved off a shared phone with their file keeps the same ids,
  so their history can't end up in the group twice, even if the old phone
  still has a copy.
- **Leaving:** you take a full copy with you, and can have the server's copy
  deleted. Removing one person from a phone already works (`removePerson`).

## The garage's group

Built in December 2026 (step 6). One person starts it and leads it, and invites
the others by email. Everyone sees everyone's card; anyone can follow the
leader's program.

**What's shared is five kinds of row, and nothing else:**

- **A card** for each person (`cards`): name, color, program name, finished
  weeks, and each main lift's TM, e1RM and best set. Their own phone works it out
  (`src/engine/card.ts`) and only sends that, so the training itself never leaves
  their account. It goes out a few seconds after a change, but not during a workout.
- **The leader's program** (`sharedPrograms`), with the custom exercises and
  schemes it uses.
- **What they're training right now** (`nowTraining`), while they do. See "Joining a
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
- Leaving and being taken out remove everything shared from that phone. A card
  written before it heard is dropped, and their training isn't.
- Changes from others arrive as they happen while the app is open, since step 7.
- What members may add is on their member row, which only the leader can change. So after an update with
  something new to share, **the leader's phone has to update and be opened first**; until then the others are told so.

**Left for later:** handing the group to someone else. The server allows it, but the
new leader's own changes to the program would become everyone's.

## What to change in today's code

**Worth doing anyway.** These are already in [AUDIT.md](AUDIT.md), and each
fixes something today. The first four and the last are done; reading
through `src/db/` has started with the workout screen:

| Change | Today | For several phones |
|---|---|---|
| One row per set, enforced where it's saved | Stops double taps logging twice | Two phones can't duplicate a set |
| Logging speed doesn't depend on history | Faster taps | Every set from every phone triggers the same work |
| Plans built in one place | Screens can't disagree | Phones can't either |
| Split `Session.tsx` and `sessions.ts` | Safer to edit | Joining touches exactly this code |
| Screens read through `src/db/` | Tidier | One place to hide deleted and private rows |
| Workouts keep their own name | Old workouts stay readable | Others don't have your program |
| Check a backup's contents | Safer restore | The same checks guard what arrives from other phones |

**The groundwork,** done in December 2026:

| Change | Why |
|---|---|
| Changing one item of a map changes only that (`items` in `db.ts`) | Two phones changing different days, lifts or goals both count |
| Week ids, and the ids of Start Week's TM changes, are worked out (`weekId`) | Two phones starting the same week make one, with one raise |
| The open tab, Rotate and folded exercises moved to `screen.ts` | One phone's taps don't move another's screen, or use up syncs |
| Backups cover the app's own tables by name (`TABLES`), without the account fields | A connected phone's database also holds its sign-in, and a row marked as someone else's is refused |
| Undo is one save | The free plan counts saves |

**Not needed after all,** because Dexie Cloud does them: deletion markers,
change counters, and our own merging.

**Habits for new features:**

- Give new rows random ids, and never reuse one. An id is taken for
  everyone, not only for one person.
- Store choices, not results.
- Keep "what this phone is showing" out of rows that describe training.
- Change one field or item at a time, not a whole row from the screen.
- Put everything one tap writes in one transaction.
- Keep all reads and writes in `src/db/`.

## Order of work

**Done**

1. **Clean up:** the first table above, as part of the audit fixes.
2. **One person per phone,** with a file to move each partner to their own.
3. **Server trial:** a throwaway app with two phones and one workout, against
   the five tests above.
4. **Groundwork, no server:** the second table under "What to change in
   today's code". Nothing visible changed.

**Next**

5. **One phone and a server:** sign in and sync. In practice, an automatic
   backup, useful on its own. **Built,** and live
   on the user's phone. What's left is real use, then the others' phones.
6. **More phones:** join the garage's group, see who's in it, follow the
   leader's program from your own phone. **Built;** see "The garage's group".
   What's left is the others' phones: automatic backup on each, a permanent
   place, then the invitation.
7. **Garage workouts:** join, live sets, shared picks. **Built;** see "Joining a
   workout". It's waiting on two phones in the garage. Taking over a tab isn't
   needed, as nobody is logged on someone else's phone any more.
8. **Challenges:** Goal duel, Call your shot and Group week. **Built;** see "What's
   built" under "Friendly competition". It's waiting on the others' phones.
9. **Notifications:** challenges and new bests. **Built;** see "Notifications". They're
   hidden until the sender is on Cloudflare, and then an iPhone has to try one.

**Later expansion**

10. **Tracking groups:** friends on their own programs, picked in Compare.
11. **Other gyms,** with their own equipment.

Each step is usable without the next.

## Testing

- **Merging,** in Node (`tests/two-phones.test.ts`): random edits on two pretend
  phones, synced in either order, end up identical and never drop a set. The
  pretend server (`tests/phones.ts`) follows the rules measured on the real one.
- **Privacy:** ask the server for another member's private data directly, and
  expect a refusal.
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
- **Against the real thing:** the dev build uses the trial database and lets in
  its made-up people (`@demo.local`) with any code. Allow `http://localhost:5173`
  on it first with `npx dexie-cloud whitelist`, and take it off again after.
- **Versions:** an older phone must not drop fields it doesn't know.
- **On real phones:** airplane mode mid-workout; both logging the same set;
  the first phone switched off; one person finishing early; a workout deleted
  on one phone while the other is offline.

## Decisions

**Settled, December 2026**

1. **Who joins:** two separate things, garage workouts and tracking groups.
   The garage comes first.
2. **Who can log for whom:** the group's leader for anyone; everyone else
   only for themselves. Leader logging is only worth it if it's cheap to build:
   leave it out of the first version if it isn't.
3. **What the group sees:** the table under "Who sees what".
4. **Competition:** both shared and head-to-head, ready-made or custom, with
   a fairness check and a record against each friend. A duel can be a tie:
   when both reach their goals, and when neither does. The whole group sees a
   challenge. A group week keeps going until you leave it. Whoever quits a duel loses it,
   and pausing is the way out for an injury or a trip.
5. **Signal in the garage:** yes, so live sets can work there.
6. **Other gyms:** later. Only the garage's equipment matters for now.
7. **Cost:** as close to free as possible, and never $10 a month or more.
8. **Server:** Dexie Cloud, after the trial. The garage is 3 people, which its
   free plan covers.

9. **Backup files** once the server has a copy: a reminder about once a month
   instead of every week. A mistake on the phone reaches the account too, and a
   file is the way back from that.

10. **Notifications:** for challenges and new bests only. New bests are told by themselves, with
   a switch to keep yours quiet. Sent through Cloudflare's free plan.

**Good to know**

- **The data is in the US,** under each person's email address, and whoever owns
  the database can read it. The sign-up screen says so.
- **The free plan has no backups of its own.** `npx dexie-cloud export` makes one.
- **Each new person starts on a trial** (30 days of use) and needs one of the 3
  permanent places before it ends. After that the app carries on, but nothing is
  sent. The app shows the days left and says when it has stopped. The owner gives
  out places in the [Dexie Cloud Manager](https://manager.dexie.cloud), or with
  `POST /users` and `type: "prod"` ([docs](https://dexie.org/docs/cloud/rest-api)).
  It isn't automatic.
