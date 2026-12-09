import type {
  Grade,
  GradePost,
  JobCircular,
  OcrCacheEntry,
} from '../../shared/types.js';
import { isoToDhakaYmd, normalizeWhitespace } from '../lib/bengali.js';
import { extractTeletalkHost } from '../lib/dedupe.js';
import { detectGradesInText } from '../lib/grade-matcher.js';
import { detectGradesFromPdfUrl } from '../lib/pdf-ocr.js';

interface TeletalkListItem {
  id: number;
  job_title: string;
  job_title_bn?: string | null;
  job_id: string;
  application_site?: string | null;
  vacancy?: string | null;
  published_date?: string | null;
  deadline_date?: string | null;
  organization_id: number;
  job_utilities_govtorganization?: {
    id: number;
    name: string;
    name_bn?: string | null;
    short_name?: string | null;
    website?: string | null;
  } | null;
}

interface TeletalkDetailsResponse {
  details?: {
    id: number;
    min_age?: number | null;
    max_age?: number | null;
    advertisement_file?: string | null;
    advertisement_no?: string | null;
    application_site?: string | null;
    job_source?: string | null;
  };
}

const LIST_URL = 'https://alljobs.teletalk.com.bd/api/v1/govt-jobs/list?skipLimit=YES';
const DETAILS_URL = 'https://alljobs.teletalk.com.bd/api/v1/govt-jobs/public-details?id=';
const MEDIA_BASE = 'https://alljobs.teletalk.com.bd/media/';

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

async function fetchJson<T>(url: string, timeoutMs = 15_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const res = await fetch(url, { headers: HEADERS, signal: controller.signal });
  clearTimeout(timer);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return (await res.json()) as T;
}

