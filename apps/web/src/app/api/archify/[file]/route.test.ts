import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GET } from './route';

const saved = process.env.ACC_HOME;
let home = '';

const get = (file: string, host = '127.0.0.1:3456') => GET(new Request('http://x/api/archify/x', { headers: { host } }), { params: Promise.resolve({ file }) });

beforeEach(() => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-archify-')));
  process.env.ACC_HOME = home;
  mkdirSync(path.join(home, 'archify', 'repos'), { recursive: true });
  writeFileSync(path.join(home, 'archify', 'repos', 'overview.html'), '<html>overview</html>');
  writeFileSync(path.join(home, 'secret.html'), 'secret');
  symlinkSync(path.join(home, 'secret.html'), path.join(home, 'archify', 'repos', 'link.html'));
});
afterEach(() => {
  if (saved === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved;
});

describe('GET /api/archify/<file>', () => {
  it('serves a built diagram as html that only this site may frame, with a CSP that allows no network', async () => {
    const response = await get('overview.html');
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('<html>overview</html>');
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('serves nothing outside the cache folder', async () => {
    for (const file of ['../../secret.html', '..%2Fsecret.html', 'link.html', 'acc.db', 'missing.html', 'overview.txt', '/etc/passwd'])
      expect((await get(file)).status).toBe(404);
  });

  it('refuses a request that is not for 127.0.0.1', async () => {
    expect((await get('overview.html', 'evil.example.com')).status).toBe(403);
  });
});
