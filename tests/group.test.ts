import { beforeEach, describe, expect, it } from 'vitest'
import { exportBackup, importBackup } from '../src/db/backup.ts'
import { doWorkout, freshDb, lifts } from './helpers.ts'
import {
  acceptInvitation,
  createGroup,
  declineInvitation,
  endGroup,
  forgetLostGroup,
  invite,
  leaveEveryGroup,
  leaveGroup,
  loadGroupState,
  loadLostGroup,
  removeFromGroup,
  renameGroup,
  type Group,
} from '../src/db/group.ts'
import { loadFollowPreview, followGroup, loadProgramNews, markNewsSeen, newVersion } from '../src/db/following.ts'
import { setGoal } from '../src/db/goals.ts'
import { addCustomExercise } from '../src/db/library.ts'
import { logSet, setFromPlan, swapExercise } from '../src/db/logging.ts'
import { exportPerson } from '../src/db/owner.ts'
import { addBodyweight, detachFollower, loadProgram, loadTms, setTm, updateProfile } from '../src/db/profiles.ts'
import { applyProgram, dropOwnGroup, editProgram, loadTemplates, makeSwapPermanent, overrideSlot, saveAccessoryGroup } from '../src/db/programs.ts'
import { saveScheme } from '../src/db/schemes.ts'
import { planDay } from '../src/db/plans.ts'
import { finishSession, startSession } from '../src/db/sessions.ts'
import { loadWeekOverview } from '../src/db/weeks.ts'
import { PRESETS } from '../src/data/presets.ts'
import { addPinned, renameDay, updateMainSlot } from '../src/engine/programEdit.ts'
import { Garage, type GaragePhone } from './garage.ts'
import { planFor } from './helpers.ts'

const DAY = 86_400_000
let garage: Garage
let ann: GaragePhone
let bo: GaragePhone
let cy: GaragePhone
let id: string

const groupOf = async (p: GaragePhone): Promise<Group> => (await loadGroupState(p.me, p.db)).group!
const names = (g: Group) => g.people.map((p) => p.name)
const programOf = (p: GaragePhone) => loadProgram(p.me, p.db)
const firstLift = async (p: GaragePhone) => (await programOf(p))!.days[0]!.mains[0]!

/** Ann leads, Bo and Cy said yes. */
beforeEach(async () => {
  garage = new Garage()
  ann = await garage.person('Ann')
  bo = await garage.person('Bo', lifts(150, 200, 90, 250))
  cy = await garage.person('Cy', lifts(100, 150, 60, 200))
  id = await createGroup('Garage', ann.db)
  await invite(id, { name: 'Bo', email: ' Bo@Example.com ' }, ann.db)
  await invite(id, { name: 'Cy', email: 'cy@example.com' }, ann.db)
  await garage.meet(1, ann, bo, cy)
  for (const p of [bo, cy]) await acceptInvitation(id, p.db)
  await garage.meet(2, ann, bo, cy)
  garage.refused = 0
})

