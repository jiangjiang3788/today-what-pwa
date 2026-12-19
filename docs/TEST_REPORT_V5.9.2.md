# V5.9.2 stability update

## Scope
- Preserve V5.9.1 UI, task IDs, seed data, local database key and schema. No automatic data replacement or cloud sync.
- Initial content remains embedded in the verified HTML. Startup renders the home screen only and avoids rewriting an unchanged local database.
- Cache navigation validates the HTML hash, repairs missing or corrupted shells when online, and presents a retry page when offline with no valid shell. Optional icons cannot block startup. Failed manual updates keep the valid old shell. Cache-write failure can serve the already verified network HTML without deleting personal data.
- App search uses a synchronous native anchor handoff, retains the existing app URL schemes, and does not add automatic redirects or repeated launches. The delayed web fallback is cancelled when the page hides or the modal closes; returning retains the current input and screen if the browser preserves the page. The existing web opening preference is unchanged.
- External-app confirmation is controlled by the browser/OS; this release cannot guarantee bypassing it. No Android Intent scheme or unverified app URL was added.

## Verification
- qa_v592.py: 88 Chromium UI assertions.
- qa_v592_regression.py data/demo.json: 57 Chromium regression assertions.
- qa_v592_seed.py: 23 data/startup assertions, including unchanged second-launch write count.
- qa_v592_search.py: 16 Chromium assertions with mocked external handoff and lifecycle events.
- qa_v592_worker.cjs: 19 service-worker/cache simulation assertions, including corrupt cache recovery, offline recovery page, missing optional icon, quota failure and manual update rollback.
- Total: 203 assertions passed. The optional real local HTTP service-worker test (qa_v592_reopen.py) could not run because the browser environment blocked localhost navigation (ERR_BLOCKED_BY_ADMINISTRATOR). Actual AG browser, Android external app opening, real PWA restart, and production Cloudflare behavior remain unverified. The exact reported second-use failure has not been reproduced on the user's device.

## Deploy
Export a backup first. Upload the Deploy ZIP to the existing Cloudflare project, keep the same URL, and check for updates to 5.9.2. If the page cannot open, try the original URL with `?repair=1` appended while online. Do not clear browser site data. If the issue remains, record whether the app itself fails to reopen or only the external search fails, and capture the error screen.
