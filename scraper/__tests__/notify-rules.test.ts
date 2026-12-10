import { describe, expect, it, vi } from 'vitest';
import type { JobCircular, PersistedState } from '../../shared/types.js';
import { evaluateNotifications, markNotificationSent } from '../notify/rules.js';
import {
  deliverWhatsAppMessage,
  formatJobAlertMessage,
  splitMessageChunks,
} from '../notify/whatsapp.js';
import { classifyBankType, isMtoTitleOrText } from '../sources/bdgovtjob.js';
import { isBankOrNbfiEmployer } from '../sources/bdjobs-bank.js';

function makeJob(overrides: Partial<JobCircular> = {}): JobCircular {
  return {
    id: 'bdgovtjob-101',
    title: 'JnU Job Circular 2026',
    organization: 'Jagannath University',
    grades: [9],
    matchingPosts: [
      {
        title: 'Lecturer (Chinese Language)',
        grade: 9,
        vacancies: '01',
        salaryScale: '44,000-1,05,900/- (Grade-09)',
        qualification: 'Honours & Masters with CGPA 3.50/4.00',
        ageLimit: 'As per circular',
      },
    ],
    totalVacancies: '03',
    closingDate: '2026-12-30',
    circularUrl: 'https://bdgovtjob.net/jagannath-university-job-circular/',
    applyUrl: 'https://www.job.jnu.ac.bd',
    additionalInfo: {
      applicationFee: '600/- BDT',
      applyMethod: 'Online & Hardcopy',
    },
    sources: ['bdgovtjob'],
    firstSeenAt: '2026-12-09T04:00:00.000Z',
    lastSeenAt: '2026-12-09T04:00:00.000Z',
    ...overrides,
  };
}

