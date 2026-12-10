import * as cheerio from 'cheerio';
import type {
  AdditionalJobInfo,
  BankType,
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

export interface WpPost {
  id: number;
  date: string;
  link: string;
  slug: string;
  title: { rendered: string };
  content: { rendered: string };
}

// Govt circular categories: 5=govt-jobs, 195=teletalk, 358=defence, 220=university, 7=bank-jobs
// Excluded: 6=private, 322=ngo, 323=group-of-company, 321=pharma, 193=results, 369=admit, 363=exam-date, 365=viva, 366=written, 194=notice
const GOVT_API_URL =
  'https://bdgovtjob.net/wp-json/wp/v2/posts?per_page=30&categories=5,195,358,220,7&categories_exclude=6,322,323,321,193,369,363,365,366,194';

const BANK_API_URL =
  'https://bdgovtjob.net/wp-json/wp/v2/posts?per_page=30&categories=7&categories_exclude=193,369,363,365,366,194';

const FETCH_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

const MTO_PATTERN =
  /(?:\bmto\b|management\s*trainee|probationary\s*officer|trainee\s*(?:assistant\s*)?officer|\btao\b|\bm\.?t\.?o\b|ম্যানেজমেন্ট\s*ট্রেইনি|প্রবেশনারি\s*অফিসার|ট্রেইনি\s*(?:অ্যাসিস্ট্যান্ট\s*|সহকারী\s*)?অফিসার)/iu;

export function isMtoTitleOrText(text: string): boolean {
  return MTO_PATTERN.test(text);
}

export function classifyBankType(text: string): BankType {
  const lower = text.toLowerCase();
  if (
    /bangladesh bank|sonali bank|rupali bank|agrani bank|janata bank|krishi bank|probashi kallyan|basic bank|karma sangsthan|ansar vdp|বাংলাদেশ ব্যাংক|সোনালী ব্যাংক|রূপালী ব্যাংক|অগ্রণী ব্যাংক|জনতা ব্যাংক|কৃষি ব্যাংক|সরকারি ব্যাংক|রাষ্ট্রায়ত্ত/iu.test(
      lower
    )
  ) {
    return 'govt_bank';
  }
  if (
    /finance|leasing|investment|idlc|ipdc|lankabangla|bajaj|nagad|bkash|ফাইন্যান্স|ইনভেস্টমেন্ট/iu.test(
      lower
    )
  ) {
    return 'nbfi';
  }
  return 'private_bank';
}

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
    'midland bank',
    'modhumoti bank',
    'ific bank',
    'shimanto bank',
    'sbac bank',
    'community bank',
    'mercantile bank',
    'one bank',
    'national bank',
    'premier bank',
    'shahjalal islami',
    'state bank of india',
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
    if (
      href.includes('bdgovtjob.net') ||
      href.includes('facebook.com') ||
      href.includes('youtube.com')
    ) {
      return;
    }
    if (
      /teletalk\.com\.bd|erecruitment\.bb\.org\.bd|police\.gov\.bd|bdjobs\.com|job\.|career|apply|recruitment/i.test(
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

function extractDetailsPosts(
  $: cheerio.CheerioAPI,
  filterGrade9And10: boolean
): GradePost[] {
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
    const isMto = isMtoTitleOrText(`${rawTitle} ${qualification ?? ''}`);

    if (filterGrade9And10) {
      for (const grade of detected) {
        posts.push({
          title,
          grade,
          isMto: isMto || undefined,
          vacancies,
          salaryScale,
          qualification,
          ageLimit,
          experience,
        });
      }
    } else {
      posts.push({
        title,
        grade: detected[0],
        isMto: isMto || undefined,
        vacancies,
        salaryScale,
        qualification,
        ageLimit,
        experience,
      });
    }
  });

  if (posts.length === 0) {
    $('table tr').each((_, tr) => {
      const cells = $(tr)
        .find('td')
        .map((__, td) => normalizeWhitespace($(td).text()))
        .get();
      if (cells.length < 2) return;
      const rowText = cells.join(' ');
      const detected = detectGradesInText(rowText);
      if (filterGrade9And10 && detected.length === 0) return;

      const first = cells[0];
      if (/^(বেতন|শিক্ষাগত|আবেদনের|প্রতিষ্ঠান|চাকরির|কার্যক্রম|মোট শূন্যপদ|জব লোকেশন|পদের ক্যাটাগরি)/.test(first)) {
        return;
      }

      const isSerial = /^[০-৯0-9]{1,3}[.)]?$/u.test(first);
      const title = cleanPostTitle(isSerial ? cells[1] ?? '' : first);
      if (!title || title.length < 2) return;

      const vacancies = isSerial ? cells[2] : cells[1];
      const salaryCell = cells.find((c) => detectGradesInText(c).length > 0) ?? rowText;
      const isMto = isMtoTitleOrText(rowText);

      if (filterGrade9And10) {
        for (const grade of detected) {
          posts.push({
            title,
            grade,
            isMto: isMto || undefined,
            vacancies: vacancies && vacancies.length <= 35 ? vacancies : undefined,
            salaryScale: extractSalaryScale(salaryCell) ?? salaryCell.slice(0, 80),
          });
        }
      } else if (cells.length >= 2 && /পদ|অফিসার|ট্রেইনি|officer|trainee|mto|manager|executive/i.test(rowText)) {
        posts.push({
          title,
          grade: detected[0],
          isMto: isMto || undefined,
          vacancies: vacancies && vacancies.length <= 35 ? vacancies : undefined,
          salaryScale: extractSalaryScale(salaryCell),
        });
      }
    });
  }

  return posts;
}

