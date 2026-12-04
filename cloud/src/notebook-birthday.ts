import { Lunar, LunarMonth, Solar } from 'lunar-typescript';

/** Shared birthday contract and calendar rules for the client and cloud. */
export interface NotebookBirthday {
  name: string;
  calendar: 'solar' | 'lunar';
  month: number;
  day: number;
  leapMonth: boolean;
  birthYear: number | null;
}

const MIN_LUNAR_YEAR = 1900;
const MAX_LUNAR_YEAR = 2100;
const BIRTHDAY_FIELDS = new Set(['name', 'calendar', 'month', 'day', 'leapMonth', 'birthYear']);
const LUNAR_MONTH_NAMES = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊'];
const CHINESE_DIGITS = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];

function solarMonthDays(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function solarDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function readSolarDate(value: string): { year: number; month: number; day: number } | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > solarMonthDays(year, month)) return null;
  return { year, month, day };
}

/** Input uses the original calendar, including the lunar birth year when known. */
export function parseNotebookBirthday(value: unknown, now = Date.now()): NotebookBirthday {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('请填写有效的生日信息');
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(field => !BIRTHDAY_FIELDS.has(field))) throw new Error('生日信息包含不支持的字段');
  if (typeof input.name !== 'string' || !input.name.trim() || Array.from(input.name.trim()).length > 40) {
    throw new Error('请填写寿星姓名，最多40个字');
  }
  if (input.calendar !== 'solar' && input.calendar !== 'lunar') throw new Error('请选择公历或农历');
  if (typeof input.month !== 'number' || !Number.isInteger(input.month) || input.month < 1 || input.month > 12) {
    throw new Error('生日月份应为1至12月');
  }
  if (typeof input.day !== 'number' || !Number.isInteger(input.day) || input.day < 1 || input.day > 31) {
    throw new Error('请填写有效的生日日期');
  }
  if (typeof input.leapMonth !== 'boolean') throw new Error('请填写是否为农历闰月');
  if (input.calendar === 'solar' && input.leapMonth) throw new Error('公历生日不能选择闰月');
  const birthYear = input.birthYear === undefined ? null : input.birthYear;
  if (birthYear !== null) {
    if (typeof birthYear !== 'number' || !Number.isInteger(birthYear) || birthYear < 1900 || birthYear > 2100) {
      throw new Error('出生年份应为1900至2100之间的整数');
    }
    const beijing = new Date(now + 8 * 60 * 60 * 1000);
    if (!Number.isFinite(beijing.getTime())) throw new Error('当前日期无效，请稍后重试');
    const currentYear = input.calendar === 'solar' ? beijing.getUTCFullYear()
      : Solar.fromYmd(beijing.getUTCFullYear(), beijing.getUTCMonth() + 1, beijing.getUTCDate()).getLunar().getYear();
    if (birthYear > currentYear) throw new Error('出生年份不能晚于当前年份');
  }
  if (input.calendar === 'solar') {
    if (input.day > solarMonthDays(birthYear ?? 2000, input.month)) throw new Error('该公历生日日期不存在');
  } else {
    if (input.day > 30) throw new Error('农历日期应为初一至三十');
    if (birthYear !== null) {
      const month = LunarMonth.fromYm(birthYear, input.leapMonth ? -input.month : input.month);
      if (!month) throw new Error('出生年份没有所选的农历闰月');
      if (input.day > month.getDayCount()) throw new Error('出生年份的该农历月份没有所选日期');
    }
  }
  return { name: input.name.trim(), calendar: input.calendar, month: input.month, day: input.day, leapMonth: input.leapMonth, birthYear };
}

/** Resolve one lunar year's anniversary; missing leap months use the ordinary month. */
function lunarBirthdayDate(birthday: NotebookBirthday, year: number): string {
  if (year < MIN_LUNAR_YEAR || year > MAX_LUNAR_YEAR || (birthday.birthYear !== null && year < birthday.birthYear)) return '';
  try {
    const leap = birthday.leapMonth ? LunarMonth.fromYm(year, -birthday.month) : null;
    const month = leap ?? LunarMonth.fromYm(year, birthday.month);
    if (!month) return '';
    return Lunar.fromYmd(year, month.getMonth(), Math.min(birthday.day, month.getDayCount())).getSolar().toYmd();
  } catch {
    return '';
  }
}

/** A Gregorian year may contain zero, one, or two lunar anniversaries. */
export function birthdayDates(birthday: NotebookBirthday, solarYear: number): string[] {
  if (!Number.isInteger(solarYear) || solarYear < 1 || solarYear > 9999) return [];
  if (birthday.calendar === 'solar') {
    if (birthday.birthYear !== null && solarYear < birthday.birthYear) return [];
    return [solarDate(solarYear, birthday.month, Math.min(birthday.day, solarMonthDays(solarYear, birthday.month)))];
  }
  const dates = [solarYear - 1, solarYear].map(year => lunarBirthdayDate(birthday, year))
    .filter(date => date.startsWith(`${String(solarYear).padStart(4, '0')}-`));
  return [...new Set(dates)].sort();
}

/** Empty means no valid occurrence exists within the supported calendar range. */
export function nextBirthdayDate(birthday: NotebookBirthday, onOrAfter: string): string {
  const date = readSolarDate(onOrAfter);
  if (!date) return '';
  const firstYear = Math.max(date.year, birthday.birthYear ?? 1, birthday.calendar === 'lunar' ? MIN_LUNAR_YEAR : 1);
  const lastYear = birthday.calendar === 'lunar' ? MAX_LUNAR_YEAR + 1 : 9999;
  for (let year = firstYear; year <= lastYear; year++) {
    const next = birthdayDates(birthday, year).find(candidate => candidate >= onOrAfter);
    if (next) return next;
  }
  return '';
}

function lunarDayName(day: number): string {
  if (day < 10) return `初${CHINESE_DIGITS[day - 1]}`;
  if (day === 10) return '初十';
  if (day < 20) return `十${CHINESE_DIGITS[day - 11]}`;
  if (day === 20) return '二十';
  if (day < 30) return `廿${CHINESE_DIGITS[day - 21]}`;
  return '三十';
}

/** Keep the original date in labels even when this year's occurrence is clamped. */
export function birthdayLabel(birthday: NotebookBirthday): string {
  const date = birthday.calendar === 'solar' ? `公历${birthday.month}月${birthday.day}日`
    : `农历${birthday.leapMonth ? '闰' : ''}${LUNAR_MONTH_NAMES[birthday.month - 1]}月${lunarDayName(birthday.day)}`;
  return `${birthday.name} · ${date}`;
}

/** Completed anniversaries in the chosen calendar; unknown or pre-birth is null. */
export function birthdayAge(birthday: NotebookBirthday, onDate: string): number | null {
  const date = readSolarDate(onDate);
  if (birthday.birthYear === null || !date) return null;
  let year = date.year;
  if (birthday.calendar === 'lunar') {
    if (date.year < MIN_LUNAR_YEAR || date.year > MAX_LUNAR_YEAR + 1) return null;
    try {
      year = Solar.fromYmd(date.year, date.month, date.day).getLunar().getYear();
    } catch {
      return null;
    }
  }
  const anniversary = birthday.calendar === 'solar'
    ? birthdayDates(birthday, year)[0] : lunarBirthdayDate(birthday, year);
  if (!anniversary) return null;
  const age = year - birthday.birthYear - (onDate < anniversary ? 1 : 0);
  return age < 0 ? null : age;
}
