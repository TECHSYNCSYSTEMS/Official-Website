import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
const source = await readFile(new URL('../script.js', import.meta.url), 'utf8');
async function setup({ available = true, send = async () => Response.json({ ok: true, message: 'Accepted for delivery.' }) } = {}) {
  let submit; let challenge; let resets = 0; let clears = 0; const bodies = [];
  const fields = { name: 'Andrew', email: 'visitor@example.com', company: '', message: 'Network assistance please.', website: '' };
  const button = { disabled: true };
  const status = { textContent: '', dataset: {}, focus() {} };
  const form = { querySelector: () => button, addEventListener: (_, fn) => { submit = fn; }, reportValidity: () => true, setAttribute() {}, removeAttribute() {}, reset() { clears++; } };
  const window = { turnstile: { render(_, options) { challenge = options; return 1; }, reset() { resets++; } } };
  const document = { getElementById: id => id === 'contact-status' ? status : null, querySelector: selector => selector === '.contact-form' ? form : null, createElement: () => ({}), head: { append() { window.contactTurnstileReady(); } } };
  vm.runInNewContext(source, { document, window, crypto: webcrypto, AbortSignal, setTimeout, clearTimeout,
    FormData: class { get(key) { return fields[key]; } },
    fetch: async (_, options) => {
      if (!options?.method) return Response.json(available ? { siteKey: 'public' } : {}, { status: available ? 200 : 503 });
      bodies.push(JSON.parse(options.body)); return send();
    }
  });
  await new Promise(resolve => setImmediate(resolve));
  return { button, status, fields, bodies, get challenge() { return challenge; }, get resets() { return resets; }, get clears() { return clears; }, submit: () => submit({ preventDefault() {} }) };
}
test('client cannot submit before verification or when configuration is unavailable', async () => {
  for (const available of [true, false]) {
    const ui = await setup({ available });
    assert.equal(ui.button.disabled, true);
    await ui.submit(); assert.equal(ui.bodies.length, 0); assert.equal(ui.clears, 0);
    if (!available) assert.equal(ui.status.dataset.state, 'error');
  }
});
test('client clears fields only after server acceptance and resets challenge', async () => {
  const ui = await setup(); ui.challenge.callback('token');
  assert.equal(ui.button.disabled, false);
  await ui.submit();
  assert.equal(ui.clears, 1); assert.equal(ui.resets, 1);
  assert.equal(ui.status.dataset.state, 'success'); assert.equal(ui.button.disabled, true);
});
test('client preserves entries and delivery key on uncertain retry; edited content gets a new key', async () => {
  const ui = await setup({ send: async () => { throw new TypeError('network'); } });
  ui.challenge.callback('token1'); await ui.submit();
  assert.equal(ui.clears, 0); assert.equal(ui.status.dataset.state, 'error');
  ui.challenge.callback('token2'); await ui.submit();
  assert.equal(ui.bodies[0].submissionId, ui.bodies[1].submissionId);
  ui.fields.message = 'Updated request for network assistance.';
  ui.challenge.callback('token3'); await ui.submit();
  assert.notEqual(ui.bodies[1].submissionId, ui.bodies[2].submissionId);
  assert.equal(ui.clears, 0);
});
test('client handles non-JSON platform throttling and prevents duplicate in-flight sends', async () => {
  let release;
  const ui = await setup({ send: () => new Promise(resolve => { release = resolve; }) });
  ui.challenge.callback('token'); const pending = ui.submit();
  await ui.submit(); assert.equal(ui.bodies.length, 1);
  release(new Response('rate limited', { status: 429 })); await pending;
  assert.equal(ui.clears, 0); assert.match(ui.status.textContent, /wait a minute/);
  assert.equal(ui.resets, 1);
});
