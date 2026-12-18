# PostRelay – Build Plan

A hand-off plan for Claude Code to build PostRelay, a self-hosted, open-source (AGPL-3.0) Instagram scheduler on Cloudflare. Single-user tool to publish and schedule Instagram posts (feed image, carousel, Reel, Story), modeled on upload-post.com but personal and single-account, running entirely on Cloudflare.

## 1. Goals and non-goals

**Goals**

- Upload media, write a caption, publish now or schedule for later.
- Track status of every post and show real Instagram API errors.
- Keep the Instagram token healthy (auto-refresh, visible expiry).
- Run 100% on Cloudflare, within the free tier for one account.

**Non-goals**

- Multi-user or multi-tenant support, billing, public signup.
- Unofficial Instagram libraries that use password login (ban risk).
- Music/audio selection, collab invites, stickers (not supported by the API).

## 2. Prerequisites (manual, done by the owner)

1. Instagram account switched to **Professional** (Creator or Business).
2. Meta developer app with **Instagram API with Instagram Login** and permission `instagram_business_content_publish` (also `instagram_business_basic`). Owner is admin/tester; app stays in development mode, so no app review is needed.
3. A Cloudflare account with a domain on it. Planned hostnames: `post.<domain>` (dashboard/API) and `media.<domain>` (public R2 bucket).
4. Cloudflare Zero Trust enabled (free plan).

### Owner checklist (do before coding)

**Meta and Instagram**

- [ ] Switch the Instagram account to Professional (Creator or Business) and complete Meta developer account verification (phone or ID if asked).
- [ ] Create the Meta app with the “Instagram API with Instagram Login” product; add the Instagram account as a tester and accept the invite in the Instagram app.
- [ ] Set the HTTPS redirect URI to the Worker domain exactly; prepare privacy policy and data deletion URLs on the studio site if Meta asks for them.
- [ ] Check Meta’s current docs for Reels length and aspect ratio, video size, carousel item count, Story support and the daily post cap; update section 7 and the composer checks.
- [ ] Get a token on a throwaway Professional test account and publish one test post by hand before building anything else.

**Cloudflare**

- [ ] Put the domain on Cloudflare DNS (needed for the R2 custom domain and Access).
- [ ] Check current free-tier terms for R2 (payment method may be required), Queues and Worker CPU limits; move to the Workers paid plan if a limit blocks the build.
- [ ] Create the Access app and note the team domain and AUD tag for the JWT check.
- [ ] Disable `workers.dev` and preview URLs before real tokens go on the Worker.

**Open source**

- [ ] Check that the GitHub repo name, npm package, a domain and a trademark search are clear for “PostRelay”.
- [ ] Confirm all dependency licenses are compatible with AGPL-3.0.
- [ ] Scan git history for tokens and IDs before the repo goes public.
- [ ] Keep Instagram logos and imagery out of the README and UI; keep the “not affiliated with Meta or Instagram” line.

**Security**

- [ ] Decide whether to encrypt the Instagram token in D1 with a Worker secret key (recommended).
- [ ] Use random R2 object keys and delete media after publishing.

## 3. Architecture

| Need | Cloudflare piece |
| --- | --- |
| API and OAuth callback | Workers with Hono (TypeScript) |
| Public media URLs for Instagram to fetch | R2 bucket with custom domain `media.<domain>` |
| Posts, post media, token, activity log | D1 |
| Scheduled publishing | Cron Trigger, every minute |
| Video processing polls and retries | Queues with delayed messages |
| Token refresh | Cron Trigger, daily check |
| Dashboard UI | Workers Static Assets (same Worker) |
| Login | Cloudflare Access plus JWT verification in the Worker |
| Secrets | Worker secrets (`wrangler secret put`) |

**Publish flow**

1. Browser asks Worker for an upload target, then uploads directly to R2 (multipart for large video), avoiding the Worker body-size limit.
2. Worker stores a `posts` row (caption, type, `scheduled_at`, status) and `post_media` rows (R2 keys, order).
3. Cron finds due posts (`status='scheduled' AND scheduled_at <= now`) and marks them `processing`.
4. For each media item, call `POST /{ig-user-id}/media` with the public R2 URL. Carousels create child containers, then a parent container.
5. For video, enqueue a delayed status check. When `status_code = FINISHED`, publish.
6. Call `POST /{ig-user-id}/media_publish` with `creation_id`. Store the returned media id, fetch the permalink, mark `published`.
7. On failure, store the raw API error, mark `failed`, allow retry.

## 4. Project layout

