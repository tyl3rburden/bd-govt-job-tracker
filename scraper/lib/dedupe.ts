import type { Grade, GradePost, JobCircular, SourceId } from '../../shared/types.js';
import { normalizeWhitespace } from './bengali.js';

export function extractTeletalkHost(url?: string): string | null {
  if (!url) return null;
  try {
    const u = new URL(url.startsWith('http') ? url : `https://${url}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host.endsWith('.teletalk.com.bd') && host !== 'alljobs.teletalk.com.bd') {
      return host;
    }
  } catch {
    // ignore malformed url
  }
  return null;
}

function normalizeOrgKey(org: string): string {
  return normalizeWhitespace(org)
    .toLowerCase()
    .replace(/job circular.*$/i, '')
    .replace(/নিয়োগ বিজ্ঞপ্তি.*$/u, '')
    .replace(/নিয়োগ বিজ্ঞপ্তি.*$/u, '')
    .replace(/[^a-z0-9\u0980-\u09ff]+/giu, ' ')
    .trim();
}

function dedupePosts(posts: GradePost[]): GradePost[] {
  const map = new Map<string, GradePost>();
  for (const post of posts) {
    const key = `${post.grade}:${normalizeWhitespace(post.title).toLowerCase()}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, post);
    } else {
      map.set(key, {
        title: existing.title.length >= post.title.length ? existing.title : post.title,
        grade: existing.grade,
        vacancies: existing.vacancies ?? post.vacancies,
        salaryScale: existing.salaryScale ?? post.salaryScale,
        qualification:
          (existing.qualification?.length ?? 0) >= (post.qualification?.length ?? 0)
            ? existing.qualification
            : post.qualification,
        ageLimit: existing.ageLimit ?? post.ageLimit,
        experience: existing.experience ?? post.experience,
      });
    }
  }
  return [...map.values()];
}

function mergeCirculars(primary: JobCircular, secondary: JobCircular): JobCircular {
  const grades = [...new Set<Grade>([...primary.grades, ...secondary.grades])].sort(
    (a, b) => a - b
  ) as Grade[];
  const sources = [...new Set<SourceId>([...primary.sources, ...secondary.sources])];
  const allClosingDates = [
    ...new Set([
      ...(primary.allClosingDates ?? []),
      ...(secondary.allClosingDates ?? []),
      ...(primary.closingDate ? [primary.closingDate] : []),
      ...(secondary.closingDate ? [secondary.closingDate] : []),
    ]),
  ].sort();

  const mergedInfo = {
    ...(secondary.additionalInfo ?? {}),
    ...(primary.additionalInfo ?? {}),
  };

  // Prefer bdgovtjob's rich post qualifications/salary if available, while keeping Teletalk's official PDF & exact deadline
  return {
    ...primary,
    category: primary.category ?? secondary.category,
    isMto: Boolean(primary.isMto || secondary.isMto) || undefined,
    bankType: primary.bankType ?? secondary.bankType,
    titleBn: primary.titleBn ?? secondary.titleBn,
    grades,
    matchingPosts: dedupePosts([...primary.matchingPosts, ...secondary.matchingPosts]),
    totalVacancies: primary.totalVacancies ?? secondary.totalVacancies,
    publishedDate: primary.publishedDate ?? secondary.publishedDate,
    closingDate: primary.closingDate ?? secondary.closingDate,
    allClosingDates: allClosingDates.length > 0 ? allClosingDates : undefined,
    closingDateRaw: primary.closingDateRaw ?? secondary.closingDateRaw,
    applyUrl: primary.applyUrl ?? secondary.applyUrl,
    pdfUrl: primary.pdfUrl ?? secondary.pdfUrl,
    circularImages: primary.circularImages ?? secondary.circularImages,
    additionalInfo: Object.keys(mergedInfo).length > 0 ? mergedInfo : undefined,
    sources,
    firstSeenAt:
      primary.firstSeenAt < secondary.firstSeenAt ? primary.firstSeenAt : secondary.firstSeenAt,
    lastSeenAt:
      primary.lastSeenAt > secondary.lastSeenAt ? primary.lastSeenAt : secondary.lastSeenAt,
  };
}

/**
 * Deduplicates and merges job circulars across bdgovtjob, teletalk, and bpsc.
 * Priority order: bdgovtjob (richest post-wise qualifications & salary) merged with teletalk (official PDF & ISO deadline) and bpsc.
 */
export function mergeAndDeduplicateJobs(
  incoming: JobCircular[],
  existing: JobCircular[]
): JobCircular[] {
  const existingById = new Map<string, JobCircular>();
  for (const job of existing) {
    existingById.set(job.id, job);
  }

  // Group incoming by match keys
  const merged: JobCircular[] = [];

  for (const item of incoming) {
    const itemHost = extractTeletalkHost(item.applyUrl) ?? extractTeletalkHost(item.circularUrl);
    const itemOrg = normalizeOrgKey(item.organization);

    const matchIdx = merged.findIndex((other) => {
      if ((other.category ?? 'govt_grade_9_10') !== (item.category ?? 'govt_grade_9_10')) {
        return false;
      }
      if (other.id === item.id) return true;
      const otherHost =
        extractTeletalkHost(other.applyUrl) ?? extractTeletalkHost(other.circularUrl);
      if (itemHost && otherHost && itemHost === otherHost) {
        // Same Teletalk sub-portal and same or close closing date
        if (!item.closingDate || !other.closingDate || item.closingDate === other.closingDate) {
          return true;
        }
      }
      const otherOrg = normalizeOrgKey(other.organization);
      if (
        itemOrg.length >= 6 &&
        otherOrg.length >= 6 &&
        (itemOrg === otherOrg || itemOrg.includes(otherOrg) || otherOrg.includes(itemOrg)) &&
        item.closingDate &&
        other.closingDate &&
        item.closingDate === other.closingDate
      ) {
        return true;
      }
      return false;
    });

    if (matchIdx === -1) {
      // Preserve firstSeenAt if already in existing history
      const prev = existingById.get(item.id);
      merged.push(prev ? { ...item, firstSeenAt: prev.firstSeenAt } : item);
    } else {
      const existingMerged = merged[matchIdx];
      // Prefer whichever has richer matchingPosts (with qualifications) as primary
      const itemRich = item.matchingPosts.some((p) => p.qualification);
      const otherRich = existingMerged.matchingPosts.some((p) => p.qualification);
      merged[matchIdx] =
        itemRich && !otherRich
          ? mergeCirculars(item, existingMerged)
          : mergeCirculars(existingMerged, item);
    }
  }

  // Retain recently seen historical circulars from existing list (up to 45 days after closing)
  // so the PWA can show "Expired" tab and notification history stays meaningful.
  const mergedIds = new Set(merged.map((j) => j.id));
  const cutoffMs = Date.now() - 45 * 86_400_000;
  for (const old of existing) {
    if (mergedIds.has(old.id)) continue;
    const lastSeen = Date.parse(old.lastSeenAt);
    if (!Number.isNaN(lastSeen) && lastSeen >= cutoffMs) {
      merged.push(old);
    }
  }

  return merged;
}
