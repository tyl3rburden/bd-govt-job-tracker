import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { JobCircular } from '../../shared/types';

interface CircularModalProps {
  job: JobCircular;
  initialPage?: number;
  initialTab?: 'images' | 'pdf';
  onClose: () => void;
}

export function CircularModal({
  job,
  initialPage = 0,
  initialTab,
  onClose,
}: CircularModalProps) {
  const images = job.circularImages ?? [];
  const hasImages = images.length > 0;
  const hasPdf = Boolean(job.pdfUrl);

  const [activeTab, setActiveTab] = useState<'images' | 'pdf'>(
    initialTab ?? (hasImages ? 'images' : 'pdf')
  );
  const [pageIndex, setPageIndex] = useState(
    Math.min(Math.max(0, initialPage), Math.max(0, images.length - 1))
  );
  const [zoomed, setZoomed] = useState(false);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
    setZoomed(false);
  }, [pageIndex, activeTab]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (activeTab === 'images' && hasImages) {
        if (e.key === 'ArrowRight' && pageIndex < images.length - 1) {
          setPageIndex((p) => p + 1);
        } else if (e.key === 'ArrowLeft' && pageIndex > 0) {
          setPageIndex((p) => p - 1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, hasImages, images.length, onClose, pageIndex]);

  const currentImg = images[pageIndex];
  const pdfViewerUrl = job.pdfUrl
    ? `https://docs.google.com/gview?embedded=true&url=${encodeURIComponent(job.pdfUrl)}`
    : null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-slate-950/95 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Circular viewer for ${job.organization}`}
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-3 py-2.5 sm:px-4">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-bold text-white">{job.organization}</h2>
          <p className="truncate text-[11px] text-slate-400">{job.title}</p>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="shrink-0 rounded-xl bg-slate-800 p-2 text-slate-200 hover:bg-slate-700 hover:text-white"
          aria-label="Close circular viewer"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Tabs & Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-900/70 px-3 py-2 sm:px-4">
        <div className="flex items-center gap-1.5">
          {hasImages && (
            <button
              type="button"
              onClick={() => setActiveTab('images')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'images'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              Pictures ({images.length})
            </button>
          )}
          {hasPdf && (
            <button
              type="button"
              onClick={() => setActiveTab('pdf')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'pdf'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              PDF Viewer
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {activeTab === 'images' && currentImg && (
            <>
              <button
                type="button"
                onClick={() => setZoomed((z) => !z)}
                className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                {zoomed ? <ZoomOut className="h-3.5 w-3.5" /> : <ZoomIn className="h-3.5 w-3.5" />}
                {zoomed ? 'Fit' : 'Zoom 2×'}
              </button>
              <a
                href={currentImg}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open
              </a>
            </>
          )}
          {job.pdfUrl && (
            <a
              href={job.pdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-xl bg-emerald-600/20 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/40 hover:bg-emerald-600/30"
            >
              <Download className="h-3.5 w-3.5" />
              Download PDF
            </a>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      <div className="relative flex-1 overflow-auto bg-slate-950 p-3 sm:p-4">
        {activeTab === 'images' && currentImg ? (
          <div className="mx-auto flex min-h-full max-w-4xl flex-col items-center justify-start">
            {imgError ? (
              <div className="my-auto rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center text-xs text-slate-300">
                <p>Could not load this circular image inline.</p>
                <a
                  href={currentImg}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 font-semibold text-white"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open Image Directly
                </a>
              </div>
            ) : (
              <div className={zoomed ? 'w-full overflow-x-auto' : 'w-full'}>
                <img
                  src={currentImg}
                  alt={`${job.organization} circular page ${pageIndex + 1}`}
                  referrerPolicy="no-referrer"
                  onClick={() => setZoomed((z) => !z)}
                  onError={() => setImgError(true)}
                  className={`mx-auto cursor-zoom-in rounded-xl border border-slate-800 bg-white shadow-2xl ${
                    zoomed ? 'w-[185%] max-w-none cursor-zoom-out sm:w-[150%]' : 'h-auto w-full max-w-3xl'
                  }`}
                />
              </div>
            )}
          </div>
        ) : pdfViewerUrl ? (
          <div className="mx-auto flex h-full max-w-4xl flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/80 px-3 py-2 text-xs text-slate-300">
              <span>
                Viewing PDF via embedded viewer. If it loads slowly, use <strong>Download PDF</strong> above.
              </span>
              <a
                href={job.pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-emerald-400 hover:underline"
              >
                Open Raw PDF ↗
              </a>
            </div>
            <iframe
              src={pdfViewerUrl}
              title={`${job.organization} PDF`}
              className="min-h-[70vh] w-full flex-1 rounded-xl border border-slate-800 bg-white"
            />
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-sm text-slate-400">
            <p>No embedded image or PDF found for this circular.</p>
            <a
              href={job.circularUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white"
            >
              <ExternalLink className="h-4 w-4" />
              Open Official Notice
            </a>
          </div>
        )}
      </div>

      {/* Bottom Image Pagination Bar */}
      {activeTab === 'images' && images.length > 1 && (
        <div className="border-t border-slate-800 bg-slate-900/95 px-3 py-2.5">
          <div className="mx-auto flex max-w-2xl items-center justify-between gap-2">
            <button
              type="button"
              disabled={pageIndex === 0}
              onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
              Prev
            </button>

            <div className="flex items-center gap-1.5 overflow-x-auto px-1">
              {images.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setPageIndex(idx)}
                  className={`h-7 min-w-7 rounded-lg px-2 text-xs font-semibold transition ${
                    idx === pageIndex
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {idx + 1}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={pageIndex === images.length - 1}
              onClick={() => setPageIndex((p) => Math.min(images.length - 1, p + 1))}
              className="inline-flex items-center gap-1 rounded-xl bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 disabled:opacity-40"
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
