export type Grade = 9 | 10;
export type JobCategory = 'govt_grade_9_10' | 'bank_mto';
export type BankType = 'govt_bank' | 'private_bank' | 'nbfi';
export type SourceId = 'bdgovtjob' | 'teletalk' | 'bpsc' | 'bdjobs';

export interface GradePost {
  title: string;
  grade?: Grade;
  isMto?: boolean;
  vacancies?: string;
  salaryScale?: string;
  qualification?: string;
  ageLimit?: string;
  experience?: string;
}

export interface AdditionalJobInfo {
  applicationFee?: string;
  applyMethod?: string;
  location?: string;
  districtEligibility?: string;
  startDate?: string;
  ageLimit?: string;
  salarySummary?: string;
  qualificationSummary?: string;
  notes?: string;
}

export interface JobCircular {
  id: string;
  category?: JobCategory;
  isMto?: boolean;
  bankType?: BankType;
  title: string;
  titleBn?: string;
  organization: string;
  grades: Grade[];
  matchingPosts: GradePost[];
  totalVacancies?: string;
  publishedDate?: string; // YYYY-MM-DD (Asia/Dhaka)
  closingDate: string | null; // Earliest upcoming or final closing date (YYYY-MM-DD)
  allClosingDates?: string[];
  closingDateRaw?: string;
  applyUrl?: string;
  circularUrl: string;
  pdfUrl?: string;
  circularImages?: string[];
  additionalInfo?: AdditionalJobInfo;
  sources: SourceId[];
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface NotificationRecord {
  newSentAt?: string;
  remind7dSentAt?: string;
  remind2dSentAt?: string;
  lastClosingDateNotified?: string | null;
}

export interface NotificationLogEntry {
  timestamp: string;
  type: 'bootstrap' | 'new' | 'remind_7d' | 'remind_2d';
  jobId: string;
  title: string;
  closingDate: string | null;
  provider: 'callmebot' | 'meta_cloud' | 'ntfy' | 'dry_run';
  status: 'sent' | 'failed';
  error?: string;
}

export interface PersistedState {
  bootstrapComplete: boolean;
  bankBootstrapComplete?: boolean;
  jobs: Record<string, NotificationRecord>;
  recentLogs: NotificationLogEntry[];
}

export interface OcrCacheEntry {
  fileKey: string;
  grades: Grade[];
  scannedAt: string;
  snippet?: string;
}

export interface SourceStatus {
  ok: boolean;
  fetched: number;
  matched: number;
  error?: string;
}

export interface ScraperRunMeta {
  lastRunAt: string;
  lastRunBst: string;
  sourceStatus: Record<SourceId, SourceStatus>;
  totalActive: number;
  totalStored: number;
  notificationsSentThisRun: number;
  recentLogs: NotificationLogEntry[];
}

export interface PublicJobsPayload {
  meta: ScraperRunMeta;
  jobs: JobCircular[];
  notificationState: Record<string, NotificationRecord>;
}
