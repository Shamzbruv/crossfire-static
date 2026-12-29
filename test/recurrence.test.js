import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DateTime } from 'luxon';
import { expand } from '../server/recurrence.js';

const zone = 'America/New_York';
const at = (s) => DateTime.fromISO(s, { zone }).toUTC().toISO();
const make = (o) => ({ id: 'e', title: 'T', status: 'published', recurrence: 'none', recur_interval: 1, recur_until: null, all_day: false, exceptions: [], ends_at: null, ...o, starts_at: at(o.starts_at), ...(o.ends_at ? { ends_at: at(o.ends_at) } : {}) });
const local = (list) => list.map((o) => DateTime.fromISO(o.start, { zone }).toFormat('yyyy-MM-dd HH:mm'));

test('weekly events keep their local time when the clocks change', () => {
  assert.deepEqual(local(expand([make({ starts_at: '2027-01-03T10:45', recurrence: 'weekly' })], '2027-03-01', '2027-03-29', zone)), ['2027-03-07 10:45', '2027-03-14 10:45', '2027-03-21 10:45', '2027-03-28 10:45']);
});
test('second Sunday of the month', () => {
  assert.deepEqual(local(expand([make({ starts_at: '2027-01-10T18:00', recurrence: 'monthly_weekday' })], '2027-01-01', '2027-04-30', zone)), ['2027-01-10 18:00', '2027-02-14 18:00', '2027-03-14 18:00', '2027-04-11 18:00']);
});
test('the 31st is skipped in short months', () => {
  assert.deepEqual(local(expand([make({ starts_at: '2027-01-31T09:00', recurrence: 'monthly_date' })], '2027-01-01', '2027-06-01', zone)), ['2027-01-31 09:00', '2027-03-31 09:00', '2027-05-31 09:00']);
});
test('every other week, long after it began, stays on the right weeks', () => {
  const r = local(expand([make({ starts_at: '2020-01-07T19:30', recurrence: 'weekly', recur_interval: 2 })], '2027-01-01', '2027-02-01', zone));
  const weeks = r.map((d) => DateTime.fromISO(d.replace(' ', 'T')).diff(DateTime.fromISO('2020-01-07T19:30'), 'weeks').weeks);
  assert.equal(r.length, 2); assert.ok(weeks.every((w) => Math.round(w) % 2 === 0));
});
test('the last repeat date is included', () => {
  assert.equal(expand([make({ starts_at: '2027-01-05T19:00', recurrence: 'weekly', recur_until: '2027-01-19' })], '2027-01-01', '2027-03-01', zone).length, 3);
});
test('cancelled and moved dates', () => {
  const e = make({ starts_at: '2027-01-05T19:00', ends_at: '2027-01-05T20:00', recurrence: 'weekly', exceptions: [
    { occurrence_date: '2027-01-12', is_cancelled: true, note: 'Snow' }, { occurrence_date: '2027-01-19', is_cancelled: false, new_starts_at: at('2027-02-03T18:00'), note: '' }] });
  const jan = expand([e], '2027-01-01', '2027-01-31', zone);
  assert.deepEqual(local(jan), ['2027-01-05 19:00', '2027-01-12 19:00', '2027-01-26 19:00']);
  assert.equal(jan[1].cancelled, true); assert.equal(jan[1].note, 'Snow');
  const feb = expand([e], '2027-02-03', '2027-02-04', zone);
  assert.deepEqual(local(feb), ['2027-02-03 18:00']); assert.equal(feb[0].note, 'Moved from January 19');
});
test('events leave the upcoming list once they are over', () => {
  const e = make({ starts_at: '2027-01-05T19:00', ends_at: '2027-01-05T20:00' });
  assert.equal(expand([e], at('2027-01-05T19:30'), '2027-02-01', zone).length, 1);
  assert.equal(expand([e], at('2027-01-05T20:01'), '2027-02-01', zone).length, 0);
});
