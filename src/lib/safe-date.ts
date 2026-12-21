/**
 * Format a session timestamp without throwing on null/undefined/Invalid Date.
 * `new Date(undefined).toISOString()` raises RangeError and was crashing /dashboard.
 */
export function formatSessionDate(
  ts: number | string | null | undefined,
  locales?: Intl.LocalesArgument,
  options?: Intl.DateTimeFormatOptions,
): string {
  if (ts == null || ts === '') return '—'
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString(
    locales,
    options ?? { day: 'numeric', month: 'short', year: 'numeric' },
  )
}

/** ISO string for <time dateTime>, or undefined when the value is not a valid date. */
export function sessionDateTimeAttr(
  ts: number | string | null | undefined,
): string | undefined {
  if (ts == null || ts === '') return undefined
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return undefined
  return d.toISOString()
}

/** Relative label for recent-session lists; falls back to "—" for bad timestamps. */
export function relativeSessionTime(ts: number | string | null | undefined): string {
  if (ts == null || ts === '') return '—'
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return '—'
  const diff = Date.now() - d.getTime()
  const minutes = Math.floor(diff / 60000)
  const hours = Math.floor(diff / 3600000)
  const days = Math.floor(diff / 86400000)
  if (days >= 1) return `${days}d ago`
  if (hours >= 1) return `${hours}h ago`
  if (minutes >= 1) return `${minutes}m ago`
  return 'just now'
}
