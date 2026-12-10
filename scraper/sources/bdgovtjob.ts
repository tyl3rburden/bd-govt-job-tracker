import * as cheerio from 'cheerio';
import type {
  AdditionalJobInfo,
  Grade,
  GradePost,
  JobCircular,
} from '../../shared/types.js';
import {
  decodeHtmlEntities,
  extractDatesFromText,
  isoToDhakaYmd,
  normalizeWhitespace,
  selectPrimaryClosingDate,
} from '../lib/bengali.js';
import {
  cleanPostTitle,
  detectGradesInText,
  extractSalaryScale,
} from '../lib/grade-matcher.js';

interface WpPost {
  id: number;
  date: string;
  link: string;
  slug: string;
  title: { rendered: string };
  content: { rendered: string };
}

// Categories: 5=govt-jobs, 195=teletalk, 358=defence, 220=university, 7=bank-jobs
// Excluded: 6=private, 322=ngo, 323=group-of-company, 321=pharma, 193=results, 369=admit, 363=exam-date, 365=viva, 366=written, 194=notice
const API_URL =
  'https://bdgovtjob.net/wp-json/wp/v2/posts?per_page=30&categories=5,195,358,220,7&categories_exclude=6,322,323,321,193,369,363,365,366,194';

const FETCH_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

function isPrivateBank(text: string): boolean {
  const lower = text.toLowerCase();
  const privateIndicators = [
    'প্রাইভেট',
    'বেসরকারি',
    'private bank',
    'brac bank',
    'city bank',
    'dutch-bangla',
    'eastern bank',
    'prime bank',
    'islami bank',
    'jamuna bank',
    'ucb',
    'pubali bank',
    'uttara bank',
    'bank asia',
    'mtb',
    'dhaka bank',
    'trust bank',
    'al-arafah',
    'ncc bank',
    'standard chartered',
    'hsbc',
  ];
  return privateIndicators.some((k) => lower.includes(k));
}

function pickBestApplyUrl($: cheerio.CheerioAPI): string | undefined {
  const applyBtn = $('a.jc-btn-apply[href]').first().attr('href');
  if (applyBtn && /^https?:\/\//i.test(applyBtn)) return applyBtn.trim();

  const candidates: string[] = [];
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    if (!/^https?:\/\//i.test(href)) return;
    if (href.includes('bdgovtjob.net') || href.includes('facebook.com') || href.includes('youtube.com')) {
      return;
    }
    if (
      /teletalk\.com\.bd|erecruitment\.bb\.org\.bd|police\.gov\.bd|job\.|career\.|apply\.|recruitment\./i.test(
        href
      )
    ) {
      candidates.push(href);
    }
  });
  return candidates[0];
}

function pickPdfUrl($: cheerio.CheerioAPI): string | undefined {
  let found: string | undefined;
  $('a[href]').each((_, el) => {
    if (found) return;
    const href = ($(el).attr('href') ?? '').trim();
    if (/\.pdf(\?.*)?$/i.test(href) && /^https?:\/\//i.test(href)) {
      found = href;
    }
  });
  return found;
}

function extractSummaryTable($: cheerio.CheerioAPI): Record<string, string> {
  const map: Record<string, string> = {};
  $('#job-summary table tr, table.jc-table tr').each((_, tr) => {
    const th = normalizeWhitespace($(tr).find('th').first().text());
    const td = normalizeWhitespace($(tr).find('td').first().text());
    if (th && td && !map[th]) {
      map[th] = td;
    }
  });
  return map;
}

