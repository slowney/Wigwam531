import { useEffect, useRef } from 'react'
import { Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router'
import { setCustomExercises } from '../data/exercises.ts'
import { setCustomSchemes } from '../data/schemes.ts'
import { loadCustomExercises } from '../db/library.ts'
import { loadCustomSchemes } from '../db/schemes.ts'
import { loadOwner, type Owner } from '../db/owner.ts'
import { activeSession } from '../db/sessions.ts'
import { Account } from './screens/Account.tsx'
import { Challenges } from './screens/Challenges.tsx'
import { CycleReview } from './screens/CycleReview.tsx'
import { ExerciseDetail } from './screens/ExerciseDetail.tsx'
import { ExerciseRatings } from './screens/ExerciseRatings.tsx'
import { Garage } from './screens/Garage.tsx'
import { Group } from './screens/Group.tsx'
import { Home } from './screens/Home.tsx'
import { ExerciseLibrary, ProgramLibrary, SchemeLibrary } from './screens/Library.tsx'
import { ProfileTargets } from './screens/ProfileTargets.tsx'
import { ProgramEditor } from './screens/ProgramEditor.tsx'
import { ProfileCreate } from './screens/ProfileCreate.tsx'
import { ProfileDetail } from './screens/ProfileDetail.tsx'
import { ProfileEdit } from './screens/ProfileEdit.tsx'
import { Progress } from './screens/Progress.tsx'
import { PlanWorkout, Session } from './screens/Session.tsx'
import { SessionSummary } from './screens/SessionSummary.tsx'
import { Settings } from './screens/Settings.tsx'
import { StartWeek } from './screens/StartWeek.tsx'
import { StartWorkout } from './screens/StartWorkout.tsx'
import { StyleGuide } from './screens/StyleGuide.tsx'
import { WeekView } from './screens/WeekView.tsx'
import { Welcome, WhosePhone } from './screens/Welcome.tsx'
import { WorkoutDefaults } from './screens/WorkoutDefaults.tsx'
import { Icon, type IconName } from './icons.tsx'
import { ScreenGuard } from './CrashScreen.tsx'
import { UpdateBanner } from './UpdateBanner.tsx'
import { useLive } from './hooks.ts'
import { Me } from './me.ts'

const TABS: Array<{ to: string; label: string; icon: IconName; end: boolean; also?: string }> = [
  { to: '/', label: 'Home', icon: 'home', end: true },
  { to: '/progress', label: 'Progress', icon: 'chart', end: false },
  { to: '/group', label: 'Group', icon: 'people', end: false, also: '/challenges' },
  { to: '/profile', label: 'Profile', icon: 'person', end: false },
  { to: '/settings', label: 'Settings', icon: 'settings', end: false },
]

// Once per launch, not on every visit to Home.
let checkedForWorkout = false

/**
 * iOS kills home-screen apps freely. If one dies mid-workout, reopening it
 * should land back on the workout, not on Home.
 */
function useResumeWorkout() {
  const navigate = useNavigate()
  const location = useLocation()
  useEffect(() => {
    if (checkedForWorkout) return
    checkedForWorkout = true
    if (location.pathname !== '/') return
    void activeSession().then((session) => {
      if (session) navigate('/session', { replace: true })
    })
  }, [location.pathname, navigate])
}

/** The screen scrolls inside its own frame (see .app), so a new screen has to start at its top by hand. */
function useScrollReset() {
  const ref = useRef<HTMLElement>(null)
  const { pathname } = useLocation()
  useEffect(() => {
    ref.current?.scrollTo(0, 0)
  }, [pathname])
  return ref
}

/** Around every screen that shows someone's training. Until the phone is somebody's, it asks whose instead. */
function Mine({ owner }: { owner?: Owner }) {
  if (!owner) return null
  if (!owner.me) return owner.others.length > 0 ? <WhosePhone owner={owner} /> : <Welcome />
  return (
    <Me.Provider value={owner.me}>
      <Outlet />
    </Me.Provider>
  )
}

export function App() {
  useResumeWorkout()
  const scroller = useScrollReset()
  const { pathname } = useLocation()
  // Custom exercises and schemes live in IndexedDB; the lookups every screen
  // uses keep a copy. Refreshing them here, above every screen, means they all
  // re-render with them when one is added.
  const custom = useLive(() => loadCustomExercises(), [])
  if (custom) setCustomExercises(custom)
  const schemes = useLive(() => loadCustomSchemes(), [])
  if (schemes) setCustomSchemes(schemes)
  const owner = useLive(() => loadOwner(), [])
  return (
    <div className="app">
      <UpdateBanner />
      <main className="scroller" ref={scroller}>
        <div className="screen">
          <ScreenGuard path={pathname}>
            <Routes>
              {/* A workout, its summary and Settings never wait to hear whose phone it is. */}
              <Route path="/session" element={<Session />} />
              <Route path="/sessions/:id" element={<SessionSummary />} />
              <Route path="/plan/:id" element={<PlanWorkout />} />
              <Route path="/profile/new" element={<ProfileCreate />} />
              <Route element={<Mine owner={owner} />}>
                <Route path="/" element={<Home />} />
                <Route path="/week" element={<WeekView />} />
                <Route path="/workout" element={<StartWorkout />} />
                <Route path="/start-week" element={<StartWeek />} />
                <Route path="/progress" element={<Progress />} />
                <Route path="/review" element={<CycleReview />} />
                <Route path="/group" element={<Group />} />
                <Route path="/challenges" element={<Challenges />} />
                <Route path="/progress/:exerciseId" element={<ExerciseDetail />} />
                <Route path="/profile" element={<ProfileDetail />} />
                <Route path="/profile/edit" element={<ProfileEdit />} />
                <Route path="/profile/program" element={<ProgramEditor />} />
                <Route path="/profile/targets" element={<ProfileTargets />} />
                <Route path="/profile/exercises" element={<ExerciseRatings />} />
              </Route>
              <Route path="/settings" element={<Settings />} />
              <Route path="/settings/account" element={<Account />} />
              <Route path="/settings/garage" element={<Garage />} />
              <Route path="/settings/workout" element={<WorkoutDefaults />} />
              <Route path="/settings/exercises" element={<ExerciseLibrary />} />
              <Route path="/settings/schemes" element={<SchemeLibrary />} />
              <Route path="/settings/programs" element={<ProgramLibrary />} />
              {import.meta.env.DEV && <Route path="/style" element={<StyleGuide />} />}
              {/* An address from before one person per phone, say. */}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </ScreenGuard>
        </div>
      </main>
      <nav className="tabbar">
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => (isActive || t.also === pathname ? 'tab active' : 'tab')}>
            <Icon name={t.icon} size="1.5rem" />
            <span>{t.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
