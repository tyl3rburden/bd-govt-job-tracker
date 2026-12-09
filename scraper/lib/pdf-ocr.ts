import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Grade, OcrCacheEntry } from '../../shared/types.js';
import { detectGradesInText } from './grade-matcher.js';

const execFileAsync = promisify(execFile);

let ocrBinariesChecked = false;
let ocrBinariesAvailable = false;

export async function isOcrAvailable(): Promise<boolean> {
  if (ocrBinariesChecked) return ocrBinariesAvailable;
  ocrBinariesChecked = true;
  try {
    await execFileAsync('which', ['pdftoppm']);
    await execFileAsync('which', ['tesseract']);
    ocrBinariesAvailable = true;
  } catch {
    ocrBinariesAvailable = false;
  }
  return ocrBinariesAvailable;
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
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    const res = await fetch(pdfUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BDGovtJobTracker/1.0)' },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      return [];
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 500 || buf.length > 15 * 1024 * 1024) {
      return [];
    }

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
        // Fallback to eng-only if ben traineddata isn't installed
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
