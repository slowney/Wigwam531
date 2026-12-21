import { useState, type ReactNode } from 'react'
import { search, suggest, type Gap, type Suggestion, type SuggestInput } from '../../engine/suggest.ts'
import { MUSCLE_LABELS, type Muscle } from '../../engine/types.ts'
import { Icon } from '../icons.tsx'
import { Sheet } from './Sheet.tsx'

const sets = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1))

/** "Lats 4/10" for the weekly target; "Chest 0/3 focus" for a focus's extra accessory sets. */
export function gapText(g: Gap): string {
  return `${MUSCLE_LABELS[g.muscle]} ${sets(g.have)}/${sets(g.target)}${g.kind === 'focus' ? ' focus' : ''}`
}

function starsText(s: Suggestion): string {
  return s.rated ? `${s.stars}★` : 'new'
}

/** How many suggestions show before asking for the rest. */
const FIRST = 5

/**
 * Suggestions for one accessory slot: the best few first, the muscles behind
 * this week as chips to narrow them by, and the whole library one search
 * away, with quick-add for anything that isn't in it.
 */
export function AccessoryPicker(props: {
  title: string
  base: Omit<SuggestInput, 'only' | 'sort'>
  /** "Oct 14 · 35 × 12, 12, 10", or undefined if never done. */
  lastTime: (exerciseId: string) => string | undefined
  /** Shown on rows hard on the lower back when a squat or deadlift day is next. */
  backDayNext?: string
  onPick: (exerciseId: string) => void
  onRate: (exerciseId: string) => void
  onAdd: (name: string) => void
  onClose: () => void
  footer?: ReactNode
}) {
  const [query, setQuery] = useState('')
  const [focus, setFocus] = useState<Muscle>()
  const [sort, setSort] = useState<'rating' | 'fit'>('rating')
  const [all, setAll] = useState(false)
  const q = query.trim()
  const results = q ? search({ ...props.base, sort }, q) : suggest({ ...props.base, only: focus, sort })
  // A search is already narrowed down, so it shows everything it finds.
  const shown = q || all ? results : results.slice(0, FIRST)
  const pickMuscle = (muscle: Muscle | undefined) => {
    setFocus(muscle)
    setAll(false)
  }
  const exact = q && results.some((s) => s.exercise.name.toLowerCase() === q.toLowerCase())

  return (
    <Sheet title={props.title} onClose={props.onClose}>
      <input
        className="input search"
        placeholder="Search, or name something new"
        aria-label="Search exercises"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {!q && props.base.gaps.length > 0 && (
        <div className="chips chips-line">
          <button
            type="button"
            className="chip chip-sort"
            aria-label={`Sorted by ${sort === 'rating' ? 'your ratings' : 'best fit'}. Tap to change.`}
            onClick={() => setSort(sort === 'rating' ? 'fit' : 'rating')}
          >
            <Icon name="swap" /> {sort === 'rating' ? 'Your ratings' : 'Best fit'}
          </button>
          <div className="chips-group" role="radiogroup" aria-label="Behind this week">
            <button
              type="button"
              role="radio"
              aria-checked={focus === undefined}
              className={focus === undefined ? 'chip chip-on' : 'chip'}
              onClick={() => pickMuscle(undefined)}
            >
              All behind
            </button>
            {props.base.gaps.map((g) => (
              <button
                key={g.muscle}
                type="button"
                role="radio"
                aria-checked={focus === g.muscle}
                className={`chip${focus === g.muscle ? ' chip-on' : ''}${g.focused ? ' chip-focus' : ''}${g.fitsDay ? '' : ' chip-offday'}`}
                onClick={() => pickMuscle(focus === g.muscle ? undefined : g.muscle)}
              >
                {gapText(g)}
              </button>
            ))}
          </div>
        </div>
      )}
      {props.footer}
      {q && !exact && (
        <button type="button" className="btn btn-quiet add-new" onClick={() => props.onAdd(q)}>
          + Add “{q}” as a new exercise
        </button>
      )}

      <div className="picker-list">
        {shown.map((s) => {
          const last = props.lastTime(s.exercise.id)
          const backNote = props.backDayNext && s.exercise.lowerBack ? `Lower back · ${props.backDayNext} next` : undefined
          return (
            <div key={s.exercise.id} className="sugg">
              <button type="button" className="sugg-main" onClick={() => props.onPick(s.exercise.id)}>
                <strong>{s.exercise.name}</strong>
                {s.hits.length > 0 && <span className="small">{s.hits.map(gapText).join(' · ')}</span>}
                {last && <span className="muted small">{last}</span>}
                {backNote && <span className="small warn-text">{backNote}</span>}
              </button>
              <button
                type="button"
                className={s.rated ? 'sugg-rate' : 'sugg-rate sugg-new'}
                aria-label={`Rate ${s.exercise.name}`}
                onClick={() => props.onRate(s.exercise.id)}
              >
                {starsText(s)}
              </button>
            </div>
          )
        })}
        {results.length === 0 && (
          <p className="muted">
            {q
              ? 'Nothing in the library matches.'
              : props.base.gaps.length === 0
                ? "Nothing's behind this week. Search to add anything."
                : 'Nothing usable for that muscle. Hidden exercises and restrictions can do that.'}
          </p>
        )}
      </div>
      {shown.length < results.length && (
        <button type="button" className="btn btn-quiet add-new" onClick={() => setAll(true)}>
          Show all {results.length}
        </button>
      )}
      {!q && (
        <button type="button" className="btn btn-quiet add-new" onClick={() => props.onAdd('')}>
          + New exercise
        </button>
      )}
    </Sheet>
  )
}