describe('getting into a group', () => {
  it('shows everyone in it to everyone in it, yourself first', async () => {
    expect(names(await groupOf(ann))).toEqual(['Ann', 'Bo', 'Cy'])
    expect(names(await groupOf(bo))).toEqual(['Bo', 'Ann', 'Cy'])
    expect(await groupOf(bo)).toMatchObject({ name: 'Garage', leads: false, leader: 'Ann', guests: [], follows: false })
    expect((await groupOf(ann)).guests).toEqual([])
  })

  it('says who is asking, and shares nothing until they say yes in the app', async () => {
    const dee = await garage.person('Dee')
    await invite(id, { name: 'Dee', email: 'dee@example.com' }, ann.db)
    await garage.meet(3, ann, dee)
    expect(await loadGroupState(dee.me, dee.db)).toMatchObject({ invitation: { groupId: id, group: 'Garage', from: 'Ann' } })
    expect((await loadGroupState(dee.me, dee.db)).group).toBeUndefined()
    expect(await dee.db.cards.count()).toBe(0)
    expect((await groupOf(ann)).guests).toMatchObject([{ name: 'Dee', email: 'dee@example.com', answer: 'none' }])

    // The email has a link that says yes without opening the app.
    garage.acceptByEmail('dee@example.com')
    await garage.meet(4, ann, dee)
    expect((await loadGroupState(dee.me, dee.db)).invitation).toBeDefined()
    expect((await groupOf(ann)).guests).toMatchObject([{ name: 'Dee', answer: 'yes' }])
    expect(names(await groupOf(ann))).not.toContain('Dee')

    await acceptInvitation(id, dee.db)
    await garage.meet(5, ann, dee)
    expect(names(await groupOf(ann))).toContain('Dee')
    expect((await loadGroupState(dee.me, dee.db)).invitation).toBeUndefined()
  })

  it('takes no for an answer, and can ask again', async () => {
    const dee = await garage.person('Dee')
    const ask = () => invite(id, { name: 'Dee', email: 'dee@example.com' }, ann.db)
    await ask()
    await garage.meet(3, ann, dee)
    await expect(ask()).rejects.toThrow('invited already')
    await declineInvitation(id, dee.db)
    await garage.meet(4, ann, dee)
    expect(await loadGroupState(dee.me, dee.db)).toEqual({ connected: true, email: 'dee@example.com' })
    expect((await groupOf(ann)).guests).toMatchObject([{ name: 'Dee', answer: 'no' }])
    await ask()
    await garage.meet(5, ann, dee)
    expect((await loadGroupState(dee.me, dee.db)).invitation).toBeDefined()
    expect((await groupOf(ann)).guests).toHaveLength(1)
    await expect(invite(id, { name: 'Bo', email: 'bo@example.com' }, ann.db)).rejects.toThrow('in the group already')
  })

  it('no after yes in the email takes them out again', async () => {
    const dee = await garage.person('Dee')
    await invite(id, { name: 'Dee', email: 'dee@example.com' }, ann.db)
    await garage.sync(ann)
    garage.acceptByEmail('dee@example.com')
    await garage.meet(3, ann, dee)
    await declineInvitation(id, dee.db)
    await garage.meet(4, ann, dee)
    expect(await loadGroupState(dee.me, dee.db)).toEqual({ connected: true, email: 'dee@example.com' })
    expect((await groupOf(ann)).guests).toEqual([])
  })

  it('is one group at a time', async () => {
    await expect(createGroup('Mine', bo.db)).rejects.toThrow("You're in Garage already")
    const dee = await garage.person('Dee')
    const other = await createGroup('Other', dee.db)
    await invite(other, { name: 'Bo', email: 'bo@example.com' }, dee.db)
    await garage.meet(3, dee, bo)
    await expect(acceptInvitation(other, bo.db)).rejects.toThrow('Leave that one first')
    expect((await groupOf(bo)).id).toBe(id)
  })

  it('needs an account, signed in', async () => {
    expect(await loadGroupState('x', freshDb())).toEqual({ connected: false })
    await ann.db.table('$logins').update(ann.account, { isLoggedIn: false })
    await expect(renameGroup(id, 'New', ann.db)).resolves.toBeUndefined()
    await expect(invite(id, { name: 'Dee', email: 'dee@example.com' }, ann.db)).rejects.toThrow('Sign in')
  })
})

