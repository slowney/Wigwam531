import { useState } from 'react'
import { useNavigate } from 'react-router'
import { findExercise, shortName } from '../../data/exercises.ts'
import { loadFollowDay, planName, type FollowPreview } from '../../db/followDay.ts'
import { loadStart } from '../../db/overview.ts'
import { joinWorkout, picksToCopy, trainTogether } from '../../db/together.ts'
import { EXTRA_DAY_NAME, isExtraDay } from '../../engine/extra.ts'
import { followable, type DayPlan } from '../../engine/follow.ts'
import { dayLabel } from '../../engine/program.ts'
import type { NowTraining } from '../../engine/together.ts'
import { listed } from '../format.ts'
import { useLive } from '../hooks.ts'
import { FollowWeights, numbersOf, type Typed } from './FollowWeights.tsx'
import { ChoiceList } from './forms.tsx'
import { Sheet } from './Sheet.tsx'

const NEW_EXTRA = 'new-extra'
const THEIRS = 'theirs:'
const ON_TOP = 'on-top'

/** "Ned", "Ned and Leo": who's training. */
export const whoText = (people: ReadonlyArray<NowTraining>): string => listed(people.map((p) => p.name))

interface Theirs {
  value: string
  person: NowTraining
  plan: DayPlan
  preview: FollowPreview
}

/** The days of theirs that can be done here, each once: someone may be following one of the others already. */
function plansOf(people: ReadonlyArray<NowTraining>, me: string): Array<{ value: string; person: NowTraining; plan: DayPlan }> {
  const found = new Map<string, { value: string; person: NowTraining; plan: DayPlan }>()
  for (const person of people) {
    const { plan } = person
    if (!plan || person.finishedAt !== undefined || plan.of.profileId === me || followable(person, findExercise) !== 'yes') continue
    const value = `${THEIRS}${plan.of.profileId}:${dayLabel(plan.day, findExercise)}`
    if (!found.has(value)) found.set(value, { value, person, plan })
  }
  return [...found.values()]
}

/** Why the percentages are light, if they are. */
function easyText(plan: DayPlan, ownWeek: string | undefined): string | undefined {
  if (ownWeek === 'deload') return "It's your deload, so it's light"
  if (ownWeek === 'tmTest') return "It's your TM test, so it's done as one"
  if (plan.weekType === 'deload') return `${plan.of.name}'s on a deload, so it's light`
  return plan.weekType === 'tmTest' ? `${plan.of.name}'s on a TM test` : undefined
}

/**
 * Joining the workout others in the group have going: their day at your own
 * weights or one of yours, unless you're at it already, and whether to do the
 * same accessories.
 */
