/**
 * CSV bulk import (spec Phase 2 step 6). Columns (header row, any order, case-insensitive):
 *   datetime   "2027-01-15 10:30" in the workspace time zone, or ISO 8601 with an offset
 *   text       the post text
 *   channels   comma-separated channel names or platforms (x, linkedin, ...), or "all"
 *   media_url  optional https image/video URL (fetched through the SSRF guard)
 *   first_comment  optional
 * Up to 200 rows. Each bad row gets its own error; good rows are imported.
 */
import { checkUploadedBytes, safeFetch, validateText, type ObjectStore, type PlatformId, type Resolver } from '@sendiz/adapters';
import { createPost, schedulePost, type DB } from '@sendiz/db';
import { channels, mediaAssets } from '@sendiz/db/schema';
import { and, eq, ne } from '@sendiz/db/orm';
import { fromZonedTime } from 'date-fns-tz';
import Papa from 'papaparse';

export const CSV_MAX_ROWS = 200;

export interface RowError {
  row: number; // 1-based data row (excluding header)
  message: string;
}

export interface ImportResult {
  imported: number;
  errors: RowError[];
}

interface Ctx {
  db: DB;
  store: ObjectStore;
  orgId: string;
  workspaceId: string;
  userId: string;
  timeZone: string;
  now?: Date;
  /** Test hook for the SSRF guard's resolver. */
  resolve?: Resolver;
}

function parseWhen(raw: string, tz: string): Date | null {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const d = fromZonedTime(`${m[1]}T${m[2]!.padStart(2, '0')}:${m[3]}`, tz);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function fetchMedia(ctx: Ctx, url: string): Promise<string> {
  const res = await safeFetch(url, { maxBytes: 20 * 1024 * 1024, resolve: ctx.resolve });
  if (res.status !== 200) throw new Error(`media_url returned HTTP ${res.status}`);
  const declared = (res.headers['content-type'] ?? '').split(';')[0]!.trim();
  const check = checkUploadedBytes(declared, res.body.subarray(0, 64), res.body.byteLength);
  if (!check.ok) throw new Error(`media_url: ${check.message}`);
  const key = `w/${ctx.workspaceId}/${crypto.randomUUID()}`;
  await ctx.store.put(key, new Uint8Array(res.body), check.mime);
  const [a] = await ctx.db
    .insert(mediaAssets)
    .values({ orgId: ctx.orgId, workspaceId: ctx.workspaceId, r2Key: key, mime: check.mime, bytes: res.body.byteLength, originalName: url.slice(0, 200), uploadedBy: ctx.userId, uploadedAt: new Date() })
    .returning({ id: mediaAssets.id });
  return a!.id; // the worker scans it; pre-flight blocks the post if the scan fails
}

export async function importCsv(ctx: Ctx, csvText: string): Promise<ImportResult> {
  const parsed = Papa.parse<Record<string, string>>(csvText.replace(/^\uFEFF/, ''), {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, '_'),
  });
  const rows = parsed.data;
  if (rows.length === 0) return { imported: 0, errors: [{ row: 0, message: 'The file has no rows.' }] };
  if (rows.length > CSV_MAX_ROWS) return { imported: 0, errors: [{ row: 0, message: `Import up to ${CSV_MAX_ROWS} rows at a time; this file has ${rows.length}.` }] };
  const fields = parsed.meta.fields ?? [];
  for (const need of ['datetime', 'text', 'channels']) {
    if (!fields.includes(need)) return { imported: 0, errors: [{ row: 0, message: `Missing the "${need}" column.` }] };
  }

  const chans = await ctx.db
    .select({ id: channels.id, platform: channels.platform, name: channels.displayName, meta: channels.meta })
    .from(channels)
    .where(and(eq(channels.workspaceId, ctx.workspaceId), ne(channels.status, 'broken')));
  const now = ctx.now ?? new Date();
  const errors: RowError[] = [];
  let imported = 0;

  // Rows are independent; a small pool keeps media downloads from serialising the import.
  const work = rows.map((r, i) => async () => {
    const row = i + 1;
    const fail = (message: string) => void errors.push({ row, message });
    const at = parseWhen(r.datetime ?? '', ctx.timeZone);
    if (!at) return fail('datetime must look like 2027-01-15 10:30 (workspace time) or ISO 8601.');
    if (at.getTime() < now.getTime()) return fail('datetime is in the past.');
    const text = (r.text ?? '').trim();
    if (!text && !r.media_url) return fail('text is empty.');
    const wanted = (r.channels ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (!wanted.length) return fail('channels is empty.');
    const picked = wanted.includes('all') ? chans : chans.filter((c) => wanted.includes(c.platform) || wanted.includes(c.name.toLowerCase()));
    const unknown = wanted.filter((w) => w !== 'all' && !chans.some((c) => c.platform === w || c.name.toLowerCase() === w));
    if (unknown.length) return fail(`Unknown channel: ${unknown.join(', ')}.`);
    if (!picked.length) return fail('No connected channels match.');
    for (const c of picked) {
      const issue = validateText(c.platform as PlatformId, [text], { meta: c.meta as { maxChars?: number }, hasMedia: Boolean(r.media_url) })[0];
      if (issue) return fail(`${c.name}: ${issue.message}`);
    }
    let mediaIds: string[] = [];
    if (r.media_url?.trim()) {
      try {
        mediaIds = [await fetchMedia(ctx, r.media_url.trim())];
      } catch (e) {
        return fail((e as Error).name === 'SsrfError' ? `media_url is not allowed: ${(e as Error).message}` : (e as Error).message);
      }
    }
    try {
      const postId = await createPost(ctx.db, {
        orgId: ctx.orgId,
        workspaceId: ctx.workspaceId,
        authorId: ctx.userId,
        baseText: text,
        targets: picked.map((c) => ({ channelId: c.id, text, mediaIds, firstComment: r.first_comment?.trim() || null })),
      });
      await schedulePost(ctx.db, postId, at, ctx.userId);
      imported++;
    } catch (e) {
      fail((e as Error).message);
    }
  });
  const POOL = 8;
  let next = 0;
  await Promise.all(Array.from({ length: POOL }, async () => {
    while (next < work.length) await work[next++]!();
  }));
  errors.sort((a, b) => a.row - b.row);
  return { imported, errors };
}
