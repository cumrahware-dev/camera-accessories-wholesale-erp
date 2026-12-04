/**
 * Business-day boundaries for reports. A date the user picks ("31/10/2026") means that calendar day in the company's
 * time zone (UAE), not in UTC: a movement at 01:30 Dubai time on 1 November belongs to November even though it is
 * still 31 October in UTC. Every inventory report uses these helpers so their day boundaries cannot disagree.
 * Override with REPORT_TIMEZONE (an IANA zone name).
 */
export const REPORT_TIMEZONE = (typeof process !== 'undefined' && process.env?.REPORT_TIMEZONE) || 'Asia/Dubai';

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
export const isYmd = (v: unknown): v is string => typeof v === 'string' && YMD.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** Milliseconds the zone is ahead of UTC at a given instant. */
function offsetMs(at: number, tz: string): number {
  const p: Record<string, string> = {};
  for (const x of new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(at))) p[x.type] = x.value;
  const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return local - (at - (at % 1000));
}

/** The instant the given calendar day starts in the zone. */
export function dayStart(ymd: string, tz = REPORT_TIMEZONE): Date {
  const [, y, m, d] = YMD.exec(ymd)!;
  const wall = Date.UTC(+y, +m - 1, +d);
  let t = wall - offsetMs(wall, tz);
  t = wall - offsetMs(t, tz); // second pass settles DST transitions
  return new Date(t);
}

/** The instant the given day ENDS (= the next day starts), exclusive. */
export function dayEndExclusive(ymd: string, tz = REPORT_TIMEZONE): Date {
  const [, y, m, d] = YMD.exec(ymd)!;
  const next = new Date(Date.UTC(+y, +m - 1, +d + 1)).toISOString().slice(0, 10);
  return dayStart(next, tz);
}

/** "dd/mm/yyyy" for a YYYY-MM-DD string (no time zone shift). */
export const ymdToDmy = (ymd: string) => ymd.split('-').reverse().join('/');

/** Instant formatted as a date+time in the report zone. */
export const fmtInstant = (d: Date | string, tz = REPORT_TIMEZONE) =>
  new Date(d).toLocaleString('en-GB', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(',', '');

/** Today's date (YYYY-MM-DD) in the report zone. */
export const todayYmd = (tz = REPORT_TIMEZONE) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