describe('what the group sees', () => {
  it('is a card with the numbers on it, and nothing private', async () => {
    await doWorkout(bo.db, [{ profileId: bo.me, dayId: 'd1', star: 4 }], DAY)
    await addBodyweight(bo.me, 171.5, bo.db, DAY)
    await setGoal(bo.me, 'squat', 333, bo.db)
    await bo.db.entries.toCollection().modify({ notes: 'Slept badly', rating: 2 })
    // A set that was missed.
    const set = (await bo.db.sets.toCollection().first())!
    await bo.db.sets.add({ ...set, id: 'missed', exerciseId: 'squat', weight: 987, reps: 0, warmup: false, at: 2 * DAY })
    await garage.meet(3 * DAY, bo, ann)

    const card = (await groupOf(ann)).people.find((p) => p.name === 'Bo')!
    expect(card.lifts.map((l) => l.exerciseId)).toContain('bench-press')
    const bench = card.lifts.find((l) => l.exerciseId === 'bench-press')!
    expect(bench.tm).toBe(150)
    expect(bench.best!.reps).toBeGreaterThan(0)
    const sent = JSON.stringify(garage.rows('cards'))
    for (const secret of ['171.5', '333', 'Slept badly', '987', 'entryId', 'rating', 'goals']) expect(sent).not.toContain(secret)
    // Only what's meant to be on it, so a new field on a profile can't slip through.
    const row = garage.rows('cards').find((c) => c['name'] === 'Bo')!
    const allowed = ['id', 'realmId', 'owner', 'at', 'version', 'profileId', 'name', 'color', 'program', 'follows', 'weeks', 'lifts']
    expect(Object.keys(row).filter((k) => !allowed.includes(k))).toEqual([])
    const liftFields = new Set((row['lifts'] as object[]).flatMap((l) => Object.keys(l)))
    expect([...liftFields].filter((k) => !['exerciseId', 'name', 'tm', 'e1rm', 'best'].includes(k))).toEqual([])
  })

  it('waits for the workout to finish, then follows it', async () => {
    const before = garage.rows('cards').find((c) => c['name'] === 'Bo')
    const session = await startSession([{ profileId: bo.me, dayId: 'd1' }], 'home', bo.db, DAY)
    const entry = (await bo.db.entries.where('sessionId').equals(session).first())!
    const plan = await planFor(bo.db, bo.me, entry.id)
    const slot = plan.slots[0]!
    await logSet(setFromPlan(entry, slot, 0, slot.sets[0]!, { weight: 300, reps: 5 }), undefined, bo.db, DAY + 1)
    await setTm(bo.me, 'squat', 210, 'manual', bo.db, DAY + 2)
    await garage.meet(DAY + 3, bo, ann)
    expect(garage.rows('cards').find((c) => c['name'] === 'Bo')).toEqual(before)
    await finishSession(session, bo.db, DAY + 4)
    await garage.meet(DAY + 5, bo, ann)
    const lift = (await groupOf(ann)).people.find((p) => p.name === 'Bo')!.lifts
    expect(lift.find((l) => l.exerciseId === 'squat')!.tm).toBe(210)
    expect(lift.find((l) => l.exerciseId === 'bench-press')!.best).toMatchObject({ weight: 300, reps: 5 })
  })

  it('goes out during a workout too if there is none yet', async () => {
    const dee = await garage.person('Dee')
    await startSession([{ profileId: dee.me, dayId: 'd1' }], 'home', dee.db, 3)
    await invite(id, { name: 'Dee', email: 'dee@example.com' }, ann.db)
    await garage.meet(4, ann, dee)
    await acceptInvitation(id, dee.db)
    await garage.meet(5, ann, dee)
    expect(names(await groupOf(ann))).toContain('Dee')
  })

  it("isn't sent again when nothing on it changed", async () => {
    const at = garage.rows('cards').map((c) => c['at'])
    await addBodyweight(bo.me, 170, bo.db)
    await updateProfile(bo.me, { advanced: true }, bo.db)
    await garage.meet(50, ann, bo, cy)
    expect(garage.rows('cards').map((c) => c['at'])).toEqual(at)
  })

  it("leaves a card alone that a newer version of the app made on another phone of theirs", async () => {
    await bo.db.cards.where('id').equals(`${id}/${bo.account}`).modify({ version: 99, name: 'From the future' })
    await garage.meet(50, bo, ann)
    expect(names(await groupOf(ann))).toContain('From the future')
  })

  it('has the name of a lift that only they have', async () => {
    const lift = await addCustomExercise(
      { name: 'Zercher squat', load: 'barbell', extraEquipment: [], pattern: 'squat', primary: ['quads'], secondary: [], sets: 3, reps: [3, 5], seconds: false, tags: [], lowerBack: false },
      bo.db,
    )
    await setTm(bo.me, lift.id, 145, 'start', bo.db)
    await garage.meet(3, bo, ann)
    const card = (await groupOf(ann)).people.find((p) => p.name === 'Bo')!
    expect(card.lifts.find((l) => l.exerciseId === lift.id)).toEqual({ exerciseId: lift.id, name: 'Zercher squat', tm: 145 })
  })
})

