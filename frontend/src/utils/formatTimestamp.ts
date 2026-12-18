import { formatDateLook } from '../kit/dateFormats'
export function formatTimestamp(iso: string, now: Date = new Date()): string {
  const then = new Date(iso)
  const deltaMs = now.getTime() - then.getTime()
  if (deltaMs < 60_000) return 'just now'
  const minutes = Math.round(deltaMs / 60_000)
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`
  const hoursFloor = Math.floor(deltaMs / (60 * 60_000))
  if (hoursFloor < 24) {
    const hours = Math.max(1, Math.round(minutes / 60))
    return `${hours} hour${hours === 1 ? '' : 's'} ago`
  }
  const formatted = formatDateLook(then, 'usMonthDayTime')
  return formatted.replace(', ', ' at ')
}
