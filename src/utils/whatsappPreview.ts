import type { JobCircular } from '../../shared/types';
import { formatCountdownLabel, formatDisplayDate, getDaysRemaining } from './date';

function truncate(text: string | undefined, maxLen: number): string | undefined {
  if (!text) return undefined;
  const cleaned = text.replace(/\s+/g, ' ').trim();
  return cleaned.length <= maxLen ? cleaned : cleaned.slice(0, maxLen - 1).trimEnd() + '…';
}

export function buildWhatsAppPreview(
  job: JobCircular,
  kind: 'new' | 'remind_7d' | 'remind_2d' = 'new'
): string {
  const days = getDaysRemaining(job.closingDate);
  const isBank = job.category === 'bank_mto';
  const tag = isBank
    ? job.isMto
      ? 'BANK MTO / PO'
      : 'BANK JOB'
    : '9th/10th GRADE GOVT JOB';
  const header =
    kind === 'remind_2d'
      ? `🚨 *URGENT: 2-DAY CLOSING REMINDER (${tag})*`
      : kind === 'remind_7d'
        ? `⏰ *7-DAY CLOSING REMINDER — ${tag}*`
        : isBank
          ? `🏦 *NEW ${tag} CIRCULAR*`
          : `🆕 *NEW ${tag} CIRCULAR*`;

  const gradesLabel = job.grades.map((g) => (g === 9 ? '9th Grade' : '10th Grade')).join(' & ');
  const trackLine = isBank
    ? `🏷️ *Track:* ${job.isMto ? 'MTO / Probationary / Trainee Officer' : 'Bank Job'}${job.bankType === 'govt_bank' ? ' (Govt Bank)' : job.bankType === 'nbfi' ? ' (NBFI)' : ' (Private Bank)'}`
    : `🏷️ *Grade:* ${gradesLabel}`;

  const lines: string[] = [
    header,
    '',
    `🏛️ *Organization:* ${job.organization}`,
    trackLine,
    `📅 *Closing Date:* ${formatDisplayDate(job.closingDate)}${days !== null ? ` (${formatCountdownLabel(days)})` : ''}`,
  ];

  if (job.allClosingDates && job.allClosingDates.length > 1) {
    lines.push(
      `📆 *All Deadlines:* ${job.allClosingDates.map((d) => formatDisplayDate(d)).join(', ')}`
    );
  }

  if (job.matchingPosts.length > 0) {
    lines.push('', `📋 *Post Details (${job.matchingPosts.length}):*`);
    job.matchingPosts.slice(0, 4).forEach((post, idx) => {
      const postTag = post.isMto
        ? 'MTO/PO'
        : post.grade === 9
          ? '9th Grade'
          : post.grade === 10
            ? '10th Grade'
            : 'Bank Post';
      const vac = post.vacancies ? ` | Vacancies: ${post.vacancies}` : '';
      lines.push(`${idx + 1}. *${post.title}* (${postTag}${vac})`);
      const salary =
        post.salaryScale ??
        job.additionalInfo?.salarySummary ??
        (post.grade ? `${postTag} National Pay Scale` : 'As per Bank Pay Scale');
      lines.push(`   💰 *Salary:* ${truncate(salary, 110)}`);
      const qual = post.qualification ?? job.additionalInfo?.qualificationSummary;
      lines.push(`   🎓 *Qualification:* ${truncate(qual, 180) ?? 'See official circular'}`);
      if (post.ageLimit) lines.push(`   👤 *Age:* ${truncate(post.ageLimit, 70)}`);
      if (post.experience) lines.push(`   💼 *Experience:* ${truncate(post.experience, 110)}`);
    });
    if (job.matchingPosts.length > 4) {
      lines.push(`   _+ ${job.matchingPosts.length - 4} more 9th/10th grade post(s) in the circular_`);
    }
  }

  const info = job.additionalInfo;
  const extras: string[] = [];
  if (job.totalVacancies) extras.push(`• *Total Vacancies:* ${job.totalVacancies}`);
  if (info?.applicationFee) extras.push(`• *Application Fee:* ${truncate(info.applicationFee, 90)}`);
  if (info?.ageLimit) extras.push(`• *Age Limit:* ${truncate(info.ageLimit, 90)}`);
  if (info?.applyMethod) extras.push(`• *Apply Method:* ${truncate(info.applyMethod, 80)}`);
  if (info?.location) extras.push(`• *Location:* ${truncate(info.location, 70)}`);
  if (info?.districtEligibility) extras.push(`• *Eligibility:* ${truncate(info.districtEligibility, 90)}`);
  if (info?.notes) extras.push(`• *Note:* ${truncate(info.notes, 110)}`);

  if (extras.length > 0) {
    lines.push('', 'ℹ️ *Additional Info:*', ...extras);
  }

  lines.push('', `📄 *Circular Link:* ${job.circularUrl}`);
  if (job.pdfUrl && job.pdfUrl !== job.circularUrl) {
    lines.push(`📎 *Official PDF:* ${job.pdfUrl}`);
  }
  if (job.applyUrl && job.applyUrl !== job.circularUrl) {
    lines.push(`🌐 *Apply Online:* ${job.applyUrl}`);
  }

  return lines.join('\n');
}
