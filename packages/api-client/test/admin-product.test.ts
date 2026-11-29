import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { adminApi } from '../src/admin';
import { apiFetch, makeStore } from '../src';

let urls: string[];

beforeEach(() => {
  urls = [];
  process.env.NEXT_PUBLIC_API_URL = 'http://api.test';
  vi.stubGlobal('fetch', async (input: Request | string) => {
    urls.push(typeof input === 'string' ? input : input.url);
    return Response.json({ object: 'admin_session', admin: { id: 'a1', name: 'Ada', email: 'ada@bitocard.com', roles: ['super_admin'] } });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("BitoCard's admin routes", () => {
  test('the admin hooks and raw requests call the paths as written', async () => {
    await makeStore().dispatch(adminApi.endpoints.adminSession.initiate());
    await apiFetch('/v1/admin/support/chats/x/files/y');
    expect(urls).toEqual(['http://api.test/v1/admin/auth/session', 'http://api.test/v1/admin/support/chats/x/files/y']);
  });

  test('a failed connection names BitoCard', async () => {
    const { toApiError } = await import('../src');
    expect(toApiError('FETCH_ERROR', undefined).message).toBe('Could not reach BitoCard. Check your connection and try again.');
    expect(toApiError('TIMEOUT_ERROR', undefined).message).toBe('BitoCard took too long to answer. Try again.');
  });

  test('api.bitocard.com unless NEXT_PUBLIC_API_URL says otherwise', async () => {
    const { apiBaseUrl } = await import('../src');
    delete process.env.NEXT_PUBLIC_API_URL;
    expect(apiBaseUrl()).toBe('https://api.bitocard.com');
    process.env.NEXT_PUBLIC_API_URL = 'http://localhost:3001/';
    expect(apiBaseUrl()).toBe('http://localhost:3001');
  });
});
