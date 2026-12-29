# Other ways to train: the plan

**Status:** a plan only. Nothing here has started. Written in December 2026,
after trying a push/pull/legs program in the app as it is.

**Wanted:** push/pull/legs (PPL) and other splits, running plans, a choice between
strength and size, and after those a step that suggests a program.

**In short:**

- **PPL and size programs mostly run already,** because sets × a rep range is a full
  kind of scheme. What's missing is around them: nearly every screen takes "main
  lift" to mean "has a training max".
- **Running needs its own track** beside the lifting, not a place in the program. Beside lifting, and
  as the main thing with lifting to keep strength, are worth building. Only running isn't, for now.
- **Suggesting a program comes last,** once there's something to choose between.

## What a PPL does in today's app

Nine weeks of a made-up 3-day PPL, all rep ranges and no TMs: three good weeks, then
six where every set fell short.

**Works:** planning, logging, weights going up by themselves (155, 160, 165, 170),
weight moved, sets per muscle, plate milestones, and the deload (same weight, half
the sets).

**Stays empty:** the lift charts on Progress, goals, the lifts in the week's recap and
the cycle review, PRs (none in nine weeks), and in the group the card, duels and new
bests.

**Goes wrong:**

- Six stuck weeks, and nothing said so. Only the usual "six weeks since a deload" came up.
- It can suggest a TM test with no TM to test.
- A push day counts as an Upper day, so Fill all adds a row and a rear-delt fly.
- Short on time can cut the day's first lift.
- A rep-range lift gets no warm-ups.
- A big lift added in the editor starts with nSuns sets.
- Set-up asks for no starting weights.

## What the app takes for granted

1. **A main lift has a TM.** `requiredTms` and `progressedTms` decide what set-up asks
   for, and what Profile, Progress, goals, the recap, the review, following and the
   group's card show.
2. **Training is sets of weight × reps.** There's no distance or pace anywhere.
3. **A week is one time through the program, whatever the dates.** So PPL twice a week
   has to be one 6-day program. As a 3-day one, sets per muscle would show half and
   deloads would come every three weeks. A run plan counts back from a race, so it
   does need dates.
4. **One program and one workout at a time.**
5. **Getting better means a bigger max.** Goals, duels and best lifts all read e1RM,
   which only counts sets of 10 reps or fewer.

## What it means for each feature

| Feature | Rep-range and size programs | Runs |
|---|---|---|
| Planning, logging, swaps, supersets, skipping, extra days | Work | Stay in conditioning |
| Start Week | Show what went up, and what's stuck | The run week beside it |
| Deload, TM test | Deload works. No TM test without TMs | An easy week, in the same week if possible |
| Signs of fatigue | Mostly read percentages, so they stay silent | Hard runs count as one later |
| PRs and "reps to beat" | Need their own rule inside a range | Longest and fastest, later |
| Progress, goals, cycle review | Empty until step 1 | A chart of their own |
| Group card, duels, new bests | Empty until step 1 | What's shown is the user's call |
| Following | Works. An older phone would run a new kind of program wrongly without saying so, so shared programs need a version number first | Everyone has their own |
| Training together | Works | No |
| Accessory suggestions | Need Push and Pull days | Go easier on legs near a hard run |
| Short on time | Has to protect the first lift | Leaves runs alone |
| Set-up, changing program | Ask for starting weights | Ask for days and how far you run now |
| Program editor | Start new lifts in the program's own style | Runs aren't in it |
| Calendar, spreadsheet, backups | Work | Get distance |

**What stays as it is:** nSuns and 5/3/1, everyone's history, every exercise id, and the
rule that plans are calculated and logs are stored.

## What the research says

