import type { Dayjs } from 'dayjs';

/** Minutes after midnight in New York when trading ends on one day. */
interface TradingHours {
  close: number;
  afterHoursEnd: number;
}

const FULL_DAY: TradingHours = { close: 16 * 60, afterHoursEnd: 20 * 60 };
const EARLY_CLOSE: TradingHours = { close: 13 * 60, afterHoursEnd: 17 * 60 };

const SUNDAY = 0;
const MONDAY = 1;
const THURSDAY = 4;
const SATURDAY = 6;

/** True on the `nth` given weekday of the month, e.g. the third Monday. */
const isNth = (day: Dayjs, weekday: number, nth: number) =>
  day.day() === weekday && Math.ceil(day.date() / 7) === nth;

const isDate = (day: Dayjs, month: number, date: number) => day.month() + 1 === month && day.date() === date;

/** A fixed-date holiday moves to Friday when it falls on a Saturday, and to Monday from a Sunday. */
function isObserved(day: Dayjs, month: number, date: number): boolean {
  if (isDate(day, month, date)) return true;
  if (day.day() === MONDAY) return isDate(day.subtract(1, 'day'), month, date);
  return day.day() === THURSDAY + 1 && isDate(day.add(1, 'day'), month, date);
}

/** Easter Sunday as [month, date], by the anonymous Gregorian algorithm. */
function easter(year: number): [number, number] {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return [Math.floor(n / 31), (n % 31) + 1];
}

function isHoliday(day: Dayjs): boolean {
  const month = day.month() + 1;
  return (
    // ** New Year's Day is the exception: from a Saturday it isn't moved to the Friday before.
    isDate(day, 1, 1) ||
    (isDate(day, 1, 2) && day.day() === MONDAY) ||
    (month === 1 && isNth(day, MONDAY, 3)) ||
    (month === 2 && isNth(day, MONDAY, 3)) ||
    isDate(day.add(2, 'day'), ...easter(day.year())) ||
    (month === 5 && day.day() === MONDAY && day.date() > 24) ||
    isObserved(day, 6, 19) ||
    isObserved(day, 7, 4) ||
    (month === 9 && isNth(day, MONDAY, 1)) ||
    (month === 11 && isNth(day, THURSDAY, 4)) ||
    isObserved(day, 12, 25)
  );
}

/** Trading ends early on July 3, the day after Thanksgiving and Christmas Eve, when those are trading days. */
function closesEarly(day: Dayjs): boolean {
  const yesterday = day.subtract(1, 'day');
  return (
    isDate(day, 7, 3) ||
    isDate(day, 12, 24) ||
    (yesterday.month() + 1 === 11 && isNth(yesterday, THURSDAY, 4))
  );
}

/**
 * When US stock trading ends on `day` (a New York date), or null when the exchanges are closed. Follows the
 * NYSE's published holiday rules; a one-off closure, such as a day of mourning, isn't known here.
 */
export function tradingHoursOn(day: Dayjs): TradingHours | null {
  if (day.day() === SUNDAY || day.day() === SATURDAY || isHoliday(day)) return null;
  return closesEarly(day) ? EARLY_CLOSE : FULL_DAY;
}
