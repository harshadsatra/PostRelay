import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Env } from "./publisher";

const chunk = 8 * 1024 * 1024;
type Upload = { id: string; handle: string; bytes: number; state: string };
const uploads = new Hono<{ Bindings: Env; Variables: { upload: Upload } }>();
uploads.use("*", bodyLimit({ maxSize: chunk }));
uploads.post("/", async (c) => {
  const { bytes, mime } = await c.req
    .json<{ bytes: number; mime: string }>()
    .catch(() => ({ bytes: 0, mime: "" }));
  if (
    !Number.isSafeInteger(bytes) ||
    bytes < 16 ||
    bytes > 1_000_000_000 ||
    !["video/mp4", "video/quicktime"].includes(mime)
  )
    return c.text("Choose an MP4 or MOV up to 1 GB", 400);
  const id = crypto.randomUUID();
  const session = await c.env.MEDIA.createMultipartUpload(id, {
    httpMetadata: { contentType: mime },
  });
  try {
    await c.env.DB.prepare(
      "INSERT INTO uploads(id,handle,bytes,mime,expires) VALUES(?,?,?,?,unixepoch()+86400)",
    )
      .bind(id, session.uploadId, bytes, mime)
      .run();
  } catch (e) {
    await session.abort();
    throw e;
  }
  return c.json({ id, chunk, parts: [] });
});
uploads.use("/:id/*", async (c, next) => {
  const upload = await c.env.DB.prepare(
    "SELECT * FROM uploads WHERE id=? AND expires>unixepoch() AND state!='discard'",
  )
    .bind(c.req.param("id"))
    .first<Upload>();
  if (!upload) return c.text("Upload expired. Select your file again.", 404);
  c.set("upload", upload);
  await next();
});
uploads.get("/:id/status", async (c) => {
  const { id, state } = c.get("upload");
  const parts = await c.env.DB.prepare(
    "SELECT partNumber,digest FROM parts WHERE id=?",
  )
    .bind(id)
    .all();
  return c.json({ id, chunk, state, parts: parts.results });
});
uploads.put("/:id/:part", async (c) => {
  const { id, state, handle, bytes } = c.get("upload");
  const n = Number(c.req.param("part"));
  const size = Math.min(chunk, bytes - (n - 1) * chunk);
  if (
    state !== "open" ||
    !Number.isInteger(n) ||
    n < 1 ||
    size <= 0 ||
    Number(c.req.header("content-length")) !== size
  )
    return c.text("Invalid part size or number", 400);
  const data = await c.req.arrayBuffer();
  if (data.byteLength !== size) return c.text("Incomplete upload part", 400);
  if (n === 1 && new TextDecoder().decode(data.slice(4, 8)) !== "ftyp")
    return c.text("Invalid MP4 or MOV header", 400);
  const digest = btoa(
    String.fromCharCode(
      ...new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
    ),
  );
  const { etag } = await c.env.MEDIA.resumeMultipartUpload(
    id,
    handle,
  ).uploadPart(n, data);
  await c.env.DB.prepare("INSERT OR REPLACE INTO parts VALUES(?,?,?,?)")
    .bind(id, n, etag, digest)
    .run();
  return c.json({ digest });
});

// Walk only box headers, skipping media payloads even when moov is at the end.
async function hasVideo(bucket: R2Bucket, id: string, size: number) {
  let budget = 40;
  async function scan(
    start: number,
    end: number,
    path: string[],
  ): Promise<boolean> {
    while (start + 8 <= end && budget-- > 0) {
      const obj = await bucket.get(id, {
        range: { offset: start, length: Math.min(20, end - start) },
      });
      if (!obj) return false;
      const bytes = await obj.arrayBuffer();
      const view = new DataView(bytes);
      const tag = (at: number) =>
        new TextDecoder().decode(bytes.slice(at, at + 4));
      const len = view.getUint32(0);
      if (len === 1 && bytes.byteLength < 16) return false;
      const next =
        len === 0
          ? end
          : start + (len === 1 ? Number(view.getBigUint64(8)) : len);
      const body = start + (len === 1 ? 16 : 8);
      if (next < body || next > end) return false;
      if (tag(4) === path[0]) {
        if (path.length === 1) {
          if (len !== 1 && next >= start + 20 && tag(16) === "vide")
            return true;
        } else if (await scan(body, next, path.slice(1))) return true;
      }
      start = next;
    }
    return false;
  }
  return scan(0, size, ["moov", "trak", "mdia", "hdlr"]);
}
uploads.post("/:id/complete", async (c) => {
  const { id, handle, bytes, state } = c.get("upload");
  if (state === "ready") return c.json({ id });
  const { results } = await c.env.DB.prepare(
    "SELECT partNumber,etag FROM parts WHERE id=? ORDER BY partNumber",
  )
    .bind(id)
    .all<R2UploadedPart>();
  if (results.length !== Math.ceil(bytes / chunk))
    return c.text("Missing video parts", 409);
  const obj =
    (await c.env.MEDIA.head(id)) ??
    (await c.env.MEDIA.resumeMultipartUpload(id, handle).complete(results));
  if (obj.size !== bytes || !(await hasVideo(c.env.MEDIA, id, bytes))) {
    await discard(c.env, id);
    return c.text("No supported video track found", 422);
  }
  const row = await c.env.DB.prepare(
    "UPDATE uploads SET state='ready' WHERE id=? AND state='open' RETURNING id",
  )
    .bind(id)
    .first();
  return row ? c.json(row) : c.text("Upload no longer active", 409);
});
export async function discard(env: Env, id: string) {
  const row = await env.DB.prepare(
    "UPDATE uploads SET state='discard' WHERE id=? RETURNING handle",
  )
    .bind(id)
    .first<{ handle: string }>();
  if (!row) return;
  if (await env.MEDIA.head(id)) await env.MEDIA.delete(id);
  else await env.MEDIA.resumeMultipartUpload(id, row.handle).abort();
  await env.DB.prepare("DELETE FROM uploads WHERE id=?").bind(id).run();
}
uploads.delete("/:id", async (c) => {
  await discard(c.env, c.req.param("id"));
  return c.json({ ok: true });
});
export default uploads;