export function JoinSheet(props: { profileId: string; people: NowTraining[]; onClose: () => void }) {
  const { profileId, people, onClose } = props
  const navigate = useNavigate()
  const data = useLive(() => loadStart(profileId), [profileId])
  const plans = plansOf(people, profileId)
  const previews = useLive(
    async () => Object.fromEntries(await Promise.all(plans.map(async (p) => [p.value, await loadFollowDay(profileId, p.person)] as const))),
    [profileId, plans.map((p) => `${p.person.workout}|${p.value}`).join()],
  )
  const [picked, setPicked] = useState<string>()
  const [counts, setCounts] = useState<string>()
  const [typed, setTyped] = useState<Record<string, Typed>>({})
  const [same, setSame] = useState<boolean>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  if (!data || !previews) return null

  const going = data.active
  const ownWeek = data.overview.week?.type
  const days = data.overview.complete ? [] : data.overview.pending
  const planned = Object.values(data.plans).filter((e) => isExtraDay(e.dayId))
  const theirs = plans.flatMap((p): Theirs[] => {
    const preview = previews[p.value]
    return preview ? [{ ...p, preview }] : []
  })
  // A day of their own that comes to the same: the same lifts, or the same program's day.
  const alike =
    days.find((d) => theirs[0]?.preview.same === d.id) ??
    days.find((d) => people.some((p) => p.dayId === d.id && dayLabel(d, findExercise) === p.day))
  const options = [
    ...days.map((d) => ({ value: d.id, title: dayLabel(d, findExercise) })),
    ...planned.map((e) => ({ value: e.dayId, title: e.extra?.name ?? EXTRA_DAY_NAME })),
    { value: NEW_EXTRA, title: EXTRA_DAY_NAME, description: 'On top of the week' },
  ]
  const followOptions = theirs.map((t) => ({
    value: t.value,
    title: `Do ${t.plan.of.name}'s ${t.plan.day.name} at your weights`,
    description: [planName(t.plan, t.person.exercises).split(': ').slice(1).join(': '), easyText(t.plan, ownWeek)].filter(Boolean).join(' · '),
  }))
  const all = alike ? [...options, ...followOptions] : [...followOptions, ...options]
  const first = (alike?.id ?? followOptions[0]?.value ?? days[0]?.id) ?? NEW_EXTRA
  const day = all.some((o) => o.value === picked) ? picked! : first
  const follow = going ? undefined : theirs.find((t) => t.value === day)
  const numbers = follow && numbersOf(follow.preview.numbers, typed)
  // The day may have been done or skipped on another phone of theirs meanwhile.
  const countsAs = follow && [ON_TOP, ...days.map((d) => d.id)].includes(counts ?? '') ? counts! : (follow?.preview.closest ?? ON_TOP)

  const copy = picksToCopy(people, going ? data.activeExtra : day === NEW_EXTRA || isExtraDay(day))
  // A plan of their own comes first, unless they say otherwise.
  const hasOwn = going ? data.activePicks > 0 : (data.plans[day]?.accessories.some((a) => !a.pinned) ?? false)
  const samePicks = copy !== undefined && (same ?? !hasOwn)
  const cannot = (why: 'theirs' | 'mine') => people.filter((p) => p.finishedAt === undefined && followable(p, findExercise) === why)
  const [oldPhones, unknown] = [cannot('theirs'), cannot('mine')]
  const nameOf = (id: string) => findExercise(id)?.name ?? follow?.person.exercises.find((e) => e.id === id)?.name ?? id

  async function join() {
    setBusy(true)
    setError(undefined)
    try {
      if (going) {
        await trainTogether(going.id, profileId, people, samePicks)
        onClose()
      } else {
        const what =
          follow && numbers
            ? { follow: { plan: follow.plan, numbers, exercises: follow.person.exercises, ...(countsAs === ON_TOP ? {} : { countsAs }) } }
            : day === NEW_EXTRA
              ? { extra: {} }
              : { dayId: day }
        await joinWorkout({ profileId, ...what }, people, samePicks)
        navigate('/session')
      }
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <Sheet title={`Train with ${whoText(people)}`} onClose={onClose}>
      <p className="muted small">
        {going ? 'Your workout stays as it is.' : 'You log your own sets, on your own phone.'} You see each other's sets as they're
        logged.
      </p>
      {!going && (
        <>
          <span className="label">What to do</span>
          <ChoiceList label="What to do" value={day} onChange={setPicked} options={all} />
          {oldPhones.length > 0 && (
            <p className="muted small">To do {whoText(oldPhones)}'s day instead of your own, the app has to be updated on that phone first.</p>
          )}
          {unknown.length > 0 && (
            <p className="muted small">{whoText(unknown)}'s day has something this version of the app doesn't know. Update this phone to do it.</p>
          )}
        </>
      )}
      {follow && (
        <>
          <FollowWeights numbers={follow.preview.numbers} typed={typed} onType={(id, t) => setTyped({ ...typed, [id]: t })} nameOf={nameOf} />
          {follow.preview.against.length > 0 && (
            <p className="muted small">
              {listed(follow.preview.against.map(nameOf))} {follow.preview.against.length > 1 ? 'go' : 'goes'} against one of your restrictions. You can swap or
              leave out any lift once you've started.
            </p>
          )}
          <span className="label">Counts as</span>
          <ChoiceList
            label="Counts as"
            value={countsAs}
            onChange={setCounts}
            options={[
              ...days.map((d) => ({ value: d.id, title: `Your ${dayLabel(d, findExercise)}` })),
              { value: ON_TOP, title: 'On top of your week', ...(days.length > 0 ? { description: 'All your own days stay to do' } : {}) },
            ]}
          />
        </>
      )}
      {copy && (
        <label className="toggle">
          <input type="checkbox" checked={samePicks} onChange={(e) => setSame(e.target.checked)} />{' '}
          <span className="stack">
            <span>Same accessories as {copy.from.name}</span>
            <span className="muted small">
              {copy.picks.map((p) => copy.from.exercises.find((e) => e.id === p.exerciseId)?.name ?? shortName(p.exerciseId)).join(', ')}
            </span>
          </span>
        </label>
      )}
      {error && <p className="error">{error}</p>}
      {follow && !numbers && <p className="muted small">Fill in the weights above first.</p>}
      <button type="button" className="btn btn-big join-go" disabled={busy || (follow !== undefined && !numbers)} onClick={() => void join()}>
        {going ? 'Train together' : 'Join'}
      </button>
    </Sheet>
  )
}
