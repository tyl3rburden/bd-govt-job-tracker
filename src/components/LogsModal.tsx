import { Activity, CheckCircle2, X, XCircle } from 'lucide-react';
import type { ScraperRunMeta } from '../../shared/types';

interface LogsModalProps {
  meta: ScraperRunMeta;
  onClose: () => void;
}

const SOURCE_NAMES: Record<string, string> = {
  bdgovtjob: 'BD Govt Job (Govt & Bank WP API)',
  teletalk: 'AllJobs Teletalk (Public API + PDF OCR)',
  bpsc: 'BPSC Official Portal',
  bdjobs: 'BDjobs (Bank & MTO Search API)',
};

export function LogsModal({ meta, onClose }: LogsModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-slate-800 bg-slate-900 p-5 sm:rounded-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="h-5 w-5 text-emerald-400" />
            <h2 className="text-base font-bold text-white">Scraper Health &amp; WhatsApp Logs</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mt-1 text-xs text-slate-400">
          Last run: <span className="font-medium text-slate-200">{meta.lastRunBst}</span>
        </p>

        <h3 className="mt-4 text-xs font-semibold uppercase tracking-wider text-slate-400">
          Data Sources
        </h3>
        <div className="mt-2 space-y-2">
          {Object.entries(meta.sourceStatus).map(([id, status]) => (
            <div
              key={id}
              className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-xs"
            >
              <div>
                <div className="font-semibold text-slate-100">{SOURCE_NAMES[id] ?? id}</div>
                <div className="mt-0.5 text-[11px] text-slate-400">
                  {status.ok
                    ? `Scanned ${status.fetched} items · Matched ${status.matched} 9th/10th grade`
                    : `Error: ${status.error ?? 'Unavailable'}`}
                </div>
              </div>
              {status.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
              )}
            </div>
          ))}
        </div>

        <h3 className="mt-5 text-xs font-semibold uppercase tracking-wider text-slate-400">
          Recent WhatsApp Alerts ({meta.recentLogs.length})
        </h3>
        {meta.recentLogs.length === 0 ? (
          <p className="mt-2 rounded-xl border border-slate-800 bg-slate-950/50 p-3 text-xs text-slate-400">
            No live WhatsApp alerts logged yet. Once you add your CallMeBot secrets in GitHub
            Actions, every 10:00 AM BST alert will appear here.
          </p>
        ) : (
          <div className="mt-2 space-y-2">
            {meta.recentLogs.map((log, i) => (
              <div
                key={`${log.timestamp}-${i}`}
                className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-100">{log.title}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      log.status === 'sent'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-rose-500/20 text-rose-300'
                    }`}
                  >
                    {log.type} · {log.status}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-400">
                  {new Date(log.timestamp).toLocaleString()} · via {log.provider}
                </div>
                {log.error && <div className="mt-1 text-[11px] text-rose-300">{log.error}</div>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
