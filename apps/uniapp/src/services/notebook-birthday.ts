import type { NotebookEntry } from './notebook';
import { birthdayDates } from '../../../../cloud/src/notebook-birthday';
export { birthdayAge, birthdayLabel, nextBirthdayDate, parseNotebookBirthday } from '../../../../cloud/src/notebook-birthday';
export type { NotebookBirthday } from '../../../../cloud/src/notebook-birthday';

/** Display occurrences share the source identity; only their displayed date changes. */
export function notebookEntriesForDate(entries: NotebookEntry[], date: string): NotebookEntry[] {
  return notebookEntriesForDates(entries, [date]).get(date) || [];
}

/** One calendar conversion per source/year, including the grid's adjacent years. */
export function notebookEntriesForDates(entries: NotebookEntry[], dates: string[]): Map<string, NotebookEntry[]> {
  const result = new Map<string, NotebookEntry[]>(dates.map(date => [date, []]));
  const years = [...new Set(dates.map(date => Number(date.slice(0, 4))))];
  for (const entry of entries) {
    if (entry.kind !== 'event' || entry.status !== 'active') continue;
    const occurrences = entry.birthday ? years.flatMap(year => birthdayDates(entry.birthday!, year)) : [entry.date];
    for (const date of occurrences) result.get(date)?.push(entry.birthday ? { ...entry, date } : entry);
  }
  return result;
}

export function preserveNotebookOccurrence(entry: NotebookEntry, previous?: NotebookEntry | null): NotebookEntry {
  if (entry.birthday && previous?.birthday && entry.id === previous.id
    && birthdayDates(entry.birthday, Number(previous.date.slice(0, 4))).includes(previous.date)) {
    return { ...entry, date: previous.date };
  }
  return entry;
}
