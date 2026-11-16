import { afterEach, describe, it, expect, vi } from 'vitest';
import worker from '../src';
import { normalizeHomework, parseDnevnikJson } from '../src/dnevnik';

const SELF = { fetch: (url: string, options?: RequestInit) => worker.fetch(new Request(url, options), {}) };
const auth = { Authorization: 'Bearer test-token' };
const homeworkUrl = 'https://example.com/api/homework?personId=1000017127150&schoolId=1000006746179&startDate=2026-11-10&endDate=2026-11-15';
const fixture = `{
  "works":[{"id":2555795349104931316,"type":"Homework","subjectId":1853734415738243982,"lesson":2553261932580584582,"text":"Задание №241","targetDate":"2026-11-11T00:00:00","files":[132052344]}],
  "subjects":[{"id":1853734415738243982,"name":"Алгебра"}],
  "lessons":[{"id":2553261932580584582,"teachers":[1000014552669]}],
  "teachers":[{"id":1000014552669,"shortName":"Учитель"}],
  "files":[{"id":132052344,"name":"Презентация","size":2048,"type":"Pdf","downloadUrl":"https://b3.csdnevnik.ru/example.pdf"}]
}`;
afterEach(() => vi.unstubAllGlobals());

describe('Dnevnik API', () => {
  it('reports health without authentication', async () => {
    const response = await SELF.fetch('https://example.com/api/health');
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ ok: true, service: 'dnevnik-worker' });
  });
  it('requires a token for personal routes', async () => {
    for (const path of ['/api/profile', '/api/homework', '/api/context', '/api/diary', '/api/schedule/compare']) {
      const response = await SELF.fetch(`https://example.com${path}`);
      expect(response.status).toBe(401);
    }
  });
  it('restricts schedule comparison to school 19 and validates target identifiers', async () => {
    const upstream = vi.fn(); vi.stubGlobal('fetch', upstream);
    const response = await SELF.fetch('https://example.com/api/schedule/compare?personId=111&schoolId=222', { headers: auth });
    expect(await response.json()).toEqual({ ok: true, comparisons: [] });
    const invalid = await SELF.fetch('https://example.com/api/schedule/compare?personId=../users&schoolId=222', { headers: auth });
    expect(invalid.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });
  it('handles authenticated CORS preflight', async () => {
    const response = await SELF.fetch('https://example.com/api/homework', { method: 'OPTIONS' });
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain('Authorization');
  });
  it('rejects unsupported methods and unknown routes', async () => {
    expect((await SELF.fetch('https://example.com/api/profile', { method: 'POST' })).status).toBe(405);
    expect((await SELF.fetch('https://example.com/api/missing')).status).toBe(404);
  });
  it('rejects invalid IDs and dates before contacting Dnevnik', async () => {
    const upstream = vi.fn(); vi.stubGlobal('fetch', upstream);
    for (const url of [
      homeworkUrl.replace('personId=1000017127150', 'personId=../users'),
      homeworkUrl.replace('2026-11-10', '2026-02-30'),
      homeworkUrl.replace('2026-11-15', '2026-12-25'),
      homeworkUrl.replace('2026-11-15', '2026-11-09'),
    ]) expect((await worker.fetch(new Request(url, { headers: auth }), {})).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });
  it('passes the token only in the upstream header and requests the selected child', async () => {
    const upstream = vi.fn().mockResolvedValue(new Response(fixture)); vi.stubGlobal('fetch', upstream);
    const response = await worker.fetch(new Request(homeworkUrl, { headers: auth }), {});
    expect(response.status).toBe(200);
    const [address, options] = upstream.mock.calls[0];
    const url = new URL(address);
    expect(url.origin).toBe('https://api.dnevnik.ru');
    expect(url.pathname).toBe('/v2/persons/1000017127150/school/1000006746179/homeworks');
    expect(url.searchParams.get('endDate')).toBe('2026-11-15T23:59:59.999999');
    expect(address).not.toContain('test-token');
    expect(options.headers['Access-Token']).toBe('test-token');
    expect(options.redirect).toBe('manual');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const body = await response.json<{ homework: { id: string; subject: string; teacherName: string; files: { url: string }[] }[] }>();
    expect(body.homework[0]).toMatchObject({ id: '2555795349104931316', subject: 'Алгебра', teacherName: 'Учитель' });
    expect(body.homework[0].files[0].url).toBe('https://b3.csdnevnik.ru/example.pdf');
  });
  it('uses request options supported by the runtime', async () => {
    const upstream = vi.fn().mockImplementation((address: string, options: RequestInit) => {
      // In the Cloudflare runtime this constructor rejects redirect: 'error'.
      const request = new Request(address, options);
      expect(request.redirect).toBe('manual');
      return Promise.resolve(new Response('{}', { status: 401 }));
    });
    vi.stubGlobal('fetch', upstream);
    const response = await worker.fetch(new Request('https://example.com/api/profile', { headers: auth }), {});
    expect(response.status).toBe(401);
    expect(upstream).toHaveBeenCalledTimes(1);
  });
  it.each([301, 302, 303, 307, 308])('blocks HTTP %i redirects without forwarding the token', async status => {
    const upstream = vi.fn().mockResolvedValue(new Response(null, {
      status, headers: { Location: 'https://other.example/collect' },
    }));
    vi.stubGlobal('fetch', upstream);
    const response = await worker.fetch(new Request('https://example.com/api/profile', { headers: auth }), {});
    expect(response.status).toBe(502);
    expect(await response.text()).toContain('перенаправление');
    expect(upstream).toHaveBeenCalledTimes(1);
  });
  it('returns only the required profile fields', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"id":1000000000001,"shortName":"Родитель","phone":"private"}')));
    const response = await worker.fetch(new Request('https://example.com/api/profile', { headers: auth }), {});
    expect(await response.json()).toEqual({ ok: true, profile: { id: '1000000000001', name: 'Родитель' } });
  });
  it.each([401, 403, 404, 429, 500])('handles upstream HTTP %i without leaking the body or token', async status => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('secret upstream details', { status })));
    const response = await worker.fetch(new Request(homeworkUrl, { headers: auth }), {});
    expect(response.status).toBe(status === 500 ? 502 : status);
    const body = await response.text();
    expect(body).not.toContain('secret'); expect(body).not.toContain('test-token');
  });
  it.each(['invalidToken', 'tokenRequired'])('treats HTTP 200 %s as an authentication error', async type => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ type })));
    const response = await worker.fetch(new Request('https://example.com/api/profile', { headers: auth }), {});
    expect(response.status).toBe(401);
  });
  it('handles network and unexpected API responses', async () => {
    for (const mock of [
      vi.fn().mockRejectedValue(new Error('secret network error')),
      vi.fn().mockResolvedValue(new Response('<html>not JSON</html>')),
      vi.fn().mockResolvedValue(new Response('{"type":"apiServerError"}')),
      vi.fn().mockResolvedValue(new Response('{"unexpected":true}')),
    ]) {
      vi.stubGlobal('fetch', mock);
      expect((await worker.fetch(new Request(homeworkUrl, { headers: auth }), {})).status).toBe(502);
    }
  });
});
describe('Dnevnik response conversion', () => {
  it('preserves large numeric references and leaves strings and decimals intact', () => {
    expect(parseDnevnikJson('{"id":2555795349104931316,"text":"2555795349104931316 and \\"quoted\\"","value":4.5}')).toEqual({
      id: '2555795349104931316', text: '2555795349104931316 and "quoted"', value: 4.5,
    });
  });
  it('shows the supplied PDF metadata and supports embedded file records', () => {
    const file = { id_str: '132227398', name: 'Вокруг света во времена капитана Кука', type: 'Pdf', size: 1234179,
      downloadUrl: 'https://b2.csdnevnik.ru/example.pdf' };
    const result = normalizeHomework({ works: [
      { id: '2557265520705282468', type: 'Homework', files: [132227398] },
      { id: '2', type: 'Homework', files: [file] },
    ], files: [file] });
    for (const work of result) expect(work.files[0]).toEqual({ name: file.name, type: 'Pdf', size: '1,2 МБ', url: file.downloadUrl });
  });
  it('falls back to the file page and leaves unavailable files visible', () => {
    const result = normalizeHomework({ works: [{ id: '1', type: 'Homework', files: [1, 2, 3] }], files: [
      { id: 1, size: 2048, downloadUrl: 'javascript:alert(1)', pageUrl: 'https://dnevnik.ru/file/1' },
      { id: 2, size: -1 },
    ] });
    expect(result[0].files[0]).toMatchObject({ size: '2 КБ', url: 'https://dnevnik.ru/file/1' });
    expect(result[0].files[1]).toMatchObject({ size: '', url: undefined });
    expect(result[0].files[2]).toMatchObject({ name: 'Вложение', url: undefined });
  });
  it('filters non-homework and unsafe attachment URLs', () => {
    const data = { works: [
      { id: '1', type: 'Test' },
      { id: '2', type: 'Homework', files: [1] },
    ], files: [{ id: 1, downloadUrl: 'javascript:alert(1)', pageUrl: 'https://evil.example/private' }] };
    const result = normalizeHomework(data);
    expect(result).toHaveLength(1);
    expect(result[0].files[0].url).toBeUndefined();
  });
});
