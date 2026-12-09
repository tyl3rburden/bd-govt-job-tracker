import type { Grade } from '../../shared/types.js';
import { normalizeWhitespace, toAsciiDigits } from './bengali.js';

/**
 * Detects whether a text snippet refers to Bangladesh Government 9th Grade and/or 10th Grade.
 * Explicitly guards against false positives such as:
 *  - "19th grade" / "১৯তম গ্রেড" / "20th grade" / "২০তম গ্রেড"
 *  - "Class 9" / "Class 10" / "৯ম শ্রেণি" / "১০ম শ্রেণি"
 */
export function detectGradesInText(raw: string): Grade[] {
  if (!raw) return [];
  const text = normalizeWhitespace(raw);
  const ascii = toAsciiDigits(text).toLowerCase();
  const grades = new Set<Grade>();

  // --- GRADE 9 PATTERNS ---
  const grade9Patterns: RegExp[] = [
    // Bengali explicit: ৯ম গ্রেড / ৯ম গ্রেডে / নবম গ্রেড / গ্রেড-৯ / গ্রেড-০৯
    /(?<![০-৯0-9])৯ম\s*গ্রেড/u,
    /নবম\s*গ্রেড/u,
    /গ্রেড\s*[-:–—]?\s*০?৯(?![০-৯0-9])/u,
    // ASCII / English explicit: 9th grade / grade-9 / grade 09 / 9th pay grade
    /(?<!\d)9th\s*(?:pay\s*)?grade\b/i,
    /\bgrade\s*[-:–—]?\s*0?9(?!\d)/i,
    // Pay scale 2015 Grade-9: 22,000 - 53,060
    /\b22,?000\s*[-–—to]+\s*53,?060\b/i,
    // Pay scale 2026 Grade-9: 44,000 - 1,05,900
    /\b44,?000\s*[-–—to]+\s*1,?05,?900\b/i,
  ];

  // --- GRADE 10 PATTERNS ---
  const grade10Patterns: RegExp[] = [
    // Bengali explicit: ১০ম গ্রেড / দশম গ্রেড / গ্রেড-১০
    /(?<![০-৯0-9])১০ম\s*গ্রেড/u,
    /দশম\s*গ্রেড/u,
    /গ্রেড\s*[-:–—]?\s*১০(?![০-৯0-9])/u,
    // ASCII / English explicit: 10th grade / grade-10 / grade 10
    /(?<!\d)10th\s*(?:pay\s*)?grade\b/i,
    /\bgrade\s*[-:–—]?\s*10(?!\d)/i,
    // Pay scale 2015 Grade-10: 16,000 - 38,640
    /\b16,?000\s*[-–—to]+\s*38,?640\b/i,
    // Pay scale 2026 Grade-10: 32,000 - 77,280 (or 32,000 - 77,300)
    /\b32,?000\s*[-–—to]+\s*77,?\d{3}\b/i,
  ];

  // Range patterns like "৯ম থেকে ২০তম গ্রেড" / "৯ম - ১৬তম গ্রেড" / "9th to 20th grade"
  const range9ToHigher =
    /(?:(?<![০-৯0-9])৯ম\s*(?:থেকে|হতে|[-–—])\s*(?:১০ম|১১তম|১২তম|১৩তম|১৪তম|১৫তম|১৬তম|১৭তম|১৮তম|১৯তম|২০তম)\s*গ্রেড)|(?:\b9th\s*(?:to|[-–—])\s*(?:1[0-9]|20)th\s*grade\b)/iu;
  if (range9ToHigher.test(text) || range9ToHigher.test(ascii)) {
    grades.add(9);
  }

  // Range spanning across 10th grade: e.g., "৯ম থেকে ১৩তম গ্রেড" or "গ্রেড-৯ থেকে গ্রেড-২০"
  const spans10 =
    /(?:(?<![০-৯0-9])(?:১ম|২য়|৩য়|৪র্থ|৫ম|৬ষ্ঠ|৭ম|৮ম|৯ম)\s*(?:থেকে|হতে|[-–—])\s*(?:১০ম|১১তম|১২তম|১৩তম|১৪তম|১৫তম|১৬তম|১৭তম|১৮তম|১৯তম|২০তম)\s*গ্রেড)|(?:\b[1-9](?:st|nd|rd|th)\s*(?:to|[-–—])\s*(?:1[0-9]|20)th\s*grade\b)/iu;
  if (spans10.test(text) || spans10.test(ascii)) {
    // Only add 10 if the range genuinely covers 10 (e.g., 9th-20th), note: individual post parsers are more accurate when available
    if (!/(?:৯ম\s*(?:ও|এবং)\s*১০ম)/u.test(text)) {
      // Conservative: only add 9 from range9ToHigher; add 10 only if explicitly mentioned or range ends >=10 and starts <=10
      const explicit10 = grade10Patterns.some((re) => re.test(text) || re.test(ascii));
      if (explicit10) grades.add(10);
    }
  }

  // Combined "৯ম ও ১০ম গ্রেড" / "9th and 10th grade"
  if (/(?:৯ম\s*(?:ও|এবং|,|\/)\s*১০ম\s*গ্রেড)|(?:\b9th\s*(?:&|and|,|\/)\s*10th\s*grade\b)/iu.test(text)) {
    grades.add(9);
    grades.add(10);
  }

  for (const re of grade9Patterns) {
    if (re.test(text) || re.test(ascii)) {
      grades.add(9);
      break;
    }
  }

  for (const re of grade10Patterns) {
    if (re.test(text) || re.test(ascii)) {
      grades.add(10);
      break;
    }
  }

  return [...grades].sort((a, b) => a - b) as Grade[];
}

/**
 * Extracts a concise salary scale string from text if present.
 */
export function extractSalaryScale(text: string): string | undefined {
  const cleaned = normalizeWhitespace(text);
  // Matches e.g. "৪৪,০০০ – ১,০৫,৯০০/- টাকা (৯ম গ্রেড)" or "22,000-53,060/-"
  const m = cleaned.match(
    /[০-৯0-9]{2,3},[০-৯0-9]{3}\s*[-–—]\s*[০-৯0-9,]{5,9}\s*(?:\/-)?\s*(?:টাকা|TK|BDT)?(?:\s*\([^)]{0,60}\))?/iu
  );
  return m ? normalizeWhitespace(m[0]) : undefined;
}

/**
 * Strips leading list numbers like "১. ", "1) ", "০২. " from post titles.
 */
export function cleanPostTitle(title: string): string {
  return normalizeWhitespace(title)
    .replace(/^[০-৯0-9]+[.)।:-]\s*/u, '')
    .trim();
}
