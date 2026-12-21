import { useState } from 'react'

/** Dev build only: six months of made-up training to check the screens against. */
export function DemoButton() {
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      className="btn btn-quiet btn-wide"
      disabled={busy}
      onClick={() => {
        setBusy(true)
        void import('../../db/demo.ts').then(({ loadDemo }) => loadDemo()).finally(() => setBusy(false))
      }}
    >
      Load demo data (dev only)
    </button>
  )
}
