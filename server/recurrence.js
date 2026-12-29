import { DateTime } from 'luxon';

/** "Second Sunday" style: the nth given weekday of a month, or null if there is none. */
function nthWeekday(year, month, weekday, nth, zone) {
  const first = DateTime.fromObject({ year, month, day: 1 }, { zone });
  const day = 1 + ((weekday - first.weekday + 7) % 7) + (nth - 1) * 7;
  return day <= first.daysInMonth ? first.set({ day }) : null;
}

/** Every start date of the event from `from` up to `to`, as church-local DateTimes. */
function* starts(event, from, to, zone) {
  const first = DateTime.fromISO(event.starts_at, { zone });
  const last = event.recur_until ? DateTime.fromISO(event.recur_until, { zone }).endOf('day') : to;
  const end = last < to ? last : to;
  if (event.recurrence === 'none') { if (first < to) yield first; return; }

  const step = event.recur_interval || 1;
  const unit = event.recurrence === 'daily' ? 'days' : event.recurrence === 'weekly' ? 'weeks' : 'months';
  // Skip ahead instead of walking through years of past dates.
  let i = Math.max(0, Math.floor(from.diff(first, unit).as(unit) / step) - 1);
  const time = { hour: first.hour, minute: first.minute };
  for (let guard = 0; guard < 2000; guard++, i++) {
    let start;
    if (unit !== 'months') start = first.plus({ [unit]: i * step }); // keeps wall-clock time across DST
    else {
      const month = first.startOf('month').plus({ months: i * step });
      if (month >= end) return;
      if (event.recurrence === 'monthly_date') start = first.day <= month.daysInMonth ? month.set({ day: first.day, ...time }) : null;
      else start = nthWeekday(month.year, month.month, first.weekday, Math.ceil(first.day / 7), zone)?.set(time) ?? null;
      if (!start) continue;
    }
    if (start >= end) return;
    if (start >= first) yield start;
  }
}

/** Expands events into dated occurrences overlapping [from, to), sorted by start. */
export function expand(events, fromISO, toISO, zone) {
  const from = DateTime.fromISO(fromISO, { zone });
  const to = DateTime.fromISO(toISO, { zone });
  const out = [];
  for (const event of events) {
    const first = DateTime.fromISO(event.starts_at, { zone });
    // An event with no end time counts as over after two hours.
    const length = event.ends_at ? DateTime.fromISO(event.ends_at, { zone }).diff(first) : null;
    const exceptions = new Map((event.exceptions || []).map((x) => [x.occurrence_date, x]));
    const add = (start, end, extra) => {
      const over = end ?? (event.all_day ? start.endOf('day') : start.plus({ hours: 2 }));
      if (over <= from || start >= to) return;
      out.push({ start: start.toUTC().toISO(), end: end ? end.toUTC().toISO() : null, over: over.toUTC().toISO(), event, cancelled: event.status === 'cancelled', note: '', ...extra });
    };
    const reach = length ? from.minus(length) : from.minus({ days: 1 });
    for (const start of starts(event, reach, to, zone)) {
      const date = start.toISODate();
      const x = exceptions.get(date);
      if (x && !x.is_cancelled) continue; // moved: added below, wherever it moved to
      add(start, length ? start.plus(length) : null, { date, ...(x ? { cancelled: true, note: x.note } : {}) });
    }
    for (const x of exceptions.values()) {
      if (x.is_cancelled) continue;
      const start = DateTime.fromISO(x.new_starts_at, { zone });
      const end = x.new_ends_at ? DateTime.fromISO(x.new_ends_at, { zone }) : length ? start.plus(length) : null;
      add(start, end, { date: x.occurrence_date, moved: true, note: x.note || `Moved from ${DateTime.fromISO(x.occurrence_date).toFormat('LLLL d')}` });
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}
