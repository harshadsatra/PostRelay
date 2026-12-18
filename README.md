# PostRelay

Self-hosted Instagram scheduler on Cloudflare. This early build runs locally and simulates Instagram. No credentials or cloud resources are required. PostRelay is independent of Meta and Instagram.

## Try it

Use Node.js 22.23 or newer and npm.

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:8787. Drop a JPEG (up to 8 MB, 4:5 through 1.91:1), write a caption and save a draft, publish now or schedule in India time. Edit a draft or scheduled post to change its caption or time. To replace an image, create another post.

The local driver triggers a sweep every 15 seconds. Leave the process running. Closing the tab is fine. Overdue jobs resume after restart. Scheduled and published times are stored as Unix seconds. Local Wrangler state, including images, survives restarts under the ignored .wrangler directory. Published originals become eligible for deletion after seven days.

Choose a mock response before publishing.

- Success records a simulated media ID.
- Reject first attempt allows a manual retry, which succeeds.
- Lost response leaves the post in Needs review with retries disabled. This prototype has no reconciliation UI.

Use /api/activity for the last 100 state changes. No live integration exists. Keep this development server on loopback. Anyone with local access may read its data. Use test images only.

## Development

- npm run check checks Worker types.
- npm run lint checks formatting.
- npm test runs Vitest.
- npm run e2e runs Playwright with installed Chrome on port 8799 using fresh isolated Wrangler state.

The Hono Worker uses local D1, R2, Queues and static assets. The dev launcher copies Alpine from npm and enables LOCAL_MOCK for local requests. The default Worker configuration denies access. Do not deploy this mock configuration.

See [BUILD_PLAN.md](BUILD_PLAN.md) for the roadmap. The JPEG prototype sends uploads through the local Worker and uses the post ID as the object key. Before live use, implement Access, OAuth and encrypted refresh, direct uploads, real container polling and reconciliation, production migrations and deployment checks. Video, carousels and Stories remain planned.

Licensed under [AGPL-3.0-only](LICENSE).
