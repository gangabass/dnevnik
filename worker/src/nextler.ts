import { row, rows, key } from './dnevnik';
import { dnevnik } from './upstream';
import { normalizeDiary } from './diary';
import type { DiaryDay, ScheduleComparison } from '../../shared/diary';

export const SCHOOL_19 = '1000006746179';
export const NEXTLER_PAGE = 'https://nextler.ru/6zk8zL1lsy.html?companyid=-mzPgPOgmP0hOUbHwopNk&tableid=-DpPW1Nus2Ypi6avVpfzu';
export const NEXTLER_DATA = 'https://schooltimetable-f4833.firebaseio.com/companies/-mzPgPOgmP0hOUbHwopNk/table/-DpPW1Nus2Ypi6avVpfzu.json';
const weekdays = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
export function comparisonDates(now = new Date()): string[] {
  const local = new Date(now.getTime() + 8 * 3600000);
  return [0, 1].map(offset => new Date(local.getTime() + offset * 86400000).toISOString().slice(0, 10));
}
function normalize(value: string): string { return value.toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]/g, ''); }
function subject(value: string): string {
  const name = normalize(value);
  const aliases: Record<string, string> = {
    англязык: 'английскийязык', русязык: 'русскийязык', физкультура: 'физическаякультура', обж: 'обзр', основыбезопасностиизащитыродины: 'обзр',
    технология: 'труд', технологиятруд: 'труд', трудтехнология: 'труд',
    изо: 'изобразительноеискусство', веристатистика: 'вероятностьистатистика', вероятностьистатистика: 'вероятностьистатистика',
    матграмотность: 'математическаяграмотность', естнаучграмотность: 'естественнонаучнаяграмотность',
  };
  return aliases[name] ?? name;
}
function roomMatches(expected: string, actual: string): boolean {
  const room = (value: string) => normalize(value.replace(/^(каб(инет)?\.?\s*)/i, ''));
  const expectedRooms = expected.split('/').map(room).filter(Boolean);
  const actualRooms = actual.split('/').map(room).filter(Boolean);
  // A personal subgroup can occupy one of the rooms listed for the whole class.
  return actualRooms.every(value => expectedRooms.includes(value));
}
export function compareSchedule(data: unknown, className: string, days: DiaryDay[], now = new Date()): ScheduleComparison[] {
  if (!Array.isArray(row(data).records)) throw new Error('NEXTLER_INVALID');
  const matches = rows(row(data).records).filter(record => normalize(String(record.grade ?? '')) === normalize(className));
  if (matches.length !== 1 || !Array.isArray(matches[0].subjects)) throw new Error('NEXTLER_CLASS_MISSING');
  const records = rows(matches[0].subjects);
  const result: ScheduleComparison[] = [];
  for (const date of comparisonDates(now)) {
    const weekday = weekdays[new Date(date + 'T12:00:00Z').getUTCDay()];
    const slots = records.filter(item => item.subjectDay === weekday);
    // The source has no dated weekend columns. Missing data is never a cancellation.
    if (!slots.length) continue;
    const day = days.find(item => item.date === date);
    if (!day) throw new Error('DIARY_SCHEDULE_MISSING');
    if (day.lessons.some(lesson => !Number.isInteger(lesson.number) || lesson.number < 1 || lesson.subject === 'Предмет не указан')) throw new Error('DIARY_SCHEDULE_INVALID');
    const differences: string[] = [];
    const numbers = new Set([...slots.map((_, index) => index + 1), ...day.lessons.map(lesson => lesson.number)]);
    for (const number of [...numbers].sort((a, b) => a - b)) {
      const slot = slots[number - 1];
      const raw = String(slot?.lesson ?? '').trim();
      const start = /^(\d{1,2})[.:](\d{2})\s+/.exec(raw);
      const title = raw.replace(/^\d{1,2}[.:]\d{2}\s+/, '');
      const expected = /^[\s—–-]*$/.test(title) ? '' : title;
      const actual = day.lessons.filter(lesson => lesson.number === number);
      if (!expected && !actual.length) continue;
      const actualNames = [...new Set(actual.map(lesson => lesson.subject))].sort().join(' / ');
      if (!expected || !actual.length || actual.some(lesson => subject(lesson.subject) !== subject(expected))) {
        differences.push(`${number}-й урок: Nextler — ${expected || 'нет урока'}; Дневник.ру — ${actualNames || 'нет урока'}`);
        continue;
      }
      const expectedRoom = String(slot?.room ?? '').trim();
      const actualRooms = [...new Set(actual.map(lesson => lesson.room).filter(Boolean))].sort();
      if (expectedRoom && actualRooms.length && actualRooms.some(room => !roomMatches(expectedRoom, room))) {
        differences.push(`${number}-й урок, ${expected}: кабинет Nextler — ${expectedRoom}; Дневник.ру — ${actualRooms.join(' / ')}`);
      }
      if (start) {
        const expectedTime = `${start[1].padStart(2, '0')}:${start[2]}`;
        const times = [...new Set(actual.map(lesson => /^(\d{1,2}):(\d{2})/.exec(lesson.hours)).filter(match => match !== null).map(match => `${match[1].padStart(2, '0')}:${match[2]}`))].sort();
        if (times.some(time => time !== expectedTime)) differences.push(`${number}-й урок, ${expected}: начало Nextler — ${expectedTime}; Дневник.ру — ${times.join(' / ')}`);
      }
    }
    result.push({ date, className, differences, sourceUrl: NEXTLER_PAGE, checkedAt: now.toISOString() });
  }
  return result;
}
// Share one public read across devices in a cron cycle, without sending personal credentials.
let cache: { expires: number; promise: Promise<unknown> } | undefined;
export function nextlerData(now = Date.now()): Promise<unknown> {
  if (cache && cache.expires > now) return cache.promise;
  const promise = (async () => {
    const response = await fetch(NEXTLER_DATA, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
    if (!response.ok) { await response.body?.cancel(); throw new Error('NEXTLER_UNAVAILABLE'); }
    const data: unknown = await response.json();
    if (!Array.isArray(row(data).records)) throw new Error('NEXTLER_INVALID');
    return data;
  })();
  cache = { expires: now + 60000, promise };
  void promise.catch(() => { if (cache?.promise === promise) cache = undefined; });
  return promise;
}
export async function checkSchoolSchedule(person: string, school: string, token: string, now = new Date()): Promise<ScheduleComparison[]> {
  if (school !== SCHOOL_19) return [];
  const groups = await dnevnik(`persons/${person}/schools/${school}/edu-groups`, token);
  if (!Array.isArray(groups)) throw new Error('DIARY_GROUPS_INVALID');
  const active = rows(groups).filter(group => group.status === 'Active' && /^[1-9]\d{0,19}$/.test(key(group)));
  const main = active.find(group => group.type === 'Grade') ?? active.find(group => group.type === 'Group');
  if (!main?.name) throw new Error('DIARY_CLASS_MISSING');
  const dates = comparisonDates(now);
  const params = new URLSearchParams({ startDate: `${dates[0]}T00:00:00`, endDate: `${dates[1]}T23:59:59.999999` });
  const [data, subjects, ...schedules] = await Promise.all([nextlerData(now.getTime()), dnevnik(`schools/${school}/subjects`, token), ...active.map(group => dnevnik(`persons/${person}/groups/${key(group)}/schedules`, token, params))]);
  if (schedules.some(schedule => !Array.isArray(row(schedule).days))) throw new Error('DIARY_SCHEDULE_INVALID');
  if (!Array.isArray(subjects) || schedules.some(schedule => rows(row(schedule).days).some(day => rows(day.lessons).some(lesson => !Number.isInteger(lesson.number) || Number(lesson.number) < 0)))) throw new Error('DIARY_SCHEDULE_INVALID');
  const days = normalizeDiary([], schedules, { subjects }, groups, false).schedule;
  // This school's schedules API uses zero-based lesson slots (0 is the first row).
  for (const day of days) for (const lesson of day.lessons) lesson.number += 1;
  return compareSchedule(data, String(main.name), days, now);
}