function extractDetailsPosts($: cheerio.CheerioAPI): GradePost[] {
  const posts: GradePost[] = [];

  $('details.jc-details-item').each((_, el) => {
    const $item = $(el);
    const rawTitle = normalizeWhitespace($item.find('.jc-details-title').text());
    const title = cleanPostTitle(rawTitle);
    if (!title) return;

    const vacancyText = normalizeWhitespace($item.find('.jc-badge-vacancy').text());
    const vacancies = vacancyText
      ? vacancyText.replace(/^পদ\s*[:ঃ]?\s*/u, '').trim()
      : undefined;

    let salaryScale: string | undefined;
    let ageLimit: string | undefined;
    let qualification: string | undefined;
    let experience: string | undefined;

    $item.find('.jc-req-group').each((__, grp) => {
      const label = normalizeWhitespace($(grp).find('.jc-req-label').text());
      const value = normalizeWhitespace($(grp).find('.jc-req-text').text());
      if (!value) return;

      if (/বেতন|salary|গ্রেড|grade/i.test(label)) {
        salaryScale = salaryScale ? `${salaryScale}; ${value}` : value;
      } else if (/বয়স|বয়স|age/i.test(label)) {
        ageLimit = ageLimit ? `${ageLimit}; ${value}` : value;
      } else if (/শিক্ষাগত|যোগ্যতা|দক্ষতা|qualification|education/i.test(label)) {
        qualification = qualification ? `${qualification} ${value}` : value;
      } else if (/অভিজ্ঞতা|experience/i.test(label)) {
        experience = experience ? `${experience} ${value}` : value;
      }
    });

    const combinedText = `${rawTitle} ${salaryScale ?? ''}`;
    const detected = detectGradesInText(combinedText);
    for (const grade of detected) {
      posts.push({
        title,
        grade,
        vacancies,
        salaryScale,
        qualification,
        ageLimit,
        experience,
      });
    }
  });

  // Fallback: parse standard post-wise HTML tables if no <details.jc-details-item> were found
  if (posts.length === 0) {
    $('table tr').each((_, tr) => {
      const cells = $(tr)
        .find('td')
        .map((__, td) => normalizeWhitespace($(td).text()))
        .get();
      if (cells.length < 2) return;
      const rowText = cells.join(' ');
      const detected = detectGradesInText(rowText);
      if (detected.length === 0) return;

      // Skip summary table rows (where first cell is a key label)
      const first = cells[0];
      if (/^(বেতন|শিক্ষাগত|আবেদনের|প্রতিষ্ঠান|চাকরির)/.test(first)) return;

      // Typically: [Sl, Post Name, Vacancy, Grade/Salary, ...] or [Post Name, Vacancy, Grade/Salary]
      const isSerial = /^[০-৯0-9]{1,3}[.)]?$/u.test(first);
      const title = cleanPostTitle(isSerial ? cells[1] ?? '' : first);
      if (!title || title.length < 2) return;

      const vacancies = isSerial ? cells[2] : cells[1];
      const salaryCell = cells.find((c) => detectGradesInText(c).length > 0) ?? rowText;

      for (const grade of detected) {
        posts.push({
          title,
          grade,
          vacancies: vacancies && vacancies.length <= 35 ? vacancies : undefined,
          salaryScale: extractSalaryScale(salaryCell) ?? salaryCell.slice(0, 80),
        });
      }
    });
  }

  return posts;
}

