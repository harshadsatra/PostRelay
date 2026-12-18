# PostRelay implementation plan

Proposed for [harshadsatra/PostRelay](https://github.com/harshadsatra/PostRelay) · 18 December 2026

The local workspace contains the original “Instagram Poster on Cloudflare – Build Plan.md”. GitHub advertised no refs at inspection. Start with a new TypeScript project. Preserve the brief as design context. This plan supersedes its milestone order and spells out the proposed changes.

## First release decision

Prove one complete workflow first. The owner signs in, connects one Professional account, uploads a JPEG, and schedules it in India time. The browser can close. The dashboard later shows the Instagram result or an actionable error. Publish now uses the same pipeline. Ship this as a private alpha before adding video, carousels and eligible Stories to v1.

Keep Hono, Workers Static Assets with locally bundled Alpine.js, D1, R2, Access, Cron and Queues. D1 owns the schedule and recovery state. A delayed queue message wakes a worker for one step. A minute sweep recovers missed messages. This adds a little database work but keeps long schedules independent of queue retention. No external scheduler, transcoding service or additional framework.

## 0 · Prove the integration before building the dashboard

| Owner | Work | Evidence required |
| --- | --- | --- |
| Account owner | Configure a Professional test account, Meta app with Instagram Login, tester acceptance, basic and content publish scopes, exact HTTPS callback and any required app URLs. | Record account type, roles and granted scopes. Verify development-mode publishing before making any review claims. |
| Account owner | Choose dashboard hostname, enable Cloudflare Access for one email, confirm R2 billing and create isolated test resources. | Verify owner login and denial from a second identity. Keep identifiers in local config. |
| Engineering | Pin the working Graph version. Test OAuth redirect through Access, token exchange, account lookup, container creation from an R2 URL, status, publish and result lookup with an approved test image. | Save sanitized response fixtures and a dated capability matrix in docs/meta-app-setup.md. No tokens, signed links or account IDs. |
| Engineering | Check current media constraints, publishing quota endpoint, token refresh rules and Story eligibility under the chosen login flow. | Record source, version and test result per format. Disable unverified controls. |

Use [Meta's Instagram collection](https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api) and [Instagram Login publishing guide](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/content-publishing/) for the spike. Avoid importing Facebook Login assumptions. Exact format limits, account permissions and app review status remain open until verified. Local work with mocked responses can proceed during account setup.

## 1 · Foundation and authentication

- [ ] Initialize the repository against the supplied origin. Add strict TypeScript, Hono, Wrangler, Vitest, a lockfile, AGPL-3.0 license, example config, ignored local secrets, and CI for lint, types, tests and secret scanning.
- [ ] Wire fetch, scheduled and queue handlers in src/index.ts. Use distinct local and remote bindings. Disable workers.dev and preview URLs before deploying. Route static assets through the Worker for authentication.
- [ ] Restrict the dashboard and API to Access. Verify signature, issuer, audience, expiry and owner identity with cached rotating keys. Reject cross-origin mutations. Follow [Cloudflare's JWT validation guidance](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/).
- [ ] Implement /api/me and /api/instagram/{connect,callback,refresh}. Bind short-lived one-use OAuth state to the owner. Encrypt tokens with AES-GCM, a unique nonce and versioned Worker secret. Prevent reconnecting to a different account while posts are pending.
- [ ] Run daily health checks and manual refresh through the same guarded function. Warn below ten days, honor token age requirements, and pause publishing on invalid credentials. Resume overdue jobs only after owner review.

**Exit** — Fresh migration works locally. Missing, expired and wrong-audience JWTs fail. OAuth replay fails. Token refresh and expiry pass with a fake clock. No secrets appear in API responses, logs or browser storage.

## 2 · JPEG drafts and scheduling

- [ ] Start migrations/0001_init.sql from section 5 of the brief. Add the fields below and enforce allowed states, foreign keys and unique media positions. Index due work and cleanup dates.
- [ ] POST /api/uploads creates an upload record and a short-lived [presigned R2 PUT](https://developers.cloudflare.com/r2/api/s3/presigned-urls/) for a random staging key. Restrict CORS to the dashboard origin. POST /api/uploads/:id/complete validates actual length, JPEG signature and dimensions, then seals the object under a fresh private key so a reusable PUT cannot alter scheduled content. Accept only finalized upload IDs in posts.
- [ ] Prefer private R2 with a presigned GET generated when Meta needs it. Test delayed fetch and refetch. If incompatible, use the brief's media hostname with temporary random public copies only during processing. Never expose drafts there.
- [ ] Implement posts create/list/detail, guarded edit/reschedule and cancellation per section 6. Save posts and ordered media atomically. Use revision checks to reject stale edits. Accept only future times for schedule. Publish now sets due time to server time.
- [ ] Build the owner panel, JPEG preview, caption checks, draft list and time picker. Interpret input explicitly in Asia/Kolkata and store UTC seconds. Show the full scheduled date with IST regardless of device timezone.

**Exit** — A draft survives reload. A scheduled 00:05 IST post maps to 18:35 UTC the previous day. Invalid uploads and stale edits fail. A post scheduled 30 days ahead retains its media.

## 3 · Publisher and private alpha

| D1 record | Additions to the original schema |
| --- | --- |
| ig_account | Ciphertext, nonce, key version, account type, refresh lock and connection status |
| uploads | ID, staging and sealed keys, state, verified metadata, expiry, delete_after and multipart ID when needed |
| posts | Account ID, revision, phase, next_action_at, lease_until, claim ID, publish_started_at, poll count and sanitized error fields |
| post_media | Unique upload reference, child status and position unique within each post |
| activity_log | Phase, attempt, provider error code and trace ID with redacted message |

1. Every minute, select a bounded batch of due or recoverable jobs. Enqueue IDs and revisions only. Publish now also enqueues immediately after saving. A lost enqueue leaves a due row for the next sweep.
2. Consumer atomically claims a matching due revision with an absent or expired lease using conditional UPDATE RETURNING. Recheck status and due time in the update. Ignore stale deliveries. Fence subsequent writes by claim ID. Persist each transition and its activity event together.
3. Create the container near publication time and persist its ID. Poll until ready. Save the next check time before sending a delayed message. Polls have a deadline separate from the three-attempt transient error budget. Back off with jitter and honor provider throttling.
4. Before media_publish, persist a guarded publishing phase. Only the worker winning that transition may send the request. On success save the media ID and published state immediately. Fetch the permalink separately.
5. After timeout, crash or lost response in the publishing phase, reconcile the existing container with Meta. Never automatically send another publish request for an uncertain outcome. If unresolved, show needs_review and require owner verification. A missing permalink cannot trigger a repost.
6. Show sanitized Meta messages, codes and recovery actions in posts and activity. Allow retry only for confirmed failures. Reuse viable containers. Replace expired ones only after ruling out publication. Keep processing and published rows immutable.
7. Set delete_after to seven days after confirmed publication. Sweep only unreferenced or eligible objects. Clean abandoned staging uploads separately. Preserve drafts, scheduled, failed and unresolved media. Show a placeholder after original media removal.

**Alpha gate** — Test simultaneous claims, duplicate delivery, rescheduling during dispatch, missing queue messages, stale leases, provider rejection, a lost publish response and a failed permalink lookup. With the dashboard closed, verify one immediate and one scheduled test JPEG each appear once. Record due, start and completion times. Aim to start within two minutes under normal load. Instagram processing can delay visibility.

## 4 · Complete v1

| Sequence | Implementation | Acceptance |
| --- | --- | --- |
| Reels | Add multipart initiate, sign-part, complete and abort. Support interrupted uploads, bounded metadata inspection, delayed video checks and visible processing status. | A large test video bypasses the Worker request body. Slow processing, invalid media and expiry terminate predictably. |
| Carousels | Reorder before saving. Persist child IDs per position, wait for all children, then create and publish one parent. | Mixed supported media retain order. A failed child blocks the parent. Resume without recreating ready children. |
| Stories | Gate by verified account capability. Apply Story-specific fields and validation. | Test supported image and video Stories. Unsupported accounts see a reason and cannot submit through the API. |
| Operations | Add /api/usage and /api/activity, cursor pagination, retry and reconnect prompts. Prefer provider quota data. Label a local rolling 24-hour count as an estimate. | Verify quota, token expiry and recovery screens. No hard-coded daily cap. |

## 5 · Deployment and public release

- [ ] Measure deployed CPU, queue operations, D1 scans and storage on a representative workload. [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) lists 10 ms CPU for HTTP and Cron. [Queues Free](https://developers.cloudflare.com/queues/platform/pricing/) includes 10,000 operations daily with 24-hour retention. At three operations per normal delivery, 20 posts with 10 deliveries each use about 600 operations before retries. Check [R2 pricing](https://developers.cloudflare.com/r2/pricing/) against retained media. Recheck before launch. Free operation is a target.
- [ ] Add a publishing pause switch checked before external writes. Rehearse pausing, backing up D1, applying migrations, deploying, smoke testing and resuming. On rollback pause dispatch, restore compatible code and reconcile in-flight publishes before resuming.
- [ ] Run the alpha gate and all enabled formats against an authorized test account. Verify direct origin denial, cleanup and automatic token refresh with an eligible token.
- [ ] Deliver README with limitations, setup, affiliation disclaimer and source link, contribution and security policies, code of conduct, issue and PR templates, example config, and a repeatable setup script. Test a clean deployment before adding the deploy button. Document manual Access and Meta steps.
- [ ] Check name availability, dependency licenses, contribution terms and full history for secrets before public release. Keep calendar, analytics, bulk scheduling and cross-posting outside v1.

## Suggested pull requests

1. Scaffold, bindings, migration, CI and mocked Graph fixtures.
2. Access, OAuth, encrypted credentials and connection panel.
3. Private uploads, draft API, JPEG composer and IST scheduling.
4. Publisher, recovery tests, activity and private alpha verification.
5. Multipart uploads and Reels.
6. Ordered carousels, then capability-gated Stories in a separate change.
7. Usage, cleanup verification, deployment rehearsal and open-source packaging.

PRs 1–3 can use mocks. Require a successful live integration spike before accepting PR 4. Keep actual posting, infrastructure provisioning and public release separate from planning.
