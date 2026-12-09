import { describe, expect, it } from 'vitest';
import {
  daysUntilDate,
  extractDatesFromText,
  getDhakaDateString,
  selectPrimaryClosingDate,
  toAsciiDigits,
} from '../lib/bengali.js';

describe('bengali date & numeral utilities', () => {
  it('converts Bengali numerals to ASCII', () => {
    expect(toAsciiDigits('০৯ ডিসেম্বর ২০২৬')).toBe('09 ডিসেম্বর 2026');
    expect(toAsciiDigits('৯ম ও ১০ম গ্রেড')).toBe('9ম ও 10ম গ্রেড');
  });

  it('parses Bengali month dates accurately', () => {
    expect(extractDatesFromText('৩০ ডিসেম্বর ২০২৬ (বিকাল ৪:০০টা পর্যন্ত)')).toEqual([
      '2026-12-30',
    ]);
    expect(extractDatesFromText('১২ জানুয়ারি ২০২৭ বিকাল ৫:০০টা')).toEqual(['2027-01-12']);
  });

  it('parses multi-deadline strings inheriting the trailing year', () => {
    expect(
      extractDatesFromText('পদভেদে ১০ ডিসেম্বর, ১৫ ডিসেম্বর এবং ২২ ডিসেম্বর ২০২৬')
    ).toEqual(['2026-12-10', '2026-12-15', '2026-12-22']);
  });

  it('parses English and numeric date formats', () => {
    expect(extractDatesFromText('Application Deadline: 05/01/2027, 05:00 PM')).toEqual([
      '2027-01-05',
    ]);
    expect(extractDatesFromText('Closes Dec 26, 2026')).toEqual(['2026-12-26']);
  });

  it('computes daysRemaining strictly in Asia/Dhaka timezone (UTC+6)', () => {
    // 2026-12-09 20:00 UTC is already 2026-12-10 02:00 AM in Asia/Dhaka!
    const dhakaDec10 = new Date('2026-12-09T20:00:00.000Z');
    expect(getDhakaDateString(dhakaDec10)).toBe('2026-12-10');
    expect(daysUntilDate('2026-12-17', dhakaDec10)).toBe(7);
    expect(daysUntilDate('2026-12-12', dhakaDec10)).toBe(2);
    expect(daysUntilDate('2026-12-10', dhakaDec10)).toBe(0);
    expect(daysUntilDate('2026-12-09', dhakaDec10)).toBe(-1);
  });

  it('selects earliest upcoming date from multi-deadline circular', () => {
    const now = new Date('2026-12-12T04:00:00.000Z'); // 10 AM BST on Dec 12
    expect(
      selectPrimaryClosingDate(['2026-12-10', '2026-12-15', '2026-12-22'], now)
    ).toBe('2026-12-15');
  });
});
