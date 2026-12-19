import { accounts, destinations } from "./accounts";
import bulk from "./bulk";
import { parseSlides, saveCarousel, cleanupMedia } from "./carousel";
import uploads from "./uploads";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { imageSize } from "image-size";
import {
  now,
  publish,
  scenarios,
  sweep,
  type Env,
  type Job,
} from "./publisher";
const app = new Hono<{ Bindings: Env }>();
app.use("*", async (c, next) => {
  const url = new URL(c.req.url);
  if (
    c.env.LOCAL_MOCK !== "1" ||
    !["localhost", "127.0.0.1"].includes(url.hostname)
  )
    return c.text("Local development only", 403);
  if (
    c.req.method !== "GET" &&
    c.req.method !== "HEAD" &&
    c.req.header("Origin") !== url.origin
  )
    return c.text("Invalid origin", 403);
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
});
app.get("/api/me", (c) =>
  c.json({ username: accounts[0].username, mode: "mock", accounts }),
);
app.get("/api/posts", async (c) =>
  c.json(
    (
      await c.env.DB.prepare(
        "SELECT * FROM posts ORDER BY created_at DESC,rowid DESC",
      ).all<{ slides: string }>()
    ).results.map((row) => ({ ...row, slides: JSON.parse(row.slides) })),
  ),
);
app.get("/api/activity", async (c) =>
  c.json(
    (
      await c.env.DB.prepare(
        "SELECT * FROM activity_log ORDER BY id DESC LIMIT 100",
      ).all()
    ).results,
  ),
);

