import crypto from 'node:crypto';

export const TRIAL_DURATION_DAYS = 7;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const TRIAL_DURATION_MS = TRIAL_DURATION_DAYS * DAY_MS;

/** Small NTP drift tolerance before flagging clock rollback. */
export const CLOCK_ROLLBACK_TOLERANCE_MS = 5 * 60 * 1000;
/** Severe rollback threshold (1 hour) that locks trial immediately. */
export const CLOCK_ROLLBACK_LOCK_MS = 60 * 60 * 1000;

export interface TrialRecord {
  v: 1;
  machineHash: string;
  startedAt: number;
  lastSeenAt: number;
  expiryPromptShown: boolean;
  serverSynced: boolean;
  hmac: string;
}

export interface TrialEvaluation {
  valid: boolean;
  active: boolean;
  expired: boolean;
  tampered: boolean;
  clockRollback: boolean;
  startedAt: number;
  expiresAt: number;
  remainingMs: number;
  daysLeft: number;
  expiryPromptShown: boolean;
}

function deriveTrialKey(machineHash: string): Buffer {
  return crypto
    .createHash('sha256')
    .update(`webcamo-trial-hmac-key-v1:${machineHash.toLowerCase()}`)
    .digest();
}

export function signTrialRecord(
  fields: Omit<TrialRecord, 'hmac'>,
  machineHash: string,
): TrialRecord {
  const canonical = [
    fields.v,
    fields.machineHash.toLowerCase(),
    Math.trunc(fields.startedAt),
    Math.trunc(fields.lastSeenAt),
    fields.expiryPromptShown ? '1' : '0',
    fields.serverSynced ? '1' : '0',
  ].join('|');
  const hmac = crypto.createHmac('sha256', deriveTrialKey(machineHash)).update(canonical).digest('hex');
  return { ...fields, machineHash: fields.machineHash.toLowerCase(), hmac };
}

export function verifyTrialRecord(record: unknown, machineHash: string): record is TrialRecord {
  if (!record || typeof record !== 'object') return false;
  const r = record as Partial<TrialRecord>;
  if (
    r.v !== 1 ||
    typeof r.machineHash !== 'string' ||
    r.machineHash.toLowerCase() !== machineHash.toLowerCase() ||
    typeof r.startedAt !== 'number' || !Number.isFinite(r.startedAt) || r.startedAt <= 0 ||
    typeof r.lastSeenAt !== 'number' || !Number.isFinite(r.lastSeenAt) || r.lastSeenAt <= 0 ||
    typeof r.expiryPromptShown !== 'boolean' ||
    typeof r.serverSynced !== 'boolean' ||
    typeof r.hmac !== 'string' || !/^[a-f0-9]{64}$/i.test(r.hmac)
  ) {
    return false;
  }
  const expected = signTrialRecord(
    {
      v: 1,
      machineHash: r.machineHash,
      startedAt: r.startedAt,
      lastSeenAt: r.lastSeenAt,
      expiryPromptShown: r.expiryPromptShown,
      serverSynced: r.serverSynced,
    },
    machineHash,
  );
  const a = Buffer.from(r.hmac, 'hex');
  const b = Buffer.from(expected.hmac, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createTrialRecord(machineHash: string, nowMs = Date.now()): TrialRecord {
  return signTrialRecord(
    {
      v: 1,
      machineHash,
      startedAt: nowMs,
      lastSeenAt: nowMs,
      expiryPromptShown: false,
      serverSynced: false,
    },
    machineHash,
  );
}

/**
 * Updates lastSeenAt monotonically (never lets lastSeenAt move backwards)
 * and re-signs the record.
 */
export function advanceTrialRecord(
  record: TrialRecord,
  machineHash: string,
  nowMs = Date.now(),
  updates: Partial<Pick<TrialRecord, 'startedAt' | 'expiryPromptShown' | 'serverSynced'>> = {},
): TrialRecord {
  const startedAt =
    updates.startedAt !== undefined
      ? Math.min(record.startedAt, updates.startedAt)
      : record.startedAt;
  const lastSeenAt = Math.max(record.lastSeenAt, nowMs);
  return signTrialRecord(
    {
      v: 1,
      machineHash,
      startedAt,
      lastSeenAt,
      expiryPromptShown: updates.expiryPromptShown ?? record.expiryPromptShown,
      serverSynced: updates.serverSynced ?? record.serverSynced,
    },
    machineHash,
  );
}

/**
 * Evaluate a stored trial record against the current clock and machine fingerprint.
 * - Tampered HMAC or mismatched machineHash → expired & tampered=true.
 * - Clock rolled back by > 5 min → clockRollback=true, effective time never moves backward;
 *   if rolled back by > 1 hour (deliberate clock rewind attempt), trial locks immediately.
 * - Day 0 (0h elapsed) → 7 daysLeft, active=true.
 * - Day 6 (6d 12h elapsed) → 1 daysLeft, active=true.
 * - Day 7+ (>= 7 * 24h elapsed) → 0 daysLeft, active=false, expired=true.
 */
export function evaluateTrial(
  record: unknown,
  machineHash: string,
  nowMs = Date.now(),
): TrialEvaluation {
  if (!verifyTrialRecord(record, machineHash)) {
    return {
      valid: false,
      active: false,
      expired: true,
      tampered: true,
      clockRollback: false,
      startedAt: 0,
      expiresAt: 0,
      remainingMs: 0,
      daysLeft: 0,
      expiryPromptShown: false,
    };
  }

  const rollbackDelta = record.lastSeenAt - nowMs;
  const clockRollback = rollbackDelta > CLOCK_ROLLBACK_TOLERANCE_MS;
  const severeRollback = rollbackDelta > CLOCK_ROLLBACK_LOCK_MS;
  const effectiveNow = Math.max(nowMs, record.lastSeenAt);
  const expiresAt = record.startedAt + TRIAL_DURATION_MS;
  const remainingMs = severeRollback ? 0 : Math.max(0, expiresAt - effectiveNow);
  const expired = remainingMs <= 0;
  const daysLeft = expired ? 0 : Math.min(TRIAL_DURATION_DAYS, Math.ceil(remainingMs / DAY_MS));

  return {
    valid: true,
    active: !expired,
    expired,
    tampered: false,
    clockRollback,
    startedAt: record.startedAt,
    expiresAt,
    remainingMs,
    daysLeft,
    expiryPromptShown: record.expiryPromptShown,
  };
}
