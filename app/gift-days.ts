/**
 * Days and times in the reader's own time zone. The network counts seconds;
 * a person picks a day and a time of day, and counts days on a calendar.
 */

const two = (value: number) => String(value).padStart(2, '0');

/**
 * The second at which a clock here shows `time` ("18:30") on `day`
 * ("2026-12-31"). `null` when that never happens: not a day, not a time, or
 * the hour the clocks skip when they go forward.
 */
export function secondOf(day: string, time: string): number | null {
  const date = /^(\d{4})-(\d\d)-(\d\d)$/u.exec(day);
  const clock = /^(\d\d):(\d\d)$/u.exec(time);
  if (date === null || clock === null) return null;
  const moment = new Date(Number(date[1]), Number(date[2]) - 1, Number(date[3]), Number(clock[1]), Number(clock[2]));
  const second = moment.getTime() / 1000;
  return dayOf(second) === day && timeOf(second) === time ? second : null;
}

/** The day here at `second`, as "2026-12-31". */
export function dayOf(second: number): string {
  const moment = new Date(second * 1000);
  return `${moment.getFullYear()}-${two(moment.getMonth() + 1)}-${two(moment.getDate())}`;
}

/** The time of day here at `second`, as "18:30". */
export function timeOf(second: number): string {
  const moment = new Date(second * 1000);
  return `${two(moment.getHours())}:${two(moment.getMinutes())}`;
}

/** How many midnights lie between two moments here: 0 is later today, 1 is tomorrow. A day of 23 or 25 hours counts as one. */
export function daysUntil(now: number, then: number): number {
  const midnight = (second: number) => Date.parse(`${dayOf(second)}T00:00:00Z`);
  return Math.round((midnight(then) - midnight(now)) / 86_400_000);
}

/** The day after the one at `now`. */
export function tomorrow(now: number): string {
  const moment = new Date(now * 1000);
  return dayOf(new Date(moment.getFullYear(), moment.getMonth(), moment.getDate() + 1, 12).getTime() / 1000);
}
