/**
 * Pulls the ads creator's shared Google Drive folder ("anyone with the link can view") and imports what is in it:
 * Ads Manager exports (CSV or .xlsx files, or Google Sheets) and key sheets. Each top-level folder is one ad
 * account ("CLIENT ACCOUNT", "MY ACCONT"); its name is the account name used everywhere else.
 *
 * It reads the folder through Drive's public folder view, without a Google login. If Google changes that page,
 * download the files and upload them in the back office instead.
 */
import type { Db } from '../db.ts';
import { readSheet } from './files.ts';
import { ImportError, importKey, importResults, isKeySheet, type ImportSummary } from './import.ts';

export interface DriveEntry { id: string; name: string; path: string[]; folder: boolean; kind: 'folder' | 'sheet' | 'file' }

export function folderIdFrom(urlOrId: string): string {
  const s = urlOrId.trim();
  const m = /\/folders\/([\w-]{10,})/.exec(s) ?? /[?&]id=([\w-]{10,})/.exec(s);
  if (m) return m[1];
  if (/^[\w-]{10,}$/.test(s)) return s;
  throw new ImportError('That does not look like a Google Drive folder link.');
}

const unescape = (s: string) => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/** Lists a public folder and everything under it. */
export async function listFolder(folderId: string, fetchImpl: typeof fetch = fetch, path: string[] = [], depth = 0): Promise<DriveEntry[]> {
  const res = await fetchImpl(`https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new ImportError(`Google Drive answered ${res.status}. Is the folder shared as "Anyone with the link can view"?`);
  const html = await res.text();
  const entries: DriveEntry[] = [];
  const re = /<div class="flip-entry" id="entry-([^"]+)"[^>]*>.*?<a href="([^"]+)".*?<div class="flip-entry-title">(.*?)<\/div>/gs;
  for (const m of html.matchAll(re)) {
    const [, id, href, title] = m;
    const name = unescape(title).trim();
    const kind = href.includes('/folders/') ? 'folder' : href.includes('/spreadsheets/') ? 'sheet' : 'file';
    entries.push({ id, name, path, folder: kind === 'folder', kind });
    if (kind === 'folder' && depth < 6) entries.push(...await listFolder(id, fetchImpl, [...path, name], depth + 1));
  }
  return entries;
}

async function download(e: DriveEntry, fetchImpl: typeof fetch): Promise<Buffer> {
  const url = e.kind === 'sheet'
    ? `https://docs.google.com/spreadsheets/d/${e.id}/export?format=csv`
    : `https://drive.google.com/uc?export=download&id=${e.id}`;
  const res = await fetchImpl(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, redirect: 'follow' });
  if (!res.ok) throw new ImportError(`Could not download "${e.name}" (${res.status}).`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (/^\s*<(!doctype|html)/i.test(buf.subarray(0, 200).toString('utf8'))) throw new ImportError(`"${e.name}" is not shared for download, or is too large for a direct download.`);
  return buf;
}

const SPREADSHEET = /\.(csv|xlsx)$/i;

export interface DriveImportReport {
  imported: ImportSummary[];
  skipped: { file: string; reason: string }[];
  /** Pictures and videos per folder, so the back office can show what has been uploaded. */
  media: { folder: string; pictures: number; videos: number }[];
  /** Image and video folders that are still empty. */
  emptyMediaFolders: string[];
}

/** Imports every key sheet first (so campaigns are matched), then every results file. Safe to run again. */
export async function importDriveFolder(db: Db, folderUrl: string, opts: { fetchImpl?: typeof fetch; importedBy?: string } = {}): Promise<DriveImportReport> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const all = await listFolder(folderIdFrom(folderUrl), fetchImpl);
  const report: DriveImportReport = { imported: [], skipped: [], media: [], emptyMediaFolders: [] };

  const files = all.filter((e) => !e.folder && e.path.length >= 1);
  const loose = all.filter((e) => !e.folder && e.path.length === 0);
  for (const e of loose) report.skipped.push({ file: e.name, reason: 'It is not inside an account folder, so we cannot tell whose ad account it is from.' });

  const sheets: { e: DriveEntry; table: string[][]; data: Buffer; account: string }[] = [];
  for (const e of files.filter((f) => f.kind === 'sheet' || SPREADSHEET.test(f.name))) {
    try {
      const data = await download(e, fetchImpl);
      const fileName = e.kind === 'sheet' ? `${e.name}.csv` : e.name;
      sheets.push({ e, data, table: readSheet(fileName, data), account: e.path[0] });
    } catch (err) {
      report.skipped.push({ file: [...e.path, e.name].join(' / '), reason: err instanceof Error ? err.message : String(err) });
    }
  }
  const label = (s: (typeof sheets)[number]) => [...s.e.path, s.e.name].join(' / ');
  for (const s of sheets.filter((x) => isKeySheet(x.table))) {
    if (s.table.length < 2) { report.skipped.push({ file: label(s), reason: 'The key sheet is empty.' }); continue; }
    report.imported.push(await importKey(db, { account: s.account, fileName: label(s), table: s.table }));
  }
  for (const s of sheets.filter((x) => !isKeySheet(x.table))) {
    if (s.table.length < 2) { report.skipped.push({ file: label(s), reason: 'The sheet is empty.' }); continue; }
    try {
      report.imported.push(await importResults(db, { account: s.account, fileName: label(s), data: s.data, source: 'drive', importedBy: opts.importedBy }));
    } catch (err) {
      report.skipped.push({ file: label(s), reason: err instanceof Error ? err.message : String(err) });
    }
  }

  // What creative has been uploaded so far, per folder.
  const folders = all.filter((e) => e.folder);
  for (const f of folders) {
    const here = [...f.path, f.name].join(' / ');
    const inside = all.filter((e) => !e.folder && [...e.path].join(' / ') === here);
    const pictures = inside.filter((e) => /\.(jpe?g|png|webp|gif|heic)$/i.test(e.name)).length;
    const videos = inside.filter((e) => /\.(mp4|mov|m4v|webm|avi)$/i.test(e.name)).length;
    if (pictures || videos) report.media.push({ folder: here, pictures, videos });
    else if (/image|picture|photo|video/i.test(f.name) && !all.some((e) => e.path.join(' / ').startsWith(here))) report.emptyMediaFolders.push(here);
  }
  return report;
}
