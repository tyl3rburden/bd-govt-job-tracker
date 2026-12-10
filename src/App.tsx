import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Briefcase,
  Building2,
  Download,
  Landmark,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  BankType,
  Grade,
  JobCategory,
  PublicJobsPayload,
  SourceId,
} from '../shared/types';
import { getDaysRemaining, getUrgency } from './utils/date';
import { JobCard } from './components/JobCard';
import { LogsModal } from './components/LogsModal';

type ViewTab = 'active' | 'urgent' | 'soon' | 'saved' | 'applied' | 'expired';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const SAVED_KEY = 'bd-govt-jobs:saved';
const APPLIED_KEY = 'bd-govt-jobs:applied';

function loadIdSet(key: string): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

export function App() {
  const [payload, setPayload] = useState<PublicJobsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [section, setSection] = useState<JobCategory>('govt_grade_9_10');
  const [search, setSearch] = useState('');
  const [gradeFilter, setGradeFilter] = useState<'all' | Grade>('all');
  const [mtoOnly, setMtoOnly] = useState(true);
  const [bankTypeFilter, setBankTypeFilter] = useState<'all' | BankType>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | SourceId>('all');
  const [tab, setTab] = useState<ViewTab>('active');
  const [showLogs, setShowLogs] = useState(false);

  const [savedIds, setSavedIds] = useState<Set<string>>(() => loadIdSet(SAVED_KEY));
  const [appliedIds, setAppliedIds] = useState<Set<string>>(() => loadIdSet(APPLIED_KEY));
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  const fetchData = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`./data/jobs.json?t=${Date.now()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as PublicJobsPayload;
      setPayload(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load job circulars');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const toggleSaved = (id: string) => {
    setSavedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      localStorage.setItem(SAVED_KEY, JSON.stringify([...next]));
      return next;
    });
  };

  const toggleApplied = (id: string) => {
    setAppliedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      localStorage.setItem(APPLIED_KEY, JSON.stringify([...next]));
      return next;
    });
  };

  const handleInstall = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    setInstallPrompt(null);
  };

  const jobs = payload?.jobs ?? [];

  const sectionCounts = useMemo(() => {
    let govtActive = 0;
    let bankActive = 0;
    let mtoActive = 0;
    for (const job of jobs) {
      const u = getUrgency(getDaysRemaining(job.closingDate));
      if (u === 'expired') continue;
      if ((job.category ?? 'govt_grade_9_10') === 'bank_mto') {
        bankActive++;
        if (job.isMto) mtoActive++;
      } else {
        govtActive++;
      }
    }
    return { govtActive, bankActive, mtoActive };
  }, [jobs]);

  const sectionJobs = useMemo(
    () =>
      jobs.filter((job) => {
        const cat = job.category ?? 'govt_grade_9_10';
        if (cat !== section) return false;
        if (section === 'bank_mto') {
          if (mtoOnly && !job.isMto) return false;
          if (bankTypeFilter !== 'all' && job.bankType !== bankTypeFilter) return false;
        }
        return true;
      }),
    [jobs, section, mtoOnly, bankTypeFilter]
  );

  const stats = useMemo(() => {
    let active = 0;
    let urgent = 0;
    let soon = 0;
    let expired = 0;

    for (const job of sectionJobs) {
      const days = getDaysRemaining(job.closingDate);
      const u = getUrgency(days);
      if (u === 'expired') {
        expired++;
      } else {
        active++;
        if (u === 'urgent') urgent++;
        if (u === 'urgent' || u === 'soon') soon++;
      }
    }
    return { active, urgent, soon, expired };
  }, [sectionJobs]);

  const filteredJobs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sectionJobs.filter((job) => {
      const days = getDaysRemaining(job.closingDate);
      const u = getUrgency(days);

      if (tab === 'active' && u === 'expired') return false;
      if (tab === 'urgent' && u !== 'urgent') return false;
      if (tab === 'soon' && u !== 'urgent' && u !== 'soon') return false;
      if (tab === 'expired' && u !== 'expired') return false;
      if (tab === 'saved' && !savedIds.has(job.id)) return false;
      if (tab === 'applied' && !appliedIds.has(job.id)) return false;

      if (section === 'govt_grade_9_10' && gradeFilter !== 'all' && !job.grades.includes(gradeFilter)) {
        return false;
      }
      if (sourceFilter !== 'all' && !job.sources.includes(sourceFilter)) return false;

      if (q) {
        const haystack = [
          job.organization,
          job.title,
          job.titleBn ?? '',
          ...job.matchingPosts.map(
            (p) => `${p.title} ${p.qualification ?? ''} ${p.salaryScale ?? ''}`
          ),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [sectionJobs, tab, section, gradeFilter, sourceFilter, search, savedIds, appliedIds]);

  const allSourcesOk = payload
    ? Object.values(payload.meta.sourceStatus).every((s) => s.ok)
    : true;

  const switchSection = (next: JobCategory) => {
    setSection(next);
    setSourceFilter('all');
    setTab('active');
  };

  return (
    <div className="min-h-screen bg-slate-950 pb-16">
      {/* Top Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600/20 text-emerald-400 ring-1 ring-emerald-500/40">
              <Briefcase className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-bold leading-tight text-white sm:text-base">
                BD Job Circular Tracker
              </h1>
              <p className="text-[11px] text-slate-400">
                {payload ? `Updated ${payload.meta.lastRunBst}` : 'Daily 10 AM BST Tracker'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {installPrompt && (
              <button
                type="button"
                onClick={handleInstall}
                className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                <Download className="h-3.5 w-3.5" />
                Install
              </button>
            )}
            {payload && (
              <button
                type="button"
                onClick={() => setShowLogs(true)}
                className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium ${
                  allSourcesOk
                    ? 'border-slate-800 bg-slate-900 text-emerald-300 hover:bg-slate-800'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                }`}
                title="Scraper Health & Notification Logs"
              >
                <Activity className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Status</span>
              </button>
            )}
            <button
              type="button"
              onClick={fetchData}
              aria-label="Refresh circulars"
              className="rounded-xl border border-slate-800 bg-slate-900 p-2 text-slate-300 hover:bg-slate-800"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Two-Section Switcher: Govt Grade 9/10 vs Bank & MTO */}
        <div className="mx-auto grid max-w-3xl grid-cols-2 gap-2 px-4 pb-3">
          <button
            type="button"
            onClick={() => switchSection('govt_grade_9_10')}
            className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition sm:text-sm ${
              section === 'govt_grade_9_10'
                ? 'border-emerald-500/60 bg-emerald-600/20 text-emerald-200'
                : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Building2 className="h-4 w-4 shrink-0" />
            <span className="truncate">Govt (9th &amp; 10th)</span>
            <span className="rounded-full bg-slate-950/70 px-1.5 py-0.5 text-[11px]">
              {sectionCounts.govtActive}
            </span>
          </button>

          <button
            type="button"
            onClick={() => switchSection('bank_mto')}
            className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition sm:text-sm ${
              section === 'bank_mto'
                ? 'border-amber-500/60 bg-amber-500/20 text-amber-200'
                : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Landmark className="h-4 w-4 shrink-0" />
            <span className="truncate">Bank &amp; MTO</span>
            <span className="rounded-full bg-slate-950/70 px-1.5 py-0.5 text-[11px]">
              {mtoOnly ? sectionCounts.mtoActive : sectionCounts.bankActive}
            </span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-4">
        {/* Interactive Stats Strip */}
        <section className="grid grid-cols-4 gap-2">
          <button
            type="button"
            onClick={() => setTab('active')}
            className={`rounded-2xl border p-3 text-left transition ${
              tab === 'active'
                ? 'border-emerald-500/60 bg-emerald-500/15'
                : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
            }`}
          >
            <div className="text-lg font-bold text-white sm:text-xl">{stats.active}</div>
            <div className="text-[11px] text-slate-400">Active</div>
          </button>

          <button
            type="button"
            onClick={() => setTab('urgent')}
            className={`rounded-2xl border p-3 text-left transition ${
              tab === 'urgent'
                ? 'border-rose-500/60 bg-rose-500/15'
                : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
            }`}
          >
            <div className="text-lg font-bold text-rose-400 sm:text-xl">{stats.urgent}</div>
            <div className="text-[11px] text-slate-400">≤ 2 Days</div>
          </button>

          <button
            type="button"
            onClick={() => setTab('soon')}
            className={`rounded-2xl border p-3 text-left transition ${
              tab === 'soon'
                ? 'border-amber-500/60 bg-amber-500/15'
                : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
            }`}
          >
            <div className="text-lg font-bold text-amber-300 sm:text-xl">{stats.soon}</div>
            <div className="text-[11px] text-slate-400">≤ 7 Days</div>
          </button>

          <button
            type="button"
            onClick={() => setTab('saved')}
            className={`rounded-2xl border p-3 text-left transition ${
              tab === 'saved'
                ? 'border-sky-500/60 bg-sky-500/15'
                : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
            }`}
          >
            <div className="text-lg font-bold text-sky-300 sm:text-xl">{savedIds.size}</div>
            <div className="text-[11px] text-slate-400">Saved</div>
          </button>
        </section>

        {/* Search & Filters */}
        <section className="mt-4 space-y-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                section === 'bank_mto'
                  ? 'Search bank name, MTO, PO, qualification...'
                  : 'Search organization, post name, qualification (EN / বাংলা)...'
              }
              className="w-full rounded-xl border border-slate-800 bg-slate-900/90 py-2.5 pl-10 pr-4 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500/60 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {section === 'govt_grade_9_10' ? (
              <div className="inline-flex rounded-xl border border-slate-800 bg-slate-900 p-0.5 text-xs">
                {(['all', 9, 10] as const).map((g) => (
                  <button
                    key={String(g)}
                    type="button"
                    onClick={() => setGradeFilter(g)}
                    className={`rounded-lg px-2.5 py-1 font-medium transition ${
                      gradeFilter === g
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {g === 'all' ? 'All Grades' : `${g}th Grade`}
                  </button>
                ))}
              </div>
            ) : (
              <>
                <div className="inline-flex rounded-xl border border-slate-800 bg-slate-900 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setMtoOnly(true)}
                    className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                      mtoOnly
                        ? 'bg-amber-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    MTO / PO ({sectionCounts.mtoActive})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMtoOnly(false)}
                    className={`rounded-lg px-2.5 py-1 font-medium transition ${
                      !mtoOnly
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    All Bank Jobs ({sectionCounts.bankActive})
                  </button>
                </div>

                <select
                  value={bankTypeFilter}
                  onChange={(e) => setBankTypeFilter(e.target.value as 'all' | BankType)}
                  className="rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none"
                  aria-label="Filter by bank type"
                >
                  <option value="all" className="bg-slate-900">
                    All Bank Types
                  </option>
                  <option value="govt_bank" className="bg-slate-900">
                    Govt Banks
                  </option>
                  <option value="private_bank" className="bg-slate-900">
                    Private Banks
                  </option>
                  <option value="nbfi" className="bg-slate-900">
                    NBFI / Finance
                  </option>
                </select>
              </>
            )}

            {/* Secondary view chips */}
            <div className="inline-flex items-center gap-1 text-xs">
              <button
                type="button"
                onClick={() => setTab(tab === 'applied' ? 'active' : 'applied')}
                className={`rounded-xl border px-2.5 py-1.5 font-medium ${
                  tab === 'applied'
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                Applied ({appliedIds.size})
              </button>
              <button
                type="button"
                onClick={() => setTab(tab === 'expired' ? 'active' : 'expired')}
                className={`rounded-xl border px-2.5 py-1.5 font-medium ${
                  tab === 'expired'
                    ? 'border-slate-600 bg-slate-800 text-slate-200'
                    : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                Closed ({stats.expired})
              </button>
            </div>

            {/* Source dropdown */}
            <div className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300">
              <SlidersHorizontal className="h-3.5 w-3.5 text-slate-400" />
              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value as 'all' | SourceId)}
                className="bg-transparent text-xs text-slate-200 focus:outline-none"
                aria-label="Filter by source"
              >
                <option value="all" className="bg-slate-900">
                  All Sources
                </option>
                <option value="bdgovtjob" className="bg-slate-900">
                  BD Govt Job
                </option>
                {section === 'govt_grade_9_10' ? (
                  <>
                    <option value="teletalk" className="bg-slate-900">
                      AllJobs Teletalk
                    </option>
                    <option value="bpsc" className="bg-slate-900">
                      BPSC
                    </option>
                  </>
                ) : (
                  <option value="bdjobs" className="bg-slate-900">
                    BDjobs
                  </option>
                )}
              </select>
            </div>
          </div>
        </section>

        {/* Job List */}
        <section className="mt-4 space-y-3">
          {loading && !payload ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
              Loading latest circulars…
            </div>
          ) : error ? (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-950/20 p-6 text-center text-sm text-rose-200">
              Could not load circulars ({error}). Make sure `pnpm scrape` has been run at least
              once.
            </div>
          ) : filteredJobs.length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-8 text-center text-sm text-slate-400">
              {section === 'bank_mto' && mtoOnly
                ? 'No active MTO / PO bank circulars match your filter right now — tap "All Bank Jobs" above to see other active bank openings.'
                : 'No circulars match your current filter.'}
            </div>
          ) : (
            filteredJobs.map((job) => (
              <JobCard
                key={job.id}
                job={job}
                notification={payload?.notificationState[job.id]}
                isSaved={savedIds.has(job.id)}
                isApplied={appliedIds.has(job.id)}
                onToggleSave={toggleSaved}
                onToggleApplied={toggleApplied}
              />
            ))
          )}
        </section>
      </main>

      {showLogs && payload && (
        <LogsModal meta={payload.meta} onClose={() => setShowLogs(false)} />
      )}
    </div>
  );
}
