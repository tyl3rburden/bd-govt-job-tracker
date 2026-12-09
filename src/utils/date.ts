export type UrgencyLevel = 'expired' | 'urgent' | 'soon' | 'active' | 'unknown';

export function getDhakaTodayYmd(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

export function getDaysRemaining(closingDate: string | null): number | null {
  if (!closingDate || !/^\d{4}-\d{2}-\d{2}$/.test(closingDate)) return null;
  const today = getDhakaTodayYmd();
  const [ty, tm, td] = today.split('-').map(Number);
  const [gy, gm, gd] = closingDate.split('-').map(Number);
  return Math.round((Date.UTC(gy, gm - 1, gd) - Date.UTC(ty, tm - 1, td)) / 86_400_000);
}

export function getUrgency(days: number | null): UrgencyLevel {
  if (days === null) return 'unknown';
  if (days < 0) return 'expired';
  if (days <= 2) return 'urgent';
  if (days <= 7) return 'soon';
  return 'active';
}

export function formatDisplayDate(ymd: string | null | undefined): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return 'See circular';
  const [y, m, d] = ymd.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function formatCountdownLabel(days: number | null): string {
  if (days === null) return 'Check PDF';
  if (days < 0) return `Closed ${Math.abs(days)}d ago`;
  if (days === 0) return 'Closes Today!';
  if (days === 1) return '1 day left';
  return `${days} days left`;
}
