---
name: two-phones
description: Try something with two pretend phones at once, signed in as pretend people on the trial server. Use for changes to accounts, the garage's group, joining a workout, challenges or anything one phone sends another.
argument-hint: "[what to try]"
---

# Two pretend phones

`npx vitest run tests/two-phones.test.ts tests/group.test.ts tests/together.test.ts` covers the rules without a server, so run that first. This is for what the tests can't show: the real server, and what each person sees.

**Trial only, pretend people only.** The dev build can't reach the real database. Sign in as alice, bob, carol or dave `@demo.local`, never with a real address. Any code is accepted for them.

## Set up

Sign each one in. They keep the demo's training, and stay signed in for later runs:

```bash
npm run -s look -- phone=alice fresh settings/account fill="Email=alice@demo.local" tap="Email me a code" fill="Code=1" tap="Continue" until="Everything saved"
```

- **"Couldn't reach the server":** the trial doesn't accept this address yet. `cd ~/Documents/wigwam-trial && npx --yes dexie-cloud@3.0.7 whitelist http://localhost:5173`. That folder is the trial's; the real one is never touched for a test.
- **"Which should be kept?":** something was left from last time. Add `tap="Keep this phone's" tap="Tap again"` before the last step.

Then a group, with both phones open in one run:

```bash
npm run -s look -- phone=alice group fill="What to call it=Test garage" tap="Start the group" until="Invite someone" fill="Name=Bob" fill="Email=bob@demo.local" tap="Invite" phone=bob group until="invited you" tap="Join" until="Who's in it"
```

## Try it

Put both phones in one run, so each hears the other, and wait for words with `until`, never for a time:

```bash
npm run -s look -- phone=alice workout tap="Start" phone=bob home until="is training" shot tap="Join"
```

Also try it with one of them out of reach: `phone=bob offline … online until="…"`.

## Clean up

A workout that's still going has to be cancelled first. Turning the account off then ends or leaves the group too:

```bash
npm run -s look -- phone=alice session tap="Cancel" tap="Cancel the workout" tap="Tap again"
npm run -s look -- phone=alice settings/account tap="Turn off and delete the copy" tap="Tap again" until="Email me a code"
```
