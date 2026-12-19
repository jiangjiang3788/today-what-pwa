# V5.9.3 — PWA navigation redirect hotfix

## Confirmed symptom and cause
The user's browser console reports: `a redirected response was used for a request whose redirect mode is not "follow"`. Both 5.9.1 and 5.9.2 fetch `/index.html` while staging the shell and store that Response and its clone. On a host redirecting `/index.html` to `/`, Fetch follows the redirect and the resulting 200 Response retains `redirected=true`. A later navigation FetchEvent with redirect mode `manual` cannot accept that response. The exact production redirect chain and the trigger for the second navigation have not been observed directly.

## Changes (base: 5.9.2)
- Fetch the canonical application root when staging the shell, not the redirect-prone index path.
- Normalize redirected HTML into a fresh Response before caching and before responding to navigation, including old cache hits, repair fallbacks and cache-write failures. Preserve HTML bytes and security/content-type headers; remove obsolete encoding/length/transfer headers from reconstructed responses.
- Keep the manual update policy, old cache generation, verified HTML hash, application storage key and data schema. No localStorage deletion, cache-wide deletion or seed replacement. The 5.9.2 app and template differ only in the version label; CSS, seed, manifest, icons and search module are unchanged.

## Verification
- `node tests/qa_v593_redirect.cjs /path/to/5.9.1 /path/to/5.9.2`: 39 assertions passed. A real local HTTP server issues 308 redirects and gzip-encoded 200 responses; native Node Fetch/Response verifies redirect metadata and decoded bytes. CacheStorage and the browser FetchEvent redirect-mode rejection are simulated. Both original workers store redirected responses and fail the modeled navigation guard. The patch serves old redirected cache entries offline, stages a safe new cache, handles query parameters and redirected root responses, and preserves repair/quota fallback behavior. Without previous release directories the test runs the fresh-install cases only.
- `node tests/qa_v592_worker.cjs`: 19 existing worker/cache simulation assertions passed.
- `python tests/qa_v593_seed.py`: 23 Chromium page assertions with Service Worker blocked and simulated localStorage, including edited/empty/corrupt local database preservation.
- Release hash verified, data and UI assets compared byte-for-byte, JavaScript syntax checked.
- Actual browser navigation to the local test server was blocked by the execution environment (`ERR_BLOCKED_BY_ADMINISTRATOR`), so real Chromium Service Worker navigation, Cloudflare production response headers, Android/AG browser and iPhone remain unverified. This is a targeted fix with a reproducible redirect-response mechanism, not a claim of production acceptance.

## Deploy and recover
Upload the Deploy ZIP to the existing Cloudflare Workers project; keep the same hostname. First test in a new private window: open, wait until initialized, refresh several times, close and reopen. In the normal browser, if the old worker still controls the page, use DevTools > Application > Service Workers > Update. If necessary, unregister only the Service Worker, close all tabs/windows of this origin, then reopen online. Do not use Clear site data, clear localStorage, delete the browser profile, or reinstall the app. Once the page opens, use the app's Check for updates if the displayed build remains old. Confirm version 5.9.3, existing personal data, repeat launches and offline reopening. No server deployment or live-device verification was performed here.