export async function scrapeTeletalk(
  knownBdGovtJobs: JobCircular[],
  ocrCache: Record<string, OcrCacheEntry>,
  now: Date = new Date()
): Promise<{ jobs: JobCircular[]; fetched: number }> {
  const listData = await fetchJson<{ govtJobs?: TeletalkListItem[] }>(LIST_URL, 20_000);
  const rawJobs = listData.govtJobs ?? [];

  // Map known Teletalk hosts from bdgovtjob.net so we can enrich immediately without OCR
  const knownByHost = new Map<string, JobCircular>();
  for (const job of knownBdGovtJobs) {
    const host = extractTeletalkHost(job.applyUrl) ?? extractTeletalkHost(job.circularUrl);
    if (host) knownByHost.set(host, job);
  }

  // Group raw Teletalk jobs by organization + deadline so one circular = one group
  const groups = new Map<string, TeletalkListItem[]>();
  for (const item of rawJobs) {
    const dl = isoToDhakaYmd(item.deadline_date) ?? 'unknown';
    const key = `${item.organization_id}:${dl}`;
    const arr = groups.get(key) ?? [];
    arr.push(item);
    groups.set(key, arr);
  }

  const jobs: JobCircular[] = [];
  const nowIso = now.toISOString();

  // Limit fresh OCR downloads per run to keep runs crisp and respectful
  let freshOcrCalls = 0;
  const MAX_FRESH_OCR_PER_RUN = 12;

  for (const [, items] of groups) {
    const first = items[0];
    const org = first.job_utilities_govtorganization;
    const orgName = normalizeWhitespace(org?.name ?? `Teletalk Org #${first.organization_id}`);
    const applyUrl = first.application_site?.trim() || undefined;
    const host = extractTeletalkHost(applyUrl);
    const closingDate = isoToDhakaYmd(first.deadline_date);
    const publishedDate = isoToDhakaYmd(first.published_date) ?? undefined;

    // 1. Check cross-match with bdgovtjob.net first (must match host AND closing date if both known)
    const candidateBdJob = host ? knownByHost.get(host) : undefined;
    const matchedBdJob =
      candidateBdJob &&
      (!closingDate ||
        !candidateBdJob.closingDate ||
        candidateBdJob.closingDate === closingDate)
        ? candidateBdJob
        : undefined;
    let detectedGrades: Grade[] = matchedBdJob ? [...matchedBdJob.grades] : [];

    // 2. Check explicit grade markers in post titles
    if (detectedGrades.length === 0) {
      const combinedTitles = items
        .map((i) => `${i.job_title ?? ''} ${i.job_title_bn ?? ''}`)
        .join(' ');
      detectedGrades = detectGradesInText(combinedTitles);
    }

    // Fetch public-details once for this circular group (to get official PDF, age limit, advertisement no)
    let pdfUrl: string | undefined;
    let advFileKey: string | undefined;
    let ageLimit: string | undefined;
    let advNo: string | undefined;

    try {
      const detailResp = await fetchJson<TeletalkDetailsResponse>(
        `${DETAILS_URL}${first.id}`,
        10_000
      );
      const det = detailResp.details;
      if (det?.advertisement_file) {
        advFileKey = det.advertisement_file.replace(/^\/+/, '');
        pdfUrl = `${MEDIA_BASE}${advFileKey}`;
      }
      if (det?.min_age || det?.max_age) {
        ageLimit = `${det.min_age ?? 18}-${det.max_age ?? 32} years`;
      }
      const rawMemo = det?.advertisement_no?.trim();
      if (rawMemo && !/^(n\/?a|none|-+)$/i.test(rawMemo)) {
        advNo = `Memo: ${rawMemo}`;
      }
    } catch {
      // Non-fatal: continue with list metadata
    }

    // 3. Cached PDF OCR fallback for unmatched Teletalk circulars (runs on GitHub Actions where tesseract+pdftoppm exist)
    if (detectedGrades.length === 0 && pdfUrl && advFileKey) {
      if (ocrCache[advFileKey]) {
        detectedGrades = ocrCache[advFileKey].grades;
      } else if (freshOcrCalls < MAX_FRESH_OCR_PER_RUN) {
        freshOcrCalls++;
        detectedGrades = await detectGradesFromPdfUrl(pdfUrl, advFileKey, ocrCache);
      }
    }

    if (detectedGrades.length === 0) {
      continue;
    }

    // Build post list (if cross-matched, dedupe will preserve bdgovtjob's detailed qualifications)
    const matchingPosts: GradePost[] = [];
    for (const item of items) {
      const itemGrades = detectGradesInText(`${item.job_title} ${item.job_title_bn ?? ''}`);
      const gradesForPost = itemGrades.length > 0 ? itemGrades : [];
      for (const g of gradesForPost) {
        matchingPosts.push({
          title: item.job_title_bn
            ? `${item.job_title} (${item.job_title_bn})`
            : item.job_title,
          grade: g,
          vacancies: item.vacancy ? `${item.vacancy}` : undefined,
          ageLimit,
        });
      }
    }

    // If OCR matched the circular PDF (so post-level grades weren't in JSON titles), include likely officer/9th-10th titles or top posts
    if (matchingPosts.length === 0) {
      const officerLike = items.filter((i) =>
        /assistant|officer|engineer|programmer|lecturer|doctor|medical|analyst|inspector|auditor|director|manager|sub-?assistant|সহকারী|কর্মকর্তা|প্রকৌশলী|প্রভাষক/i.test(
          `${i.job_title} ${i.job_title_bn ?? ''}`
        )
      );
      const chosen = (officerLike.length > 0 ? officerLike : items).slice(0, 6);
      for (const item of chosen) {
        matchingPosts.push({
          title: item.job_title_bn
            ? `${item.job_title} (${item.job_title_bn})`
            : item.job_title,
          grade: detectedGrades[0],
          vacancies: item.vacancy ? `${item.vacancy}` : undefined,
          ageLimit,
        });
      }
    }

    const totalVac = items.reduce((sum, i) => {
      const n = parseInt(i.vacancy ?? '', 10);
      return sum + (Number.isNaN(n) ? 0 : n);
    }, 0);

    const circularUrl =
      pdfUrl ?? applyUrl ?? `https://alljobs.teletalk.com.bd/jobs/government`;

    jobs.push({
      id: `teletalk-${first.organization_id}-${closingDate ?? first.id}`,
      title: `${orgName} Job Circular (${items.length} post${items.length > 1 ? 's' : ''})`,
      titleBn: org?.name_bn ?? undefined,
      organization: orgName,
      grades: detectedGrades,
      matchingPosts,
      totalVacancies: totalVac > 0 ? `${totalVac}` : undefined,
      publishedDate,
      closingDate,
      applyUrl,
      circularUrl,
      pdfUrl,
      additionalInfo: {
        ageLimit,
        applyMethod: 'Online (Teletalk)',
        notes: advNo,
      },
      sources: ['teletalk'],
      firstSeenAt: nowIso,
      lastSeenAt: nowIso,
    });
  }

  return { jobs, fetched: rawJobs.length };
}
