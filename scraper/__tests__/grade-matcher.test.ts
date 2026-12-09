import { describe, expect, it } from 'vitest';
import { detectGradesInText } from '../lib/grade-matcher.js';

describe('grade matcher', () => {
  it('detects 9th grade in Bengali, English, and 2015/2026 pay scales', () => {
    expect(detectGradesInText('৪৪,০০০-১,০৫,৯০০/- টাকা (জাতীয় বেতন স্কেল ২০২৬, গ্রেড-০৯)')).toEqual([
      9,
    ]);
    expect(detectGradesInText('সহকারী পরিচালক (৯ম গ্রেড)')).toEqual([9]);
    expect(detectGradesInText('Assistant Engineer — 9th Grade (22,000-53,060)')).toEqual([9]);
    expect(detectGradesInText('নবম গ্রেড পদে নিয়োগ')).toEqual([9]);
  });

  it('detects 10th grade in Bengali, English, and 2015/2026 pay scales', () => {
    expect(detectGradesInText('উপ-সহকারী প্রকৌশলী (১০ম গ্রেড)')).toEqual([10]);
    expect(detectGradesInText('Sub-Inspector — 10th Grade (16,000-38,640)')).toEqual([10]);
    expect(detectGradesInText('গ্রেড-১০ (৩২,০০০-৭৭,২৮০/-)')).toEqual([10]);
    expect(detectGradesInText('দশম গ্রেডের শূন্যপদ')).toEqual([10]);
  });

  it('detects both 9th and 10th grade together', () => {
    expect(detectGradesInText('৯ম ও ১০ম গ্রেডের শূন্যপদে নিয়োগ')).toEqual([9, 10]);
    expect(detectGradesInText('Posts under Grade-9 and Grade-10')).toEqual([9, 10]);
  });

  it('rejects false positives like 19th grade, 20th grade, 11th grade, or Class 9/10', () => {
    expect(detectGradesInText('১৯তম গ্রেড ও ২০তম গ্রেড পদে নিয়োগ')).toEqual([]);
    expect(detectGradesInText('১১তম থেকে ২০তম গ্রেড (২৫,০০০–৬০,৫০০/-)')).toEqual([]);
    expect(detectGradesInText('Class 9 and Class 10 assignment PDF')).toEqual([]);
    expect(detectGradesInText('19th grade office assistant')).toEqual([]);
  });
});
