import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router'
import { keepSending, rejoinAccount } from './db/account.ts'
import { keepChallenges } from './db/challenges.ts'
import { requestPersistence } from './db/db.ts'
import { keepGroup } from './db/group.ts'
import { followTaps, keepNotices } from './db/notices.ts'
import { ensureSeeded } from './db/seed.ts'
import { keepTogether } from './db/together.ts'
import { App } from './ui/App.tsx'
import { AppGuard } from './ui/CrashScreen.tsx'
import './ui/styles.css'

void requestPersistence()
rejoinAccount()
  .then((moved) => (moved ? location.reload() : ensureSeeded()))
  .catch((e: unknown) => console.error('Seeding failed', e))
keepSending()
keepGroup()
keepTogether()
keepChallenges()
keepNotices()
followTaps()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* Hash routing: GitHub Pages has no fallback, so a deep link like
        /Wigwam531/settings would 404 on a cold launch. */}
    <HashRouter>
      <AppGuard>
        <App />
      </AppGuard>
    </HashRouter>
  </StrictMode>,
)
