import type { JobCircular } from '../../shared/types';

function escapeIcs(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

export function downloadJobIcs(job: JobCircular): void {
  if (!job.closingDate) return;
  const ymd = job.closingDate.replace(/-/g, '');
  const gradesLabel = job.grades.map((g) => `${g}th`).join('/');
  const postsSummary = job.matchingPosts
    .slice(0, 5)
    .map((p) => `- ${p.title} (${p.grade}th Grade${p.salaryScale ? `, ${p.salaryScale}` : ''})`)
    .join('\n');

  const description = [
    `Organization: ${job.organization}`,
    `Grade: ${gradesLabel} Grade`,
    postsSummary ? `Posts:\n${postsSummary}` : '',
    `Circular: ${job.circularUrl}`,
    job.applyUrl ? `Apply Online: ${job.applyUrl}` : '',
    job.pdfUrl ? `Official PDF: ${job.pdfUrl}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//BD Govt Job Tracker//EN',
    'BEGIN:VEVENT',
    `UID:${job.id}@bd-govt-job-tracker`,
    `DTSTART;VALUE=DATE:${ymd}`,
    `DTEND;VALUE=DATE:${ymd}`,
    `SUMMARY:${escapeIcs(`[Deadline] ${job.organization} (${gradesLabel} Grade)`)}`,
    `DESCRIPTION:${escapeIcs(description)}`,
    `URL:${job.applyUrl ?? job.circularUrl}`,
    'BEGIN:VALARM',
    'TRIGGER:-P7D',
    'ACTION:DISPLAY',
    'DESCRIPTION:7 days left to apply for this government job circular!',
    'END:VALARM',
    'BEGIN:VALARM',
    'TRIGGER:-P2D',
    'ACTION:DISPLAY',
    'DESCRIPTION:URGENT: Only 2 days left to apply!',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${job.id}-deadline.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
