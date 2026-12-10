import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  JobCircular,
  NotificationLogEntry,
  OcrCacheEntry,
  PersistedState,
  PublicJobsPayload,
  ScraperRunMeta,
  SourceId,
  SourceStatus,
} from '../shared/types.js';
import { daysUntilDate, formatDhakaDateTime } from './lib/bengali.js';
import { mergeAndDeduplicateJobs } from './lib/dedupe.js';
import { scrapeBdGovtJob } from './sources/bdgovtjob.js';
import { scrapeTeletalk } from './sources/teletalk.js';
import { scrapeBpsc } from './sources/bpsc.js';
import {
  getExistingRenderedPages,
  pruneUnusedCircularImages,
  renderPdfPagesToJpeg,
} from './lib/pdf-ocr.js';
import { evaluateNotifications, markNotificationSent } from './notify/rules.js';
import {
  deliverWhatsAppMessage,
  formatBootstrapSummaryMessage,
  formatJobAlertMessage,
  type NotificationEnv,
} from './notify/whatsapp.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DATA_DIR = resolve(ROOT, 'data');
const PUBLIC_DATA_DIR = resolve(ROOT, 'public', 'data');
const PUBLIC_CIRCULARS_DIR = resolve(ROOT, 'public', 'circulars');

const JOBS_PATH = resolve(DATA_DIR, 'jobs.json');
const STATE_PATH = resolve(DATA_DIR, 'state.json');
const OCR_CACHE_PATH = resolve(DATA_DIR, 'ocr-cache.json');
const PUBLIC_PAYLOAD_PATH = resolve(PUBLIC_DATA_DIR, 'jobs.json');

