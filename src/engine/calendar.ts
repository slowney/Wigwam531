// A month laid out in weeks, in the phone's own time zone.

const pad = (n: number) => String(n).padStart(2, '0')

/** "2026-12-21": the day a moment falls on. */
export function dayKey(at: number): string {
  const d = new Date(at)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** A month as one number, so months can be compared and stepped through. */
export function monthOf(at: number): number {
  const d = new Date(at)
  return d.getFullYear() * 12 + d.getMonth()
}

export const monthStart = (month: number) => new Date(Math.floor(month / 12), month % 12, 1).getTime()

export interface CalendarDay {
  key: string
  day: number
  /** Belongs to the month before or after. */
  outside: boolean
}

/** The month's weeks, Sunday first, filled out with the days either side. */
export function monthGrid(month: number): CalendarDay[][] {
  const [year, m] = [Math.floor(month / 12), month % 12]
  const lead = new Date(year, m, 1).getDay()
  const days = new Date(year, m + 1, 0).getDate()
  const weeks: CalendarDay[][] = []
  for (let i = 0; i < lead + days; i += 7) {
    weeks.push(
      Array.from({ length: 7 }, (_, d) => {
        // Noon, so a clock change can't push a day onto its neighbour.
        const date = new Date(year, m, i + d - lead + 1, 12)
        return { key: dayKey(date.getTime()), day: date.getDate(), outside: date.getMonth() !== m }
      }),
    )
  }
  return weeks
}
