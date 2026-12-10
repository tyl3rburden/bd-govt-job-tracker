import { useState } from 'react';
import {
  Bookmark,
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  MessageSquare,
  Bell,
  Copy,
  Check,
} from 'lucide-react';
import type { JobCircular, NotificationRecord } from '../../shared/types';
import {
  formatCountdownLabel,
  formatDisplayDate,
  getDaysRemaining,
  getUrgency,
} from '../utils/date';
import { downloadJobIcs } from '../utils/calendar';
import { buildWhatsAppPreview } from '../utils/whatsappPreview';
import { CircularModal } from './CircularModal';

interface JobCardProps {
  job: JobCircular;
  notification?: NotificationRecord;
  isSaved: boolean;
  isApplied: boolean;
  onToggleSave: (id: string) => void;
  onToggleApplied: (id: string) => void;
}

const SOURCE_LABELS: Record<string, string> = {
  bdgovtjob: 'BD Govt Job',
  teletalk: 'AllJobs Teletalk',
  bpsc: 'BPSC',
  bdjobs: 'BDjobs',
};

const BANK_TYPE_LABELS: Record<string, string> = {
  govt_bank: 'Govt Bank',
  private_bank: 'Private Bank',
  nbfi: 'NBFI / Finance',
};

export function JobCard({
  job,
  notification,
  isSaved,
  isApplied,
  onToggleSave,
  onToggleApplied,
}: JobCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [showWaPreview, setShowWaPreview] = useState(false);
  const [copied, setCopied] = useState(false);
  const [viewerState, setViewerState] = useState<{
    open: boolean;
    page: number;
    tab?: 'images' | 'pdf';
  }>({ open: false, page: 0 });

  const days = getDaysRemaining(job.closingDate);
  const urgency = getUrgency(days);

  const urgencyStyles: Record<string, string> = {
    urgent: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
    soon: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
    active: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
    expired: 'bg-slate-800 text-slate-400 border-slate-700',
    unknown: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  };

  const previewKind =
    urgency === 'urgent' ? 'remind_2d' : urgency === 'soon' ? 'remind_7d' : 'new';
  const waText = showWaPreview ? buildWhatsAppPreview(job, previewKind) : '';

  const handleCopyPreview = async () => {
    try {
      await navigator.clipboard.writeText(waText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors on restricted contexts
    }
  };

  return (
    <article
      className={`rounded-2xl border p-4 transition-colors ${
        urgency === 'expired'
          ? 'border-slate-800/80 bg-slate-900/40 opacity-75'
          : urgency === 'urgent'
            ? 'border-rose-500/40 bg-slate-900/90 shadow-lg shadow-rose-950/20'
            : 'border-slate-800 bg-slate-900/80 hover:border-slate-700'
      }`}
    >
      {/* Top badges row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {job.category === 'bank_mto' && job.isMto && (
            <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-xs font-bold text-amber-300 ring-1 ring-amber-500/40">
              MTO / PO
            </span>
          )}
          {job.category === 'bank_mto' && job.bankType && (
            <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-xs font-semibold text-sky-300 ring-1 ring-sky-500/35">
              {BANK_TYPE_LABELS[job.bankType] ?? 'Bank'}
            </span>
          )}
          {job.grades.map((g) => (
            <span
              key={g}
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                g === 9
                  ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/35'
                  : 'bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/35'
              }`}
            >
              {g === 9 ? '9th Grade' : '10th Grade'}
            </span>
          ))}
          {job.sources.map((src) => (
            <span
              key={src}
              className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-300"
            >
              {SOURCE_LABELS[src] ?? src}
            </span>
          ))}
        </div>

        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${urgencyStyles[urgency]}`}
        >
          {formatCountdownLabel(days)}
        </span>
      </div>

      {/* Organization & Title */}
      <div className="mt-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold leading-snug text-white">
            {job.organization}
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-400">{job.title}</p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onToggleSave(job.id)}
            aria-label={isSaved ? 'Remove bookmark' : 'Bookmark circular'}
            className={`rounded-lg p-2 transition-colors ${
              isSaved
                ? 'bg-amber-500/20 text-amber-300'
                : 'bg-slate-800/80 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Bookmark className="h-4 w-4" fill={isSaved ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            onClick={() => onToggleApplied(job.id)}
            aria-label={isApplied ? 'Unmark applied' : 'Mark as applied'}
            className={`rounded-lg p-2 transition-colors ${
              isApplied
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-slate-800/80 text-slate-400 hover:text-slate-200'
            }`}
          >
            <CheckCircle2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Key metadata strip */}
      <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-950/70 p-2.5 text-xs sm:grid-cols-3">
        <div>
          <span className="block text-[11px] text-slate-400">Closing Date</span>
          <span className="font-semibold text-slate-100">
            {formatDisplayDate(job.closingDate)}
          </span>
        </div>
        <div>
          <span className="block text-[11px] text-slate-400">
            {job.category === 'bank_mto' ? 'Posts' : '9th/10th Posts'}
          </span>
          <span className="font-semibold text-slate-100">
            {job.matchingPosts.length} post{job.matchingPosts.length === 1 ? '' : 's'}
            {job.totalVacancies ? ` (${job.totalVacancies})` : ''}
          </span>
        </div>
        {job.additionalInfo?.applicationFee && (
          <div className="col-span-2 sm:col-span-1">
            <span className="block text-[11px] text-slate-400">Application Fee</span>
            <span className="line-clamp-1 font-medium text-slate-200">
              {job.additionalInfo.applicationFee}
            </span>
          </div>
        )}
      </div>

      {/* Additional info badges */}
      {job.additionalInfo && (
        <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11px] text-slate-300">
          {job.additionalInfo.ageLimit && (
            <span className="rounded-md bg-slate-800/70 px-2 py-0.5">
              Age: {job.additionalInfo.ageLimit}
            </span>
          )}
          {job.additionalInfo.applyMethod && (
            <span className="rounded-md bg-slate-800/70 px-2 py-0.5">
              {job.additionalInfo.applyMethod}
            </span>
          )}
          {job.additionalInfo.location && (
            <span className="rounded-md bg-slate-800/70 px-2 py-0.5">
              {job.additionalInfo.location}
            </span>
          )}
        </div>
      )}

      {/* WhatsApp Notification Status Pills */}
      {notification &&
        (notification.newSentAt || notification.remind7dSentAt || notification.remind2dSentAt) && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] text-emerald-300/90">
            <Bell className="h-3 w-3" />
            <span>WhatsApp alerts sent:</span>
            {notification.newSentAt && (
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5">New</span>
            )}
            {notification.remind7dSentAt && (
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">7-day</span>
            )}
            {notification.remind2dSentAt && (
              <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-300">2-day</span>
            )}
          </div>
        )}

      {/* Expandable Matching Posts (Post Name, Grade, Salary, Qualification) */}
      {job.matchingPosts.length > 0 && (
        <div className="mt-3 border-t border-slate-800/80 pt-2.5">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex w-full items-center justify-between text-left text-xs font-semibold text-emerald-400 hover:text-emerald-300"
          >
            <span>
              {expanded ? 'Hide' : 'View'}{' '}
              {job.category === 'bank_mto' ? 'Bank Posts' : '9th/10th Grade Posts'}, Salary &amp;
              Qualifications ({job.matchingPosts.length})
            </span>
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {expanded && (
            <div className="mt-2.5 space-y-2.5">
              {job.matchingPosts.map((post, idx) => (
                <div
                  key={`${post.title}-${idx}`}
                  className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="font-semibold text-white">
                      {idx + 1}. {post.title}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {post.isMto && (
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                          MTO / PO
                        </span>
                      )}
                      {post.grade && (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            post.grade === 9
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-indigo-500/20 text-indigo-300'
                          }`}
                        >
                          Grade {post.grade}
                        </span>
                      )}
                      {post.vacancies && (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                          Vacancies: {post.vacancies}
                        </span>
                      )}
                    </div>
                  </div>

                  {post.salaryScale && (
                    <p className="mt-1.5 text-emerald-300/95">
                      <span className="font-semibold text-slate-400">Salary: </span>
                      {post.salaryScale}
                    </p>
                  )}
                  {post.qualification && (
                    <p className="mt-1 leading-relaxed text-slate-200">
                      <span className="font-semibold text-slate-400">Qualification: </span>
                      {post.qualification}
                    </p>
                  )}
                  {post.ageLimit && (
                    <p className="mt-1 text-slate-300">
                      <span className="font-semibold text-slate-400">Age: </span>
                      {post.ageLimit}
                    </p>
                  )}
                  {post.experience && (
                    <p className="mt-1 text-slate-300">
                      <span className="font-semibold text-slate-400">Experience: </span>
                      {post.experience}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Circular Thumbnail Strip (tap any page to inspect full screen in-app) */}
      {job.circularImages && job.circularImages.length > 0 && (
        <div className="mt-3 flex items-center gap-2 overflow-x-auto pb-1">
          {job.circularImages.slice(0, 4).map((src, idx) => (
            <button
              key={src}
              type="button"
              onClick={() => setViewerState({ open: true, page: idx, tab: 'images' })}
              className="group relative h-16 w-14 shrink-0 overflow-hidden rounded-lg border border-slate-700 bg-slate-950 hover:border-emerald-500"
              title={`View circular page ${idx + 1}`}
            >
              <img
                src={src}
                alt={`Circular page ${idx + 1}`}
                referrerPolicy="no-referrer"
                loading="lazy"
                className="h-full w-full object-cover opacity-90 transition group-hover:scale-105 group-hover:opacity-100"
              />
              <span className="absolute bottom-0.5 right-0.5 rounded bg-black/75 px-1 text-[9px] font-semibold text-white">
                p.{idx + 1}
              </span>
            </button>
          ))}
          {job.circularImages.length > 4 && (
            <button
              type="button"
              onClick={() => setViewerState({ open: true, page: 4, tab: 'images' })}
              className="flex h-16 w-14 shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-700 bg-slate-950/60 text-xs font-semibold text-emerald-300 hover:border-emerald-500"
            >
              +{job.circularImages.length - 4}
            </button>
          )}
        </div>
      )}

      {/* Action Buttons */}
      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        {(job.circularImages?.length || job.pdfUrl) && (
          <button
            type="button"
            onClick={() =>
              setViewerState({
                open: true,
                page: 0,
                tab: job.circularImages?.length ? 'images' : 'pdf',
              })
            }
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600/20 px-3 py-1.5 text-xs font-semibold text-sky-300 ring-1 ring-sky-500/40 hover:bg-sky-600/30"
          >
            <ImageIcon className="h-3.5 w-3.5" />
            {job.circularImages?.length
              ? `View Circular (${job.circularImages.length} ${job.circularImages.length === 1 ? 'pic' : 'pics'})`
              : 'View PDF'}
          </button>
        )}
        {job.applyUrl && (
          <a
            href={job.applyUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Apply Online
          </a>
        )}
        <a
          href={job.circularUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700"
        >
          <FileText className="h-3.5 w-3.5" />
          Source
        </a>
        {job.pdfUrl && (
          <button
            type="button"
            onClick={() => setViewerState({ open: true, page: 0, tab: 'pdf' })}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            PDF
          </button>
        )}
        {job.closingDate && (
          <button
            type="button"
            onClick={() => downloadJobIcs(job)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700"
          >
            <CalendarPlus className="h-3.5 w-3.5" />
            .ics
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowWaPreview((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-emerald-300 hover:bg-slate-700"
        >
          <MessageSquare className="h-3.5 w-3.5" />
          WhatsApp Preview
        </button>
      </div>

      {/* Inline WhatsApp Message Preview */}
      {showWaPreview && (
        <div className="mt-3 rounded-xl border border-emerald-500/30 bg-[#0b141a] p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-400">
              WhatsApp Alert Preview
            </span>
            <button
              type="button"
              onClick={handleCopyPreview}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-100">
            {waText}
          </pre>
        </div>
      )}
      {viewerState.open && (
        <CircularModal
          job={job}
          initialPage={viewerState.page}
          initialTab={viewerState.tab}
          onClose={() => setViewerState({ open: false, page: 0 })}
        />
      )}
    </article>
  );
}
