import express from 'express';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { compressJson } from './compress';

let server: Server, url: string;
const big = { rows: Array.from({ length: 500 }, (_, i) => ({ i, name: 'صنف' })) };
beforeAll(async () => {
  const app = express();
  app.use(compressJson());
  app.get('/big', (_q, r) => { r.status(201).json(big); });
  app.get('/small', (_q, r) => { r.json({ ok: true }); });
  server = await new Promise<Server>((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });

it('compresses large JSON answers and leaves the content and status unchanged', async () => {
  const r = await fetch(`${url}/big`);
  expect(r.status).toBe(201);
  expect(r.headers.get('content-encoding')).toBe('gzip');
  expect(await r.json()).toEqual(big);
});
it('sends small answers, and answers to clients without gzip, as they are', async () => {
  expect((await fetch(`${url}/small`)).headers.get('content-encoding')).toBeNull();
  const r = await fetch(`${url}/big`, { headers: { 'accept-encoding': 'identity' } });
  expect(r.headers.get('content-encoding')).toBeNull();
  expect(await r.json()).toEqual(big);
});
