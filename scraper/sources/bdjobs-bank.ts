import * as cheerio from 'cheerio';
import type { BankType, JobCircular } from '../../shared/types.js';
import {
  decodeHtmlEntities,
  isoToDhakaYmd,
  normalizeWhitespace,
} from '../lib/bengali.js';
import { classifyBankType, isMtoTitleOrText } from './bdgovtjob.js';

interface BdJobsItem {
  Jobid: string;
  jobTitle?: string;
  JobTitleBng?: string;
  companyName?: string;
  deadline?: string;
  deadlineDB?: string;
  publishDate?: string;
  eduRec?: string;
  experience?: string;
  location?: string;
  Vacancies?: number | string;
  Salary?: string;
  Cat_id?: number;
}

interface BdJobsResponse {
  data?: BdJobsItem[];
}

const BDJOBS_QUERIES = [
  'https://api.bdjobs.com/Jobs/api/JobSearch/GetJobSearch?keyword=Management%20Trainee&rpp=50&pg=1&isPro=1',
  'https://api.bdjobs.com/Jobs/api/JobSearch/GetJobSearch?keyword=MTO&rpp=30&pg=1&isPro=1',
  'https://api.bdjobs.com/Jobs/api/JobSearch/GetJobSearch?keyword=Bank&rpp=50&pg=1&isPro=1',
  'https://api.bdjobs.com/Jobs/api/JobSearch/GetJobSearch?keyword=Trainee%20Officer&rpp=30&pg=1&isPro=1',
];

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

function stripHtmlToText(raw?: string): string | undefined {
  if (!raw) return undefined;
  const $ = cheerio.load(raw);
  const text = normalizeWhitespace(decodeHtmlEntities($.text()));
  return text || undefined;
}

/**
 * Checks whether a BDjobs listing is genuinely a Bank or NBFI employer
 * (filtering out e.g. "Blood Bank", "Food Bank", or garment factories).
 */
export function isBankOrNbfiEmployer(item: BdJobsItem): boolean {
  const company = (item.companyName ?? '').toLowerCase();
  const title = (item.jobTitle ?? '').toLowerCase();

  if (/blood\s*bank|food\s*bank|power\s*bank|bank\s*note\s*paper|hospital/i.test(company + ' ' + title)) {
    return false;
  }

  if (item.Cat_id === 2) {
    return true;
  }

  return /\b(?:bank|finance|financial|leasing|securities|asset\s*management|capital|investment|fintech|nagad|bkash|upay)\b|ব্যাংক|ফাইন্যান্স/iu.test(
    company
  );
}

export async function scrapeBdJobsBank(now: Date = new Date()): Promise<{
  jobs: JobCircular[];
  fetched: number;
}> {
  const byJobId = new Map<string, BdJobsItem>();
  let fetched = 0;

  for (const url of BDJOBS_QUERIES) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch(url, { headers: HEADERS, signal: controller.signal });
      if (!res.ok) continue;
      const json = (await res.json()) as BdJobsResponse;
      const items = json.data ?? [];
      fetched += items.length;
      for (const item of items) {
        if (item.Jobid && !byJobId.has(item.Jobid)) {
          byJobId.set(item.Jobid, item);
        }
      }
    } finally {
      clearTimeout(timer);
    }
  }

  const jobs: JobCircular[] = [];
  const nowIso = now.toISOString();

  for (const item of byJobId.values()) {
    if (!isBankOrNbfiEmployer(item)) continue;

    const title = normalizeWhitespace(decodeHtmlEntities(item.jobTitle ?? 'Bank Job'));
    const org = normalizeWhitespace(
      decodeHtmlEntities(item.companyName ?? 'Bangladesh Bank / Financial Institution')
    );
    const qual = stripHtmlToText(item.eduRec);
    const exp = normalizeWhitespace(item.experience ?? '');
    const salaryRaw = normalizeWhitespace(item.Salary ?? '');
    const salary = salaryRaw && salaryRaw !== '--' ? salaryRaw : undefined;
    const isMto = isMtoTitleOrText(`${title} ${qual ?? ''}`);
    const bankType: BankType = classifyBankType(`${org} ${title}`);

    const closingDate = isoToDhakaYmd(item.deadlineDB);
    const publishedDate = isoToDhakaYmd(item.publishDate) ?? undefined;
    const detailUrl = `https://bdjobs.com/h/details/${item.Jobid}`;
    const vacancies =
      item.Vacancies !== undefined && item.Vacancies !== null && String(item.Vacancies) !== '0'
        ? String(item.Vacancies)
        : undefined;

    jobs.push({
      id: `bdjobs-bank-${item.Jobid}`,
      category: 'bank_mto',
      isMto,
      bankType,
      title,
      titleBn:
        item.JobTitleBng && item.JobTitleBng !== title ? item.JobTitleBng : undefined,
      organization: org,
      grades: [],
      matchingPosts: [
        {
          title,
          isMto: isMto || undefined,
          vacancies,
          salaryScale: salary ?? 'Competitive / As per Bank Policy',
          qualification: qual,
          experience: exp && exp.toUpperCase() !== 'NA' ? exp : undefined,
        },
      ],
      totalVacancies: vacancies,
      publishedDate,
      closingDate,
      closingDateRaw: item.deadline,
      applyUrl: detailUrl,
      circularUrl: detailUrl,
      additionalInfo: {
        location: item.location ? normalizeWhitespace(item.location) : undefined,
        applyMethod: 'Online (bdjobs.com)',
        salarySummary: salary,
        qualificationSummary: qual,
      },
      sources: ['bdjobs'],
      firstSeenAt: nowIso,
      lastSeenAt: nowIso,
    });
  }

  return { jobs, fetched };
}