```
postrelay/
  wrangler.toml
  package.json
  migrations/0001_init.sql
  src/
    index.ts            # Hono app, route wiring, scheduled() and queue() handlers
    auth/access.ts      # Cloudflare Access JWT verification middleware
    routes/
      posts.ts          # CRUD, publish-now, retry
      uploads.ts        # R2 upload endpoints
      instagram.ts      # connect, callback, token status, refresh
      usage.ts          # daily publish usage
    lib/
      instagram.ts      # Graph API client (containers, publish, status, refresh)
      publisher.ts      # state machine for a post
      tokens.ts         # token storage, expiry, refresh
      db.ts             # D1 helpers
    jobs/
      scheduler.ts      # cron: due posts
      tokenRefresh.ts   # cron: refresh when < 10 days left
      statusPoll.ts     # queue consumer: video processing
  web/                  # dashboard (see section 8)
```

## 5. Data model (D1)

```sql
CREATE TABLE ig_account (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  ig_user_id TEXT NOT NULL,
  username TEXT,
  access_token TEXT NOT NULL,      -- long-lived token; consider encrypting with a Worker secret key
  token_expires_at INTEGER NOT NULL,
  last_refreshed_at INTEGER,
  status TEXT NOT NULL DEFAULT 'ok' -- ok | expiring | broken
);

CREATE TABLE posts (
  id TEXT PRIMARY KEY,              -- uuid
  type TEXT NOT NULL,               -- IMAGE | CAROUSEL | REELS | STORIES
  caption TEXT,
  status TEXT NOT NULL,             -- draft | scheduled | processing | published | failed
  scheduled_at INTEGER,             -- unix seconds, UTC
  container_id TEXT,
  ig_media_id TEXT,
  permalink TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  published_at INTEGER
);

CREATE TABLE post_media (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  kind TEXT NOT NULL,               -- image | video
  mime TEXT, width INTEGER, height INTEGER, bytes INTEGER,
  child_container_id TEXT
);

CREATE TABLE activity_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  level TEXT NOT NULL,              -- info | warn | error
  post_id TEXT,
  message TEXT NOT NULL
);

CREATE INDEX idx_posts_due ON posts(status, scheduled_at);
```

Store all times as UTC unix seconds; the UI converts to and from IST.

## 6. API surface (all behind Access)

- `GET /api/me` – connection and token health (username, expiry, status).
- `GET /api/instagram/connect` – redirect to Instagram OAuth.
- `GET /api/instagram/callback` – exchange code for short-lived token, then long-lived token, store in D1.
- `POST /api/instagram/refresh` – manual token refresh.
- `POST /api/uploads` – returns an R2 upload target (or multipart init) with a random object key.
- `POST /api/posts` – create (draft or scheduled); body includes type, caption, media keys in order, `scheduled_at`.
- `GET /api/posts?status=&cursor=` – list.
- `GET /api/posts/:id`, `PATCH /api/posts/:id` (only while draft or scheduled), `DELETE /api/posts/:id`.
- `POST /api/posts/:id/publish-now` and `POST /api/posts/:id/retry`.
- `GET /api/usage` – posts published in the last 24 hours versus the API cap.
- `GET /api/activity` – recent log entries.

## 7. Instagram integration details

Verify exact endpoints and the current API version against Meta’s official docs before coding; they change.

- **OAuth:** authorize at `https://www.instagram.com/oauth/authorize` with `client_id`, `redirect_uri` (Worker domain), `response_type=code`, scopes. Exchange the code at `https://api.instagram.com/oauth/access_token`, then swap for a long-lived token via `GET https://graph.instagram.com/access_token?grant_type=ig_exchange_token`.
- **Refresh:** `GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token` – works on tokens older than 24 hours, before they expire. Refresh when fewer than 10 days remain.
- **Create container:** `POST https://graph.instagram.com/<version>/<ig-user-id>/media` with `image_url` or `video_url`, `caption`, `media_type` (`REELS`, `STORIES`, `CAROUSEL`), `is_carousel_item=true` for children, `children=<ids>` for the parent.
- **Status:** `GET /<container-id>?fields=status_code` until `FINISHED` (handle `ERROR`, `EXPIRED`).
- **Publish:** `POST /<ig-user-id>/media_publish` with `creation_id`.
- **Permalink:** `GET /<media-id>?fields=permalink`.
- **Limits:** about 100 API-published posts per 24 hours. Images must be JPEG. Instagram fetches media itself, so URLs must be public and stable until publish completes.

## 8. Dashboard (v1)

Static assets served by the Worker. Plain HTML with Alpine.js (Vite plus React is an acceptable alternative if a calendar is added later).

- **Composer:** drag-and-drop upload, multi-file carousel with reorder, caption with character count, type picker (Image, Carousel, Reel, Story), Post now or Schedule (date and time in IST).
- **Preview:** phone-style preview plus pre-upload checks for aspect ratio, size and format.
- **Posts list:** thumbnail, caption snippet, type, scheduled time, status badge. Actions: edit/reschedule, delete, retry, open on Instagram.
- **Errors:** show the raw Instagram error message on failed posts.
- **Connection panel:** connect button, username, token expiry, refresh button, warning banner when under 10 days or broken.
- **Usage:** published in the last 24 hours versus the cap.

