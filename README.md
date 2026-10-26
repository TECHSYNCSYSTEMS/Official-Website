# TechSync Systems Official Website

Red and white static site with a server-side contact endpoint. **Not production-ready until the configuration and live inbox check below are completed.** The former fake success handler and placeholder phone number have been removed. The previously displayed `hello@techsyncsystems.com` address is also omitted because its ownership and monitoring have not been confirmed. Add only a verified, monitored business email and real phone number to the contact section after the owner confirms them.

## Delivery architecture

Browser → same-origin `/api/contact` Netlify Function → Cloudflare Turnstile Siteverify → Resend → configured lead inbox. The function uses the visitor address only as Reply-To; recipient, sender and subject are server controlled. Email is plain text. No auto-reply is sent to arbitrary visitor addresses.

The form starts disabled and remains unavailable if configuration or spam protection fails. It validates input in the browser and again on the server, checks exact allowed origins and the Turnstile hostname/action, rejects honeypot submissions, bounds the JSON body to 24 KB, limits field lengths, and requests Netlify rate limiting (5 requests per IP/domain per 60 seconds). Turnstile verifies single-use tokens server side. No secrets or lead bodies are logged by application code. There is no database or durable queue in this implementation.

A success response means **Resend accepted the email and returned an ID**, not that it arrived in an inbox. Provider rejections, timeouts and ambiguous responses keep the visitor's entries and show an error. Retries with unchanged content reuse a Resend idempotency key within the page session; editing content or reloading starts a new submission. Resend's idempotency window is 24 hours. A failed/uncertain request may already have been accepted: retry on the same page. Do not add automatic unbounded retries.

## Required credentials and deployment settings

This implementation targets **Netlify**, chosen because the repository did not contain a verified hosting configuration. GitHub Pages and a static file upload alone cannot execute the endpoint. Do not replace an existing production host or change DNS without first confirming the intended deployment. Other hosting requires a server adapter and equivalent gateway rate limiting.

1. Connect this repository to Netlify. For a private review deployment select the PR branch; for production merge PR #1 only after review, then select `main`. `netlify.toml` builds with `npm run build`, publishes only `dist`, and bundles functions from `netlify/functions`. Use Node 22. No runtime npm dependencies are required. Never publish the repository root; it contains server source and setup files.
2. Create a Resend account/key restricted to sending mail. Verify a domain/subdomain TechSync controls using Resend's DNS records (SPF/DKIM; establish an appropriate DMARC policy). Use a sender under that verified domain. Confirm the receiving mailbox is monitored and accepts mail. The application never defaults to an assumed address.
3. Create a Cloudflare Turnstile managed widget restricted to the exact production hostnames. Keep production secrets separate from staging. Set the widget action to `contact` through the included client integration. Never use Cloudflare test keys on production.
4. Set the following in Netlify environment variables with **Functions scope** and the appropriate production/deploy context. Keep actual secrets out of GitHub, browser code, build output and screenshots. `.env.example` is a template only; do not commit `.env`.

| Variable | Required value |
| --- | --- |
| `CONTACT_ENABLED` | `true` only after configuration is ready; otherwise disabled |
| `CONTACT_ALLOWED_ORIGINS` | Comma-separated exact HTTPS origins, no trailing slash or path; e.g. `https://techsyncsystems.com,https://www.techsyncsystems.com` only if these are the actual deployed origins |
| `CONTACT_TO` | One confirmed, monitored lead recipient email |
| `CONTACT_FROM` | One bare email address under the Resend-verified sending domain |
| `RESEND_API_KEY` | Secret Resend sending API key |
| `TURNSTILE_SITE_KEY` | Public site key (the only configuration returned to the browser) |
| `TURNSTILE_SECRET_KEY` | Secret matching the widget site key |

5. Redeploy after setting variables. Netlify must support and enforce the function's `config.rateLimit`; confirm in deployment logs/dashboard and with the live test below. If the plan/runtime does not support it, configure an equivalent gateway rule before launch. Do not substitute an in-memory limiter in a serverless process.
6. Keep Deploy Preview credentials disabled by default. For staging explicitly allow its exact HTTPS origin in both Turnstile and `CONTACT_ALLOWED_ORIGINS`, use separate credentials and a test inbox, and never automatically trust arbitrary preview domains. Hostname checks are exact; apex and `www` are separate entries.
7. Review the brief data-use notice, confirm the actual contact details, and set mailbox/provider retention and access appropriate to business inquiries. Do not collect passwords, payment data or patient information. Access is limited to the configured recipient and the email/spam services.

## Verification

Run `npm test` and `npm run build` on Node 22+. Automated tests use injected mocks and **do not send live email**. The build copies only three public assets; credentials and functions remain outside `dist`. Opening `index.html` directly or serving it with a static-only server intentionally leaves the form unavailable.

Before production, use an HTTPS staging deployment with separate credentials:

- Submit a valid inquiry from desktop and mobile. Confirm the email in the actual target inbox, all four fields, correct Reply-To, and the visible success message only after provider acceptance. Check spam/quarantine and Resend logs.
- Submit invalid email/blank/oversized fields; verify no email. Exercise expired/failed Turnstile, wrong hostname/action, honeypot, wrong origin, unsupported methods and oversized payloads.
- Block the POST or disconnect after filling the form. Verify an error, retained entries and successful retry after a fresh challenge. Temporarily revoke the staging Resend key to verify provider failure; restore it afterward.
- Test more than five requests in a minute from one IP/domain and confirm an HTTP 429 at the platform layer. The UI handles both JSON and non-JSON 429 responses. GET configuration calls also count toward this limit.
- Verify missing configuration, blocked Turnstile and disabled JavaScript cannot show fake success. Test keyboard navigation, status announcements, and the form at mobile widths.
- Confirm `/netlify/functions/contact.mjs`, `/.env` and `/README.md` are not served as static files. Check HTTPS and security headers. The CSP permits only the site assets, Google Fonts, and Cloudflare Turnstile.

Enable provider delivery/bounce monitoring and alerts in the Resend dashboard and monitor the receiving mailbox. No delivery webhook is configured; the site cannot prove final mailbox delivery. If durable lead capture independent of email is needed, add an authenticated CRM/queue with a separate retention policy before promising that guarantee. Set `CONTACT_ENABLED=false` and redeploy to disable submissions during an incident.

## Official references

- https://docs.netlify.com/build/functions/get-started/
- https://docs.netlify.com/build/functions/api/ (including `config.rateLimit`)
- https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
- https://resend.com/docs/api-reference/emails/send-email
- https://resend.com/docs/dashboard/emails/idempotency-keys
