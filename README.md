# PostRelay

Self-hosted Instagram scheduler on Cloudflare. This early build runs locally and simulates Instagram. No credentials or cloud resources are required. PostRelay is independent of Meta and Instagram.

## Try it

Use Node.js 22.23 or newer and npm.

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:8787. Drop a JPEG (up to 8 MB, 4:5 through 1.91:1) or browser-playable MP4/MOV Reel (up to 1 GB), write a caption and save a draft, publish now or schedule in India time. Edit a draft or scheduled post to change its caption or time. To replace media, create another post.

The local driver triggers a sweep every 15 seconds. Leave the process running. Closing the tab is fine. Overdue jobs resume after restart. Scheduled and published times are stored as Unix seconds. Local Wrangler state, including images, survives restarts under the ignored .wrangler directory. Published originals become eligible for deletion after seven days.

Choose a mock response before publishing.

- Success records a simulated media ID.
- Reject first attempt allows a manual retry, which succeeds.
- Lost response leaves the post in Needs review with retries disabled. This prototype has no reconciliation UI.

Use /api/activity for the last 100 state changes. No live integration exists. Keep this development server on loopback. Anyone with local access may read its data. Use test images only.

## Mock accounts

One local owner manages three simulated Instagram profiles. The account menu switches Studio history and the default posting profile. It remembers the choice in this browser. Existing posts and activity belong to @postrelay_demo. The other profiles are @studio_daily and @weekend_notes. No real accounts or credentials are connected.

In Studio or Bulk, select additional handles under Post to. The active account is always included. Switching the active profile clears additional selections. Each account gets an independent post with the same initial time and shared media. Edit, retry, reschedule or delete each copy independently. A file stays available while any copy needs it.

Calendar shows all accounts together with a color per handle. Select a handle to filter, or All accounts to combine them again. Bulk chooses times free across all selected profiles. A slot occupied only on an unselected profile remains available.

## Bulk uploads

Open Bulk and choose a start date, weekdays and up to 12 daily times. The initial schedule uses 09:00, 13:00 and 18:00 IST every day. Past times, duplicate times and minutes already occupied by a scheduled, processing or published post are skipped. This applies to bulk assignments. Individual manual scheduling is unchanged.

Drop files to create up to 50 posts per batch. Choose Photos & Reels or Stories before dropping files, or change individual formats afterwards. Select 2–10 files to group them into a carousel. Use the arrows to reorder posts or carousel slides. Check captions, proposed times and the shared mock response before selecting Schedule all.

Keep the page open until the confirmation appears. Pause interrupts the current transfer. Submit again to reuse completed uploads. Reloading loses the unsaved queue, captions and slot settings. Selecting the same videos in the same browser can resume matching multipart uploads for up to 24 hours.

The scheduler saves the whole batch in one database transaction. If a slot passes or is taken during upload, review the refreshed times and resubmit. If confirmation is interrupted, use Confirm batch to retry the same request without adding duplicate posts. Once saved, view and move individual posts in Calendar.

## Calendar

Switch between Studio and Calendar in the header. All dates use India time, regardless of the device timezone. Use the arrows to change months and Today to return. The calendar shows scheduled and processing posts, publication history and issues. Select a day to see its full agenda below the grid.

Drag a scheduled post to another day to keep its IST time. Undo restores the previous time while it is still in the future. Click a scheduled entry or select Reschedule in the day agenda to change the time or move to any month. On small screens, tap the date and use its agenda. Drag a draft onto a date or select it from the draft tray and confirm its first publish time.

All formats share the same scheduling controls. Finish an open Studio edit before moving that post. Processing, published and failed posts are read-only in Calendar. Retry confirmed failures in Studio. Keep the local server running for simulated publishing.

## Stories

Choose Story and add one JPEG (up to 8 MB) or browser-playable MP4/MOV (up to 1 GB). The 9:16 preview fits the whole file. The account header is a preview overlay only. For a full frame use a vertical 9:16 source. Stories skip the feed caption. Video uploads support pause and resume.

Save a draft, publish a mock Story now or schedule it in India time. Wait for the Story to appear in Posts before closing the tab. Keep the local server running. Edit a draft or scheduled Story to change timing. The mock displays a 24-hour visibility window after publication. Expired Stories remain in local history and follow the existing seven-day media cleanup policy.

These are local upload limits and simulated behaviors. Verify live account eligibility and media requirements before connecting Meta.

## Carousels

Choose Carousel or select multiple files together. Mix 2–10 JPEG photos and MP4/MOV videos using the same per-file limits as individual posts. Add media, remove the selected slide, drag thumbnails or use Earlier and Later to set the cover and playback order. Swipe the preview or use the arrow keys when it has focus. The preview fits each original inside a square and does not simulate Instagram cropping.

Use one caption and one publish time. Save a draft, schedule in IST or publish immediately. Wait for the post to appear before closing the tab. Edit a draft or scheduled carousel to change its media, order or timing. Unsaved edits and slide order are lost on reload. Video parts can resume when you reselect the files. Unattached uploads expire after 24 hours.

The mock processes the carousel as a group. Reject first attempt simulates a failure on the first video, or slide 1 for a photo-only post. The parent stays unpublished until retry succeeds. Lost response puts the entire carousel in Needs review.

## Reels

Selecting a video shows a local preview, dimensions, duration and file size. Saving, scheduling or publishing starts an 8 MiB multipart transfer. Keep the page open until a post appears. Pause or interrupt an upload and submit again to resume. After a reload, select the same file in the same browser and re-enter the caption and schedule. The app checks completed chunks against SHA-256 digests before skipping them. Discard removes a pending transfer. Unattached uploads expire after 24 hours.

Use H.264 MP4 for the most reliable preview. Browser codec support varies. The server checks the container and video track headers. It does not transcode files or certify Instagram eligibility. Due Reels pass through simulated processing for several seconds. The 1 GB cap is a local design choice.

## Development

- npm run check checks Worker types.
- npm run lint checks formatting.
- npm test runs Vitest.
- npm run e2e runs Playwright with installed Chrome and FFmpeg with libx264 on port 8799 using fresh isolated Wrangler state.

The Hono Worker uses local D1, R2, Queues and static assets. The dev launcher copies Alpine from npm and enables LOCAL_MOCK for local requests. The default Worker configuration denies access. Do not deploy this mock configuration.

See [BUILD_PLAN.md](BUILD_PLAN.md) for the roadmap. The JPEG prototype sends uploads through the local Worker and uses the post ID as the object key. Before live use, implement Access, OAuth and encrypted refresh, direct uploads, real container polling and reconciliation, production migrations and deployment checks. Reels use Worker-proxied multipart uploads against local R2. Live carousel child-container processing and Story capability checks remain planned.

Licensed under [AGPL-3.0-only](LICENSE).