describe('notification rules & message formatting', () => {
  const now10amBst = new Date('2026-12-10T04:00:00.000Z'); // 2026-12-10 10:00 AM BST

  it('triggers bootstrap mode on very first run without spamming individual alerts', () => {
    const state: PersistedState = { bootstrapComplete: false, jobs: {}, recentLogs: [] };
    const res = evaluateNotifications([makeJob()], state, now10amBst);
    expect(res.isBootstrap).toBe(true);
    expect(res.bootstrapJobs).toHaveLength(1);
    expect(res.alerts).toHaveLength(0);
  });

  it('triggers new, 7-day, and 2-day alerts cleanly without duplicates', () => {
    const state: PersistedState = { bootstrapComplete: true, jobs: {}, recentLogs: [] };
    const job = makeJob({ closingDate: '2026-12-20' });

    // Day 1 (Dec 10, 10 days left) -> NEW alert
    let res = evaluateNotifications([job], state, now10amBst);
    expect(res.alerts.map((a) => a.type)).toEqual(['new']);
    markNotificationSent(state, job, 'new', now10amBst.toISOString());

    // Day 2 (Dec 11, 9 days left) -> no alert
    res = evaluateNotifications([job], state, new Date('2026-12-11T04:00:00.000Z'));
    expect(res.alerts).toHaveLength(0);

    // Day 4 (Dec 13, 7 days left) -> 7-day reminder
    res = evaluateNotifications([job], state, new Date('2026-12-13T04:00:00.000Z'));
    expect(res.alerts.map((a) => a.type)).toEqual(['remind_7d']);
    markNotificationSent(state, job, 'remind_7d', '2026-12-13T04:00:00.000Z');

    // Day 5 (Dec 14, 6 days left) -> already sent 7d, so no alert
    res = evaluateNotifications([job], state, new Date('2026-12-14T04:00:00.000Z'));
    expect(res.alerts).toHaveLength(0);

    // Day 9 (Dec 18, 2 days left) -> 2-day reminder
    res = evaluateNotifications([job], state, new Date('2026-12-18T04:00:00.000Z'));
    expect(res.alerts.map((a) => a.type)).toEqual(['remind_2d']);
    markNotificationSent(state, job, 'remind_2d', '2026-12-18T04:00:00.000Z');

    // Day 10 (Dec 19, 1 day left) -> already sent 2d, so no duplicate
    res = evaluateNotifications([job], state, new Date('2026-12-19T04:00:00.000Z'));
    expect(res.alerts).toHaveLength(0);
  });

  it('never notifies expired circulars', () => {
    const state: PersistedState = { bootstrapComplete: true, jobs: {}, recentLogs: [] };
    const expired = makeJob({ closingDate: '2026-12-08' });
    const res = evaluateNotifications([expired], state, now10amBst);
    expect(res.alerts).toHaveLength(0);
  });

  it('resets 7d and 2d reminders if an organization extends the closing date', () => {
    const state: PersistedState = {
      bootstrapComplete: true,
      jobs: {
        'bdgovtjob-101': {
          newSentAt: '2026-12-01T04:00:00.000Z',
          remind7dSentAt: '2026-12-05T04:00:00.000Z',
          remind2dSentAt: '2026-12-10T04:00:00.000Z',
          lastClosingDateNotified: '2026-12-12',
        },
      },
      recentLogs: [],
    };
    const extended = makeJob({ closingDate: '2026-12-17' }); // 7 days from Dec 10!
    const res = evaluateNotifications([extended], state, now10amBst);
    expect(res.alerts.map((a) => a.type)).toEqual(['remind_7d']);
  });

  it('formats WhatsApp alert containing post name, grade, salary, qualification, additional info, and circular link', () => {
    const job = makeJob();
    const msg = formatJobAlertMessage(
      { type: 'new', job, daysRemaining: 20 },
      'https://example.github.io/bd-govt-job-tracker/'
    );
    expect(msg).toContain('Lecturer (Chinese Language)');
    expect(msg).toContain('9th Grade');
    expect(msg).toContain('44,000-1,05,900/-');
    expect(msg).toContain('Honours & Masters');
    expect(msg).toContain('600/- BDT');
    expect(msg).toContain('https://bdgovtjob.net/jagannath-university-job-circular/');
    expect(msg).toContain('https://www.job.jnu.ac.bd');
  });

  it('splits long WhatsApp messages cleanly at newline boundaries', () => {
    const longMsg = Array.from({ length: 40 }, (_, i) => `Line ${i + 1}: 9th Grade Circular Detail`).join('\n');
    const chunks = splitMessageChunks(longMsg, 300);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(300);
    }
    expect(chunks.join('\n')).toBe(longMsg);
  });

  it('encodes Bengali titles safely for ntfy.sh HTTP headers and converts bold markdown', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const res = await deliverWhatsAppMessage(
        '🆕 *NEW*\n🏛️ *Org:* জাতীয় নিরাপত্তা গোয়েন্দা',
        'new: জাতীয় নিরাপত্তা গোয়েন্দা',
        { ntfyTopic: 'test-topic-910' },
        'https://ndr.teletalk.com.bd'
      );
      expect(res).toEqual({ ok: true, provider: 'ntfy' });
      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers.Title).toMatch(/^=\?UTF-8\?B\?/);
      expect(headers.Click).toBe('https://ndr.teletalk.com.bd');
      expect(headers.Markdown).toBe('yes');
      expect(init.body).toContain('**NEW**');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('detects Bank MTO/PO positions and filters out non-bank Blood/Food Bank listings', () => {
    expect(isMtoTitleOrText('Management Trainee Officer (MTO) - 2026')).toBe(true);
    expect(isMtoTitleOrText('Probationary Officer (PO) Recruitment')).toBe(true);
    expect(isMtoTitleOrText('ম্যানেজমেন্ট ট্রেইনি অফিসার পদে নিয়োগ')).toBe(true);
    expect(isMtoTitleOrText('Branch Relationship Manager')).toBe(false);

    expect(classifyBankType('Rupali Bank PLC')).toBe('govt_bank');
    expect(classifyBankType('Trust Bank PLC')).toBe('private_bank');
    expect(classifyBankType('IPDC Finance PLC')).toBe('nbfi');

    expect(
      isBankOrNbfiEmployer({
        Jobid: '1',
        companyName: 'Aalok Healthcare & Hospital',
        jobTitle: 'Medical Technologist - Blood Bank',
        Cat_id: 11,
      })
    ).toBe(false);
    expect(
      isBankOrNbfiEmployer({
        Jobid: '3',
        companyName: 'Esquire Knit Composite PLC',
        jobTitle: 'Management Trainee - SCM/IE Department',
        Cat_id: 6,
      })
    ).toBe(false);
    expect(
      isBankOrNbfiEmployer({
        Jobid: '2',
        companyName: 'BRAC Bank PLC',
        jobTitle: 'Management Trainee',
        Cat_id: 2,
      })
    ).toBe(true);
  });

  it('bootstraps newly added Bank & MTO section without spamming individual alerts', () => {
    const state: PersistedState = {
      bootstrapComplete: true,
      bankBootstrapComplete: false,
      jobs: {},
      recentLogs: [],
    };
    const mtoJob = makeJob({
      id: 'bank-bdgovtjob-999',
      category: 'bank_mto',
      isMto: true,
      bankType: 'private_bank',
      grades: [],
      organization: 'Trust Bank PLC',
    });
    const nonMtoPrivate = makeJob({
      id: 'bdjobs-bank-888',
      category: 'bank_mto',
      isMto: false,
      bankType: 'private_bank',
      grades: [],
      organization: 'City Bank PLC',
    });
    const res = evaluateNotifications([mtoJob, nonMtoPrivate], state, now10amBst);
    expect(res.isBankBootstrap).toBe(true);
    expect(res.bankBootstrapJobs.map((j) => j.id)).toEqual(['bank-bdgovtjob-999']);
    expect(res.alerts).toHaveLength(0);
  });
});
