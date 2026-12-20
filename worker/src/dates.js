// Eastern Time (America/New_York) dates as 'YYYY-MM-DD' strings, like backend/utils.py and settings.ET.
// ISO strings compare correctly as text; day arithmetic goes through day numbers (days since 1970-01-01).

const ET_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
});
const DAY_MS = 86400000;

/** ET date of a moment in milliseconds. */
export function etDate(ms) {
  const p = Object.fromEntries(ET_PARTS.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** Day number of an ISO date: differences match Python's date.toordinal(). */
export function dayNum(iso) {
  return Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY_MS;
}

export function isoOf(n) {
  return new Date(n * DAY_MS).toISOString().slice(0, 10);
}

export function addDays(iso, k) {
  return isoOf(dayNum(iso) + k);
}

/** Monday 0 ... Sunday 6, like Python's date.weekday(). */
export function weekday(iso) {
  return (new Date(dayNum(iso) * DAY_MS).getUTCDay() + 6) % 7;
}

/** A real calendar date in ISO form, or null (like date.fromisoformat failing). */
export function parseIso(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text || '')) return null;
  return isoOf(dayNum(text)) === text ? text : null;
}
