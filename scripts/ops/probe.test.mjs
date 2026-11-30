import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

test('checks API readiness and frontend HTML without contacting a remote service', () => {
  const script = `
    import assert from 'node:assert/strict';
    const calls = [];
    globalThis.fetch = async (url, options) => {
      calls.push(url.href);
      assert.equal(options.redirect, 'error');
      return url.pathname === '/health/ready'
        ? Response.json({ status: 'ok' })
        : new Response('<title>Sterinova ERP</title>', { headers: { 'content-type': 'text/html' } });
    };
    await import(${JSON.stringify(new URL('./probe.mjs', import.meta.url).href)});
    assert.deepEqual(calls, ['https://api.example.invalid/health/ready', 'https://web.example.invalid/login']);
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
    env: { ...process.env, API_MONITOR_ORIGIN: 'https://api.example.invalid',
      FRONTEND_MONITOR_ORIGIN: 'https://web.example.invalid' },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /API: disponible[\s\S]*Frontend: disponible/);
});
