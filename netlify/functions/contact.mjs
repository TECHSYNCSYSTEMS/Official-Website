const MAX_BYTES = 24000;
const emailPattern = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
const validEmail = value => typeof value === 'string' && value.length <= 254 && emailPattern.test(value);
const reply = (status, body, headers = {}) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

export function settings(env) {
  const origins = (env.CONTACT_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const validOrigins = origins.length && origins.every(origin => {
    try { const u = new URL(origin); return u.origin === origin && u.protocol === 'https:'; } catch { return false; }
  });
  const ready = env.CONTACT_ENABLED === 'true' && validOrigins &&
    validEmail(env.CONTACT_TO) && validEmail(env.CONTACT_FROM) &&
    env.RESEND_API_KEY && env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY;
  return { ready: Boolean(ready), origins };
}

export function validate(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const limits = { name: [1, 100], email: [3, 254], company: [0, 150], message: [10, 5000] };
  const lead = {};
  for (const [field, [min, max]] of Object.entries(limits)) {
    const value = data[field] ?? (field === 'company' ? '' : null);
    if (typeof value !== 'string' || value.length > max) return null;
    lead[field] = value.trim();
    if (lead[field].length < min || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) return null;
    if (field !== 'message' && /[\r\n]/.test(value)) return null;
  }
  if (!validEmail(lead.email) || typeof data.website !== 'string' || data.website !== '' ||
      typeof data.token !== 'string' || !data.token || data.token.length > 2048 ||
      typeof data.submissionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.submissionId)) return null;
  return lead;
}

async function boundedJSON(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('body');
  const parts = []; let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) { await reader.cancel(); throw new RangeError('size'); }
    parts.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

// Dependency injection keeps tests offline and prevents accidental real email sends.
export function createHandler(env = process.env, fetcher = fetch) {
  return async request => {
    if (!['GET', 'POST'].includes(request.method)) return reply(405, { error: 'Method not allowed.' }, { Allow: 'GET, POST' });
    const { ready, origins } = settings(env);
    if (!ready) return reply(503, { error: 'Contact form is temporarily unavailable. Please try again later.' });
    if (request.method === 'GET') return reply(200, { siteKey: env.TURNSTILE_SITE_KEY });
    const origin = request.headers.get('origin');
    if (!origins.includes(origin)) return reply(403, { error: 'Submission origin is not allowed.' });
    if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return reply(415, { error: 'JSON required.' });
    if (Number(request.headers.get('content-length')) > MAX_BYTES) return reply(413, { error: 'Message is too large.' });
    let data;
    try { data = await boundedJSON(request); }
    catch (error) { return reply(error instanceof RangeError ? 413 : 400, { error: 'Invalid request body.' }); }
    const lead = validate(data);
    if (!lead) return reply(400, { error: 'Check your name, email, company and message, then complete the spam check.' });
    try {
      const verification = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST', body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: data.token }),
        signal: AbortSignal.timeout(8000)
      });
      if (!verification.ok) throw new Error('verification');
      const check = await verification.json();
      if (check.success !== true || check.hostname !== new URL(origin).hostname || check.action !== 'contact') {
        return reply(400, { error: 'Spam verification expired or failed. Please try again.' });
      }
      const delivery = await fetcher('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': `contact/${data.submissionId}` },
        body: JSON.stringify({ from: env.CONTACT_FROM, to: [env.CONTACT_TO], reply_to: lead.email,
          subject: 'New TechSync website inquiry',
          text: `Name: ${lead.name}\nEmail: ${lead.email}\nCompany: ${lead.company || '(not provided)'}\n\n${lead.message}` }),
        signal: AbortSignal.timeout(8000)
      });
      if (!delivery.ok) throw new Error('delivery');
      const sent = await delivery.json();
      if (typeof sent.id !== 'string' || !sent.id) throw new Error('receipt');
      return reply(200, { ok: true, message: 'Thank you. Your inquiry has been accepted for delivery. Our team will follow up with you.' });
    } catch {
      // Never log lead content, tokens, provider response bodies or credentials.
      return reply(502, { error: 'We could not confirm delivery. Your entries are still here; please try again.' });
    }
  };
}

export default createHandler();
export const config = {
  path: '/api/contact',
  rateLimit: { action: 'rate_limit', aggregateBy: ['ip', 'domain'], windowSize: 60, windowLimit: 5 }
};
