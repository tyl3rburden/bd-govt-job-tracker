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
import { scrapeBdGovtBankJobs, scrapeBdGovtJob } from './sources/bdgovtjob.js';
import { scrapeTeletalk } from './sources/teletalk.js';
import { scrapeBpsc } from './sources/bpsc.js';
import { scrapeBdJobsBank } from './sources/bdjobs-bank.js';
import {
  getExistingRenderedPages,
  pruneUnusedCircularImages,
  renderPdfPagesToJpeg,
} from './lib/pdf-ocr.js';
import { evaluateNotifications, markNotificationSent } from './notify/rules.js';
import {
  deliverWhatsAppMessage,
  formatBankBootstrapSummaryMessage,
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
    if (!aExpired) return da - db;
    return db - da;
  });
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run') || process.env.DRY_RUN === 'true';
  const now = new Date();
  const nowIso = now.toISOString();

  console.log(
    `[BD Govt & Bank MTO Tracker] Starting scrape at ${formatDhakaDateTime(now)}${dryRun ? ' (DRY RUN)' : ''}`
  );

  const existingJobs = await readJsonFile<JobCircular[]>(JOBS_PATH, []);
  const state = await readJsonFile<PersistedState>(STATE_PATH, {
    bootstrapComplete: false,
    bankBootstrapComplete: false,
    jobs: {},
    recentLogs: [],
  });
  const ocrCache = await readJsonFile<Record<string, OcrCacheEntry>>(OCR_CACHE_PATH, {});

  const sourceStatus: Record<SourceId, SourceStatus> = {
    bdgovtjob: { ok: false, fetched: 0, matched: 0 },
    teletalk: { ok: false, fetched: 0, matched: 0 },
    bpsc: { ok: false, fetched: 0, matched: 0 },
    bdjobs: { ok: false, fetched: 0, matched: 0 },
  };

  const incoming: JobCircular[] = [];

  // 1. Scrape bdgovtjob.net (both 9th/10th Govt & Bank categories)
  let bdJobs: JobCircular[] = [];
  try {
    const govtRes = await scrapeBdGovtJob(now);
    const bankRes = await scrapeBdGovtBankJobs(now);
    bdJobs = govtRes.jobs;
    incoming.push(...govtRes.jobs, ...bankRes.jobs);
    sourceStatus.bdgovtjob = {
      ok: true,
      fetched: govtRes.fetched + bankRes.fetched,
      matched: govtRes.jobs.length + bankRes.jobs.length,
    };
    console.log(
      `  ✓ bdgovtjob.net: ${govtRes.jobs.length} 9th/10th govt + ${bankRes.jobs.length} bank circulars`
    );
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
    console.log(
      `  ✓ alljobs.teletalk.com.bd: fetched ${res.fetched} listings -> matched ${res.jobs.length} 9th/10th grade circulars`
    );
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
    console.log(
      `  ✓ bpsc.gov.bd: scanned ${res.fetched} rows -> matched ${res.jobs.length} 9th/10th grade circulars`
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    sourceStatus.bpsc.error = msg;
    console.error(`  ✗ bpsc.gov.bd failed: ${msg}`);
  }

  // 4. Scrape api.bdjobs.com for Bank & MTO positions
  try {
    const res = await scrapeBdJobsBank(now);
    incoming.push(...res.jobs);
    sourceStatus.bdjobs = { ok: true, fetched: res.fetched, matched: res.jobs.length };
    const mtoCount = res.jobs.filter((j) => j.isMto).length;
    console.log(
      `  ✓ bdjobs.com: scanned ${res.fetched} listings -> matched ${res.jobs.length} bank jobs (${mtoCount} MTO/PO)`
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    sourceStatus.bdjobs.error = msg;
    console.error(`  ✗ bdjobs.com failed: ${msg}`);
  }

  const mergedJobs = sortJobsForDisplay(mergeAndDeduplicateJobs(incoming, existingJobs), now);

  // Render preview images for PDF-only circulars when pdftoppm is available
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

  const activeGovt = activeJobs.filter((j) => (j.category ?? 'govt_grade_9_10') === 'govt_grade_9_10');
  const activeBank = activeJobs.filter((j) => j.category === 'bank_mto');
  const activeMto = activeBank.filter((j) => j.isMto);

  console.log(
    `[Summary] Total stored: ${mergedJobs.length} | Active Govt 9/10: ${activeGovt.length} | Active Bank: ${activeBank.length} (${activeMto.length} MTO/PO)`
  );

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
      console.log('\n================ DRY-RUN PREVIEW (BOOTSTRAP) ================');
      console.log(summaryMsg);
      console.log('=============================================================');
    } else if (evalResult.bootstrapJobs.length > 0) {
      const res = await deliverWhatsAppMessage(
        summaryMsg,
        'BD Govt & Bank Job Tracker Activated',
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
        state.bankBootstrapComplete = true;
        for (const job of evalResult.bootstrapJobs) {
          markNotificationSent(state, job, 'bootstrap', nowIso);
        }
      }
    }
  } else {
    // One-time bootstrap for newly added Bank & MTO section
    if (evalResult.isBankBootstrap) {
      const bankSummary = formatBankBootstrapSummaryMessage(
        evalResult.bankBootstrapJobs,
        now,
        env.dashboardUrl
      );
      if (dryRun) {
        console.log('\n================ DRY-RUN PREVIEW (BANK MTO BOOTSTRAP) ================');
        console.log(bankSummary);
        console.log('======================================================================');
        const firstMto = evalResult.bankBootstrapJobs.find((j) => j.isMto) ?? evalResult.bankBootstrapJobs[0];
        if (firstMto) {
          console.log('\n================ DRY-RUN PREVIEW (SAMPLE BANK MTO ALERT) ================');
          console.log(
            formatJobAlertMessage(
              {
                type: 'new',
                job: firstMto,
                daysRemaining: firstMto.closingDate ? daysUntilDate(firstMto.closingDate, now) : null,
              },
              env.dashboardUrl
            )
          );
          console.log('=========================================================================');
        }
      } else {
        const res = await deliverWhatsAppMessage(
          bankSummary,
          'Bank & MTO Jobs Section Added',
          env,
          env.dashboardUrl
        );
        newLogs.push({
          timestamp: nowIso,
          type: 'bootstrap',
          jobId: 'bank-bootstrap',
          title: `Bank & MTO section added (${evalResult.bankBootstrapJobs.length} circulars)`,
          closingDate: null,
          provider: res.provider,
          status: res.ok ? 'sent' : 'failed',
          error: res.error,
        });
        if (res.ok) {
          notificationsSent++;
          state.bankBootstrapComplete = true;
          for (const job of evalResult.bankBootstrapJobs) {
            markNotificationSent(state, job, 'bootstrap', nowIso);
          }
        }
      }
    } else if (!state.bankBootstrapComplete) {
      state.bankBootstrapComplete = true;
    }

    for (const alert of evalResult.alerts) {
      const msg = formatJobAlertMessage(alert, env.dashboardUrl);
      if (dryRun) {
        console.log(`\n================ DRY-RUN PREVIEW (${alert.type.toUpperCase()}) ================`);
        console.log(msg);
        console.log('==================================================================');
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
