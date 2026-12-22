// Which of its two databases this phone is using. Everyone starts in the
// phone's own. Turning on automatic backup moves them to a second one, which
// is also kept in their account on the server. The first is left alone, so
// connecting can fail at any point and change nothing.

/**
 * Not a secret: any web app has to say where its server is. The dev build only
 * ever talks to the trial. Empty hides automatic backup, and a phone that uses
 * it goes back to its own database, as it was when it connected.
 */
export const SERVER: string = import.meta.env.DEV ? 'https://zfzq5jbed.dexie.cloud' : 'https://z1dm87sdk.dexie.cloud'

/**
 * What passes notifications on (sender/worker.ts). No secret either. Empty hides
 * notifications. The dev build has its own, started with `node sender/setup.mjs local`.
 */
export const SENDER: string = import.meta.env.DEV ? 'http://localhost:8788' : ''

export const PHONE_DB = 'wigwam531'
export const ACCOUNT_DB = 'wigwam531-account'
/** Empty, and gone again once someone has signed in (`signInAgain`). */
export const SIGN_IN_DB = 'wigwam531-sign-in'

/** The setting that says when this phone connected. */
export const CONNECTED_AT = 'connectedAt'

// Not in IndexedDB, because it decides which database to open before one is.
const USES_ACCOUNT = 'wigwam531-uses-account'

// Asked for through the window, because Node has a localStorage of its own.
const store = () => (typeof window === 'undefined' ? undefined : window.localStorage)

export const usesAccount = (): boolean => SERVER !== '' && store()?.getItem(USES_ACCOUNT) === 'yes'

/** Takes effect when the app is next opened, so reload after it. Says whether it was kept. */
export function switchToAccount(): boolean {
  store()?.setItem(USES_ACCOUNT, 'yes')
  return usesAccount()
}

/** Back to the phone's own, also from the next time it's opened. The account's database can go then: nothing is reading it. */
export const switchToPhone = (): void => store()?.setItem(USES_ACCOUNT, 'delete')

/** Whether that's still to be done. Only ever true once. */
export function accountToDelete(): boolean {
  if (store()?.getItem(USES_ACCOUNT) !== 'delete') return false
  store()?.removeItem(USES_ACCOUNT)
  return true
}
