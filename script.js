const yearEl = document.getElementById('year');
if (yearEl) yearEl.textContent = new Date().getFullYear();
const toggle = document.querySelector('.menu-toggle');
const nav = document.querySelector('.site-nav');
if (toggle && nav) {
  toggle.addEventListener('click', () => {
    const open = nav.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(open));
  });
  document.documentElement.classList.add('nav-ready');
}

const form = document.querySelector('.contact-form');
if (form) {
  const button = form.querySelector('button[type="submit"]');
  const status = document.getElementById('contact-status');
  let token = ''; let widget; let busy = false;
  let submissionId; let previousPayload;
  const show = (message, state = '') => {
    status.textContent = message;
    status.dataset.state = state;
  };
  const unavailable = () => {
    token = ''; button.disabled = true;
    show('Contact form is temporarily unavailable. Please try again later.', 'error');
  };
  // Install before loading configuration so a direct submission can never bypass verification.
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !token || !form.reportValidity()) return;
    const fields = new FormData(form);
    const payload = Object.fromEntries(['name', 'email', 'company', 'message', 'website'].map(key => [key, String(fields.get(key) || '').trim()]));
    if (!payload.name || payload.message.length < 10) {
      show('Enter your name and a message of at least 10 characters.', 'error'); return;
    }
    // Preserve the same delivery key after an uncertain network result. New content gets a new key.
    const serialized = JSON.stringify(payload);
    if (serialized !== previousPayload) {
      submissionId = crypto.randomUUID(); previousPayload = serialized;
    }
    busy = true; button.disabled = true; form.setAttribute('aria-busy', 'true');
    show('Sending your inquiry…');
    try {
      const response = await fetch('/api/contact', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, token, submissionId }), signal: AbortSignal.timeout(22000)
      });
      let result;
      try { result = await response.json(); } catch { result = {}; }
      if (!response.ok || result.ok !== true) {
        throw new Error(response.status === 429 ? 'Too many attempts. Please wait a minute and try again.' : result.error || 'We could not confirm delivery. Please try again.');
      }
      form.reset(); previousPayload = undefined; submissionId = undefined;
      show(result.message, 'success');
    } catch (error) {
      show(error.name === 'TimeoutError' || error.name === 'TypeError' ? 'We could not confirm delivery. Your entries are still here; please try again.' : error.message, 'error');
    } finally {
      busy = false; form.removeAttribute('aria-busy'); token = ''; button.disabled = true;
      if (widget !== undefined) window.turnstile.reset(widget);
      status.focus();
    }
  });
  (async () => {
    try {
      const response = await fetch('/api/contact', { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('config');
      const { siteKey } = await response.json();
      if (typeof siteKey !== 'string' || !siteKey) throw new Error('config');
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        const timer = setTimeout(() => reject(new Error('timeout')), 15000);
        window.contactTurnstileReady = () => { clearTimeout(timer); resolve(); };
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=contactTurnstileReady&render=explicit';
        script.async = true;
        script.onerror = () => { clearTimeout(timer); reject(new Error('script')); };
        document.head.append(script);
      });
      widget = window.turnstile.render('#contact-challenge', {
        sitekey: siteKey, action: 'contact',
        callback: value => { token = value; button.disabled = busy || !token; },
        'expired-callback': () => { token = ''; button.disabled = true; },
        'error-callback': () => { token = ''; button.disabled = true; show('Spam verification could not load. Refresh the page to try again.', 'error'); }
      });
      show('Complete the spam check, then send your message.');
    } catch { unavailable(); }
  })();
}
