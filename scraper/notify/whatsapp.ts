import type { Grade, JobCircular, NotificationLogEntry } from '../../shared/types.js';
import type { AlertType, PendingAlert } from './rules.js';
import { daysUntilDate } from '../lib/bengali.js';

export interface NotificationEnv {
  whatsappPhone?: string;
  callmebotApiKey?: string;
  metaWaToken?: string;
  metaWaPhoneId?: string;
  ntfyTopic?: string;
  dashboardUrl?: string;
  dryRun?: boolean;
}

function truncate(text: string | undefined, maxLen: number): string | undefined {
  if (!text) return undefined;
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen - 1).trimEnd() + '…';
}

function formatGradeLabel(grades: Grade[]): string {
  return grades.map((g) => (g === 9 ? '9th Grade' : '10th Grade')).join(' & ');
}

function formatDateReadable(ymd: string | null): string {
  if (!ymd) return 'See official circular';
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

function formatDaysLeft(days: number | null): string {
  if (days === null) return '';
  if (days === 0) return ' (CLOSES TODAY!)';
  if (days === 1) return ' (1 day left)';
  return ` (${days} days left)`;
}

function alertHeader(type: AlertType, job: JobCircular): string {
  const isBank = job.category === 'bank_mto';
  const tag = isBank
    ? job.isMto
      ? 'BANK MTO / PO'
      : 'BANK JOB'
    : '9th/10th GRADE GOVT JOB';

  switch (type) {
    case 'new':
      return isBank
        ? `🏦 *NEW ${tag} CIRCULAR*`
        : `🆕 *NEW ${tag} CIRCULAR*`;
    case 'remind_7d':
      return `⏰ *7-DAY CLOSING REMINDER — ${tag}*`;
    case 'remind_2d':
      return `🚨 *URGENT: 2-DAY CLOSING REMINDER (${tag})*`;
  }
}

/**
 * Formats a detailed, scannable WhatsApp message for a single circular.
 * Includes: Post Name, Grade, Salary, Required Qualifications, Additional Info,
 * Closing Date, Circular Link, Official PDF, and Apply Online link.
 */
export function formatJobAlertMessage(
  alert: PendingAlert,
  dashboardUrl?: string
): string {
  const { job, type, daysRemaining } = alert;
  const isBank = job.category === 'bank_mto';
  const categoryLine = isBank
    ? `🏷️ *Track:* ${job.isMto ? 'MTO / Probationary / Trainee Officer' : 'Bank Job'}${job.bankType === 'govt_bank' ? ' (Govt Bank)' : job.bankType === 'nbfi' ? ' (NBFI)' : ' (Private Bank)'}`
    : `🏷️ *Grade:* ${formatGradeLabel(job.grades)}`;

  const lines: string[] = [
    alertHeader(type, job),
    '',
    `🏛️ *Organization:* ${job.organization}`,
    categoryLine,
    `📅 *Closing Date:* ${formatDateReadable(job.closingDate)}${formatDaysLeft(daysRemaining)}`,
  ];

  if (job.allClosingDates && job.allClosingDates.length > 1) {
    lines.push(
      `📆 *All Deadlines:* ${job.allClosingDates.map((d) => formatDateReadable(d)).join(', ')}`
    );
  }

  // Matching 9th/10th grade posts (detailed)
  const MAX_POSTS_IN_MSG = 4;
  if (job.matchingPosts.length > 0) {
    lines.push('', `📋 *Post Details (${job.matchingPosts.length}):*`);
    const shown = job.matchingPosts.slice(0, MAX_POSTS_IN_MSG);
    shown.forEach((post, idx) => {
      const tag = post.isMto
        ? 'MTO/PO'
        : post.grade === 9
          ? '9th Grade'
          : post.grade === 10
            ? '10th Grade'
            : 'Bank Post';
      const vac = post.vacancies ? ` | Vacancies: ${post.vacancies}` : '';
      lines.push(`${idx + 1}. *${post.title}* (${tag}${vac})`);
      const salary =
        post.salaryScale ??
        job.additionalInfo?.salarySummary ??
        (post.grade === 9
          ? 'Grade-9 National Pay Scale'
          : post.grade === 10
            ? 'Grade-10 National Pay Scale'
            : 'As per Bank Pay Scale');
      lines.push(`   💰 *Salary:* ${truncate(salary, 110)}`);
      const qual = post.qualification ?? job.additionalInfo?.qualificationSummary;
      if (qual) {
        lines.push(`   🎓 *Qualification:* ${truncate(qual, 180)}`);
      } else {
        lines.push(`   🎓 *Qualification:* See official circular`);
      }
      if (post.ageLimit) {
        lines.push(`   👤 *Age:* ${truncate(post.ageLimit, 70)}`);
      }
      if (post.experience) {
        lines.push(`   💼 *Experience:* ${truncate(post.experience, 110)}`);
      }
    });

    if (job.matchingPosts.length > MAX_POSTS_IN_MSG) {
      lines.push(
        `   _+ ${job.matchingPosts.length - MAX_POSTS_IN_MSG} more 9th/10th grade post(s) in the circular_`
      );
    }
  } else {
    lines.push('', `📋 *Circular:* ${job.title}`);
    if (job.additionalInfo?.salarySummary) {
      lines.push(`💰 *Salary:* ${truncate(job.additionalInfo.salarySummary, 110)}`);
    }
    if (job.additionalInfo?.qualificationSummary) {
      lines.push(`🎓 *Qualification:* ${truncate(job.additionalInfo.qualificationSummary, 180)}`);
    }
  }

  // Additional info block
  const info = job.additionalInfo;
  const extras: string[] = [];
  if (job.totalVacancies) extras.push(`• *Total Vacancies:* ${job.totalVacancies}`);
  if (info?.applicationFee) extras.push(`• *Application Fee:* ${truncate(info.applicationFee, 90)}`);
  if (info?.ageLimit) extras.push(`• *Age Limit:* ${truncate(info.ageLimit, 90)}`);
  if (info?.applyMethod) extras.push(`• *Apply Method:* ${truncate(info.applyMethod, 80)}`);
  if (info?.location) extras.push(`• *Location:* ${truncate(info.location, 70)}`);
  if (info?.districtEligibility) {
    extras.push(`• *Eligibility:* ${truncate(info.districtEligibility, 90)}`);
  }
  if (info?.notes) extras.push(`• *Note:* ${truncate(info.notes, 110)}`);

  if (extras.length > 0) {
    lines.push('', 'ℹ️ *Additional Info:*', ...extras);
  }

  // Links block
  lines.push('', `📄 *Circular Link:* ${job.circularUrl}`);
  if (job.pdfUrl && job.pdfUrl !== job.circularUrl) {
    lines.push(`📎 *Official PDF:* ${job.pdfUrl}`);
  }
  if (job.applyUrl && job.applyUrl !== job.circularUrl) {
    lines.push(`🌐 *Apply Online:* ${job.applyUrl}`);
  }
  if (dashboardUrl) {
    lines.push(`📱 *Dashboard:* ${dashboardUrl}`);
  }

  return lines.join('\n');
}

/**
 * Formats the one-time activation digest sent on the very first run.
 */
export function formatBootstrapSummaryMessage(
  activeJobs: JobCircular[],
  now: Date,
  dashboardUrl?: string
): string {
  const lines: string[] = [
    '✅ *BD 9th & 10th Grade Govt Job Tracker Activated!*',
    `Found *${activeJobs.length}* active 9th/10th grade circular(s) today. From tomorrow at 10:00 AM BST, you will get detailed alerts for every new circular plus 7-day & 2-day closing reminders.`,
    '',
  ];

  const sorted = [...activeJobs].sort((a, b) => {
    const da = a.closingDate ? (daysUntilDate(a.closingDate, now) ?? 999) : 999;
    const db = b.closingDate ? (daysUntilDate(b.closingDate, now) ?? 999) : 999;
    return da - db;
  });

  for (const [i, job] of sorted.slice(0, 8).entries()) {
    const days = job.closingDate ? daysUntilDate(job.closingDate, now) : null;
    const postPreview = job.matchingPosts
      .slice(0, 2)
      .map((p) => p.title)
      .join(', ');
    const badge =
      job.category === 'bank_mto'
        ? job.isMto
          ? 'Bank MTO/PO'
          : 'Bank Job'
        : formatGradeLabel(job.grades);
    lines.push(
      `${i + 1}. *${job.organization}* [${badge}]` +
        (postPreview ? `\n   📌 ${truncate(postPreview, 80)}` : '') +
        `\n   📅 Closes: ${formatDateReadable(job.closingDate)}${formatDaysLeft(days)}` +
        `\n   📄 ${job.circularUrl}`
    );
  }

  if (sorted.length > 8) {
    lines.push(`_+ ${sorted.length - 8} more active circular(s) on your dashboard_`);
  }
  if (dashboardUrl) {
    lines.push('', `📱 *Open Full Dashboard:* ${dashboardUrl}`);
  }

  return lines.join('\n');
}

export function formatBankBootstrapSummaryMessage(
  bankJobs: JobCircular[],
  now: Date,
  dashboardUrl?: string
): string {
  const lines: string[] = [
    '🏦 *Bangladesh Bank & MTO Jobs Section Added!*',
    `Tracking *${bankJobs.length}* active MTO / PO / Govt Bank circular(s) right now. You will receive instant alerts for new MTO & Govt Bank circulars plus 7-day & 2-day closing reminders.`,
    '',
  ];

  const sorted = [...bankJobs].sort((a, b) => {
    const da = a.closingDate ? (daysUntilDate(a.closingDate, now) ?? 999) : 999;
    const db = b.closingDate ? (daysUntilDate(b.closingDate, now) ?? 999) : 999;
    return da - db;
  });

  for (const [i, job] of sorted.slice(0, 8).entries()) {
    const days = job.closingDate ? daysUntilDate(job.closingDate, now) : null;
    const badge = job.isMto ? 'MTO/PO' : 'Govt Bank';
    lines.push(
      `${i + 1}. *${job.organization}* [${badge}] — ${truncate(job.title, 55)}` +
        `\n   📅 Closes: ${formatDateReadable(job.closingDate)}${formatDaysLeft(days)}` +
        `\n   📄 ${job.circularUrl}`
    );
  }

  if (sorted.length > 8) {
    lines.push(`_+ ${sorted.length - 8} more bank circular(s) on your dashboard_`);
  }
  if (dashboardUrl) {
    lines.push('', `📱 *Open Bank & MTO Tab:* ${dashboardUrl}`);
  }
  return lines.join('\n');
}

/**
 * Splits a long WhatsApp message cleanly at newline boundaries to stay safe for CallMeBot URL limits.
 */
export function splitMessageChunks(text: string, maxChars = 1450): string[] {
  if (text.length <= maxChars) return [text];
  const lines = text.split('\n');
  const chunks: string[] = [];
  let current = '';

  for (const line of lines) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > maxChars && current) {
      chunks.push(current);
      current = line;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendViaCallMeBot(
  phone: string,
  apiKey: string,
  message: string
): Promise<void> {
  const cleanPhone = phone.replace(/[^\d+]/g, '');
  const chunks = splitMessageChunks(message, 1450);

  for (let i = 0; i < chunks.length; i++) {
    const params = new URLSearchParams({
      phone: cleanPhone,
      text: chunks[i],
      apikey: apiKey,
    });
    const url = `https://api.callmebot.com/whatsapp.php?${params.toString()}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    const body = await res.text();
    if (!res.ok || /error|invalid|apikey/i.test(body)) {
      throw new Error(`CallMeBot error (HTTP ${res.status}): ${body.slice(0, 140)}`);
    }
    if (i < chunks.length - 1) {
      await sleep(3000);
    }
  }
}

async function sendViaMetaCloudApi(
  phone: string,
  token: string,
  phoneNumberId: string,
  message: string
): Promise<void> {
  const to = phone.replace(/\D/g, '');
  const chunks = splitMessageChunks(message, 3800);
  for (let i = 0; i < chunks.length; i++) {
    const res = await fetch(
      `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to,
          type: 'text',
          text: { preview_url: true, body: chunks[i] },
        }),
      }
    );
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Meta Cloud API HTTP ${res.status}: ${body.slice(0, 160)}`);
    }
    if (i < chunks.length - 1) await sleep(1500);
  }
}

async function sendViaNtfy(
  topic: string,
  title: string,
  message: string,
  clickUrl?: string
): Promise<void> {
  // Node fetch requires HTTP headers to be ISO-8859-1 safe; encode UTF-8 title per RFC 2047 (supported by ntfy)
  const safeTitle = /[^\x20-\x7e]/.test(title)
    ? `=?UTF-8?B?${Buffer.from(title, 'utf-8').toString('base64')}?=`
    : title;

  // Convert WhatsApp *bold* markers to standard Markdown **bold** for ntfy mobile app
  const mdBody = message.replace(/(^|\s)\*([^*\n]+)\*/g, '$1**$2**');

  const headers: Record<string, string> = {
    Title: safeTitle,
    Priority: 'high',
    Tags: 'briefcase,bangladesh',
    Markdown: 'yes',
  };
  if (clickUrl && /^https?:\/\//i.test(clickUrl)) {
    headers.Click = clickUrl;
  }

  const res = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
    method: 'POST',
    headers,
    body: mdBody,
  });
  if (!res.ok) {
    throw new Error(`ntfy.sh HTTP ${res.status}`);
  }
}

export interface SendResult {
  ok: boolean;
  provider: NotificationLogEntry['provider'];
  error?: string;
}

export async function deliverWhatsAppMessage(
  message: string,
  shortTitle: string,
  env: NotificationEnv,
  clickUrl?: string
): Promise<SendResult> {
  if (env.dryRun) {
    return { ok: true, provider: 'dry_run' };
  }

  let primaryError: string | undefined;

  // 1. Primary: Meta Cloud API if explicitly configured
  if (env.metaWaToken && env.metaWaPhoneId && env.whatsappPhone) {
    try {
      await sendViaMetaCloudApi(
        env.whatsappPhone,
        env.metaWaToken,
        env.metaWaPhoneId,
        message
      );
      return { ok: true, provider: 'meta_cloud' };
    } catch (err) {
      primaryError = err instanceof Error ? err.message : String(err);
    }
  }

  // 2. Primary (Default): CallMeBot WhatsApp API
  if (env.whatsappPhone && env.callmebotApiKey) {
    try {
      await sendViaCallMeBot(env.whatsappPhone, env.callmebotApiKey, message);
      return { ok: true, provider: 'callmebot' };
    } catch (err) {
      primaryError = err instanceof Error ? err.message : String(err);
    }
  }

  // 3. Optional backup: ntfy.sh push notification if WhatsApp failed or wasn't configured
  if (env.ntfyTopic) {
    try {
      await sendViaNtfy(env.ntfyTopic, shortTitle, message, clickUrl ?? env.dashboardUrl);
      return { ok: true, provider: 'ntfy' };
    } catch (err) {
      const ntfyErr = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        provider: 'ntfy',
        error: primaryError ? `${primaryError}; ntfy: ${ntfyErr}` : ntfyErr,
      };
    }
  }

  return {
    ok: false,
    provider: 'callmebot',
    error:
      primaryError ??
      'No notification secrets configured (set WHATSAPP_PHONE & WHATSAPP_APIKEY in GitHub Secrets).',
  };
}
