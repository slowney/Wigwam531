import type { ReactNode } from 'react'
import { useTapGuard } from '../hooks.ts'

/** A panel that slides up over the screen. Tapping outside closes it. */
export function Sheet(props: { title: string; onClose: () => void; children: ReactNode }) {
  // A double tap on the button that opened it must not log or delete something in here.
  const isRealTap = useTapGuard('open')
  return (
    <div
      className="sheet-backdrop"
      onClickCapture={(e) => {
        if (!isRealTap()) e.stopPropagation()
      }}
      onClick={props.onClose}
    >
      <div className="sheet" role="dialog" aria-modal="true" aria-label={props.title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2 className="grow no-margin">{props.title}</h2>
          <button type="button" className="btn btn-quiet btn-small" onClick={props.onClose}>
            Close
          </button>
        </div>
        {props.children}
      </div>
    </div>
  )
}
