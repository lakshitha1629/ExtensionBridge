import { describe, expect, it } from 'vitest';
import { createServer } from '../apps/api/server.ts';

const address = '127.0.0.1:4317';
const headers = { host: address, origin: 'http://' + address, 'x-extensionbridge': '1' };
const payload = { publisher: 'test-publisher', item: 'abcdefghijklmnopabcdefghijklmnop', name: 'Fixture theme', kind: 'theme' };

describe('Fastify API', () => {
  it('blocks other hosts and cross-origin mutations', async () => {
    const app = createServer({ port: 4317, database: ':memory:', assets: false });
    try {
      const wrongHost = await app.inject({ url: '/api/items', headers: { host: 'example.invalid' } });
      expect(wrongHost.statusCode).toBe(421);
      const wrongOrigin = await app.inject({ method: 'POST', url: '/api/items', headers: { ...headers, origin: 'https://example.invalid' }, payload });
      expect(wrongOrigin.statusCode).toBe(403);
      expect((await app.inject({ url: '/api/items', headers })).json()).toEqual([]);
    } finally { await app.close(); }
  });
  it('registers an item, detects duplicate registration, and protects OAuth callback state', async () => {
    const app = createServer({ port: 4317, database: ':memory:', assets: false,
      env: { GITHUB_CLIENT_ID: 'fake-client', GITHUB_CLIENT_SECRET: 'fake-secret' } });
    try {
      expect((await app.inject({ method: 'POST', url: '/api/items', headers, payload })).statusCode).toBe(201);
      expect((await app.inject({ method: 'POST', url: '/api/items', headers, payload })).statusCode).toBe(400);
      expect((await app.inject({ url: '/api/items', headers })).json()).toMatchObject([{ name: payload.name }]);
      const flow = await app.inject({ method: 'POST', url: '/api/connections/start', headers, payload: { provider: 'github' } });
      expect(flow.headers['set-cookie']).toContain('HttpOnly');
      const url = new URL(flow.json().url);
      expect(url.searchParams.get('code_challenge_method')).toBe('S256');
      const response = await app.inject({ url: '/oauth/github?state=' + url.searchParams.get('state') + '&code=fixture', headers });
      expect(response.headers.location).toContain('connection=failed');
    } finally { await app.close(); }
  });
});
