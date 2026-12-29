export function isStandalone(): boolean {
  // navigator.standalone is the iOS-only flag; the media query covers the rest.
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

/** On a phone, but in its browser: training set up there never reaches the app on the home screen. */
export const inPhoneBrowser = (): boolean => !isStandalone() && window.matchMedia('(pointer: coarse)').matches

export function InstallSteps() {
  return (
    <ol className="steps">
      <li>Open this page in Safari.</li>
      <li>Tap Share, then Add to Home Screen.</li>
      <li>Open Wigwam531 from the home screen from now on.</li>
    </ol>
  )
}