export function parseBdGovtJobPost(post: WpPost, now: Date = new Date()): JobCircular | null {
  const title = normalizeWhitespace(decodeHtmlEntities(post.title.rendered));
  const $ = cheerio.load(post.content.rendered);
  const fullText = normalizeWhitespace($.text());

  // Filter out private-sector jobs that may have slipped into bank/teletalk tags
  const summary = extractSummaryTable($);
  const sectorText = `${summary['চাকরির ধরন'] ?? ''} ${summary['কার্যক্রম / খাত'] ?? ''} ${title}`;
  if (isPrivateBank(sectorText)) {
    return null;
  }

  // Extract structured 9th/10th grade posts first
  const matchingPosts = extractDetailsPosts($);

  // Determine grades: prefer post-level matches; fallback to summary/body if post cards missing
  let grades: Grade[] = [...new Set(matchingPosts.map((p) => p.grade))].sort(
    (a, b) => a - b
  ) as Grade[];

  if (grades.length === 0) {
    // Only fall back to summary table salary row or title (avoiding false positives from sidebar/FAQ)
    const targetText = `${title} ${summary['বেতন ও সুযোগ-সুবিধা'] ?? ''} ${summary['বেতন স্কেল'] ?? ''}`;
    grades = detectGradesInText(targetText);
  }

  if (grades.length === 0) {
    return null;
  }

  // Extract closing date(s) — prefer authoritative summary table row first
  const rawClosingCandidates: string[] = [];
  for (const [k, v] of Object.entries(summary)) {
    if (/শেষ\s*(তারিখ|সময়|সময়)|deadline|closing/i.test(k)) {
      rawClosingCandidates.push(v);
    }
  }
  if (rawClosingCandidates.length === 0) {
    const appSummaryText = normalizeWhitespace($('.jc-app-summary-styled').text());
    const dlRegexMatch = (appSummaryText || fullText).match(
      /আবেদনের\s*শেষ\s*(?:তারিখ|সময়|সময়)[ঃ:\s]*([^।|\n]{4,95})/u
    );
    if (dlRegexMatch?.[1]) {
      rawClosingCandidates.push(normalizeWhitespace(dlRegexMatch[1]));
    }
  }

  const closingDateRaw = rawClosingCandidates[0];
  const pubYear = Number(post.date.slice(0, 4)) || now.getFullYear();
  const parsedDates = rawClosingCandidates.flatMap((c) => extractDatesFromText(c, pubYear));
  const uniqueDates = [...new Set(parsedDates)].sort();
  const closingDate = selectPrimaryClosingDate(uniqueDates, now);

  // Extract additional info
  const organization =
    summary['প্রতিষ্ঠানের নাম'] ||
    title
      .replace(/^[০-৯0-9]+\s*পদে\s*/u, '')
      .replace(/\s*নিয়োগ বিজ্ঞপ্তি.*$/u, '')
      .replace(/\s*নিয়োগ বিজ্ঞপ্তি.*$/u, '')
      .replace(/\s*Job Circular.*$/i, '')
      .trim() ||
    title;

  const additionalInfo: AdditionalJobInfo = {
    applicationFee: summary['আবেদনের ফি'],
    applyMethod: summary['আবেদনের পদ্ধতি'],
    location: summary['জব লোকেশন'] ?? summary['কর্মস্থল'],
    districtEligibility: summary['আবেদনযোগ্য জেলা'] ?? summary['প্রার্থীর ধরন'],
    startDate: summary['আবেদনের শুরু'] ?? summary['আবেদন শুরু'],
    ageLimit: summary['বয়সসীমা'] ?? summary['বয়সসীমা'],
    salarySummary: summary['বেতন ও সুযোগ-সুবিধা'] ?? summary['বেতন স্কেল'],
    qualificationSummary: summary['শিক্ষাগত যোগ্যতা'],
  };

  // Strip undefined fields
  for (const key of Object.keys(additionalInfo) as (keyof AdditionalJobInfo)[]) {
    if (!additionalInfo[key]) delete additionalInfo[key];
  }

  const circularImages: string[] = [];
  const seenImgs = new Set<string>();
  const addImg = (rawSrc?: string) => {
    const src = rawSrc?.trim();
    if (!src || !/^https?:\/\//i.test(src)) return;
    if (/logo|icon|avatar|badge|emoji/i.test(src)) return;
    if (!seenImgs.has(src)) {
      seenImgs.add(src);
      circularImages.push(src);
    }
  };

  $('#official-circular img').each((_, img) => addImg($(img).attr('src')));
  if (circularImages.length === 0) {
    $('.jc-media-figure-styled img, figure img').each((_, img) =>
      addImg($(img).attr('src'))
    );
  }

  const nowIso = now.toISOString();
  return {
    id: `bdgovtjob-${post.id}`,
    title,
    titleBn: title,
    organization,
    grades,
    matchingPosts,
    totalVacancies: summary['মোট শূন্যপদ'] ?? summary['শূন্যপদ'],
    publishedDate: isoToDhakaYmd(post.date) ?? undefined,
    closingDate,
    allClosingDates: uniqueDates.length > 1 ? uniqueDates : undefined,
    closingDateRaw,
    applyUrl: pickBestApplyUrl($),
    circularUrl: post.link,
    pdfUrl: pickPdfUrl($),
    circularImages: circularImages.length > 0 ? circularImages : undefined,
    additionalInfo: Object.keys(additionalInfo).length > 0 ? additionalInfo : undefined,
    sources: ['bdgovtjob'],
    firstSeenAt: nowIso,
    lastSeenAt: nowIso,
  };
}

export async function scrapeBdGovtJob(now: Date = new Date()): Promise<{
  jobs: JobCircular[];
  fetched: number;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  const res = await fetch(API_URL, {
    headers: FETCH_HEADERS,
    signal: controller.signal,
  });
  clearTimeout(timer);

  if (!res.ok) {
    throw new Error(`bdgovtjob.net HTTP ${res.status}`);
  }

  const posts = (await res.json()) as WpPost[];
  const jobs: JobCircular[] = [];
  for (const post of posts) {
    const parsed = parseBdGovtJobPost(post, now);
    if (parsed) jobs.push(parsed);
  }

  return { jobs, fetched: posts.length };
}
