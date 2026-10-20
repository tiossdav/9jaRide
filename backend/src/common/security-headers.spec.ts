import express from 'express';
import request from 'supertest';
import { securityHeaders } from './security-headers';

function app() {
  const a = express();
  a.set('trust proxy', true);
  a.use(securityHeaders);
  a.get('/data', (_req, res) => res.json({ ok: true }));
  a.get('/picture', (_req, res) => { res.setHeader('Cache-Control', 'private, max-age=600'); res.type('image/png').send(Buffer.from([1, 2, 3])); });
  return a;
}

describe('the headers every answer of the API carries', () => {
  const saved = process.env.NODE_ENV;
  afterEach(() => { (process.env as Record<string, string | undefined>).NODE_ENV = saved; });

  it('tells a browser to treat what it gets as data: no guessing the type, no framing, no referrer, no shared cache', async () => {
    const res = await request(app()).get('/data').expect(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['strict-transport-security']).toBeUndefined(); // plain HTTP on a developer machine
  });

  it('lets a route that wants caching (a file) say so itself', async () => {
    const res = await request(app()).get('/picture').expect(200);
    expect(res.headers['cache-control']).toBe('private, max-age=600');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('asks the browser to keep using HTTPS, but only on a live service reached over HTTPS', async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    const secure = await request(app()).get('/data').set('X-Forwarded-Proto', 'https').expect(200);
    expect(secure.headers['strict-transport-security']).toBe('max-age=31536000');
    const plain = await request(app()).get('/data').expect(200);
    expect(plain.headers['strict-transport-security']).toBeUndefined();
  });
});
