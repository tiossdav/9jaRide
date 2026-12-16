import { Pool } from 'pg';

/** One line of the staff audit trail. Only what a reviewer needs: never a password, token, code, or a document's contents. */
export interface AuditEntry {
  staffId: string;
  method: string;
  path: string;
  params?: unknown;
  statusCode: number | null;
  ip: string | null;
  role?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
  target?: string | null;
  outcome?: 'ok' | 'denied' | 'error' | 'attempt';
  reason?: string | null;
}

/** Writes one line. Throws when it cannot, so a caller that must not act without a record can refuse. */
export async function writeAudit(pool: Pool, e: AuditEntry): Promise<void> {
  await pool.query(
    `INSERT INTO staff_audit_log (staff_id, method, path, params, status_code, ip, role, user_agent, request_id, target, outcome, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [e.staffId, e.method, e.path, JSON.stringify(e.params ?? {}), e.statusCode, e.ip, e.role ?? null, clip(e.userAgent, 200), clip(e.requestId, 80), clip(e.target, 120), e.outcome ?? null, clip(e.reason, 300)],
  );
}

export const outcomeOf = (status: number): 'ok' | 'denied' | 'error' => (status === 401 || status === 403 || status === 429 ? 'denied' : status >= 400 ? 'error' : 'ok');

function clip(v: string | null | undefined, max: number): string | null {
  if (v == null) return null;
  const s = String(v);
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

/** A field name that can hold a secret or a private identifier. Whatever its value, it is never written down. */
const SENSITIVE = /pass(word|phrase)?|secret|token|otp|pin$|cvv|card|authorization|refresh|signature|private|api[-_]?key|credential|bvn|licen[cs]e|dateofbirth|^dob$|(^|[^a-z])nin$|account[-_]?number|home[-_]?address|^code$/i;

const MAX_STRING = 200;
const MAX_KEYS = 30;
const MAX_JSON = 4000;

/**
 * What goes into the trail instead of a request body: scalars only (long text is cut short), secrets and private identifiers replaced by a marker,
 * nested objects and lists reduced to a size, and the whole thing capped. The point is to say WHAT was asked for, never to keep a copy of what was sent.
 */
export function redact(value: unknown): unknown {
  const out = shrink(value, 0);
  const text = JSON.stringify(out) ?? '{}';
  return text.length > MAX_JSON ? { truncated: true, keys: isObject(value) ? Object.keys(value).slice(0, MAX_KEYS) : [] } : out;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function shrink(v: unknown, depth: number): unknown {
  if (v == null || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return v.length > MAX_STRING ? v.slice(0, MAX_STRING) + '…' : v;
  if (Array.isArray(v)) return `[list of ${v.length}]`;
  if (!isObject(v)) return '[unsupported]';
  if (depth >= 1) return `[object with ${Object.keys(v).length} fields]`;
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v).slice(0, MAX_KEYS)) out[k] = SENSITIVE.test(k) ? '[redacted]' : shrink(val, depth + 1);
  return out;
}
