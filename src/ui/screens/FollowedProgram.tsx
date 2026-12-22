import { useState } from 'react'
import { exerciseName, findExercise } from '../../data/exercises.ts'
import type { ProfileRow } from '../../db/db.ts'
import type { Followed, NewVersion } from '../../db/following.ts'
import { detachFollower } from '../../db/profiles.ts'
import { dropOwnGroup, overrideSlot } from '../../db/programs.ts'
import { DAY_FOCUS_LABELS, dayFocus, type Program } from '../../engine/program.ts'
import { overrideDiff } from '../../engine/programEdit.ts'
import { BackLink, ConfirmButton } from '../components/forms.tsx'
import { SaveTemplateSheet, SlotMeta, useNotice, type Tms } from '../components/programParts.tsx'
import { SlotSheet } from '../components/SlotSheet.tsx'
import { SwitchProgramSheet } from '../components/SwitchProgramSheet.tsx'
import { accessoryText } from '../format.ts'

/** Why the leader's latest changes aren't in yet, if they aren't. */
export const VERSION_TEXT: Record<Exclude<NewVersion, 'none' | 'ready'>, string> = {
  afterWorkout: 'There are changes to it. They come in once your workout is finished.',
  needsUpdate: 'The latest version of it needs a newer version of the app. Close and reopen the app to update.',
}

/** The program screen for someone following their group's: change single lifts for yourself, or stop following. */
export function FollowedProgram(props: {
  profile: ProfileRow
  /** As it comes out for them. */
  program: Program
  followed: Followed
  leader: string
  tms: Tms
  hidden: ReadonlySet<string>
}) {
  const { profile, program, followed, leader, tms } = props
  const [sheet, setSheet] = useState<{ slotId: string } | 'switch' | 'save'>()
  const [notice, setNotice] = useNotice()
  const close = () => setSheet(undefined)
  const failed = (e: unknown) => setNotice({ text: (e as Error).message, error: true })
  const slots = (p: Program) => p.days.flatMap((d) => d.mains)

  return (
    <>
      <BackLink to="/profile" label="Profile" />
      <h1>Program</h1>

      <section className="card">
        <p className="no-margin">
          <strong>{followed.base.name}</strong>, from {leader}
        </p>
        <p className="muted small">
          {leader}'s changes reach you by themselves, but never in the middle of a workout. Tap a lift to change it just for you.
        </p>
        {(followed.version === 'afterWorkout' || followed.version === 'needsUpdate') && (
          <p className="small warn-text">{VERSION_TEXT[followed.version]}</p>
        )}
      </section>

      {program.days.map((day) => {
        const own = followed.overrides.groups?.[day.id] ?? []
        const shared = (day.groups ?? []).filter((g) => !own.some((o) => o.id === g.id))
        return (
          <section key={day.id} className="card day-edit">
            <h2>{day.name}</h2>
            {day.mains.length === 0 && <p className="muted small no-margin">No main lifts.</p>}
            <ul className="list">
              {day.mains.map((slot) => (
                <li key={slot.id} className="edit-row">
                  <button type="button" className="edit-main grow" onClick={() => setSheet({ slotId: slot.id })}>
                    <strong>
                      {exerciseName(slot.exerciseId)}
                      {followed.overrides.slots[slot.id] && <span className="badge badge-star">Yours</span>}
                    </strong>
                    <SlotMeta slot={slot} tms={tms} />
                  </button>
                  <span className="chev" aria-hidden="true">
                    ›
                  </span>
                </li>
              ))}
            </ul>
            <p className="muted small no-margin accessories-line">
              Accessories: {accessoryText(day, findExercise)} · {DAY_FOCUS_LABELS[dayFocus(day, findExercise)]} focus
            </p>
            {shared.length > 0 && <p className="muted small no-margin">Groups: {shared.map((g) => g.name).join(' · ')}</p>}
            {own.length > 0 && (
              <ul className="list">
                {own.map((g) => (
                  <li key={g.id} className="row">
                    <span className="grow stack">
                      <span>
                        {g.name} <span className="badge badge-star">Yours</span>
                      </span>
                      <span className="muted small">{g.items.map((i) => exerciseName(i.exerciseId)).join(' · ')}</span>
                    </span>
                    <ConfirmButton small label="Remove" confirmLabel="Remove?" onConfirm={() => void dropOwnGroup(profile.id, g.id).catch(failed)} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        )
      })}

      <section className="card">
        <h2>Whole program</h2>
        <div className="actions no-top">
          <button type="button" className="btn btn-quiet grow" onClick={() => setSheet('switch')}>
            Switch program…
          </button>
          <button type="button" className="btn btn-quiet grow" onClick={() => setSheet('save')}>
            Save to My programs
          </button>
        </div>
        <div className="sheet-foot">
          <ConfirmButton
            label="Go my own way"
            confirmLabel="Tap again to stop following"
            onConfirm={() => void detachFollower(profile.id).catch(failed)}
          />
          <p className="muted small">
            Keeps the program as it is now, to change as you like. {leader}'s later changes won't reach it. You stay in the group, and
            can follow again any time.
          </p>
        </div>
      </section>

      {typeof sheet === 'object' &&
        (() => {
          const slot = slots(program).find((m) => m.id === sheet.slotId)
          const theirs = slots(followed.base).find((m) => m.id === sheet.slotId)
          if (!slot || !theirs) return null
          return (
            <SlotSheet
              title={exerciseName(slot.exerciseId)}
              note={`Just for you. ${leader}'s program stays as it is.`}
              initial={slot}
              tms={tms}
              hidden={props.hidden}
              saveLabel="Save for me"
              onClose={close}
              onSave={(fields) => overrideSlot(profile.id, slot.id, overrideDiff(theirs, fields)).then(close)}
              reset={
                followed.overrides.slots[slot.id] && {
                  label: `Use ${leader}'s again`,
                  onReset: () => overrideSlot(profile.id, slot.id, undefined).then(close),
                }
              }
            />
          )
        })()}

      {sheet === 'switch' && (
        <SwitchProgramSheet profileId={profile.id} profileName={profile.name} note={`You stop following ${leader}'s program.`} onClose={close} />
      )}

      {sheet === 'save' && (
        <SaveTemplateSheet
          program={program}
          onClose={close}
          onSaved={(name) => {
            close()
            setNotice({ text: `Saved to My programs as ${name}.` })
          }}
        />
      )}

      {notice}
    </>
  )
}
