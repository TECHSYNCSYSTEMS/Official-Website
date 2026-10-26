import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler, config } from '../netlify/functions/contact.mjs';
const env = { CONTACT_ENABLED: 'true', CONTACT_ALLOWED_ORIGINS: 'https://techsyncsystems.com', CONTACT_TO: 'leads@example.com', CONTACT_FROM: 'website@example.com', RESEND_API_KEY: 'test-secret', TURNSTILE_SITE_KEY: 'public-key', TURNSTILE_SECRET_KEY: 'private-key' };
const lead = { name: 'Andrew', email: 'visitor@example.com', company: 'Example', message: 'Please help with our network.', website: '', token: 'challenge-token', submissionId: '00d8f521-0177-47c2-b6d1-83485256aa24' };
const req = (body = lead, headers = {}, method = 'POST') => new Request('https://techsyncsystems.com/api/contact', { method, headers: { origin: 'https://techsyncsystems.com', 'Content-Type': 'application/json', ...headers }, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
const json = (data, status = 200) => Response.json(data, { status });
function mock({ check = { success: true, hostname: 'techsyncsystems.com', action: 'contact' }, sent = { id: 'email-receipt' }, status = 200, fail = false } = {}) {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    if (fail) throw new Error('private provider error');
    return url.includes('siteverify') ? json(check) : json(sent, status);
  };
  return { calls, handler: createHandler(env, fetcher) };
}
test('fails closed when any credential, destination or enable switch is missing', async () => {
  for (const key of Object.keys(env)) {
    const response = await createHandler({ ...env, [key]: '' }, () => assert.fail('no network'))(req());
    assert.equal(response.status, 503);
  }
  for (const origin of ['http://example.com', 'https://example.com/path', '*']) assert.equal((await createHandler({ ...env, CONTACT_ALLOWED_ORIGINS: origin })(req())).status, 503);
});
test('public config exposes only the site key and disables caching', async () => {
  const response = await createHandler(env)(req(null, {}, 'GET'));
  assert.deepEqual(await response.json(), { siteKey: 'public-key' });
  assert.equal(response.headers.get('cache-control'), 'no-store');
});
test('rejects wrong method, origin and content type before network', async () => {
  const { handler, calls } = mock();
  assert.equal((await handler(req(null, {}, 'PUT'))).status, 405);
  for (const origin of ['', 'https://evil.example', 'https://techsyncsystems.com.evil.example']) assert.equal((await handler(req(lead, { origin }))).status, 403);
  assert.equal((await handler(req(lead, { 'Content-Type': 'text/plain' }))).status, 415);
  assert.equal(calls.length, 0);
});
test('rejects malformed, oversized and invalid input without sending', async () => {
  const { handler, calls } = mock();
  const bodies = ['{', null, [], { ...lead, name: '   ' }, { ...lead, email: 'a@b\r\nBcc:x@y.com' }, { ...lead, company: 'x'.repeat(151) }, { ...lead, message: 'short' }, { ...lead, message: 'x'.repeat(5001) }, { ...lead, website: 'spam' }, { ...lead, token: '' }, { ...lead, token: 'x'.repeat(2049) }, { ...lead, submissionId: '../invalid' }, { ...lead, name: ['Andrew'] }];
  for (const body of bodies) assert.equal((await handler(req(body))).status, 400, JSON.stringify(body));
  assert.equal((await handler(req('x'.repeat(24001)))).status, 413);
  assert.equal((await handler(req(lead, { 'Content-Length': '24001' }))).status, 413);
  assert.equal(calls.length, 0);
});
test('verifies challenge success, action and exact hostname', async () => {
  for (const check of [{ success: false }, { success: true, hostname: 'evil.example', action: 'contact' }, { success: true, hostname: 'techsyncsystems.com', action: 'login' }]) {
    const { handler, calls } = mock({ check });
    assert.equal((await handler(req())).status, 400);
    assert.equal(calls.length, 1);
  }
});
test('success requires provider acceptance with receipt; fixed recipients and safe reply-to', async () => {
  const { handler, calls } = mock();
  const response = await handler(req({ ...lead, to: 'attacker@example.com', message: '<script>alert(1)</script> This is plain text.' }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).ok, true);
  const mail = JSON.parse(calls[1].options.body);
  assert.deepEqual(mail.to, ['leads@example.com']);
  assert.equal(mail.from, 'website@example.com');
  assert.equal(mail.reply_to, lead.email);
  assert.equal(mail.html, undefined);
  assert.ok(mail.text.includes('<script>'));
  assert.equal(calls[1].options.headers['Idempotency-Key'], `contact/${lead.submissionId}`);
  assert.equal(calls[0].options.body.get('secret'), 'private-key');
});
test('provider rejection, timeout and missing receipt cannot produce success or leak errors', async () => {
  for (const options of [{ status: 429 }, { status: 500 }, { sent: {} }, { fail: true }]) {
    const { handler } = mock(options);
    const response = await handler(req());
    assert.equal(response.status, 502);
    const data = await response.json();
    assert.equal(data.ok, undefined);
    assert.ok(!JSON.stringify(data).includes('private'));
  }
});
test('platform rate limit is configured at the function entry point', () => {
  assert.deepEqual(config.rateLimit, { action: 'rate_limit', aggregateBy: ['ip', 'domain'], windowSize: 60, windowLimit: 5 });
});
