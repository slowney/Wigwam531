---
paths:
  - "index.html"
  - "vite.config.ts"
  - "public/**"
  - "scripts/make-icons.mjs"
  - "src/ui/workout/rest.tsx"
  - "src/ui/backupFile.ts"
  - "src/ui/UpdateBanner.tsx"
  - "src/ui/components/InstallSteps.tsx"
---

# What an iPhone home-screen app can't do

- **Separate storage.** Home-screen apps don't share storage with Safari, and deleting the icon deletes the data. That's why backups matter.
- **The rest timer** can only alert while the app is open: no background timers, no local notifications, no `navigator.vibrate`. So the screen is kept awake with the Wake Lock API. It's visual only, by the user's choice: don't add sound.
- **Updates are never forced.** `registerType: 'prompt'` is deliberate: an update must not reload the page under someone mid-set.
- **Icons.** iOS ignores SVG home-screen icons, so `scripts/make-icons.mjs` draws PNGs. Run `npm run icons` after changing it.
- **Base path.** The app is served from `/Wigwam531/`, which is why asset URLs in `index.html` are relative.
- None of this can be checked on this computer. Say which part needs a try on the phone.
