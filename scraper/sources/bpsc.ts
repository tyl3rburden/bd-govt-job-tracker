import * as cheerio from 'cheerio';
import type { Grade, JobCircular } from '../../shared/types.js';
import {
  extractDatesFromText,
  normalizeWhitespace,
} from '../lib/bengali.js';
import { detectGradesInText } from '../lib/grade-matcher.js';

const BPSC_PAGES = [
  {
    name: 'Non-Cadre',
    url: 'https://bpsc.gov.bd/pages/psc-exams?filters=%7B%22exam_type%22%3A%20%22691995ee933eb65569ddc1bb%22%7D',
    defaultGrade: null as Grade | null,
  },
  {
    name: 'BCS',
    url: 'https://bpsc.gov.bd/pages/psc-exams?filters=%7B%22exam_type%22%3A%20%22691995ee933eb65569ddc1ba%22%7D',
    defaultGrade: 9 as Grade,
  },
  {
    name: 'Notification Circulars',
    url: 'https://bpsc.gov.bd/pages/notification-circulars',
    defaultGrade: null as Grade | null,
  },
];

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'text/html',
};

function isRecruitmentCircular(title: string): boolean {
  const lower = title.toLowerCase();
  // Exclude non-circular notices (viva schedules, results, leave, appointment letters, seat plans)
  const excludePatterns = [
    /মৌখিক পরীক্ষা/u,
    /লিখিত পরীক্ষা.*(?:সময়সূচি|তারিখ|আসন|ফলাফল)/u,
    /ফলাফল/u,
    /আসন\s*বিন্যাস/u,
    /প্রবেশপত্র/u,
    /নিয়োগপত্র|নিয়োগপত্র/u,
    /ex-bangladesh|leave|ছুটি/i,
    /অপেক্ষমান তালিকা/u,
    /সুপারিশপ্রাপ্ত/u,
    /মনোনয়ন|মনোনয়ন/u,
    /হাজিরা|উপস্থিতি/u,
    /স্থগিত|সংশোধিত সময়সূচি/u,
  ];
  if (excludePatterns.some((re) => re.test(title) || re.test(lower))) {
    return false;
  }

  // Must look like an actual recruitment advertisement / job circular
  const includePatterns = [
    /নিয়োগ\s*বিজ্ঞপ্তি|নিয়োগ\s*বিজ্ঞপ্তি/u,
    /পদে\s*নিয়োগের?\s*(?:বিজ্ঞপ্তি|লক্ষ্যে)/u,
    /বিসিএস\s*পরীক্ষা.*বিজ্ঞপ্তি/u,
    /বিজ্ঞপ্তি.*(?:৯ম|১০ম)\s*গ্রেড/u,
    /(?:৯ম|১০ম)\s*গ্রেড.*বিজ্ঞপ্তি/u,
    /recruitment\s*(?:circular|advertisement|notice)/i,
    /job\s*circular/i,
  ];
  return includePatterns.some((re) => re.test(title) || re.test(lower));
}

function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export async function scrapeBpsc(now: Date = new Date()): Promise<{
  jobs: JobCircular[];
  fetched: number;
}> {
  const jobs: JobCircular[] = [];
  const seenUrls = new Set<string>();
  let fetched = 0;
  const nowIso = now.toISOString();

  for (const page of BPSC_PAGES) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 18_000);
    const res = await fetch(page.url, {
      headers: HEADERS,
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) continue;
    const html = await res.text();
    const $ = cheerio.load(html);

    $('table tbody tr').each((_, tr) => {
      const cells = $(tr)
        .find('td')
        .map((__, td) => normalizeWhitespace($(td).text()))
        .get();
      if (cells.length < 2) return;
      fetched++;

      const title = cells[1] ?? '';
      if (!title || !isRecruitmentCircular(title)) return;

      let grades = detectGradesInText(title);
      const hasOtherExplicitGrade =
        /(?:১ম|২য়|২য়|৩য়|৩য়|৪র্থ|৫ম|৬ষ্ঠ|৭ম|৮ম|১১তম|১২তম|১৩তম|১৪তম|১৫তম|১৬তম|১৭তম|১৮তম|১৯তম|২০তম)\s*গ্রেড/u.test(
          title
        );
      if (
        grades.length === 0 &&
        page.defaultGrade &&
        !hasOtherExplicitGrade &&
        /বিসিএস|\bbcs\b/iu.test(title)
      ) {
        grades = [page.defaultGrade];
      }
      if (grades.length === 0) return;

      let pdfUrl: string | undefined;
      let detailUrl: string | undefined;
      $(tr)
        .find('a[href]')
        .each((__, a) => {
          const href = ($(a).attr('href') ?? '').trim();
          if (!href) return;
          const abs = href.startsWith('http')
            ? href
            : `https://bpsc.gov.bd${href.startsWith('/') ? '' : '/'}${href}`;
          if (/\.pdf(\?.*)?$/i.test(abs)) {
            pdfUrl = abs;
          } else if (!detailUrl) {
            detailUrl = abs;
          }
        });

      const circularUrl = pdfUrl ?? detailUrl ?? page.url;
      if (seenUrls.has(circularUrl)) return;
      seenUrls.add(circularUrl);

      // Column 2 typically holds date like "12/8/2026" (MM/DD/YYYY) or "০৮-১২-২০২৬"
      const dateRaw = cells[2] ?? '';
      let publishedDate: string | undefined;
      const usDate = dateRaw.match(/^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/);
      if (usDate) {
        const m = Number(usDate[1]);
        const d = Number(usDate[2]);
        const y = Number(usDate[3]);
        if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
          publishedDate = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        }
      } else {
        const parsed = extractDatesFromText(dateRaw, now.getFullYear());
        publishedDate = parsed[0];
      }

      const applyUrl =
        page.name === 'BCS'
          ? 'http://bpsc.teletalk.com.bd/'
          : 'http://bpsc.teletalk.com.bd/ncad/home.php';

      jobs.push({
        id: `bpsc-${stableHash(circularUrl)}`,
        title,
        titleBn: title,
        organization: 'Bangladesh Public Service Commission (BPSC)',
        grades,
        matchingPosts: grades.map((grade) => ({
          title,
          grade,
          salaryScale:
            grade === 9
              ? 'Grade-9 (National Pay Scale)'
              : 'Grade-10 (National Pay Scale)',
        })),
        publishedDate,
        closingDate: null, // BPSC notice tables list publication date; deadline is inside the circular PDF
        applyUrl,
        circularUrl,
        pdfUrl,
        additionalInfo: {
          applyMethod: 'Online (bpsc.teletalk.com.bd)',
          notes: `BPSC ${page.name} Official Circular — check attached PDF for closing date & subject-wise qualifications.`,
        },
        sources: ['bpsc'],
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
      });
    });
  }

  return { jobs, fetched };
}
