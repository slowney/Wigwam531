---
name: release
description: Put finished work live. Checks it, looks over what goes out, pushes to main and confirms it arrived. Use when a feature or fix is done, or when the user says push, ship, release or deploy.
---

# Put it live

A push to `main` is on everyone's phone a few minutes later, and the repo is public. The user's standing rule: push when the check passes, and say what went up.

1. **Is it finished?** A changed screen has been looked at (the `phone-look` skill). Anything bigger than a fix gets one round with the `reviewer` helper: fix what it can show is wrong, and leave the rest.
2. **Are the documents still true?** Delete settled lines from `docs/ROADMAP.md`, and add what needs a try on a real phone. `docs/PLAN.md` or `docs/SYNC.md` says how it works now. Fix a line in `CLAUDE.md` or `.claude/rules/` that isn't true any more.
3. **What goes out?** Look at `git status` and `git diff --stat`, and read the changes to anything that isn't code. No bodyweights, backup files, real lifting numbers, email addresses or keys, and nothing about how the privacy problem works.
4. **Commit** the way `git log -5` does it: a first line that says what's different for someone who trains, then short points.
5. **Push,** in a command of its own. It runs `npm run check` first and stops if that fails.
6. **Did it arrive?** GitHub runs the tests again and puts it up, which takes a minute or two:

   ```bash
   RUN="https://api.github.com/repos/slowney/Wigwam531/actions/runs?head_sha=$(git rev-parse HEAD)"; until curl -s "$RUN" | grep -q '"conclusion": "'; do sleep 15; done; curl -s "$RUN" | grep -m1 '"conclusion"'
   ```

   Run it in the background. Anything but `success` means the old version is still up: say so, and find out why.
7. **Tell the user** what went up in plain words, and what needs a try on the phone. An open app offers the update by itself; nobody has to reinstall.
