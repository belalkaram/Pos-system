import type { TenantPrincipal } from '../auth/service';
import type { Queryable } from '../db/driver';
import { journalLinkedTo } from './integrity';
import type { RejectedRecord } from './service';

export interface JournalEntryRow {
  id: string;
  entry_number: string;
  entry_date: string;
  description: string;
  status: string;
  source_type: string | null;
  source_id: string | null;
  party_type: string | null;
  party_id: string | null;
  lines: any[];
  reversal_of: string | null;
  is_closing: boolean;
  needs_review: boolean;
  review_reason: string | null;
  created_at: string;
}

export function rowToJournalEntry(r: JournalEntryRow): Record<string, unknown> {
  return {
    id: r.id,
    entryNumber: r.entry_number,
    date: r.entry_date,
    description: r.description ?? '',
    status: r.status === 'draft' ? 'draft' : 'posted',
    lines: Array.isArray(r.lines) ? r.lines : [],
    createdAt: r.created_at,
    ...(r.source_type ? { sourceType: r.source_type } : {}),
    ...(r.source_id ? { sourceId: r.source_id } : {}),
    ...(r.party_type ? { partyType: r.party_type } : {}),
    ...(r.party_id ? { partyId: r.party_id } : {}),
    ...(r.reversal_of ? { reversalOf: r.reversal_of } : {}),
    ...(r.is_closing ? { isClosing: true } : {}),
    ...(r.needs_review ? { needsReview: true } : {}),
    ...(r.review_reason ? { reviewReason: r.review_reason } : {}),
  };
}

export async function readAllJournalEntries(db: Queryable): Promise<Record<string, unknown>[]> {
  const r = await db.query<JournalEntryRow>(
    `SELECT id, entry_number, entry_date, description, status, source_type, source_id,
            party_type, party_id, lines, reversal_of, is_closing, needs_review, review_reason, created_at
     FROM journal_entries
     ORDER BY entry_date ASC, created_at ASC, id ASC`,
  );
  return r.rows.map(rowToJournalEntry);
}

export async function readJournalEntriesSince(
  db: Queryable,
  since: number,
  clientId: string | null,
): Promise<Record<string, unknown>[]> {
  const r = await db.query<JournalEntryRow>(
    `SELECT id, entry_number, entry_date, description, status, source_type, source_id,
            party_type, party_id, lines, reversal_of, is_closing, needs_review, review_reason, created_at
     FROM journal_entries
     WHERE rev > $1 AND client_id IS DISTINCT FROM $2
     ORDER BY rev ASC
     LIMIT 5000`,
    [since, clientId],
  );
  return r.rows.map(rowToJournalEntry);
}

export async function readClosedThrough(q: Queryable, pendingAccountingLock?: unknown): Promise<string | null> {
  const parseLock = (v: unknown): string | null => {
    if (typeof v === 'string') {
      try { v = JSON.parse(v); } catch { return null; }
    }
    if (v && typeof v === 'object' && typeof (v as any).closedThrough === 'string' && (v as any).closedThrough) {
      return (v as any).closedThrough.slice(0, 10);
    }
    return null;
  };
  if (pendingAccountingLock !== undefined) {
    return parseLock(pendingAccountingLock);
  }
  const r = await q.query<{ value: string }>("SELECT value FROM bridge_kv WHERE key = 'accounting_lock'");
  if (!r.rows.length) return null;
  return parseLock(r.rows[0].value);
}

function toMinorAmt(v: unknown): number {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 100);
}

function linesFingerprint(lines: unknown[]): string {
  return JSON.stringify(
    lines.map((l: any) => ({
      accountCode: String(l?.accountCode ?? ''),
      debit: toMinorAmt(l?.debit),
      credit: toMinorAmt(l?.credit),
      costCenterId: l?.costCenterId ? String(l.costCenterId) : '',
    })),
  );
}

