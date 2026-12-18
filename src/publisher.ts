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
export function mockPublish(id: string, scenario: string, attempt: number) {
  if (scenario === "reject" && attempt === 1)
    return {
      status: "failed",
      error:
        "Mock Instagram rejected the media (code 36003). Retry to simulate recovery.",
      media: null,
    };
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
      "SELECT id FROM posts WHERE status='published' AND delete_after<=? LIMIT 10",
    )
    .bind(now())
    .all<{ id: string }>();
  for (const { id } of expired.results) {
    await env.MEDIA.delete(id);
    await db
      .prepare("UPDATE posts SET delete_after=NULL WHERE id=?")
      .bind(id)
      .run();
  }
}
export async function publish(env: Env, { id, revision }: Job) {
  const video = await env.DB.prepare(
    "UPDATE posts SET status='processing', attempts=attempts+1, poll_at=unixepoch()+5,container_id=COALESCE(container_id,?) WHERE id=? AND revision=? AND status='scheduled' AND kind='reel' AND scheduled_at<=unixepoch() RETURNING id",
  )
    .bind("mock-reel-" + id, id, revision)
    .first();
  if (video) {
    await env.JOBS.send({ id, revision }, { delaySeconds: 6 });
    return;
  }
  const post = await env.DB.prepare(
    `UPDATE posts SET status='processing',attempts=attempts+(kind='image'), poll_at=NULL,
 lease_until=?,container_id=COALESCE(container_id,?) WHERE id=? AND revision=? AND ((kind='image' AND status='scheduled' AND scheduled_at<=?) OR (kind='reel' AND status='processing' AND poll_at<=unixepoch())) RETURNING scenario,attempts`,
  )
    .bind(now() + 120, "mock-container-" + id, id, revision, now())
    .first<{ scenario: string; attempts: number }>();
  if (!post) return;
  const result = (await env.MEDIA.head(id))
    ? mockPublish(id, post.scenario, post.attempts)
    : { status: "failed", error: "Media missing", media: null };
  const at = result.media ? now() : null;
  await env.DB.prepare(
    `UPDATE posts SET status=?,error=?,ig_media_id=?,published_at=?,delete_after=?,lease_until=NULL WHERE id=? AND revision=? AND status='processing'`,
  )
    .bind(
      result.status,
      result.error,
      result.media,
      at,
      at ? at + 604800 : null,
      id,
      revision,
    )
    .run();
}
