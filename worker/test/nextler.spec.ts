import { describe, it, expect, vi, afterEach } from 'vitest';
import { compareSchedule, comparisonDates, checkSchoolSchedule, nextlerData, NEXTLER_DATA } from '../src/nextler';
import type { DiaryDay, DiaryLesson } from '../../shared/diary';
const now = new Date('2026-11-16T04:00:00Z');
const lesson = (number: number, subject: string, room = '', hours = ''): DiaryLesson => ({ id: `${number}-${subject}`, number, subject, room, hours, teacherName: '', homework: '', topic: '' });
const source = (subjects: unknown[]) => ({ records: [{ grade: '8Б', subjects }] });
const slot = (lesson: string, room = '', subjectDay = 'MONDAY') => ({ lesson, room, subjectDay });
afterEach(() => vi.unstubAllGlobals());
describe('Nextler schedule comparison', () => {
  it('uses today and tomorrow in Irkutsk across month and year boundaries', () => {
    expect(comparisonDates(new Date('2026-12-31T17:00:00Z'))).toEqual(['2027-01-01', '2027-01-02']);
  });
  it('keeps empty slots in their original positions and detects replacements and cancellations', () => {
    const days: DiaryDay[] = [{ date: '2026-11-16', lessons: [lesson(1, 'Русский язык'), lesson(2, 'Химия'), lesson(3, 'Алгебра'), lesson(4, 'История')] }];
    const result = compareSchedule(source([slot('-------------'), slot('Биология'), slot('Алгебра')]), '8 б', days, now);
    expect(result[0].differences).toEqual([
      '1-й урок: Nextler — нет урока; Дневник.ру — Русский язык',
      '2-й урок: Nextler — Биология; Дневник.ру — Химия',
      '4-й урок: Nextler — нет урока; Дневник.ру — История',
    ]);
  });
  it('normalizes common subject aliases and accepts a personal subgroup room', () => {
    const result = compareSchedule(source([slot('13.10 Физкультура', '101В/317А')]), '8б', [{ date: '2026-11-16', lessons: [lesson(1, 'Физическая культура', 'Каб. 317А', '13:10 - 13:50')] }], now);
    expect(result[0].differences).toEqual([]);
  });
  it('compares rooms and explicit start times without inferring missing times', () => {
    const result = compareSchedule(source([slot('14.00 Химия', '104Г'), slot('Алгебра')]), '8б', [{ date: '2026-11-16', lessons: [lesson(1, 'Химия', '105Г', '13:10 - 13:50'), lesson(2, 'Алгебра', '', '14:00 - 14:40')] }], now);
    expect(result[0].differences).toHaveLength(2);
    expect(result[0].differences.join(' ')).toContain('кабинет');
    expect(result[0].differences.join(' ')).toContain('начало');
  });
  it('selects only today and tomorrow, and preserves an explicitly empty Diary day', () => {
    const data = source([slot('Алгебра'), slot('Химия', '', 'TUESDAY'), slot('История', '', 'WEDNESDAY')]);
    const result = compareSchedule(data, '8б', [{ date: '2026-11-16', lessons: [] }, { date: '2026-11-17', lessons: [lesson(1, 'Химия')] }], now);
    expect(result.map(day => day.date)).toEqual(['2026-11-16', '2026-11-17']);
    expect(result[0].differences).toHaveLength(1);
    expect(result[1].differences).toEqual([]);
  });
  it('does not mistake missing days, classes or invalid source data for cancelled lessons', () => {
    expect(() => compareSchedule(null, '8б', [], now)).toThrow();
    expect(() => compareSchedule(source([]), '9б', [], now)).toThrow();
    expect(() => compareSchedule(source([slot('Химия')]), '8б', [], now)).toThrow();
    expect(compareSchedule(source([slot('Химия')]), '8б', [], new Date('2026-11-14T04:00:00Z'))).toEqual([]);
  });
  it('never contacts Nextler or Diary for another school', async () => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
    expect(await checkSchoolSchedule('111', '222', 'private-token', now)).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('loads the subject catalog and converts zero-based API slots for school 19', async () => {
    const fetcher = vi.fn().mockImplementation(async (url: string, _options?: RequestInit) => {
      if (url.includes('firebaseio.com')) return Response.json(source([slot('-------------'), slot('14.00 Английский язык', '305А/317А')]));
      if (url.endsWith('/edu-groups')) return Response.json([{ id: '10', name: '8б', type: 'Group', status: 'Active' }]);
      if (url.endsWith('/subjects')) return Response.json([{ id: '20', name: 'Англ. язык' }]);
      return Response.json({ days: [{ date: '2026-11-16', lessons: [{ id: '30', number: 1, subjectId: '20', hours: '14:00 - 14:40', place: '317А' }] }] });
    });
    vi.stubGlobal('fetch', fetcher);
    const result = await checkSchoolSchedule('111', '1000006746179', 'private-token', now);
    expect(result[0].differences).toEqual([]);
    const publicCall = fetcher.mock.calls.find(call => call[0].includes('firebaseio.com'));
    expect(publicCall?.[1]?.headers).toBeUndefined();
  });
  it('uses only the fixed public endpoint, no token, and caches reads', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json(source([]))); vi.stubGlobal('fetch', fetcher);
    await nextlerData(now.getTime() + 60001); await nextlerData(now.getTime() + 60002);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe(NEXTLER_DATA);
    expect(fetcher.mock.calls[0][1].headers).toBeUndefined();
    expect(fetcher.mock.calls[0][1].redirect).toBe('manual');
  });
});
