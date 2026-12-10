import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Grade, OcrCacheEntry } from '../../shared/types.js';
import { detectGradesInText } from './grade-matcher.js';

const execFileAsync = promisify(execFile);

let ocrBinariesChecked = false;
let ocrBinariesAvailable = false;
let pdftoppmChecked = false;
let pdftoppmAvailable = false;

export async function isPdfRenderAvailable(): Promise<boolean> {
  if (pdftoppmChecked) return pdftoppmAvailable;
  pdftoppmChecked = true;
  try {
    await execFileAsync('which', ['pdftoppm']);
    pdftoppmAvailable = true;
  } catch {
    pdftoppmAvailable = false;
  }
  return pdftoppmAvailable;
}

export async function isOcrAvailable(): Promise<boolean> {
  if (ocrBinariesChecked) return ocrBinariesAvailable;
  ocrBinariesChecked = true;
  try {
    const hasPdf = await isPdfRenderAvailable();
    if (!hasPdf) return false;
    await execFileAsync('which', ['tesseract']);
    ocrBinariesAvailable = true;
  } catch {
    ocrBinariesAvailable = false;
  }
  return ocrBinariesAvailable;
}

async function fetchPdfBuffer(pdfUrl: string): Promise<Buffer | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 40_000);
  try {
    const res = await fetch(pdfUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BDGovtJobTracker/1.0)' },
      signal: controller.signal,
    });
    if (!res.ok) {
      console.warn(`    [PDF] HTTP ${res.status} fetching ${pdfUrl}`);
      return null;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 500 || buf.length > 20 * 1024 * 1024) {
      console.warn(`    [PDF] Skipped ${pdfUrl} (size ${buf.length} bytes)`);
      return null;
    }
    return buf;
  } catch (err) {
    console.warn(`    [PDF] Fetch failed for ${pdfUrl}:`, err instanceof Error ? err.message : err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Downloads a circular PDF, converts pages 1-2 to PNG, and runs Tesseract (eng+ben)
 * to detect 9th / 10th grade mentions.
 * Results are cached permanently by `fileKey` in data/ocr-cache.json so each PDF is
 * scanned at most once across daily GitHub Actions runs.
 */
export async function detectGradesFromPdfUrl(
  pdfUrl: string,
  fileKey: string,
  cache: Record<string, OcrCacheEntry>
): Promise<Grade[]> {
  if (cache[fileKey]) {
    return cache[fileKey].grades;
  }

  const available = await isOcrAvailable();
  if (!available) {
    return [];
  }

  let workDir: string | null = null;
  try {
    const buf = await fetchPdfBuffer(pdfUrl);
    if (!buf) return [];

    workDir = await mkdtemp(join(tmpdir(), 'bdjob-ocr-'));
    const pdfPath = join(workDir, 'circular.pdf');
    await writeFile(pdfPath, buf);

    // Render pages 1 to 2 at 180 DPI (fast & accurate for Bengali/English tables)
    await execFileAsync(
      'pdftoppm',
      ['-png', '-r', '180', '-f', '1', '-l', '2', pdfPath, join(workDir, 'page')],
      { timeout: 30_000 }
    );

    const files = (await readdir(workDir))
      .filter((f) => f.startsWith('page') && f.endsWith('.png'))
      .sort();

    let combinedText = '';
    for (const file of files) {
      try {
        const { stdout } = await execFileAsync(
          'tesseract',
          [join(workDir, file), 'stdout', '-l', 'ben+eng', '--psm', '6'],
          { timeout: 35_000, maxBuffer: 4 * 1024 * 1024 }
        );
        combinedText += '\n' + stdout;
      } catch {
        const { stdout } = await execFileAsync(
          'tesseract',
          [join(workDir, file), 'stdout', '-l', 'eng', '--psm', '6'],
          { timeout: 25_000, maxBuffer: 4 * 1024 * 1024 }
        );
        combinedText += '\n' + stdout;
      }
    }

    const grades = detectGradesInText(combinedText);
    cache[fileKey] = {
      fileKey,
      grades,
      scannedAt: new Date().toISOString(),
      snippet: combinedText.replace(/\s+/g, ' ').trim().slice(0, 220),
    };
    return grades;
  } catch {
    return [];
  } finally {
    if (workDir) {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

function sanitizeFileSlug(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/**
 * Finds already-rendered JPEG page paths for `jobId` in `outputDir`, if any.
 */
export async function getExistingRenderedPages(
  outputDir: string,
  jobId: string
): Promise<string[]> {
  const slug = sanitizeFileSlug(jobId);
  try {
    const entries = await readdir(outputDir);
    return entries
      .filter((f) => f.startsWith(`${slug}-p`) && f.endsWith('.jpg'))
      .sort()
      .map((f) => `./circulars/${f}`);
  } catch {
    return [];
  }
}

/**
 * Renders up to `maxPages` pages of a PDF to lightweight JPEGs inside `public/circulars/`
 * so the PWA can display scanned/PDF-only circulars directly in-app on mobile without CORS issues.
 */
export async function renderPdfPagesToJpeg(
  pdfUrl: string,
  outputDir: string,
  jobId: string,
  maxPages = 4
): Promise<string[]> {
  const existing = await getExistingRenderedPages(outputDir, jobId);
  if (existing.length > 0) {
    return existing;
  }

  const canRender = await isPdfRenderAvailable();
  if (!canRender) {
    return [];
  }

  let workDir: string | null = null;
  try {
    const buf = await fetchPdfBuffer(pdfUrl);
    if (!buf) return [];

    workDir = await mkdtemp(join(tmpdir(), 'bdjob-pdfimg-'));
    const pdfPath = join(workDir, 'circular.pdf');
    await writeFile(pdfPath, buf);

    await execFileAsync(
      'pdftoppm',
      ['-jpeg', '-r', '140', '-f', '1', '-l', String(maxPages), pdfPath, join(workDir, 'p')],
      { timeout: 45_000 }
    );

    const rendered = (await readdir(workDir))
      .filter((f) => f.startsWith('p') && f.endsWith('.jpg'))
      .sort();

    if (rendered.length === 0) return [];

    await mkdir(outputDir, { recursive: true });
    const slug = sanitizeFileSlug(jobId);
    const publicPaths: string[] = [];

    for (let i = 0; i < rendered.length; i++) {
      const destName = `${slug}-p${i + 1}.jpg`;
      await copyFile(join(workDir, rendered[i]), join(outputDir, destName));
      publicPaths.push(`./circulars/${destName}`);
    }

    return publicPaths;
  } catch {
    return [];
  } finally {
    if (workDir) {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

/**
 * Deletes rendered circular page JPEGs for jobs no longer stored in jobs.json.
 */
export async function pruneUnusedCircularImages(
  outputDir: string,
  activeJobIds: string[]
): Promise<void> {
  const activeSlugs = new Set(activeJobIds.map(sanitizeFileSlug));
  try {
    const files = await readdir(outputDir);
    for (const file of files) {
      if (!file.endsWith('.jpg')) continue;
      const slug = file.replace(/-p\d+\.jpg$/, '');
      if (!activeSlugs.has(slug)) {
        await unlink(join(outputDir, file)).catch(() => {});
      }
    }
  } catch {
    // directory may not exist yet
  }
}