async function jpeg(file: Blob, story = false) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const { width, height, type } = imageSize(bytes);
    if (type !== "jpg" || bytes.at(-2) !== 255 || bytes.at(-1) !== 217)
      throw Error();
    if (!story && (width / height < 0.8 || width / height > 1.91))
      return "Use an aspect ratio between 4:5 and 1.91:1";
  } catch {
    return "Invalid JPEG image";
  }

  return bytes;
}
app.post("/api/photos", bodyLimit({ maxSize: 8388608 }), async (c) => {
  const story = c.req.query("format") === "story";
  const bytes = await jpeg(await c.req.blob(), story);
  if (typeof bytes === "string") return c.text(bytes, 400);
  const id = crypto.randomUUID();
  await c.env.MEDIA.put(id, bytes);
  try {
    await c.env.DB.prepare(
      "INSERT INTO uploads(id,handle,bytes,mime,expires,state,story_only) VALUES(?,'',?,'image/jpeg',unixepoch()+86400,'ready',?)",
    )
      .bind(id, bytes.length, Number(story))
      .run();
  } catch (e) {
    await c.env.MEDIA.delete(id);
    throw e;
  }
  return c.json({ id });
});
app.route("/api/bulk", bulk);
app.route("/api/uploads", uploads);
app.get("/api/media/:id", async (c) => {
  const id = c.req.param("id");
  const head = await c.env.MEDIA.head(id);
  if (!head) return c.notFound();
  const headers = new Headers({
    "Content-Type": head.httpMetadata?.contentType ?? "image/jpeg",
    "Accept-Ranges": "bytes",
  });
  const range = c.req.header("range");
  let start = 0,
    end = head.size - 1;
  if (range) {
    const pair = /^bytes=(\d*)-(\d*)$/.exec(range);
    start = pair?.[1]
      ? Number(pair[1])
      : Math.max(0, head.size - Number(pair?.[2]));
    if (pair?.[1] && pair[2]) end = Math.min(end, Number(pair[2]));
    if (!pair || start > end)
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": "bytes */" + head.size },
      });
    headers.set("Content-Range", `bytes ${start}-${end}/${head.size}`);
  }
  const length = end - start + 1;
  headers.set("Content-Length", String(length));
  const file = await c.env.MEDIA.get(id, { range: { offset: start, length } });
  return file
    ? new Response(file.body, { status: range ? 206 : 200, headers })
    : c.notFound();
});
app.use("/api/posts/*", bodyLimit({ maxSize: 9 * 1024 * 1024 }));
app.on(["POST", "PATCH"], ["/api/posts", "/api/posts/:id"], async (c) => {
  const form = await c.req.formData();
  const caption = String(form.get("caption") ?? "").trim();
  const scenario = String(form.get("scenario"));
  const action = String(form.get("action"));
  const due =
    action === "schedule"
      ? Number(form.get("due"))
      : action === "now"
        ? now()
        : null;
  if (
    !scenarios.includes(scenario) ||
    !["draft", "schedule", "now"].includes(action) ||
    caption.length > 2200
  )
    return c.text("Invalid post details", 400);
  if (
    action === "schedule" &&
    (!due || !Number.isSafeInteger(due) || due <= now() || due > 253402300799)
  )
    return c.text("Choose a future time in IST", 400);
  const status = due ? "scheduled" : "draft";
  const existing = c.req.param("id");
  if ((c.req.method === "PATCH") !== !!existing)
    return c.text("Invalid post route", 405);
  const targets = destinations(
    form.has("account") ? form.getAll("account") : undefined,
  );
  if (!targets || (existing && form.has("account")))
    return c.text(
      "Choose valid accounts when creating a post. Existing posts stay on their account.",
      400,
    );
  const upload = String(form.get("upload") ?? "");
  const story = form.get("format") === "story";
  if (form.has("format") && !story) return c.text("Unknown post format", 400);
  if (story) {
    const mediaCount =
      form.getAll("image").length + form.getAll("upload").length;
    if (caption || form.has("slides") || mediaCount !== (existing ? 0 : 1))
      return c.text(
        "A Story uses one image or video and no feed caption.",
        400,
      );
  }
  const id = existing || upload || crypto.randomUUID();
  const db = c.env.DB;
  if (form.has("slides")) {
    const slides = parseSlides(String(form.get("slides")));
    if (!slides || upload || form.has("image"))
      return c.text("Choose 2 to 10 distinct slides", 400);
    const row = await saveCarousel(db, {
      id,
      revision: existing ? String(form.get("revision")) : null,
      caption,
      scenario,
      status,
      due,
      slides,
      targets,
    });
    if (!row)
      return c.text(
        "Post changed or a slide expired. Reload and select the media again.",
        409,
      );
    if (existing) c.executionCtx.waitUntil(cleanupMedia(c.env));
  } else if (existing) {
    const row = await db
      .prepare(
        "UPDATE posts SET caption=?,scenario=?,status=?,scheduled_at=?,revision=revision+1 WHERE id=? AND revision=? AND (kind IN ('story_image','story_video'))=? AND status IN ('draft','scheduled') RETURNING id",
      )
      .bind(
        caption,
        scenario,
        status,
        due,
        id,
        String(form.get("revision")),
        Number(story),
      )
      .first();
    if (!row) return c.text("Post changed. Refresh and try again.", 409);
  } else if (upload) {
    const row = await db
      .prepare(
        "INSERT INTO posts(id,kind,caption,scenario,status,scheduled_at,created_at,account,destinations) SELECT id,?,?,?,?,?,?,?,? FROM uploads WHERE mime!='image/jpeg' AND id=? AND state='ready' AND expires>unixepoch() RETURNING id",
      )
      .bind(
        story ? "story_video" : "reel",
        caption,
        scenario,
        status,
        due,
        now(),
        targets.account,
        targets.copies,
        upload,
      )
      .first();
    if (!row)
      return c.text("Upload expired or already saved. Check your posts.", 409);
  } else {
    const file = form.get("image");
    if (!(file instanceof File) || file.size > 8 * 1024 * 1024)
      return c.text("Select a JPEG up to 8 MB", 400);
    const bytes = await jpeg(file, story);
    if (typeof bytes === "string") return c.text(bytes, 400);
    await c.env.MEDIA.put(id, bytes);
    try {
      await db
        .prepare(
          "INSERT INTO posts(id,kind,caption,scenario,status,scheduled_at,created_at,account,destinations) VALUES(?,?,?,?,?,?,?,?,?)",
        )
        .bind(
          id,
          story ? "story_image" : "image",
          caption,
          scenario,
          status,
          due,
          now(),
          targets.account,
          targets.copies,
        )
        .run();
    } catch (e) {
      await c.env.MEDIA.delete(id);
      throw e;
    }
  }
  if (action === "now") c.executionCtx.waitUntil(sweep(c.env));
  return c.json({ id });
});
// Move a post without rewriting its media, caption or mock scenario.
// Bumping the revision invalidates any job already queued for the old time.
app.patch("/api/posts/:id/schedule", async (c) => {
  const body = await c.req
    .json<{ due: number; revision: number }>()
    .catch(() => null);
  if (
    !body ||
    !Number.isSafeInteger(body.revision) ||
    !Number.isSafeInteger(body.due) ||
    body.due <= now() ||
    body.due > 253402300799
  )
    return c.text("Choose a future date and time in IST.", 400);
  const post = await c.env.DB.prepare(
    `UPDATE posts SET scheduled_at=?, status='scheduled', revision=revision+1
 WHERE id=? AND revision=? AND status IN ('draft','scheduled')
 RETURNING id,revision,scheduled_at,status`,
  )
    .bind(body.due, c.req.param("id"), body.revision)
    .first();
  if (!post)
    return c.text(
      "This post changed or has started publishing. Check the updated calendar.",
      409,
    );
  return c.json(post);
});
app.post("/api/posts/:id/retry", async (c) => {
  const job = await c.env.DB.prepare(
    "UPDATE posts SET status='scheduled',scheduled_at=?,error=NULL,revision=revision+1 WHERE id=? AND status='failed' RETURNING id,revision",
  )
    .bind(now(), c.req.param("id"))
    .first<Job>();
  if (!job) return c.text("Cannot retry this post", 409);
  c.executionCtx.waitUntil(c.env.JOBS.send(job));
  return c.json(job);
});
app.delete("/api/posts/:id", async (c) => {
  const row = await c.env.DB.prepare(
    "DELETE FROM posts WHERE id=? AND revision=? AND status IN ('draft','scheduled','failed') RETURNING id",
  )
    .bind(c.req.param("id"), c.req.query("revision") ?? "")
    .first<Job>();
  if (!row) return c.text("Post changed", 409);
  await cleanupMedia(c.env);
  return c.json(row);
});
app.get("*", (c) => c.env.ASSETS.fetch(c.req.raw));
export default {
  fetch: app.fetch,
  async scheduled(_event, env) {
    await sweep(env);
  },
  async queue(batch, env) {
    if (env.LOCAL_MOCK !== "1") throw Error("Mock disabled");
    for (const msg of batch.messages) await publish(env, msg.body);
  },
} satisfies ExportedHandler<Env, Job>;
