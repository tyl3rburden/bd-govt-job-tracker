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
  isBankBootstrap: boolean;
  bankBootstrapJobs: JobCircular[];
  alerts: PendingAlert[];
}

export function isNotifiableJob(job: JobCircular): boolean {
  if ((job.category ?? 'govt_grade_9_10') === 'govt_grade_9_10') {
    return true;
  }
  // For Bank section: notify for MTO/PO/Trainee Officer jobs and State-Owned Banks
  return Boolean(job.isMto || job.bankType === 'govt_bank');
}

/**
 * Evaluates which push/WhatsApp notifications should be sent on today's run.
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
      isBankBootstrap: false,
      bankBootstrapJobs: [],
      alerts: [],
    };
  }

  const bankBootstrapNeeded = !state.bankBootstrapComplete;
  const bankBootstrapJobs = bankBootstrapNeeded
    ? activeJobs.filter((j) => j.category === 'bank_mto' && isNotifiableJob(j))
    : [];

  const alerts: PendingAlert[] = [];

  for (const job of activeJobs) {
    if (!isNotifiableJob(job)) continue;
    // Skip alerting individual bank jobs on the exact run they are being bootstrapped
    if (bankBootstrapNeeded && job.category === 'bank_mto') continue;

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

    if (!effectiveRecord.newSentAt) {
      alerts.push({ type: 'new', job, daysRemaining: days });
      continue;
    }

    if (days !== null && days >= 0 && days <= 2 && !effectiveRecord.remind2dSentAt) {
      alerts.push({ type: 'remind_2d', job, daysRemaining: days });
      continue;
    }

    if (days !== null && days >= 3 && days <= 7 && !effectiveRecord.remind7dSentAt) {
      alerts.push({ type: 'remind_7d', job, daysRemaining: days });
    }
  }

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
    isBankBootstrap: bankBootstrapNeeded && bankBootstrapJobs.length > 0,
    bankBootstrapJobs,
    alerts,
  };
}

/**
 * Applies sent notifications onto state.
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