function parseSharedPostFields(
  post: WpPost,
  $: cheerio.CheerioAPI,
  now: Date
) {
  const title = normalizeWhitespace(decodeHtmlEntities(post.title.rendered));
  const fullText = normalizeWhitespace($.text());
  const summary = extractSummaryTable($);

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

  return {
    title,
    fullText,
    summary,
    closingDate,
    uniqueDates,
    closingDateRaw,
    organization,
    additionalInfo,
    circularImages,
  };
}

export function parseBdGovtJobPost(post: WpPost, now: Date = new Date()): JobCircular | null {
  const $ = cheerio.load(post.content.rendered);
  const base = parseSharedPostFields(post, $, now);

  const sectorText = `${base.summary['চাকরির ধরন'] ?? ''} ${base.summary['কার্যক্রম / খাত'] ?? ''} ${base.title}`;
  if (isPrivateBank(sectorText)) {
    return null;
  }

  const matchingPosts = extractDetailsPosts($, true);
  let grades: Grade[] = [...new Set(matchingPosts.map((p) => p.grade))].filter(
    (g): g is Grade => g === 9 || g === 10
  );
  grades.sort((a, b) => a - b);

  if (grades.length === 0) {
    const targetText = `${base.title} ${base.summary['বেতন ও সুযোগ-সুবিধা'] ?? ''} ${base.summary['বেতন স্কেল'] ?? ''}`;
    grades = detectGradesInText(targetText);
  }

  if (grades.length === 0) {
    return null;
  }

  const nowIso = now.toISOString();
  return {
    id: `bdgovtjob-${post.id}`,
    category: 'govt_grade_9_10',
    title: base.title,
    titleBn: base.title,
    organization: base.organization,
    grades,
    matchingPosts,
    totalVacancies: base.summary['মোট শূন্যপদ'] ?? base.summary['শূন্যপদ'],
    publishedDate: isoToDhakaYmd(post.date) ?? undefined,
    closingDate: base.closingDate,
    allClosingDates: base.uniqueDates.length > 1 ? base.uniqueDates : undefined,
    closingDateRaw: base.closingDateRaw,
    applyUrl: pickBestApplyUrl($),
    circularUrl: post.link,
    pdfUrl: pickPdfUrl($),
    circularImages: base.circularImages.length > 0 ? base.circularImages : undefined,
    additionalInfo:
      Object.keys(base.additionalInfo).length > 0 ? base.additionalInfo : undefined,
    sources: ['bdgovtjob'],
    firstSeenAt: nowIso,
    lastSeenAt: nowIso,
  };
}

