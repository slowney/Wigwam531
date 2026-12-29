import { PRESETS } from '../data/presets.ts'
import type { TemplateRow } from '../db/db.ts'
import type { Program } from '../engine/program.ts'

// The programs to start on or switch to, shared by first-run setup and
// Switch program so the two offer the same things in the same words.

const PRESET_BLURBS: Record<string, string> = {
  'nsuns-4day': 'Bench, squat, OHP and deadlift days, each with its T2.',
  'nsuns-4day-row': 'The same four days, plus a heavy barbell row on Day 1.',
  '531-bbb-4day': '5/3/1: bench, squat, OHP and deadlift days. 5s, 3s and 5/3/1 weeks, then 5 × 10 at 50% of the same lift, which can move to another day.',
  '531-bbs-4day': "5/3/1 with 10 × 5 at the first set's percentage after the main sets. More strength, less volume than BBB.",
}

interface ProgramOption {
  value: string
  title: string
  description?: string
}

const daysText = (p: Program) => `${p.days.length} ${p.days.length === 1 ? 'day' : 'days'}`

export function programOptions(templates: ReadonlyArray<TemplateRow>): ProgramOption[] {
  return [
    ...PRESETS.map((p) => ({ value: `preset:${p.id}`, title: p.name, description: PRESET_BLURBS[p.id] })),
    ...templates.map((t) => ({ value: `template:${t.id}`, title: t.name, description: `My programs · ${daysText(t)}` })),
    { value: 'blank', title: 'Build my own', description: 'Empty days, filled in with lifts in the program editor.' },
  ]
}

/** The program an option copies, for presets and saved programs. */
export function optionProgram(
  value: string,
  templates: ReadonlyArray<TemplateRow>,
): Program | undefined {
  const [kind, id] = value.split(':')
  if (kind === 'preset') return PRESETS.find((p) => p.id === id)
  if (kind === 'template') return templates.find((t) => t.id === id)
  return undefined
}
