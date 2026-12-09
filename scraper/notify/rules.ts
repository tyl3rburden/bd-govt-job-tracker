import type {
  JobCircular,
  NotificationRecord,
  PersistedState,
} from '../../shared/types.js';
import { daysUntilDate } from '../lib/bengali.js';

export type AlertType = 'new' | 'remind_7d' | 'remind_2d';

export interface PendingAlert {
  type: AlertType;
  job: JobCircular;
  daysRemaining: number | null;
}

export interface NotificationEvaluation {
  isBootstrap: boolean;
  bootstrapJobs: JobCircular[];
  alerts: PendingAlert[];
}

/**
 * Evaluates which WhatsApp notifications should be sent on today's 10:00 AM BST run.
 *
 * Rules:
 *  - Expired circulars (daysRemaining < 0) are never notified.
 *  - If a circular's closingDate was extended compared to lastClosingDateNotified,
 *    remind_7d and remind_2d flags are reset so fresh reminders fire for the new deadline.
 *  - First run (bootstrapComplete === false): seeds existing active circulars into state
 *    and sends a single bootstrap summary instead of flooding individual alerts.
 *  - Subsequent runs:
 *      1. `new`: circular hasn't been notified as new yet.
 *      2. `remind_7d`: closingDate is 3..7 days away (target: 7 days), remind7dSentAt not set,
 *         and not already alerted as `new` in the exact same run.
 *      3. `remind_2d`: closingDate is 0..2 days away (target: 2 days), remind2dSentAt not set,
 *         and not already alerted as `new` in the exact same run.
 */
export function evaluateNotifications(
  jobs: JobCircular[],
  state: PersistedState,
  now: Date = new Date()
): NotificationEvaluation {
  const activeJobs = jobs.filter((job) => {
    if (!job.closingDate) return true;
    const days = daysUntilDate(job.closingDate, now);
    return days === null || days >= 0;
  });

  if (!state.bootstrapComplete) {
    return {
      isBootstrap: true,
      bootstrapJobs: activeJobs,
      alerts: [],
    };
  }

  const alerts: PendingAlert[] = [];

  for (const job of activeJobs) {
    const days = job.closingDate ? daysUntilDate(job.closingDate, now) : null;
    if (days !== null && days < 0) continue;

    const prev: NotificationRecord | undefined = state.jobs[job.id];
    const deadlineChanged =
      Boolean(prev?.lastClosingDateNotified) &&
      Boolean(job.closingDate) &&
      prev?.lastClosingDateNotified !== job.closingDate;

    const effectiveRecord: NotificationRecord = deadlineChanged
      ? {
          newSentAt: prev?.newSentAt,
          lastClosingDateNotified: job.closingDate,
        }
      : (prev ?? {});

    // 1. New circular alert
    if (!effectiveRecord.newSentAt) {
      alerts.push({ type: 'new', job, daysRemaining: days });
      continue; // Don't double-notify on the exact same morning it was discovered
    }

    // 2. 2-day urgent closing reminder (0..2 days left)
    if (days !== null && days >= 0 && days <= 2 && !effectiveRecord.remind2dSentAt) {
      alerts.push({ type: 'remind_2d', job, daysRemaining: days });
      continue;
    }

    // 3. 7-day closing reminder (3..7 days left; fires at 7d, or catches 6..3d if missed)
    if (days !== null && days >= 3 && days <= 7 && !effectiveRecord.remind7dSentAt) {
      alerts.push({ type: 'remind_7d', job, daysRemaining: days });
    }
  }

  // Sort urgent first: remind_2d -> remind_7d -> new
  const priority: Record<AlertType, number> = {
    remind_2d: 0,
    remind_7d: 1,
    new: 2,
  };
  alerts.sort((a, b) => {
    const pDiff = priority[a.type] - priority[b.type];
    if (pDiff !== 0) return pDiff;
    return (a.daysRemaining ?? 999) - (b.daysRemaining ?? 999);
  });

  return {
    isBootstrap: false,
    bootstrapJobs: [],
    alerts,
  };
}

/**
 * Applies sent notifications onto state (mutates/returns updated copy).
 */
export function markNotificationSent(
  state: PersistedState,
  job: JobCircular,
  type: 'bootstrap' | AlertType,
  nowIso: string
): void {
  const prev = state.jobs[job.id] ?? {};
  const deadlineChanged =
    Boolean(prev.lastClosingDateNotified) &&
    Boolean(job.closingDate) &&
    prev.lastClosingDateNotified !== job.closingDate;

  const next: NotificationRecord = deadlineChanged
    ? {
        newSentAt: prev.newSentAt,
        lastClosingDateNotified: job.closingDate,
      }
    : { ...prev, lastClosingDateNotified: job.closingDate };

  if (type === 'bootstrap' || type === 'new') {
    next.newSentAt = next.newSentAt ?? nowIso;
  } else if (type === 'remind_7d') {
    next.remind7dSentAt = nowIso;
  } else if (type === 'remind_2d') {
    next.remind2dSentAt = nowIso;
  }

  state.jobs[job.id] = next;
}
