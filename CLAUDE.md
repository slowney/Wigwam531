# Wigwam531

A 5/3/1 and nSuns training log for a garage gym. It's a PWA on an iPhone home screen: each phone logs one person, and the people who train together share a group. Every part of the program can be edited.

## Where things are written down

- `docs/ROADMAP.md`: what's next, what's undecided, what was turned down, and what still needs a try on a real phone. Read it before anything bigger than a fix. When something is settled, delete its line; git keeps the history.
- `docs/PLAN.md`: the design, feature by feature. `docs/SYNC.md`: accounts, the group, training together, challenges, notifications. `docs/LOOK.md`: the look. Read the part you're about to change.
- `docs/SCHEMES.md` and `docs/IPHONE.md`: plans that haven't started.
- `.claude/rules/`: what's easy to get wrong in each part of the code. A rule loads by itself when you open a file it covers. If you plan before opening one, read the rule for the part you'll touch first.

A bigger feature gets a short spec in `docs/` before any code.

## Before you change anything

- **Privacy comes up first if the app is ever opened to more than close friends.** The server doesn't keep private rows as private as it should. The user accepted that for now; see the note at the top of `docs/SYNC.md`. The details never go in this repo. They're in Claude's memory.
- **There are two databases.** The dev build only ever talks to the trial one (`SERVER` in `src/db/connection.ts`). The real one holds real people's training, so never test on it. Their keys are in `~/Documents/wigwam-trial` and `~/Documents/wigwam-cloud`: never print, copy or commit them.
- **A push to `main` goes live on everyone's phone** (https://slowney.github.io/Wigwam531/). The user's standing rule is to push when the check passes, and to say what went up.
- **The repo is public.** No bodyweights, backup files, real lifting numbers or email addresses. Made-up numbers are fine.

## Rules that hold everywhere

- **Plans are calculated, logs are stored.** Work out a day's sets from the program, the TMs and the week type every time they're shown; never save them ahead of time. A logged set stores both the prescribed and the actual numbers, so editing a program never rewrites history. Changes that only applied from the next week were what was wrong with the nSuns app, and why this one exists.
- **`src/engine/` is pure:** no React, Dexie, `window` or `Date.now()`. The caller passes data and the time in, which is what lets it be tested in Node.
- **Only `src/db/` touches IndexedDB.** A screen gets a loader there and reads it with `useLive`.
- **Never lose a logged set.** Each one is written the moment it's logged. A reload, a crash or an update mid-workout resumes exactly where it was, so an update is never forced.
- **Nobody's training is deleted by itself.** Only the user starts it, after a file has been saved, and no crash may hide the backup button.
- **What's stored only gets added to.** Never rename or repurpose a field, an id or a database version that has shipped: phones and old backups still have them.
- **What the group shares is never saved together with someone's own rows,** because the server refuses a save whole.
- **No sound,** by the user's choice, and no new dependency without asking. Versions are pinned exactly.

## Commands and checks

- `npm run check`: every test, the types and the build at once, in about 20 seconds. Every push runs it too, and stops if it fails.
- `npx vitest run tests/plan.test.ts`: one test file. `npm run dev`: the app, at http://localhost:5173/Wigwam531/. `npm run -s look -- progress`: a screen at iPhone size, as a picture.
- `npm ci` first in a new worktree. It starts without `node_modules`.

While you work, run the test files for what you changed. Run `npm run check` once at the end, and don't re-run what has passed. A new rule isn't done until a test covers it. If something looks wrong outside your task, say so instead of fixing it along the way.

Installing, starting offline, keeping the screen awake and the share sheet only work on an iPhone, which you can't reach. When a change touches one of them, say it needs a try on the phone.

## Conventions

- Relative imports carry their `.ts` or `.tsx`, and types come in with `import type`. No enums or namespaces: Node runs the engine directly by stripping types.
- TypeScript 7, Vite 8, React 19, React Router 8 and Vitest 5 are newer than you may expect. Check the typings in `node_modules` before assuming an API.
- Comments say why, not what.
- Words on screen are short and plain, and name things the way a lifter would.

## Working with the user

- Give a recommendation, in plain words. Ask about what they want, never about how to build it.
- Training choices follow the best recent evidence for strength within the scheme, and say where it's thin.
- One conversation per feature. Helpers (`.claude/agents/`) are welcome where they keep it short: `training-research` before a training choice, `phone-tester` for how a screen looks and works, `reviewer` once, when a feature is finished. Two or three at a time at most. Their model and effort are set in their files to spare the user's limits, so don't override them.