async function readJsonFile<T>(path: string, fallback: T): Promise<T> {
  try {
    const raw = await readFile(path, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJsonFile(path: string, data: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(data, null, 2) + '\n', 'utf-8');
}

function sortJobsForDisplay(jobs: JobCircular[], now: Date): JobCircular[] {
  return [...jobs].sort((a, b) => {
    const da = a.closingDate ? (daysUntilDate(a.closingDate, now) ?? 999) : 500;
    const db = b.closingDate ? (daysUntilDate(b.closingDate, now) ?? 999) : 500;
    const aExpired = da < 0;
    const bExpired = db < 0;
    if (aExpired !== bExpired) return aExpired ? 1 : -1;
    if (!aExpired) return da - db; // Upcoming: soonest closing first
    return db - da; // Expired: most recently closed first
  });
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run') || process.env.DRY_RUN === 'true';
  const now = new Date();
  const nowIso = now.toISOString();

  console.log(
    `[BD Govt Job Tracker] Starting scrape at ${formatDhakaDateTime(now)}${dryRun ? ' (DRY RUN)' : ''}`
  );

  const existingJobs = await readJsonFile<JobCircular[]>(JOBS_PATH, []);
  const state = await readJsonFile<PersistedState>(STATE_PATH, {
    bootstrapComplete: false,
    jobs: {},
    recentLogs: [],
  });
  const ocrCache = await readJsonFile<Record<string, OcrCacheEntry>>(OCR_CACHE_PATH, {});

  const sourceStatus: Record<SourceId, SourceStatus> = {
    bdgovtjob: { ok: false, fetched: 0, matched: 0 },
    teletalk: { ok: false, fetched: 0, matched: 0 },
    bpsc: { ok: false, fetched: 0, matched: 0 },
  };

  const incoming: JobCircular[] = [];

  // 1. Scrape bdgovtjob.net first so Teletalk can cross-match rich post-wise qualifications & salary
  let bdJobs: JobCircular[] = [];
  try {
    const res = await scrapeBdGovtJob(now);
    bdJobs = res.jobs;
    incoming.push(...bdJobs);
    sourceStatus.bdgovtjob = { ok: true, fetched: res.fetched, matched: bdJobs.length };
    console.log(`  ✓ bdgovtjob.net: fetched ${res.fetched} posts -> matched ${bdJobs.length} 9th/10th grade circulars`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    sourceStatus.bdgovtjob.error = msg;
    console.error(`  ✗ bdgovtjob.net failed: ${msg}`);
  }

  // 2. Scrape alljobs.teletalk.com.bd (+ cached PDF OCR fallback)
  try {
    const res = await scrapeTeletalk(bdJobs, ocrCache, now);
    incoming.push(...res.jobs);
    sourceStatus.teletalk = { ok: true, fetched: res.fetched, matched: res.jobs.length };
    console.log(`  ✓ alljobs.teletalk.com.bd: fetched ${res.fetched} listings -> matched ${res.jobs.length} 9th/10th grade circulars`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    sourceStatus.teletalk.error = msg;
    console.error(`  ✗ alljobs.teletalk.com.bd failed: ${msg}`);
  }

  // 3. Scrape bpsc.gov.bd
  try {
    const res = await scrapeBpsc(now);
    incoming.push(...res.jobs);
    sourceStatus.bpsc = { ok: true, fetched: res.fetched, matched: res.jobs.length };
    console.log(`  ✓ bpsc.gov.bd: scanned ${res.fetched} rows -> matched ${res.jobs.length} 9th/10th grade circulars`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    sourceStatus.bpsc.error = msg;
    console.error(`  ✗ bpsc.gov.bd failed: ${msg}`);
  }

  const mergedJobs = sortJobsForDisplay(mergeAndDeduplicateJobs(incoming, existingJobs), now);

  // Render preview images for PDF-only circulars (e.g. Teletalk/BPSC) when pdftoppm is available
  for (const job of mergedJobs) {
    if (job.pdfUrl && (!job.circularImages || job.circularImages.length === 0)) {
      const rendered = await renderPdfPagesToJpeg(
        job.pdfUrl,
        PUBLIC_CIRCULARS_DIR,
        job.id,
        4
      );
      if (rendered.length > 0) {
        job.circularImages = rendered;
      } else {
        const cachedImgs = await getExistingRenderedPages(PUBLIC_CIRCULARS_DIR, job.id);
        if (cachedImgs.length > 0) job.circularImages = cachedImgs;
      }
    }
  }
  await pruneUnusedCircularImages(
    PUBLIC_CIRCULARS_DIR,
    mergedJobs.map((j) => j.id)
  );

  const activeJobs = mergedJobs.filter((j) => {
    if (!j.closingDate) return true;
    const d = daysUntilDate(j.closingDate, now);
    return d === null || d >= 0;
  });

  console.log(
    `[Summary] Total stored: ${mergedJobs.length} | Active 9th/10th grade circulars: ${activeJobs.length}`
  );

  // Evaluate notification rules
  const env: NotificationEnv = {
    whatsappPhone: process.env.WHATSAPP_PHONE,
    callmebotApiKey: process.env.WHATSAPP_APIKEY,
    metaWaToken: process.env.META_WA_TOKEN,
    metaWaPhoneId: process.env.META_WA_PHONE_ID,
    ntfyTopic: process.env.NTFY_TOPIC,
    dashboardUrl: process.env.DASHBOARD_URL,
    dryRun,
  };

  const evalResult = evaluateNotifications(mergedJobs, state, now);
  let notificationsSent = 0;
  const newLogs: NotificationLogEntry[] = [];

  if (evalResult.isBootstrap) {
    const summaryMsg = formatBootstrapSummaryMessage(
      evalResult.bootstrapJobs,
      now,
      env.dashboardUrl
    );
    if (dryRun) {
      console.log('\n================ DRY-RUN WHATSAPP PREVIEW (BOOTSTRAP SUMMARY) ================');
      console.log(summaryMsg);
      console.log('==============================================================================');
      // Also print full detailed previews for the top 2 active circulars so user sees exact per-circular alert format
      for (const sampleJob of evalResult.bootstrapJobs.slice(0, 2)) {
        const d = sampleJob.closingDate ? daysUntilDate(sampleJob.closingDate, now) : null;
        const sampleType = d !== null && d <= 2 ? 'remind_2d' : d !== null && d <= 7 ? 'remind_7d' : 'new';
        const detailed = formatJobAlertMessage(
          { type: sampleType, job: sampleJob, daysRemaining: d },
          env.dashboardUrl
        );
        console.log(`\n================ DRY-RUN WHATSAPP PREVIEW (${sampleType.toUpperCase()}) ================`);
        console.log(detailed);
        console.log('===========================================================================');
      }
    } else if (evalResult.bootstrapJobs.length > 0) {
      const res = await deliverWhatsAppMessage(
        summaryMsg,
        'BD Govt Job Tracker Activated',
        env,
        env.dashboardUrl
      );
      newLogs.push({
        timestamp: nowIso,
        type: 'bootstrap',
        jobId: 'bootstrap',
        title: `Activated with ${evalResult.bootstrapJobs.length} active circulars`,
        closingDate: null,
        provider: res.provider,
        status: res.ok ? 'sent' : 'failed',
        error: res.error,
      });
      if (res.ok) {
        notificationsSent++;
        state.bootstrapComplete = true;
        for (const job of evalResult.bootstrapJobs) {
          markNotificationSent(state, job, 'bootstrap', nowIso);
        }
      } else {
        console.warn(`  ⚠ Bootstrap notification not sent: ${res.error}`);
      }
    }
  } else {
    for (const alert of evalResult.alerts) {
      const msg = formatJobAlertMessage(alert, env.dashboardUrl);
      if (dryRun) {
        console.log(`\n================ DRY-RUN WHATSAPP PREVIEW (${alert.type.toUpperCase()}) ================`);
        console.log(msg);
        console.log('===========================================================================');
      }
      const res = await deliverWhatsAppMessage(
        msg,
        `${alert.type}: ${alert.job.organization}`,
        env,
        alert.job.applyUrl ?? alert.job.circularUrl
      );
      newLogs.push({
        timestamp: nowIso,
        type: alert.type,
        jobId: alert.job.id,
        title: alert.job.organization,
        closingDate: alert.job.closingDate,
        provider: res.provider,
        status: res.ok ? 'sent' : 'failed',
        error: res.error,
      });
      if (res.ok) {
        notificationsSent++;
        if (!dryRun) {
          markNotificationSent(state, alert.job, alert.type, nowIso);
        }
      } else {
        console.warn(`  ⚠ Notification failed for ${alert.job.id}: ${res.error}`);
      }
    }
  }

  state.recentLogs = [...newLogs, ...state.recentLogs].slice(0, 60);

  const meta: ScraperRunMeta = {
    lastRunAt: nowIso,
    lastRunBst: formatDhakaDateTime(now),
    sourceStatus,
    totalActive: activeJobs.length,
    totalStored: mergedJobs.length,
    notificationsSentThisRun: notificationsSent,
    recentLogs: state.recentLogs.slice(0, 25),
  };

  const publicPayload: PublicJobsPayload = {
    meta,
    jobs: mergedJobs,
    notificationState: state.jobs,
  };

  await writeJsonFile(JOBS_PATH, mergedJobs);
  await writeJsonFile(OCR_CACHE_PATH, ocrCache);
  if (!dryRun) {
    await writeJsonFile(STATE_PATH, state);
  }
  await writeJsonFile(PUBLIC_PAYLOAD_PATH, publicPayload);

  console.log(`[Done] Saved ${mergedJobs.length} circulars to data/jobs.json & public/data/jobs.json.`);
}

main().catch((err) => {
  console.error('Fatal scraper error:', err);
  process.exit(1);
});