## 9. Authentication

1. Cloudflare Access self-hosted app on `post.<domain>`; one Allow policy with the owner’s email only; login via One-time PIN or Google; session 7 to 30 days.
2. **Disable `workers.dev` and preview URLs** for the Worker so Access can’t be bypassed.
3. Hono middleware verifies the `Cf-Access-Jwt-Assertion` header on every request: signature against the team’s JWKS (`https://<team>.cloudflareaccess.com/cdn-cgi/access/certs`), plus `aud` and `iss`. Reject otherwise. Cache the JWKS.
4. Cron and queue handlers run inside the Worker and need no Access.
5. If a Meta webhook is added later, give only `/webhooks/*` a Bypass policy and verify Meta’s signature in code.

## 10. Config and secrets

`wrangler.toml` bindings: D1 (`DB`), R2 (`MEDIA`), Queue (`STATUS_QUEUE` producer and consumer), cron triggers (`* * * * *` and `0 3 * * *`), static assets directory.

Vars: `PUBLIC_MEDIA_BASE` (e.g. `https://media.<domain>`), `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `IG_API_VERSION`.

Secrets: `IG_APP_ID`, `IG_APP_SECRET`, `TOKEN_ENC_KEY` (optional token encryption), and R2 S3 credentials if using presigned URLs.

## 11. Reliability rules

- Idempotency: persist `container_id` before calling `media_publish`; never create a second container for a post that already has one.
- Claim posts atomically (`UPDATE ... SET status='processing' WHERE status='scheduled' AND id=?`) so overlapping cron runs can’t double-post.
- Retry transient errors with backoff, capped at 3 attempts; permanent errors go straight to `failed`.
- Keep each cron run small (cap posts per tick) to stay within Worker limits.
- Use random R2 keys; add an R2 lifecycle rule to delete media older than 7 days after publish.
- Log every state change to `activity_log`.

## 12. Milestones

1. **Scaffold:** Hono Worker, `wrangler.toml`, D1 migration, R2 and Queue bindings, local dev with `wrangler dev`.
2. **Auth:** Access JWT middleware and a protected `/api/me`.
3. **Instagram connect:** OAuth flow, long-lived token storage, token status, refresh endpoint and cron.
4. **Uploads:** R2 upload endpoints, custom domain for public URLs, media validation.
5. **Publisher:** single image publish now, then carousel, Reel and Story, including video status polling through the queue.
6. **Scheduler:** minute cron with atomic claiming and retries.
7. **Dashboard:** composer, posts list, connection panel, error display.
8. **Hardening:** disable `workers.dev`, activity log view, lifecycle rule, usage counter, basic tests for the publisher state machine.
9. **Deploy:** secrets, custom domains, Access app, end-to-end test with a real post.

## 13. Definition of done

- A scheduled image, carousel and Reel each publish at the right time with no manual action.
- A failed post shows the real Instagram error and can be retried.
- Token refreshes automatically and the UI warns before expiry.
- Direct requests to the Worker without a valid Access JWT are rejected.
- Nothing outside Cloudflare is required to run it.

## 14. v2 ideas (not now)

Calendar view with drag-to-reschedule, caption and hashtag templates, bulk upload with auto time slots, insights per post, Facebook Page and Threads cross-posting.

## 15. Open source and licensing

- **Name:** PostRelay. Repo name `postrelay`, tagline “Self-hosted Instagram scheduler on Cloudflare.” The name carries no “Insta” or “Instagram”; the README states the project is not affiliated with Meta or Instagram.
- **License:** AGPL-3.0, with a `LICENSE` file at the repo root. Accept contributions under a DCO sign-off so dual-licensing stays possible later.
- **Self-host only:** each user deploys their own copy with their own Meta app in development mode, so no Meta app review is needed. The README says “bring your own Meta app”, because a shared hosted service would need app review.
- **Visibility:** low-key release. A public repo plus a page on the studio website; no launch campaign for now.
- **Repo files:** `README.md` (what it is, limits, setup), `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, issue and PR templates, `.dev.vars.example`, `wrangler.toml.example`, `docs/meta-app-setup.md` (step-by-step Meta app guide).
- **No secrets or personal config in git:** real database IDs, domains and tokens stay in untracked files and Worker secrets. CI runs a secret scan (gitleaks).
- **Setup experience:** a “Deploy to Cloudflare” button and a `scripts/setup.ts` that creates D1, R2 and the Queue and runs migrations.
- **CI:** GitHub Actions for lint, typecheck and tests.
- **README disclaimer:** documents Meta’s limits (Professional account required, about 100 API-published posts per 24 hours) and that users must follow Meta’s platform terms.

### Added milestone

10. **Open-source prep:** license, README, example configs, setup script, CI, and a secret scan before the repo goes public.