| For | What works | Here |
|---|---|---|
| **Strength** | Heavy (80% and up), early in the workout, each lift at least twice a week, stopping short of failure ([ACSM 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC12965823/), [Wu 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC13377779/)) | nSuns has each lift, or a close one, twice a week. So do BBB and BBS with their 5 × 10 or 10 × 5 on another day, and their + sets stop with a rep or two left |
| **Size** | About 10 sets or more a muscle each week ([ACSM 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC12965823/)), and going closer to failure helps ([Robinson 2024](https://doi.org/10.1007/s40279-024-02069-2)) | Hard sets have to be counted apart from easy ones |
| **Days per lift** | More days help strength, and don't clearly help size ([Pelland 2026](https://doi.org/10.1007/s40279-025-02344-w)) | A 3-day PPL is a size program. For strength, each lift comes round twice |
| **Running and lifting** | Running doesn't cost max strength or size. Explosive strength suffers when both are in the same session, not with 3 hours between ([Schumann 2022](https://pmc.ncbi.nlm.nih.gov/articles/PMC8891239/)). Men's leg strength may gain a little less ([Huiberts 2024](https://pmc.ncbi.nlm.nih.gov/articles/PMC10933151)) | Lift first, and keep runs off the day before heavy legs. More in step 4 |
| **Running injuries** | One run much longer than the longest of the last 30 days is the risk, not the week's total ([Frandsen 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC12421110)) | Warn past 10% over that longest run |

## Steps

Each is a thread of its own, starts with a short spec, and leaves the app working.
Steps 1–3 go in order. Step 4 can be done alongside 2 or 3.

### 1. Say what a main lift is

Split one idea into three: **needs a TM** (what set-up asks for), **its TM moves** (what
Start Week changes), and **is a key lift** (what every screen shows: each day's T1, plus
anything with a TM). Also put a version number on shared programs, so an older
phone waits for the update instead of guessing.

**Done when** nSuns and 5/3/1 look exactly as before, and a PPL's first lifts show on
Progress, goals, the recap, the review and the group's card.

### 2. Rep-range programs, done right

- **Stuck:** the same weight with no more reps about three times running offers 10% lighter.
- **PRs:** for a weight earned, or more reps at the same one.
- **Warm-ups** worked out from the working weight.
- **Day focus** for Push, Pull and Legs.
- **Starting weights,** at set-up and when switching.
- **Goal estimates** from how the lift has actually gone.
- **Programs:** full body (2–3 days), upper/lower (4), PPL with upper/lower (5), and PPL
  twice (6). Each big lift comes round twice a week in all of them.

**Done when** someone can set one up, train four weeks, get stuck, deload and carry on,
with every screen making sense.

### 3. Strength or size

A program says what it's for. That sets the weekly targets, rep ranges, rest, how close
to failure to go, and what Progress leads with: maxes for strength, sets per muscle and
bodyweight for size.

**First, ask about counting only hard sets.** Today a warm-up-like 65% × 5 counts the same as a
set that nearly failed, so nSuns looks like far more chest work than it is. The user turned that down in
December 2026, and for strength it matters little. A program for size is steered by that number.

**Done when** the same exercises under each choice give different targets, rests and
Progress screens, and switching keeps all history.

### 4. Running

Asked for in December 2026: three options, built on evidence, and an honest answer to whether
each is worth it.

| | Worth building? | Why |
|---|---|---|
| **Lifting first,** runs beside it | **Yes, and first** | Small: it's the conditioning plan with distances in it. The app knows which days are heavy, which a plain running app doesn't |
| **Running first,** lifting to keep strength | **Yes, once someone has a race** | Medium. None of the apps below says it works out the least lifting that holds your TMs, then gives you your program back |
| **Only running** | **Not now** | The biggest change, for what [Nike Run Club](https://the5krunner.com/2026/12/22/free-sports-apps/) does for free while measuring the run |

**What this app can't do is measure a run.** A web app gets no location once the phone is locked
([WebKit](https://bugs.webkit.org/show_bug.cgi?id=193946) has shelved it), and can't read Apple
Health. So a watch or a running app measures, and here you type in how far and how long. Fetching
it from Strava takes a [paid subscription for the app's maker](https://communityhub.strava.com/insider-journal-9/an-update-to-our-developer-program-13428)
since June 2026.

**What's out there for both** (December 2026): [Mileset](https://the5krunner.com/2026/12/05/mileset-run-lift-training-plan-garmin/)
keeps leg day off the day before a long run, and is free so far.
[Wave](https://apps.apple.com/app/id6759984183) has 5/3/1 and race plans, at $59.99 a year or $9.99 a month by
the look of it. [Runna](https://the5krunner.com/2026/10/14/is-runna-free/) is $119.99 a year, with strength
sessions of its own. None mentions nSuns, and none has this garage's equipment, your history or the
group.

The numbers in brackets below are effect sizes: 0.2 is small, 0.5 is medium.

#### Lifting first

- **Lifting:** whatever program is on, unchanged.
- **Runs:** two a week, 20 to 30 minutes, easy enough to talk. After a month, one can be short intervals.
- **When:** on bench and press days or days off, never the day before squat or deadlift. On a lifting
  day, lift first, six hours apart if possible.
- **Longer:** never more than 10% past the longest run of the last 30 days.
- **If it costs something:** when squat and deadlift stall while bench and press go on, Start Week
  offers a run less.
- **Why:** on average it costs no size and little or no strength (−0.06, from −0.20 to 0.09,
  [Schumann 2022](https://pmc.ncbi.nlm.nih.gov/articles/PMC8891239/)). Trained people did gain less leg strength,
  mostly with both in one session (−0.66) and not clearly with two hours between (−0.10,
  [Petré 2021](https://pmc.ncbi.nlm.nih.gov/articles/PMC8053170)). In one session, lifting first is better for the
  legs ([Eddens 2018](https://pmc.ncbi.nlm.nih.gov/articles/PMC5752732/)). Six hours is from
  [Robineau 2016](https://pubmed.ncbi.nlm.nih.gov/25546450/).
- **Where it's thin:** no study had barbell lifters take up running, so two runs is a careful guess.

#### Running first

- **Lifting:** two days a week, each big lift once: squat and bench, then deadlift and press. Two or
  three sets of 3 to 5 at 90% of the TM, the last a + set stopped with a rep or two left. TMs hold.
- **Is it holding?** The + set says so every week. A lift whose e1RM falls two weeks running gets a set more.
- **Short on time:** accessories go first, then sets, then a day. Never the weight.
- **Runs:** three or four a week, about 80% of it easy, one hard and one long, with the same 10% rule.
- **The race:** in the last two weeks running drops by 40 to 60%, at the same pace and on the same days.
  The last lifting is 5 to 7 days before, with half the sets.
- **After it,** the old program comes back, with the TMs from before if the + sets held.
- **Why:** keeping strength takes far less than building it. One session a week held it for up to 32
  weeks, as long as the weight stayed heavy ([Spiering 2021](https://pubmed.ncbi.nlm.nih.gov/33629972/)); in
  footballers, every other week didn't ([Rønnestad 2011](https://pubmed.ncbi.nlm.nih.gov/21873897/)). Heavy lifting
  makes runners faster too (0.47, from 0.07 to 0.87,
  [Llanos-Lagos 2024](https://pmc.ncbi.nlm.nih.gov/articles/PMC11258194)), and so does easing off before a race
  ([Wang 2023](https://pmc.ncbi.nlm.nih.gov/articles/PMC10171681/)).
- **Why not just 5/3/1:** heavy here means 80 to 85% of a max, which is 89 to 94% of a TM. Most 5/3/1
  sets are lighter.
- **Where it's thin:** how much a strong lifter needs. Most of these people were runners or cyclists.

#### Only running

Once "running first" is there, this is the same plan with no lifting days, so ask again then. It
would be three days a week, running and walking to start with, in weeks that can be repeated. The rules
would be guardrails, not a promise: building up slowly didn't lower injuries in beginners (20.8% against
20.3%, [review](https://pmc.ncbi.nlm.nih.gov/articles/PMC9528699/)), how easy and hard running is split hardly
changes race times ([Oliveira 2024](https://pmc.ncbi.nlm.nih.gov/articles/PMC11329428/)), and 27% finished Couch to 5K
in [one study](https://pmc.ncbi.nlm.nih.gov/articles/PMC10487403/).

#### In what order

1. **Distance and kind** (easy, long, hard) on a conditioning session, both optional. Useful with no
   plan at all.
2. **Lifting first.** It takes the place of the conditioning plan while it's on, and follows the same
   rules about heavy leg days. A missed run never holds up a lifting week.
3. **Running first,** counted back from the race. Only the choices are stored: which days, how far you run
   now, and the date. The weeks are worked out, and carry on from what was actually run.

**Done when** runs have been beside nSuns for a month, a missed week changes what comes next, and
someone has trained for a race and come back to their old TMs.

### 5. Find a program

A few short questions (what for, days a week, time per workout, how long you've trained,
running or not, anything that hurts), then one to three programs with a line each on why.
Then it asks for what that program needs.

- Plain rules in a table, so they can be tested and read.
- It's offered at set-up and on Profile, and never switches anything by itself.
- It needs a name other than Goals, which already means target weights.

**Done when** each program in the app is the first answer for someone.

## What gets stored

Everything is an addition, and an older backup still restores.

| Step | Added |
|---|---|
| 1 | A version number on shared programs |
| 2 | Starting weights |
| 3 | What a program is for. Missing means strength |
| 4 | Distance and kind on conditioning sessions, then the run plan's choices |
| 5 | Nothing, or the last answers |

## Cheap, any time

nSuns 5-day and 6-day, 5/3/1 over 2 or 3 days, and 5/3/1 First Set Last. They're only
new entries in `src/data/`, and none needs a step above.

## For the user to decide

Before step 2:

1. **Which new program would you train on next?** They're built one at a time. Suggested: upper/lower
   over 4 days, which fits how the garage trains now, then PPL, as it was asked for.
2. **Will your partners stay on your program,** or pick their own? That decides how soon the group has
   to compare people on different programs.

Before step 4:

3. **Leave "only running" out for now?** Suggested: yes, for the reasons in step 4.
4. **What does the group see of runs?** Nothing, finished or not, or distance too.
