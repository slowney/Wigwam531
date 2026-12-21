import { useState } from 'react'
import { useParams } from 'react-router'
import { allExercises } from '../../data/exercises.ts'
import { loadRatings } from '../../db/library.ts'
import { loadProfile } from '../../db/profiles.ts'
import { MUSCLES, MUSCLE_LABELS, primaryMuscle, type Rating } from '../../engine/types.ts'
import { BackLink, Segmented } from '../components/forms.tsx'
import { RatingSheet } from '../components/RatingSheet.tsx'
import { useLive } from '../hooks.ts'

type Show = 'all' | 'rated' | 'new' | 'hidden'

function RatingText({ rating }: { rating?: Rating }) {
  if (rating?.hidden) return <span className="muted small">Hidden</span>
  if (rating?.stars === undefined) return <span className="muted small">Not rated</span>
  return (
    <strong className="num">
      {rating.stars} <span className="stars-mark">★</span>
    </strong>
  )
}

/** Every exercise with this person's rating. Tapping one rates it, so nothing gets rated by a stray thumb while scrolling. */
export function ExerciseRatings() {
  const { id = '' } = useParams()
  const data = useLive(async () => ({ profile: await loadProfile(id), ratings: await loadRatings(id) }), [id])
  const [query, setQuery] = useState('')
  const [show, setShow] = useState<Show>('all')
  const [rating, setRating] = useState<string>()
  if (!data) return null
  const { profile, ratings } = data
  if (!profile) return <p className="muted">That profile doesn't exist.</p>

  const q = query.trim().toLowerCase()
  const list = allExercises().filter((e) => {
    const r = ratings.get(e.id)
    if (q && !e.name.toLowerCase().includes(q)) return false
    if (show === 'rated') return r?.stars !== undefined && !r.hidden
    if (show === 'new') return r?.stars === undefined && !r?.hidden
    if (show === 'hidden') return r?.hidden === true
    return true
  })
  const groups = MUSCLES.map((m) => ({ muscle: m, items: list.filter((e) => primaryMuscle(e) === m) })).filter(
    (g) => g.items.length > 0,
  )

  return (
    <>
      <BackLink to={`/profiles/${id}`} label={profile.name} />
      <h1>Exercise ratings</h1>
      <p className="muted">
        Tap one to rate or hide it. Suggestions sort by these, and one with no rating counts as 3 stars. Hidden ones never get suggested,
        but stay searchable.
      </p>
      <input
        className="input search"
        placeholder="Search exercises"
        aria-label="Search exercises"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <Segmented
        label="Show"
        value={show}
        onChange={setShow}
        options={[
          { value: 'all', label: 'All' },
          { value: 'rated', label: 'Rated' },
          { value: 'new', label: 'New' },
          { value: 'hidden', label: 'Hidden' },
        ]}
      />
      {groups.map((g) => (
        <section key={g.muscle} className="card rating-group">
          <h2>{MUSCLE_LABELS[g.muscle]}</h2>
          {g.items.map((e) => (
            <button key={e.id} type="button" className="picker-item" onClick={() => setRating(e.id)}>
              <span className="grow">
                {e.name}
                {e.id.startsWith('custom-') && <span className="badge"> yours</span>}
              </span>
              <RatingText rating={ratings.get(e.id)} />
            </button>
          ))}
        </section>
      ))}
      {groups.length === 0 && <p className="muted">Nothing here.</p>}
      {rating && <RatingSheet profileId={id} exerciseId={rating} onClose={() => setRating(undefined)} />}
    </>
  )
}
