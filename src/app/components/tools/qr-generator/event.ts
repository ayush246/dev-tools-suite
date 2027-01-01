/** A calendar event for a QR code. Phones offer to add it to the calendar. */
export interface QrEvent { title: string; allDay: boolean; day: string; start: string; lastDay: string; end: string; place: string; notes: string }

const esc = (s: string) => s.trim().replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const flat = (s: string) => s.replace(/[-:]/g, '');
function after(day: string): string { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }

/** What is missing or wrong, or '' when it is fine. */
export function problem(e: QrEvent): string {
  if (!e.title.trim() || !e.day) return 'Fill in a title and a day.';
  if (!e.allDay && (!e.start || !e.end)) return 'Fill in when it starts and ends.';
  const last = e.lastDay || e.day;
  return last < e.day || (!e.allDay && last === e.day && e.end < e.start) ? 'The event ends before it starts.' : '';
}
/** Times have no time zone, so a phone shows them as written. */
export function eventText(e: QrEvent): string {
  if (problem(e)) return '';
  const last = e.lastDay || e.day;
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', `SUMMARY:${esc(e.title)}`,
    // The end of an all-day event is the day after it.
    ...(e.allDay ? [`DTSTART;VALUE=DATE:${flat(e.day)}`, `DTEND;VALUE=DATE:${flat(after(last))}`] : [`DTSTART:${flat(e.day)}T${flat(e.start)}00`, `DTEND:${flat(last)}T${flat(e.end)}00`]),
    ...(e.place.trim() ? [`LOCATION:${esc(e.place)}`] : []), ...(e.notes.trim() ? [`DESCRIPTION:${esc(e.notes)}`] : []), 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}
