import { cleanupSlides, parseSlides } from "./carousel";
import { discard } from "./uploads";
export type Job = { id: string; revision: number };
export type Env = {
  DB: D1Database;
  MEDIA: R2Bucket;
  JOBS: Queue<Job>;
  ASSETS: Fetcher;
  LOCAL_MOCK?: string;
};
export const now = () => Math.floor(Date.now() / 1000);
export const scenarios = ["success", "reject", "timeout"];
export function mockPublish(
  id: string,
  scenario: string,
  attempt: number,
  slides: ReturnType<typeof parseSlides> = null,
) {
  if (scenario === "reject" && attempt === 1) {
    let target = "the media (code 36003)";
    if (slides) {
      const video = slides.findIndex((slide) => slide.video);
      target = `slide ${video < 0 ? 1 : video + 1}`;
    }
    return {
      status: "failed",
      error: `Mock Instagram rejected ${target}. Retry to simulate recovery.`,
      media: null,
    };
  }
  if (scenario === "timeout")
    return {
      status: "needs_review",
      error:
        "Mock publish response lost. Check the account before posting again.",
      media: null,
    };
  return { status: "published", error: null, media: "mock-media-" + id };
}
export async function sweep(env: Env) {
  if (env.LOCAL_MOCK !== "1") return;
  const db = env.DB;
  await db
    .prepare(
      "UPDATE posts SET status='needs_review',error='Worker interrupted during publication' WHERE status='processing' AND lease_until<=?",
    )
    .bind(now())
    .run();
  await cleanupSlides(env);
  const stale = await db
    .prepare("SELECT id FROM uploads WHERE expires<=unixepoch() LIMIT 5")
    .all<{ id: string }>();
  for (const { id } of stale.results) await discard(env, id);
  const due = await db
    .prepare(
      "SELECT id,revision FROM posts WHERE (status='scheduled' AND scheduled_at<=?) OR (status='processing' AND poll_at<=unixepoch()) ORDER BY scheduled_at LIMIT 10",
    )
    .bind(now())
    .all<Job>();
  if (due.results.length)
    await env.JOBS.sendBatch(due.results.map((body) => ({ body })));
  const expired = await db
    .prepare(
      "SELECT id,slides FROM posts WHERE status='published' AND delete_after<=? LIMIT 10",
    )
    .bind(now())
    .all<{ id: string; slides: string }>();
  for (const { id, slides } of expired.results) {
    await env.MEDIA.delete(parseSlides(slides)?.map((s) => s.id) ?? [id]);
    await db
      .prepare("UPDATE posts SET delete_after=NULL WHERE id=?")
      .bind(id)
      .run();
  }
}
export async function publish(env: Env, { id, revision }: Job) {
  const processing = await env.DB.prepare(
    `UPDATE posts
     SET status='processing', attempts=attempts+1, poll_at=unixepoch()+5,
         container_id=CASE WHEN kind='carousel' THEN container_id
                           ELSE COALESCE(container_id,'mock-'||kind||'-'||id) END
     WHERE id=? AND revision=? AND status='scheduled' AND scheduled_at<=unixepoch()
       AND kind IN ('reel','story_video','carousel')
     RETURNING id`,
  )
    .bind(id, revision)
    .first();
  if (processing) {
    await env.JOBS.send({ id, revision }, { delaySeconds: 6 });
    return;
  }
  const post = await env.DB.prepare(
    `UPDATE posts
     SET status='processing', attempts=attempts+(status='scheduled'),
         poll_at=NULL, lease_until=?
     WHERE id=? AND revision=? AND (
       (status='scheduled' AND kind IN ('image','story_image') AND scheduled_at<=?)
       OR (status='processing' AND poll_at<=unixepoch())
     )
     RETURNING scenario,attempts,slides,kind`,
  )
    .bind(now() + 120, id, revision, now())
    .first<{
      scenario: string;
      attempts: number;
      slides: string;
      kind: string;
    }>();
  if (!post) return;
  const slides = parseSlides(post.slides);
  if (post.kind === "carousel" && !slides) throw Error("Invalid carousel data");
  const keys = slides?.map((s) => s.id) ?? [id];
  let missing = "";
  for (const [i, key] of keys.entries()) {
    if (!(await env.MEDIA.head(key))) {
      missing = slides ? `Slide ${i + 1} is missing` : "Media missing";
      break;
    }
  }
  const result = missing
    ? { status: "failed", error: missing, media: null }
    : mockPublish(id, post.scenario, post.attempts, slides);
  const at = result.media ? now() : null;
  await env.DB.prepare(
    `UPDATE posts SET status=?,error=?,ig_media_id=?,published_at=?,delete_after=?,container_id=COALESCE(container_id,?),lease_until=NULL WHERE id=? AND revision=? AND status='processing'`,
  )
    .bind(
      result.status,
      result.error,
      result.media,
      at,
      at ? at + 604800 : null,
      missing || (slides && result.status === "failed")
        ? null
        : "mock-container-" + id,
      id,
      revision,
    )
    .run();
}
