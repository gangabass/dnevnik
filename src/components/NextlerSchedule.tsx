import React, { useEffect, useState } from 'react';
import { apiRequest } from '../services/apiService';
import type { ScheduleComparison } from '../../shared/diary';

export function NextlerSchedule({ token, personId, schoolId }: { token: string; personId: string; schoolId: string }) {
  const [result, setResult] = useState<ScheduleComparison[] | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setResult(null); setError('');
    if (token) void apiRequest<{ comparisons: ScheduleComparison[] }>(`/api/schedule/compare?${new URLSearchParams({ personId, schoolId })}`, {
      headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
    }).then(data => { if (!controller.signal.aborted) setResult(data.comparisons); }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Не удалось проверить Nextler.');
    });
    const timer = setInterval(() => setRevision(value => value + 1), 300000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [token, personId, schoolId, revision]);
  return <aside className="rounded-2xl border border-blue-900 bg-slate-900 p-4 space-y-2" aria-label="Сравнение с Nextler">
    <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">Nextler · школа №19</h3><button className="text-xs text-blue-300 underline" onClick={() => setRevision(value => value + 1)}>Проверить</button></div>
    <p className="text-xs text-slate-400">Сегодня и завтра по Иркутску. Колонки недельной таблицы Nextler не содержат календарных дат.</p>
    {!token ? <p className="text-xs text-amber-300">Введите токен для сравнения расписания.</p> : error ? <p role="status" className="text-xs text-amber-300">{error}</p> : result === null ? <p role="status" className="text-xs text-slate-400">Проверяем расписание…</p> : result.length === 0 ? <p className="text-xs text-slate-400">В Nextler нет колонок для сегодня и завтра.</p> : result.map(day => <div key={day.date} className="text-xs space-y-1">
      <p className="font-semibold">{day.className} · {day.date.split('-').reverse().join('.')}</p>
      {day.differences.length ? <ul className="list-disc pl-4 space-y-1 text-amber-200">{day.differences.map(item => <li key={item}>{item}</li>)}</ul> : <p className="text-emerald-300">В доступных данных расхождений не найдено.</p>}
      <p className="text-[10px] text-slate-500">Проверено: {new Date(day.checkedAt).toLocaleString('ru-RU', { timeZone: 'Asia/Irkutsk' })}</p>
      <a href={day.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-block text-blue-300 underline">Открыть таблицу Nextler</a>
    </div>)}
  </aside>;
}
