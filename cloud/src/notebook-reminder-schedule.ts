import { createHash } from 'node:crypto';
import { birthdayDates, nextBirthdayDate } from './notebook-birthday';
import { NotebookRecord } from './notebook-model';
import { Repository } from './model';

export interface NotebookReminderOccurrence { date: string; reminderAt: number }
const WINDOW = 5 * 60_000;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const dateAt = (time: number) => new Date(time + 8 * 3600_000).toISOString().slice(0, 10);
export const isNotebookBirthday = (row: NotebookRecord) => row.recurrence === 'yearly-birthday';
export const notebookReminderTime = (row: NotebookRecord) => isNotebookBirthday(row) ? row.startTime || '09:00' : row.startTime;

export function hasNotebookBirthdayReminder(row: NotebookRecord): boolean {
  return isNotebookBirthday(row) && Boolean(row.birthday) && row.kind === 'event' && row.status === 'active'
    && row.eventState === 'planned' && [0, 1440, 10080].includes(row.reminderMinutes as number)
    && /^([01]\d|2[0-3]):[0-5]\d$/.test(notebookReminderTime(row));
}

/** Registration identifies the source plan, not the cached next date or one year's occurrence. */
export function notebookReminderFingerprint(row: NotebookRecord): string {
  const participants = row.participantMemberIds === undefined ? [...new Set(row.participantUserIds)].sort()
    : { members: [...new Set(row.participantMemberIds)].sort() };
  if (isNotebookBirthday(row)) {
    const birthday = row.birthday;
    return hash(JSON.stringify([row.familyId, row._id, 'yearly-birthday', birthday && [
      birthday.calendar, birthday.month, birthday.day, birthday.leapMonth, birthday.birthYear,
    ], notebookReminderTime(row), row.reminderMinutes, participants]));
  }
  // Preserve existing ordinary-event subscription and delivery identities exactly.
  return hash(JSON.stringify([row.familyId, row._id, row.date, row.startTime, row.reminderMinutes, participants]));
}

export function notebookDeliveryFingerprint(row: NotebookRecord, occurrence: NotebookReminderOccurrence): string {
  const fingerprint = notebookReminderFingerprint(row);
  return isNotebookBirthday(row) ? hash(JSON.stringify([fingerprint, occurrence.date])) : fingerprint;
}

function birthdayReminderAt(row: NotebookRecord, date: string): number | null {
  if (!hasNotebookBirthdayReminder(row) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  try {
    if (!birthdayDates(row.birthday!, Number(date.slice(0, 4))).includes(date)) return null;
    const at = Date.parse(`${date}T${notebookReminderTime(row)}:00+08:00`) - row.reminderMinutes! * 60_000;
    return Number.isFinite(at) ? at : null;
  } catch { return null; }
}

export function notebookBirthdayOccurrences(row: NotebookRecord, now: number, window: number): NotebookReminderOccurrence[] {
  if (!hasNotebookBirthdayReminder(row)) return [];
  // Advancing the reminder window by the lead finds both sides of Beijing New Year.
  const lead = row.reminderMinutes! * 60_000;
  const firstYear = Number(dateAt(now - window + lead).slice(0, 4));
  const lastYear = Number(dateAt(now + lead).slice(0, 4));
  const result: NotebookReminderOccurrence[] = [];
  for (let year = firstYear; year <= lastYear; year++) {
    let dates: string[];
    try { dates = birthdayDates(row.birthday!, year); } catch { continue; }
    for (const date of dates) {
      const at = birthdayReminderAt(row, date);
      if (at !== null && at <= now && at >= now - window) result.push({ date, reminderAt: at });
    }
  }
  return result;
}

/** Revalidate the pinned source occurrence; never derive a new year halfway through delivery. */
export function notebookBirthdayOccurrenceDue(row: NotebookRecord, occurrence: NotebookReminderOccurrence, now: number, window: number): boolean {
  const at = birthdayReminderAt(row, occurrence.date);
  return at !== null && at === occurrence.reminderAt && at <= now && at >= now - window;
}

/** Inclusive late window lets newly saved reminders due in the last five minutes still run. */
export function nextNotebookBirthdayReminderAt(row: NotebookRecord, now: number): number | null {
  if (!hasNotebookBirthdayReminder(row) || !Number.isFinite(now)) return null;
  const threshold = now - WINDOW;
  try {
    const date = nextBirthdayDate(row.birthday!, dateAt(threshold + row.reminderMinutes! * 60_000));
    if (!date) return null;
    const at = birthdayReminderAt(row, date);
    if (at === null) return null;
    if (at >= threshold) return at;
    // The date matched but today's chosen clock time was already outside the window.
    const next = nextBirthdayDate(row.birthday!, dateAt(Date.parse(`${date}T00:00:00+08:00`) + 86400_000));
    return next ? birthdayReminderAt(row, next) : null;
  } catch { return null; }
}

const channelField = (channel: 'wechat' | 'android') => channel === 'wechat' ? 'birthdayWechatReminderAt' : 'birthdayAndroidReminderAt';
async function rearm(repo: Repository, channel: 'wechat' | 'android', snapshot: NotebookRecord, now: number) {
  const field = channelField(channel);
  await repo.transaction(async unit => {
    const row = await unit.get('notebook_entries', snapshot._id);
    if (!row || row.status !== 'active' || !isNotebookBirthday(row) || row.familyId !== snapshot.familyId
      || row[field] !== snapshot[field] || notebookReminderFingerprint(row) !== notebookReminderFingerprint(snapshot)) return;
    // Moving the inclusive late window beyond now skips the completed/expired occurrence.
    await unit.put('notebook_entries', { ...row, [field]: nextNotebookBirthdayReminderAt(row, now + WINDOW + 1) });
  });
}

/** Only indexed due sources consume the independent 300-row/50-send birthday budget. */
export async function scanNotebookBirthdays(repo: Repository, channel: 'wechat' | 'android', now: () => number,
  visit: (row: NotebookRecord, remaining: number) => Promise<{ attempted: number; complete: boolean }>) {
  const id = `${channel}-birthdays`, scan = await repo.get('notebook_reminder_scans', id);
  let before = scan?.before || undefined;
  const stats = { scanned: 0, attempted: 0 };
  while (stats.scanned < 300 && stats.attempted < 50) {
    const rows = await repo.list('notebook_entries', { kind: 'event', status: 'active', recurrence: 'yearly-birthday' }, {
      before, limit: 50, birthdayReminderDueBefore: now(), birthdayReminderChannel: channel,
    });
    if (!rows.length) { before = undefined; break; }
    let processed = 0;
    for (const row of rows) {
      if (stats.scanned >= 300 || stats.attempted >= 50) break;
      stats.scanned++;
      // Recompute from the source plan even for an overdue index: the worker may
      // have missed a prior year while today's anniversary is currently due.
      const result = await visit(row, 50 - stats.attempted);
      stats.attempted += result.attempted;
      if (result.complete) await rearm(repo, channel, row, now());
      // Revisit a send-capped row next run so additional recipients are not lost.
      if (!result.complete && stats.attempted >= 50) break;
      before = { createdAt: row.createdAt, id: row._id }; processed++;
    }
    if (processed === rows.length && rows.length < 50) { before = undefined; break; }
  }
  await repo.put('notebook_reminder_scans', { _id: id, date: 'yearly-birthday', before: before || null,
    createdAt: scan?.createdAt || now(), updatedAt: now() });
  return stats;
}
