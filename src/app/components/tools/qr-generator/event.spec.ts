import { QrEvent, eventText, problem } from './event';

const E: QrEvent = { title: 'Open day, shop; tea', allDay: false, day: '2027-02-28', start: '10:00', lastDay: '', end: '16:30', place: '', notes: 'Bring\na friend' };
describe('QR codes for events', () => {
  it('writes an event a phone can read', () => {
    expect(eventText(E).split('\r\n')).toEqual(['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'SUMMARY:Open day\\, shop\\; tea', 'DTSTART:20270228T100000', 'DTEND:20270228T163000', 'DESCRIPTION:Bring\\na friend', 'END:VEVENT', 'END:VCALENDAR']);
  });
  it('ends an all-day event on the next day', () => {
    expect(eventText({ ...E, allDay: true })).toContain('DTSTART;VALUE=DATE:20270228\r\nDTEND;VALUE=DATE:20270301');
    expect(eventText({ ...E, allDay: true, lastDay: '2027-03-02' })).toContain('DTEND;VALUE=DATE:20270303');
  });
  it('notices what is wrong', () => {
    expect(problem({ ...E, title: ' ' })).toContain('title');
    expect(problem({ ...E, end: '09:00' })).toContain('before');
    expect(problem({ ...E, end: '01:00', lastDay: '2027-03-01' })).toBe('');
    expect(eventText({ ...E, day: '' })).toBe('');
  });
});
