const BENGALI_DIGITS: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

const MONTH_MAP: Record<string, number> = {
  // Bengali months (standard & common spelling variations)
  জানুয়ারি: 1,
  জানুয়ারি: 1,
  জানু: 1,
  ফেব্রুয়ারি: 2,
  ফেব্রুয়ারি: 2,
  ফেব্রু: 2,
  মার্চ: 3,
  এপ্রিল: 4,
  মে: 5,
  জুন: 6,
  জুলাই: 7,
  আগস্ট: 8,
  আগষ্ট: 8,
  সেপ্টেম্বর: 9,
  অক্টোবর: 10,
  নভেম্বর: 11,
  ডিসেম্বর: 12,
  // English months
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

export function toAsciiDigits(input: string): string {
  return input.replace(/[০-৯]/g, (ch) => BENGALI_DIGITS[ch] ?? ch);
}

export function normalizeWhitespace(input: string): string {
  return input
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#8211;|&ndash;/g, '–')
    .replace(/&#8212;|&mdash;/g, '—')
    .replace(/&#8216;|&#8217;/g, "'")
    .replace(/&#8220;|&#8221;/g, '"')
    .replace(/&#038;|&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

/**
 * Returns YYYY-MM-DD in Asia/Dhaka (UTC+6).
 */
export function getDhakaDateString(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

/**
 * Returns formatted Asia/Dhaka timestamp like "2026-12-09 10:00 AM BST".
 */
export function formatDhakaDateTime(date: Date = new Date()): string {
  return (
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date) + ' BST'
  );
}

/**
 * Computes exact whole calendar days from today (in Asia/Dhaka) to target YYYY-MM-DD.
 * Positive => days remaining; 0 => closing today; Negative => expired.
 */
export function daysUntilDate(targetYmd: string, now: Date = new Date()): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetYmd)) return null;
  const todayYmd = getDhakaDateString(now);
  const [ty, tm, td] = todayYmd.split('-').map(Number);
  const [gy, gm, gd] = targetYmd.split('-').map(Number);
  const todayUtc = Date.UTC(ty, tm - 1, td);
  const targetUtc = Date.UTC(gy, gm - 1, gd);
  return Math.round((targetUtc - todayUtc) / 86_400_000);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function makeYmd(year: number, month: number, day: number): string | null {
  if (year < 2020 || year > 2035 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

const MONTH_PATTERN = Object.keys(MONTH_MAP)
  .sort((a, b) => b.length - a.length)
  .join('|');

/**
 * Extracts all recognizable dates (YYYY-MM-DD) from Bengali/English text.
 * Handles:
 *  - "৩০ ডিসেম্বর ২০২৬"
 *  - "১০ ডিসেম্বর, ১৫ ডিসেম্বর এবং ২২ ডিসেম্বর ২০২৬" (inherits trailing year!)
 *  - "30 December 2026" / "Dec 30, 2026"
 *  - "30/12/2026" / "30-12-2026"
 *  - "2026-12-30"
 */
export function extractDatesFromText(raw: string, fallbackYear?: number): string[] {
  const text = normalizeWhitespace(toAsciiDigits(raw));
  const found = new Set<string>();

  // 1. ISO YYYY-MM-DD
  for (const m of text.matchAll(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g)) {
    const ymd = makeYmd(Number(m[1]), Number(m[2]), Number(m[3]));
    if (ymd) found.add(ymd);
  }

  // 2. DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  for (const m of text.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2})\b/g)) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = Number(m[3]);
    // Standard BD format is DD/MM/YYYY; fallback to MM/DD/YYYY if b > 12
    const ymd = b <= 12 ? makeYmd(y, b, a) : makeYmd(y, a, b);
    if (ymd) found.add(ymd);
  }

  // Detect any explicit 4-digit year in text to resolve partial dates like "১০ ডিসেম্বর, ১৫ ডিসেম্বর ২০২৬"
  const yearsInText = [...text.matchAll(/\b(20\d{2})\b/g)].map((m) => Number(m[1]));
  const inferredYear = yearsInText[yearsInText.length - 1] ?? fallbackYear ?? new Date().getFullYear();

  // 3. "DD Month [YYYY]" (Bengali or English)
  const dayMonthRe = new RegExp(
    `(\\d{1,2})\\s*(?:তারিখ)?\\s*(${MONTH_PATTERN})(?:[\\s,.-]*(20\\d{2}))?`,
    'giu'
  );
  for (const m of text.matchAll(dayMonthRe)) {
    const day = Number(m[1]);
    const monthKey = m[2].toLowerCase();
    const month = MONTH_MAP[m[2]] ?? MONTH_MAP[monthKey];
    const year = m[3] ? Number(m[3]) : inferredYear;
    if (month) {
      const ymd = makeYmd(year, month, day);
      if (ymd) found.add(ymd);
    }
  }

  // 4. "Month DD, YYYY" (English style)
  const monthDayRe = new RegExp(
    `(${MONTH_PATTERN})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*,?\\s*(20\\d{2})`,
    'giu'
  );
  for (const m of text.matchAll(monthDayRe)) {
    const month = MONTH_MAP[m[1]] ?? MONTH_MAP[m[1].toLowerCase()];
    const day = Number(m[2]);
    const year = Number(m[3]);
    if (month) {
      const ymd = makeYmd(year, month, day);
      if (ymd) found.add(ymd);
    }
  }

  return [...found].sort();
}

/**
 * Picks the primary closing date from a list of dates:
 * - If any date is today or upcoming in Asia/Dhaka, picks the earliest upcoming date
 *   (so multi-deadline circulars notify you before the first closing date!).
 * - Otherwise picks the latest date (most recently closed).
 */
export function selectPrimaryClosingDate(dates: string[], now: Date = new Date()): string | null {
  if (dates.length === 0) return null;
  const sorted = [...new Set(dates)].sort();
  const todayYmd = getDhakaDateString(now);
  const upcoming = sorted.filter((d) => d >= todayYmd);
  if (upcoming.length > 0) return upcoming[0];
  return sorted[sorted.length - 1];
}

/**
 * Parses an ISO datetime (like Teletalk's "2026-12-30T11:00:00.000Z") into Asia/Dhaka YYYY-MM-DD.
 */
export function isoToDhakaYmd(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return getDhakaDateString(dt);
}