export function parseBdGovtBankPost(post: WpPost, now: Date = new Date()): JobCircular | null {
  const $ = cheerio.load(post.content.rendered);
  const base = parseSharedPostFields(post, $, now);

  // Skip non-bank non-financial posts unless clearly bank/NBFI
  const bankType = classifyBankType(`${base.title} ${base.organization}`);
  const matchingPosts = extractDetailsPosts($, false);

  // Build fallback single post from summary if no structured <details> blocks exist
  if (matchingPosts.length === 0) {
    const postTitle =
      base.summary['পদের নাম'] ??
      base.summary['পদের ক্যাটাগরি'] ??
      base.title;
    matchingPosts.push({
      title: postTitle,
      isMto: isMtoTitleOrText(`${base.title} ${base.fullText}`) || undefined,
      vacancies: base.summary['মোট শূন্যপদ'] ?? base.summary['শূন্যপদ'],
      salaryScale: base.additionalInfo.salarySummary,
      qualification: base.additionalInfo.qualificationSummary,
      ageLimit: base.additionalInfo.ageLimit,
    });
  }

  const isMto =
    matchingPosts.some((p) => p.isMto) ||
    isMtoTitleOrText(`${base.title} ${base.fullText}`);

  const grades = [...new Set(matchingPosts.map((p) => p.grade))].filter(
    (g): g is Grade => g === 9 || g === 10
  );
  grades.sort((a, b) => a - b);

  const nowIso = now.toISOString();
  return {
    id: `bank-bdgovtjob-${post.id}`,
    category: 'bank_mto',
    isMto,
    bankType,
    title: base.title,
    titleBn: base.title,
    organization: base.organization,
    grades,
    matchingPosts,
    totalVacancies: base.summary['মোট শূন্যপদ'] ?? base.summary['শূন্যপদ'],
    publishedDate: isoToDhakaYmd(post.date) ?? undefined,
    closingDate: base.closingDate,
    allClosingDates: base.uniqueDates.length > 1 ? base.uniqueDates : undefined,
    closingDateRaw: base.closingDateRaw,
    applyUrl: pickBestApplyUrl($),
    circularUrl: post.link,
    pdfUrl: pickPdfUrl($),
    circularImages: base.circularImages.length > 0 ? base.circularImages : undefined,
    additionalInfo:
      Object.keys(base.additionalInfo).length > 0 ? base.additionalInfo : undefined,
    sources: ['bdgovtjob'],
    firstSeenAt: nowIso,
    lastSeenAt: nowIso,
  };
}

async function fetchWpPosts(url: string): Promise<WpPost[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  const res = await fetch(url, {
    headers: FETCH_HEADERS,
    signal: controller.signal,
  });
  clearTimeout(timer);
  if (!res.ok) throw new Error(`bdgovtjob.net HTTP ${res.status}`);
  return (await res.json()) as WpPost[];
}

export async function scrapeBdGovtJob(now: Date = new Date()): Promise<{
  jobs: JobCircular[];
  fetched: number;
}> {
  const posts = await fetchWpPosts(GOVT_API_URL);
  const jobs: JobCircular[] = [];
  for (const post of posts) {
    const parsed = parseBdGovtJobPost(post, now);
    if (parsed) jobs.push(parsed);
  }
  return { jobs, fetched: posts.length };
}

export async function scrapeBdGovtBankJobs(now: Date = new Date()): Promise<{
  jobs: JobCircular[];
  fetched: number;
}> {
  const posts = await fetchWpPosts(BANK_API_URL);
  const jobs: JobCircular[] = [];
  for (const post of posts) {
    const parsed = parseBdGovtBankPost(post, now);
    if (parsed) jobs.push(parsed);
  }
  return { jobs, fetched: posts.length };
}
