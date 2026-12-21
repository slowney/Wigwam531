import { Component, type ReactNode } from 'react'
import { Link } from 'react-router'
import { BackupSection } from './BackupSection.tsx'

interface GuardProps {
  /** A change here (the address) clears the error: a different screen may be fine. */
  resetKey?: string
  fallback: (error: Error, retry: () => void) => ReactNode
  children: ReactNode
}

/**
 * Catches a screen that fails to draw. Without one, React takes the whole
 * app down with it, tab bar and all, and the backup button with that.
 */
class CrashGuard extends Component<GuardProps, { error?: Error }> {
  override state: { error?: Error } = {}

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  override componentDidUpdate(before: GuardProps, was: { error?: Error }) {
    if (was.error && this.state.error && before.resetKey !== this.props.resetKey) this.setState({ error: undefined })
  }

  override render() {
    const { error } = this.state
    return error ? this.props.fallback(error, () => this.setState({ error: undefined })) : this.props.children
  }
}

function CrashScreen(props: { error: Error; onRetry: () => void; home: boolean }) {
  return (
    <>
      <h1>This screen hit a problem</h1>
      <p>Nothing you've logged was removed. Save a backup to be safe, then try again.</p>
      <div className="actions crash-actions">
        <button type="button" className="btn btn-quiet grow" onClick={props.onRetry}>
          Try again
        </button>
        {props.home && (
          <Link to="/" className="btn btn-quiet grow">
            Home
          </Link>
        )}
      </div>
      {/* The backup reads the whole log, so whatever broke the screen could break this too. */}
      <CrashGuard
        fallback={(error) => (
          <section className="card">
            <h2>Backup</h2>
            <p className="no-margin">The log can't be read right now. Close the app completely, then open it again.</p>
            <p className="muted small">{error.message}</p>
          </section>
        )}
      >
        <BackupSection />
      </CrashGuard>
      <p className="muted small">If it keeps happening, this is what went wrong: {props.error.message}</p>
    </>
  )
}

/** Around the screens: the tab bar stays, so every other screen is still in reach. */
export function ScreenGuard(props: { path: string; children: ReactNode }) {
  return (
    <CrashGuard
      resetKey={props.path}
      fallback={(error, retry) => <CrashScreen error={error} onRetry={retry} home={props.path !== '/'} />}
    >
      {props.children}
    </CrashGuard>
  )
}

/** Around the whole app, for trouble outside any one screen. */
export function AppGuard(props: { children: ReactNode }) {
  return (
    <CrashGuard
      fallback={(error) => (
        <div className="app">
          <main className="scroller">
            <div className="screen">
              <CrashScreen error={error} onRetry={() => window.location.reload()} home={false} />
            </div>
          </main>
        </div>
      )}
    >
      {props.children}
    </CrashGuard>
  )
}
