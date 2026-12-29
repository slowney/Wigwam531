# An iPhone app, later

**Status:** a plan only. Nothing here has started, and nothing in the app
depends on it. Looked up in December 2026; prices and Apple's rules change, so
check them again before starting.

**In short:** wrap the app that exists with [Capacitor](https://capacitorjs.com/),
build it on GitHub's Macs, hand it to friends through TestFlight first, and only
then think about the App Store. Nearly all the code stays. It costs Apple's $99 a
year.

## Before anything else

**The privacy problem comes first.** The server doesn't keep private rows as
private as it should (the critical note at the top of [SYNC.md](SYNC.md)). For the
same few friends an app changes nothing. Before anyone else can get it (a public
TestFlight link, an unlisted page, the App Store), it has to be fixed, or private
rows encrypted, or the server swapped.

**Two decisions only the user can make:**

- **The cost rule.** Apple's $99 a year is $8.25 a month. The server is free for 3
  people and about €3 a month after that, so the fourth person takes the two
  together past the $10 a month limit.
- **The name.** 5/3/1, Boring But Big and nSuns are other people's. "JIM WENDLER 5/3/1"
  is a registered US trademark that covers phone apps for strength training
  ([US trademark office](https://tsdr.uspto.gov/statusview/sn90752575)). Fine between
  friends; get advice before a public listing uses any of them, "Wigwam531" included.

## What it would add

| | Home-screen app now | iPhone app |
|---|---|---|
| **Rest is up, phone locked** | Not possible without a server push | Yes, scheduled by the phone itself |
| **Countdown on the lock screen** | No | Yes, with a small part in Swift |
| **Vibration** | No | Yes |
| **Apple Health** | No | Bodyweight in, workouts out |
| **Apple Watch** | No | Possible, as a separate app in Swift |
| **Backups** | Asked for, saved by hand | Could save themselves |
| **Updates** | Live on push | Each one built and sent to Apple |
| **Cost** | Free | $99 a year |

The first two are the reason to do it. Everything else is a bonus. "Rest is over"
as a server notification was turned down in December 2026, so this is the only
way it would come.

## Why wrap, and not rewrite

| Choice | Keeps | Costs |
|---|---|---|
| **Capacitor** | Everything: screens, rules, saving | A Mac to build on, which GitHub lends |
| React Native / Expo | The rules (`src/engine/`) | Every screen written again |
| Swift | Nothing | The whole app, rules included, and a Mac of one's own |

GitHub's Macs are free [for public repos](https://docs.github.com/en/actions/reference/runners/github-hosted-runners),
so this can be built from Windows. What still needs a real or rented Mac is
looking inside the app when something only breaks there.

## What would change in the code

The phone-only parts are already in one place each, which is what keeps this small:

| Part | Where it is now | In the app |
|---|---|---|
| Screen stays awake | `useWakeLock` in `src/ui/hooks.ts` | A plugin |
| Share sheet | `src/ui/backupFile.ts` | A plugin, which can also write files unasked |
| Notifications | `src/db/push.ts`, `sender/worker.ts`, `public/push.js` | Apple's own kind, so the sender has to speak that too |
| Offline copy and updates | the service worker, `UpdateBanner.tsx` | Left out: the files are in the app |
| Rest countdown | on screen only | Plus one alert scheduled when a rest starts |
| Address the server allows | `https://slowney.github.io` | Plus the app's own (`capacitor://localhost`) |
| Deleting an account | "Turn off and delete the copy" removes the training | Apple wants the account itself gone too |

**Storage stays what it is.** A wrapped app keeps its data the same way, and iOS can
still clear it, so automatic backup matters as much as before.

**Data doesn't move by itself.** To iOS it's a different app with empty storage:
signing in brings everything back, and so does a backup file. The home-screen app
has to say it's been replaced, or someone logs half their sets in each.

## Steps, when it starts

1. **Decide and sign up** (the user): the cost, the name, an Apple developer account.
   Settle the app's id and address for good. Changing them later cuts the app off
   from its data.
2. **Prove it on the trial server:** the app as it is, wrapped, built by GitHub, on the
   user's phone through TestFlight. It passes if signing in, syncing, no signal and
   a restart mid-workout all work. **Stop here if they don't.**
3. **Rest alerts,** vibration, staying awake, backups that save themselves.
4. **Move over:** the home-screen app points to the new one, one person at a time.
5. **Friends on TestFlight.** A build lasts 90 days, so there's one to send at least
   that often, even with nothing new.
6. **Lock-screen countdown,** then Health.
7. **Opening it up,** only after the privacy fix: a privacy policy, Apple's privacy
   labels, deleting an account from inside the app, somewhere to get help, and Apple's
   review. An [unlisted](https://developer.apple.com/support/unlisted-app-distribution/)
   page before a public one.

**What Apple might refuse:** an app that's [just a website in a
box](https://developer.apple.com/app-store/review/guidelines/) (rule 4.2). Working
offline, rest alerts and Health are the answer to that, which is another reason
they come before opening up. Friends-only TestFlight is meant for apps on their way to
the store; Apple's route for a few phones is Ad Hoc, which needs each phone's id.

## Traps found while reading

- Signing keys can't be limited to one app, and the repo is public. Keep them behind a
  GitHub environment that asks before every use.
- Nobody was found who has confirmed Dexie Cloud inside an iPhone app. That's why
  step 2 comes before anything is built.
- GitHub switches off scheduled jobs in a quiet repo after 60 days, which is sooner than
  TestFlight's 90.
- Capacitor's own update step fails on Windows. Run it on GitHub's Mac.

## What would start it

Any one of these: rest alerts with the phone locked become a must, a lock-screen
countdown does, or more people should use the app than the home screen suits.

**Until then,** two habits keep it cheap: anything only a phone can do stays in one file
each, as in the table above, and nothing is built that only works from a home screen.