export async function applyJournalEntriesTx(
  q: Queryable,
  p: TenantPrincipal,
  entries: Record<string, unknown>[],
  opts: {
    closedThrough: string | null;
    rejectedDocIds?: Set<string>;
    /** rejected sales / purchases: their return entries (`<id>-R1`) are refused with them */
    rejectedDocs?: readonly string[];
    insertOnly?: boolean;
    clientId: string | null;
  },
): Promise<{ upserted: number; rejected: RejectedRecord[]; posted: Record<string, unknown>[] }> {
  const rejected: RejectedRecord[] = [];
  const posted: Record<string, unknown>[] = [];
  if (!entries.length) return { upserted: 0, rejected, posted };

  const ids = [...new Set(entries.map((e) => String(e.id)))];
  const existingRes = await q.query<JournalEntryRow>(
    `SELECT id, entry_number, entry_date, description, status, source_type, source_id,
            party_type, party_id, lines, reversal_of, is_closing, needs_review, review_reason, created_at
     FROM journal_entries WHERE id = ANY($1::text[])`,
    [ids],
  );
  const existingMap = new Map(existingRes.rows.map((r) => [r.id, r]));
  const deletedDrafts = new Set((await q.query<{ id: string }>(
    "SELECT id FROM bridge_tombstones WHERE collection = 'journal_entries' AND id = ANY($1::text[])", [ids])).rows.map((r) => r.id));

  let upserted = 0;
  for (const e of entries) {
    const id = String(e.id);
    const existing = existingMap.get(id);
    if (opts.insertOnly && existing) continue;

    const sourceId = typeof e.sourceId === 'string' && e.sourceId ? e.sourceId : null;
    if (sourceId && (opts.rejectedDocIds?.has(sourceId) || journalLinkedTo(opts.rejectedDocs ?? [], sourceId))) {
      rejected.push({
        collection: 'journal_entries',
        id,
        code: 'SOURCE_REJECTED',
        reason: `رُفض المستند المرتبط (${sourceId}) فلم يُحفظ القيد`,
      });
      continue;
    }

    const lines = Array.isArray(e.lines) ? e.lines : [];
    let debitMinor = 0;
    let creditMinor = 0;
    let validLines = lines.length > 0;
    for (const l of lines) {
      if (!l || typeof l !== 'object') { validLines = false; break; }
      const d = toMinorAmt((l as any).debit);
      const c = toMinorAmt((l as any).credit);
      if (!Number.isFinite(d) || !Number.isFinite(c) || d < 0 || c < 0) {
        validLines = false;
        break;
      }
      debitMinor += d;
      creditMinor += c;
    }

    if (!validLines || debitMinor <= 0 || debitMinor !== creditMinor) {
      rejected.push({
        collection: 'journal_entries',
        id,
        code: 'UNBALANCED_ENTRY',
        reason: 'القيد المحاسبي غير متوازن أو يحتوي قيماً غير صالحة',
      });
      continue;
    }

    const status = e.status === 'draft' ? 'draft' : 'posted';
    const entryDate = typeof e.date === 'string' && e.date ? e.date : new Date().toISOString().slice(0, 10);
    const entryNumber = typeof e.entryNumber === 'string' && e.entryNumber ? e.entryNumber : id;

    // an old copy of a draft another device deleted does not bring it back (posting it does)
    if (!existing && status === 'draft' && deletedDrafts.has(id)) continue;

    if (existing) {
      const sameAmounts = linesFingerprint(existing.lines) === linesFingerprint(lines);
      const sameHeader = existing.status === status && existing.entry_date === entryDate && existing.entry_number === entryNumber;
      if (sameAmounts && sameHeader) {
        continue; // idempotent retry
      }
      if (existing.status === 'posted' || !sameAmounts) {
        rejected.push({
          collection: 'journal_entries',
          id,
          code: 'IMMUTABLE_ENTRY',
          reason: 'لا يمكن تعديل مبالغ أو بنود قيد مرحّل أو مسجّل مسبقاً',
        });
        continue;
      }
    }

    const periodClosed = Boolean(opts.closedThrough && entryDate.slice(0, 10) <= opts.closedThrough);
    const needsReview = Boolean(e.needsReview) || periodClosed;
    const reviewReason = periodClosed
      ? 'period_closed'
      : (typeof e.reviewReason === 'string' && e.reviewReason ? e.reviewReason : null);

    await q.query(
      `INSERT INTO journal_entries (
        id, entry_number, entry_date, description, status,
        source_type, source_id, party_type, party_id, lines,
        reversal_of, is_closing, needs_review, review_reason, created_at,
        rev, client_id, updated_by, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5,
        $6, $7, $8, $9, $10::jsonb,
        $11, $12, $13, $14, $15,
        nextval('bridge_rev'), $16, $17, now()
      )
      ON CONFLICT (id) DO UPDATE SET
        entry_number = EXCLUDED.entry_number,
        entry_date = EXCLUDED.entry_date,
        description = EXCLUDED.description,
        status = EXCLUDED.status,
        lines = EXCLUDED.lines,
        needs_review = EXCLUDED.needs_review,
        review_reason = EXCLUDED.review_reason,
        rev = nextval('bridge_rev'),
        client_id = EXCLUDED.client_id,
        updated_by = EXCLUDED.updated_by,
        updated_at = now()`,
      [
        id,
        entryNumber,
        entryDate,
        typeof e.description === 'string' ? e.description : '',
        status,
        typeof e.sourceType === 'string' && e.sourceType ? e.sourceType : null,
        sourceId,
        typeof e.partyType === 'string' && e.partyType ? e.partyType : null,
        typeof e.partyId === 'string' && e.partyId ? e.partyId : null,
        JSON.stringify(lines),
        typeof e.reversalOf === 'string' && e.reversalOf ? e.reversalOf : null,
        Boolean(e.isClosing),
        needsReview,
        reviewReason,
        typeof e.createdAt === 'string' && e.createdAt ? e.createdAt : new Date().toISOString(),
        opts.clientId,
        p.userId,
      ],
    );
    upserted += 1;
    if (status === 'posted') posted.push({ ...e, status });
    if (deletedDrafts.has(id)) await q.query("DELETE FROM bridge_tombstones WHERE collection = 'journal_entries' AND id = $1", [id]);
    // the same id twice in one batch must not be counted twice
    existingMap.set(id, { id, entry_number: entryNumber, entry_date: entryDate, status, lines } as JournalEntryRow);
  }

  return { upserted, rejected, posted };
}

