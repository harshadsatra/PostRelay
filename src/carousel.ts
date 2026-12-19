import type { Env } from "./publisher";

type Slide = { id: string; video: boolean };
export function parseSlides(raw: string): Slide[] | null {
  let items;
  try {
    items = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    !Array.isArray(items) ||
    items.length < 2 ||
    items.length > 10 ||
    items.some(
      (s) =>
        typeof s?.id !== "string" ||
        !/^[a-f0-9-]{36}$/.test(s.id) ||
        typeof s.video !== "boolean",
    ) ||
    new Set(items.map((s) => s.id)).size !== items.length
  )
    return null;
  return items.map(({ id, video }) => ({ id, video }));
}

// Validate ownership in the same statement as the write. The migration's
// triggers consume staged uploads only after the revision check passes.
export function saveCarousel(
  db: D1Database,
  post: {
    id: string;
    revision: string | null;
    caption: string;
    scenario: string;
    status: string;
    due: number | null;
    slides: Slide[];
    targets: { account: string; copies: string };
  },
) {
  const { id, revision, caption, scenario, status, due, slides } = post;
  const data = JSON.stringify(slides);
  const available = `NOT EXISTS (
 SELECT 1 FROM json_each(?1) AS slide
 WHERE NOT EXISTS (SELECT 1 FROM uploads u WHERE u.id=slide.value->>'id'
 AND u.story_only=0 AND u.state='ready' AND u.expires>unixepoch()
 AND (u.mime!='image/jpeg')=(slide.value->>'video'))
 AND NOT EXISTS (SELECT 1 FROM posts p,json_each(p.slides) old
 WHERE p.id=?2 AND old.value=slide.value))`;
  if (revision !== null)
    return db
      .prepare(
        `UPDATE posts SET slides=?1,caption=?3,scenario=?4,status=?5,scheduled_at=?6,revision=revision+1
 WHERE id=?2 AND revision=?7 AND kind='carousel' AND status IN ('draft','scheduled') AND ${available} RETURNING id`,
      )
      .bind(data, id, caption, scenario, status, due, revision)
      .first();
  return db
    .prepare(
      `INSERT INTO posts(slides,id,caption,scenario,status,scheduled_at,created_at,kind,account,destinations)
 SELECT ?1,?2,?3,?4,?5,?6,unixepoch(),'carousel',?7,?8 WHERE ${available} RETURNING id`,
    )
    .bind(
      data,
      id,
      caption,
      scenario,
      status,
      due,
      post.targets.account,
      post.targets.copies,
    )
    .first();
}

export async function cleanupMedia(env: Env) {
  const { results } = await env.DB.prepare(
    "SELECT id FROM retired_media WHERE id NOT IN (SELECT id FROM active_media) LIMIT 50",
  ).all<{ id: string }>();
  if (!results.length) return;
  await env.MEDIA.delete(results.map((r) => r.id));
  await env.DB.batch(
    results.map((r) =>
      env.DB.prepare("DELETE FROM retired_media WHERE id=?").bind(r.id),
    ),
  );
}