describe('leaving', () => {
  it('takes their card along, and leaves their training and program with them', async () => {
    await followGroup(bo.me, id, false, bo.db, 3)
    await garage.meet(4, ann, bo, cy)
    const [program, tms] = [await programOf(bo), await loadTms(bo.me, bo.db)]
    await leaveGroup(id, bo.db)
    await garage.meet(5, ann, bo, cy)
    expect(names(await groupOf(ann))).toEqual(['Ann', 'Cy'])
    expect(await loadGroupState(bo.me, bo.db)).toEqual({ connected: true, email: 'bo@example.com' })
    expect(await bo.db.cards.count()).toBe(0)
    expect(await programOf(bo)).toEqual(program)
    expect((await bo.db.programs.get(bo.me))!.followsGroup).toBeUndefined()
    expect(await loadTms(bo.me, bo.db)).toEqual(tms)
    expect(await loadLostGroup(bo.db)).toBe(false)
    // Being asked again means being told again what's shared.
    await invite(id, { name: 'Bo', email: 'bo@example.com' }, ann.db)
    garage.acceptByEmail('bo@example.com')
    await garage.meet(6, ann, bo)
    expect((await loadGroupState(bo.me, bo.db)).group).toBeUndefined()
    expect(garage.refused).toBe(0)
  })

  it('being taken out does the same, and says so to a follower', async () => {
    await followGroup(bo.me, id, false, bo.db, 3)
    await garage.meet(4, ann, bo, cy)
    const program = await programOf(bo)
    const { account } = (await groupOf(ann)).people.find((p) => p.name === 'Bo')!
    await removeFromGroup(id, { account }, ann.db)
    await garage.meet(5, ann, bo, cy)
    expect(names(await groupOf(ann))).toEqual(['Ann', 'Cy'])
    expect(await programOf(bo)).toEqual(program)
    await editProgram(bo.me, (p) => renameDay(p, p.days[0]!.id, 'Mine'), bo.db)
    expect(await loadLostGroup(bo.db)).toBe(true)
    await forgetLostGroup(bo.db)
    expect(await loadLostGroup(bo.db)).toBe(false)
  })

  it('stops saying so once they are in a group again', async () => {
    await followGroup(bo.me, id, false, bo.db, 3)
    const { account } = (await groupOf(ann)).people.find((p) => p.name === 'Bo')!
    await removeFromGroup(id, { account }, ann.db)
    await garage.meet(4, ann, bo)
    expect(await loadLostGroup(bo.db)).toBe(true)
    await invite(id, { name: 'Bo', email: 'bo@example.com' }, ann.db)
    await garage.meet(5, ann, bo)
    await acceptInvitation(id, bo.db)
    expect(await loadLostGroup(bo.db)).toBe(false)
  })

  it("doesn't cost someone a set logged while they were being taken out", async () => {
    const { account } = (await groupOf(ann)).people.find((p) => p.name === 'Bo')!
    await removeFromGroup(id, { account }, ann.db)
    await garage.sync(ann)
    // Bo's phone hasn't heard yet.
    await doWorkout(bo.db, [{ profileId: bo.me, dayId: 'd1', star: 3 }], DAY)
    const sets = await bo.db.sets.count()
    await bo.settle(DAY + 1)
    await garage.meet(DAY + 2, bo, ann)
    expect(garage.refused).toBeGreaterThan(0)
    expect(await bo.db.sets.count()).toBe(sets)
    expect(names(await groupOf(ann))).toEqual(['Ann', 'Cy'])
  })

  it('an invitation can be taken back', async () => {
    const dee = await garage.person('Dee')
    await invite(id, { name: 'Dee', email: 'dee@example.com' }, ann.db)
    await garage.meet(3, ann, dee)
    await removeFromGroup(id, { id: (await groupOf(ann)).guests[0]!.id }, ann.db)
    await garage.meet(4, ann, dee)
    expect((await loadGroupState(dee.me, dee.db)).invitation).toBeUndefined()
    expect((await groupOf(ann)).guests).toEqual([])
  })

  it('ending it leaves nothing behind but what everyone had', async () => {
    await followGroup(bo.me, id, false, bo.db, 3)
    await garage.meet(4, ann, bo, cy)
    const programs = [await programOf(ann), await programOf(bo), await programOf(cy)]
    await endGroup(id, ann.db)
    await garage.meet(5, ann, bo, cy)
    for (const table of ['realms', 'members', 'cards', 'sharedPrograms']) expect(garage.rows(table)).toEqual([])
    expect([await programOf(ann), await programOf(bo), await programOf(cy)]).toEqual(programs)
    expect(await loadLostGroup(bo.db)).toBe(true)
    expect(await loadLostGroup(cy.db)).toBe(false)
  })

  it('emptying an account takes it out of its groups first', async () => {
    await leaveEveryGroup(bo.db)
    await garage.meet(3, ann, bo, cy)
    expect(names(await groupOf(ann))).toEqual(['Ann', 'Cy'])
    await leaveEveryGroup(ann.db)
    await garage.meet(4, ann, cy)
    expect(garage.rows('realms')).toEqual([])
  })
})

