import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import { tradingHoursOn } from './marketCalendar';

const weekdaysOf = (year: number) => {
  const days: string[] = [];
  for (let day = dayjs(`${year}-01-01T12:00:00`); day.year() === year; day = day.add(1, 'day')) {
    if (day.day() !== 0 && day.day() !== 6) days.push(day.format('YYYY-MM-DD'));
  }
  return days;
};
const hours = (date: string) => tradingHoursOn(dayjs(`${date}T12:00:00`));

// The NYSE's published calendars.
describe.each([
  {
    year: 2022,
    closed: ['01-17', '02-21', '04-15', '05-30', '06-20', '07-04', '09-05', '11-24', '12-26'],
    early: ['11-25'],
  },
  {
    year: 2023,
    closed: ['01-02', '01-16', '02-20', '04-07', '05-29', '06-19', '07-04', '09-04', '11-23', '12-25'],
    early: ['07-03', '11-24'],
  },
  {
    year: 2026,
    closed: ['01-01', '01-19', '02-16', '04-03', '05-25', '06-19', '07-03', '09-07', '11-26', '12-25'],
    early: ['11-27', '12-24'],
  },
  {
    year: 2027,
    closed: ['01-01', '01-18', '02-15', '03-26', '05-31', '06-18', '07-05', '09-06', '11-25', '12-24'],
    early: ['11-26'],
  },
])('the $year calendar', ({ year, closed, early }) => {
  it('knows every holiday and early close, and no others', () => {
    const days = weekdaysOf(year);
    expect(days.filter((day) => hours(day) === null)).toEqual(closed.map((d) => `${year}-${d}`));
    expect(days.filter((day) => hours(day)?.close === 13 * 60)).toEqual(early.map((d) => `${year}-${d}`));
  });
});

it('is closed on weekends', () => {
  expect(hours('2026-12-26')).toBeNull();
  expect(hours('2026-12-27')).toBeNull();
});