/** Draft entries can be deleted; posted ones only through a reversing entry. */
export async function deleteDraftEntriesTx(q: Queryable, p: TenantPrincipal, ids: readonly string[], clientId: string | null) {
  const rejected: RejectedRecord[] = [];
  if (!ids.length) return { deleted: 0, rejected };
  const { rows } = await q.query<{ id: string; status: string }>(
    'SELECT id, status FROM journal_entries WHERE id = ANY($1::text[]) FOR UPDATE', [ids]);
  const posted = new Set(rows.filter((r) => r.status !== 'draft').map((r) => r.id));
  for (const id of posted) {
    rejected.push({ collection: 'journal_entries', id, code: 'IMMUTABLE_ENTRY', reason: 'لا يمكن حذف قيد مرحّل؛ استخدم قيداً عكسياً' });
  }
  const drafts = [...new Set(ids)].filter((id) => !posted.has(id));
  if (drafts.length) {
    await q.query("DELETE FROM journal_entries WHERE status = 'draft' AND id = ANY($1::text[])", [drafts]);
    await q.query(
      `INSERT INTO bridge_tombstones (collection, id, client_id, deleted_by) SELECT 'journal_entries', d, $2, $3 FROM unnest($1::text[]) AS d
       ON CONFLICT (collection, id) DO UPDATE SET rev = nextval('bridge_rev'), client_id = EXCLUDED.client_id, deleted_by = EXCLUDED.deleted_by, deleted_at = now()`,
      [drafts, clientId, p.userId]);
  }
  return { deleted: rows.length - posted.size, rejected };
}

/** Drafts deleted by other devices since `since`. */
export async function journalDeletesSince(q: Queryable, since: number, clientId: string | null, windowSeconds: number): Promise<string[]> {
  const { rows } = await q.query<{ id: string }>(
    `SELECT id FROM bridge_tombstones WHERE collection = 'journal_entries' AND client_id IS DISTINCT FROM $2
        AND (rev > $1 OR deleted_at > now() - make_interval(secs => ${windowSeconds}))`, [since, clientId]);
  return rows.map((r) => r.id);
}