describe("following the group's program", () => {
  /** Bo's phone starts on the same preset, as when one phone logged everyone. */
  const follow = async (keepOwn = false) => {
    await followGroup(bo.me, id, keepOwn, bo.db, 3)
    await garage.meet(4, ann, bo, cy)
  }
  const annChanges = async (change: Parameters<typeof editProgram>[1], at: number) => {
    await editProgram(ann.me, change, ann.db, at)
    await garage.meet(at, ann, bo, cy)
  }

  it('gets a change straight away, says what it was, and only once', async () => {
    await follow()
    expect((await groupOf(ann)).people.find((p) => p.name === 'Bo')).toMatchObject({ follows: true })
    expect(await loadProgramNews(bo.me, bo.db)).toBeNull()
    const lift = await firstLift(ann)
    await annChanges((p) => updateMainSlot(p, lift.id, { exerciseId: 'close-grip-bench-press' }), 10)
    expect((await firstLift(bo)).exerciseId).toBe('close-grip-bench-press')
    const day = (await programOf(bo))!.days[0]!
    const swapped = { kind: 'liftSwapped', day: day.name, exerciseId: 'close-grip-bench-press', from: lift.exerciseId }
    expect((await loadProgramNews(bo.me, bo.db))!.changes).toEqual([swapped])
    // A second one before they've looked adds to it, and one that's put back drops out.
    await annChanges((p) => addPinned(p, day.id, 'face-pull', () => 'pin'), 11)
    expect((await loadProgramNews(bo.me, bo.db))!.changes).toEqual([swapped, { kind: 'pinned', day: day.name, exerciseId: 'face-pull' }])
    await annChanges((p) => updateMainSlot(p, lift.id, { exerciseId: lift.exerciseId }), 12)
    expect((await loadProgramNews(bo.me, bo.db))!.changes).toHaveLength(1)
    await markNewsSeen(bo.me, bo.db)
    expect(await loadProgramNews(bo.me, bo.db)).toBeNull()
    // Cy is in the group but runs their own.
    expect((await programOf(cy))!.days[0]!.accessories.some((a) => a.kind === 'pinned' && a.exerciseId === 'face-pull')).toBe(false)
  })

  it('never changes a workout that is under way', async () => {
    await follow()
    const session = await startSession([{ profileId: bo.me, dayId: 'd1' }], 'home', bo.db, DAY)
    const entry = (await bo.db.entries.where('sessionId').equals(session).first())!
    const before = await planFor(bo.db, bo.me, entry.id)
    const lift = await firstLift(ann)
    await annChanges((p) => updateMainSlot(p, lift.id, { exerciseId: 'close-grip-bench-press' }), DAY + 1)
    expect(await planFor(bo.db, bo.me, entry.id)).toEqual(before)
    expect(await newVersion(bo.me, bo.db)).toBe('afterWorkout')
    expect(await loadProgramNews(bo.me, bo.db)).toBeNull()
    const slot = before.slots[0]!
    await logSet(setFromPlan(entry, slot, 0, slot.sets[0]!, { weight: 100, reps: 5 }), undefined, bo.db, DAY + 2)
    await finishSession(session, bo.db, DAY + 3)
    await garage.meet(DAY + 4, bo)
    expect((await firstLift(bo)).exerciseId).toBe('close-grip-bench-press')
    expect((await loadProgramNews(bo.me, bo.db))!.changes).toHaveLength(1)
    // What was logged stays what it was.
    expect((await bo.db.sets.toCollection().first())!.exerciseId).toBe(lift.exerciseId)
  })

  it('keeps their own version of a lift through changes to the rest', async () => {
    await follow()
    const [day1, day2] = (await programOf(ann))!.days
    await overrideSlot(bo.me, day1!.mains[0]!.id, { exerciseId: 'close-grip-bench-press', tmExerciseId: 'bench-press' }, bo.db, 5)
    await expect(editProgram(bo.me, (p) => p, bo.db)).rejects.toThrow("your group's program")
    await annChanges((p) => updateMainSlot(p, day2!.mains[0]!.id, { warmups: !day2!.mains[0]!.warmups }), 10)
    await annChanges((p) => updateMainSlot(p, day1!.mains[0]!.id, { exerciseId: 'incline-bench-press' }), 11)
    expect((await firstLift(bo)).exerciseId).toBe('close-grip-bench-press')
    expect(await loadProgramNews(bo.me, bo.db)).toBeNull()
    // Back to the group's, and it's the latest.
    await overrideSlot(bo.me, day1!.mains[0]!.id, undefined, bo.db, 12)
    expect((await firstLift(bo)).exerciseId).toBe('incline-bench-press')
    expect((await firstLift(ann)).exerciseId).toBe('incline-bench-press')
  })

  it("carries over what's theirs when they start, if they want it, and saves what they had", async () => {
    const lift = await firstLift(bo)
    await editProgram(bo.me, (p) => updateMainSlot(p, lift.id, { exerciseId: 'close-grip-bench-press', tmExerciseId: 'bench-press' }), bo.db)
    const preview = (await loadFollowPreview(bo.me, id, bo.db))!
    expect(preview).toMatchObject({ saves: true, missing: [], canRun: true })
    expect(Object.keys(preview.own.slots)).toEqual([lift.id])
    await follow(true)
    expect((await firstLift(bo)).exerciseId).toBe('close-grip-bench-press')
    expect(await loadTemplates(bo.db)).toHaveLength(1)
    await detachFollower(bo.me, bo.db)
    await follow(false)
    expect((await firstLift(bo)).exerciseId).toBe(lift.exerciseId)
    // The very same program isn't worth saving again.
    await detachFollower(bo.me, bo.db)
    const saved = (await loadTemplates(bo.db)).length
    expect((await loadFollowPreview(bo.me, id, bo.db))!.saves).toBe(false)
    await follow(false)
    expect(await loadTemplates(bo.db)).toHaveLength(saved)
  })

  it("takes the whole program when theirs is another one, even where the days go by the same ids", async () => {
    // Both straight from a preset: nSuns benches on d1, where 5/3/1 has OHP.
    const dee = await garage.person('Dee', lifts(200, 250, 120, 300), '531-bbb-4day')
    await invite(id, { name: 'Dee', email: 'dee@example.com' }, ann.db)
    await garage.meet(3, ann, dee)
    await acceptInvitation(id, dee.db)
    await garage.meet(4, ann, dee)
    await doWorkout(dee.db, [{ profileId: dee.me, dayId: 'd3', top: 6 }], DAY)
    await planDay(dee.me, 'd4', dee.db, 2 * DAY)

    expect((await loadFollowPreview(dee.me, id, dee.db))!.own).toEqual({ slots: {} })
    await followGroup(dee.me, id, true, dee.db, 3 * DAY)
    expect(await programOf(dee)).toEqual(await programOf(ann))
    const { week, pending } = await loadWeekOverview(dee.me, dee.db)
    expect(pending.map((d) => d.id)).toEqual(['d1', 'd2', 'd3', 'd4'])
    expect(week!.days).toEqual({})
    // The plan's gone, and the bench day they did is still in their history.
    expect((await dee.db.entries.toArray()).map((e) => [e.status, e.label])).toEqual([['done', 'Day 1: Bench']])
  })

  it('keeps the days they have done when theirs is a copy of it', async () => {
    await doWorkout(bo.db, [{ profileId: bo.me, dayId: 'd1', star: 3, startWeight: 95 }], DAY)
    await follow(true)
    expect((await loadWeekOverview(bo.me, bo.db)).pending.map((d) => d.id)).toEqual(['d2', 'd3', 'd4'])
  })

  it('brings the exercises and schemes the program needs', async () => {
    const lift = await addCustomExercise(
      { name: 'Zercher squat', load: 'barbell', extraEquipment: [], pattern: 'squat', primary: ['quads'], secondary: [], sets: 3, reps: [3, 5], seconds: false, tags: [], lowerBack: false },
      ann.db,
    )
    const scheme = await saveScheme({ name: 'Triples', kind: 'range', sets: 4, reps: [3, 5] }, ann.db, 5)
    await saveScheme({ name: 'Not used', kind: 'range', sets: 1, reps: [1, 1] }, ann.db, 5)
    await follow()
    const slot = await firstLift(ann)
    await annChanges((p) => updateMainSlot(p, slot.id, { exerciseId: lift.id, schemeId: scheme }), 10)
    expect((await bo.db.exercises.toArray()).map((e) => [e.id, e.name, (e as { owner?: string }).owner])).toEqual([[`#${lift.id}`, 'Zercher squat', bo.account]])
    expect((await bo.db.schemes.toArray()).map((s) => s.name)).toEqual(['Triples'])
    expect(JSON.stringify(garage.rows('sharedPrograms')[0]!['exercises'])).not.toContain(ann.account)
    // Fewer sets is a change to the scheme, not to the program that names it.
    await saveScheme({ id: scheme, name: 'Triples', kind: 'range', sets: 2, reps: [3, 5] }, ann.db, 11)
    await garage.meet(12, ann, bo)
    expect((await bo.db.schemes.toArray())[0]).toMatchObject({ sets: 2 })
  })

  it("holds back a program this version of the app can't run", async () => {
    await follow()
    const before = await programOf(bo)
    await annChanges((p) => updateMainSlot(p, p.days[0]!.mains[0]!.id, { schemeId: 'from-the-future' }), 10)
    expect(await programOf(bo)).toEqual(before)
    expect(await newVersion(bo.me, bo.db)).toBe('needsUpdate')
  })

  it('goes along when the leader switches programs, and says which TMs it needs', async () => {
    await follow()
    await overrideSlot(bo.me, (await firstLift(bo)).id, { schemeId: 'nsuns-t2-ohp' }, bo.db, 5)
    await bo.db.trainingMaxes.where('[profileId+exerciseId]').equals([bo.me, 'squat']).delete()
    await applyProgram(ann.me, PRESETS.find((p) => p.id === '531-bbb-4day')!, undefined, ann.db, 10)
    await garage.meet(11, ann, bo, cy)
    expect(await programOf(bo)).toEqual(await programOf(ann))
    expect(await loadProgramNews(bo.me, bo.db)).toEqual({ changes: [{ kind: 'program', name: (await programOf(ann))!.name }], missing: ['squat'] })
    expect((await bo.db.programs.get(bo.me))!.overrides).toEqual({ slots: {} })
  })

  it('makes a swap last, and keeps accessory groups, for the follower alone', async () => {
    await follow()
    const session = await startSession([{ profileId: bo.me, dayId: 'd1' }], 'home', bo.db, DAY)
    const entry = (await bo.db.entries.where('sessionId').equals(session).first())!
    const slot = await firstLift(bo)
    await swapExercise(entry.id, slot.id, 'incline-bench-press', bo.db)
    await makeSwapPermanent(entry.id, slot.id, bo.db, DAY)
    const groupId = await saveAccessoryGroup(bo.me, 'd1', { name: 'Arms', items: [{ exerciseId: 'face-pull', sets: 3, reps: [10, 12] }] }, bo.db, DAY)
    await finishSession(session, bo.db, DAY + 1)
    expect((await firstLift(bo)).exerciseId).toBe('incline-bench-press')
    await annChanges((p) => renameDay(p, 'd1', 'Bench day'), 2 * DAY)
    const day = (await programOf(bo))!.days[0]!
    expect(day).toMatchObject({ name: 'Bench day', groups: [{ id: groupId, name: 'Arms' }] })
    expect((await programOf(ann))!.days[0]!.groups ?? []).toEqual([])
    expect((await firstLift(ann)).exerciseId).toBe(slot.exerciseId)
    // Only what the swap changed is Bo's own: what Ann does with the rest of it still gets through.
    expect((await firstLift(bo)).tier).toBe('T1')
    await annChanges((p) => updateMainSlot(p, slot.id, { tier: 'T2' }), 3 * DAY)
    expect(await firstLift(bo)).toMatchObject({ exerciseId: 'incline-bench-press', tier: 'T2' })
    await dropOwnGroup(bo.me, groupId, bo.db)
    expect((await programOf(bo))!.days[0]!.groups ?? []).toEqual([])
    expect((await firstLift(bo)).exerciseId).toBe('incline-bench-press')
  })

  it('stopping keeps what they were running, and later changes stay away', async () => {
    await follow()
    await overrideSlot(bo.me, (await firstLift(bo)).id, { exerciseId: 'incline-bench-press', tmExerciseId: 'bench-press' }, bo.db, 5)
    const running = await programOf(bo)
    await detachFollower(bo.me, bo.db)
    await annChanges((p) => renameDay(p, 'd1', 'Bench day'), 10)
    expect(await programOf(bo)).toEqual(running)
    expect(await groupOf(bo)).toMatchObject({ follows: false })
    expect(await loadLostGroup(bo.db)).toBe(false)
  })

  it('comes back with a backup while they are in the group, and as a copy anywhere else', async () => {
    await follow()
    await overrideSlot(bo.me, (await firstLift(bo)).id, { exerciseId: 'incline-bench-press', tmExerciseId: 'bench-press' }, bo.db, 5)
    const running = await programOf(bo)
    const [file, theirs] = [await exportBackup(bo.db), await exportPerson(bo.me, bo.db)]
    const [cards, shared] = [await bo.db.cards.toArray(), await bo.db.sharedPrograms.toArray()]
    expect(Object.keys(file.tables)).not.toContain('cards')
    expect(JSON.stringify(theirs.tables['programs'])).not.toContain('followsGroup')

    await importBackup(file, bo.db)
    await garage.meet(20, bo, ann)
    expect((await bo.db.programs.get(bo.me))!.followsGroup).toBe(id)
    expect(await programOf(bo)).toEqual(running)
    expect(await bo.db.cards.toArray()).toEqual(cards)
    expect(await bo.db.sharedPrograms.toArray()).toEqual(shared)

    const plain = freshDb()
    await importBackup(file, plain)
    expect(await loadProgram(bo.me, plain)).toEqual(running)
    expect((await plain.programs.get(bo.me))!.followsGroup).toBeUndefined()

    await leaveGroup(id, bo.db)
    await garage.meet(21, bo, ann)
    await importBackup(file, bo.db)
    expect(await programOf(bo)).toEqual(running)
    expect((await bo.db.programs.get(bo.me))!.followsGroup).toBeUndefined()
  })
})
