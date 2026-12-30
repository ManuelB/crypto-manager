import { describe, expect, it } from 'vitest';
import { dayOf, daysIn, monthOf, monthRange, shiftMonth, startOf } from '../src/app/analytics/time';

const utc = (text: string) => Date.parse(text) / 1000;

describe('German time', () => {
  it('starts months at midnight in Berlin', () => {
    expect(startOf('2027-01')).toBe(utc('2026-12-31T23:00:00Z'));
    expect(startOf('2027-07')).toBe(utc('2027-06-30T22:00:00Z'));
  });

  it('assigns times around the turn of the month correctly', () => {
    expect(monthOf(utc('2027-01-31T22:59:59Z'))).toBe('2027-01');
    expect(monthOf(utc('2027-01-31T23:00:00Z'))).toBe('2027-02');
    expect(dayOf(utc('2027-06-30T22:00:00Z'))).toBe('2027-07-01');
  });

  it('counts days correctly in months with a clock change', () => {
    for (const [month, days] of [['2027-03', 31], ['2027-10', 31], ['2027-02', 28], ['2028-02', 29]] as const) {
      const list = daysIn(monthRange(month));
      expect(list).toHaveLength(days);
      expect(new Set(list).size).toBe(days);
      expect(list[0]).toBe(`${month}-01`);
    }
  });

  it('starts days with a clock change correctly', () => {
    expect(startOf('2027-03-28')).toBe(utc('2027-03-27T23:00:00Z'));
    expect(startOf('2027-03-29')).toBe(utc('2027-03-28T22:00:00Z'));
    expect(startOf('2027-11-01')).toBe(utc('2027-10-31T23:00:00Z'));
  });

  it('moves across the turn of the year', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2027-01', -1)).toBe('2026-12');
  });
});
