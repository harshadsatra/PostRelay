import { destinations } from "./accounts";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { parseSlides } from "./carousel";
import { scenarios, type Env } from "./publisher";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const kinds = ["image", "reel", "story_image", "story_video", "carousel"];

type Row = {
  kind: string;
  caption: string;
  due: number;
  media: { id: string; video: boolean }[];
};
export function validRows(rows: Row[]) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 50) return false;
  const used = new Set<string>();
  let last = 0;
  for (const row of rows) {
    if (
      !row ||
      !kinds.includes(row.kind) ||
      typeof row.caption !== "string" ||
      row.caption.length > 2200 ||
      (row.kind.startsWith("story_") && row.caption) ||
      !Number.isSafeInteger(row.due) ||
      row.due <= last ||
      row.due % 60 !== 0 ||
      row.due > 253402279199
    )
      return false;
    last = row.due;
    if (!Array.isArray(row.media)) return false;
    if (row.kind === "carousel") {
      if (!parseSlides(JSON.stringify(row.media))) return false;
    } else if (
      row.media.length !== 1 ||
      row.media[0]?.video !== ["reel", "story_video"].includes(row.kind)
    )
      return false;
    for (const item of row.media) {
      if (
        typeof item?.id !== "string" ||
        !uuid.test(item.id) ||
        used.has(item.id)
      )
        return false;
      used.add(item.id);
    }
  }
  return true;
}

const bulk = new Hono<{ Bindings: Env }>();
bulk.post("/", bodyLimit({ maxSize: 600000 }), async (c) => {
  const body = await c.req
    .json<{ id: string; scenario: string; rows: Row[]; accounts?: string[] }>()
    .catch(() => null);
  if (
    !body ||
    typeof body.id !== "string" ||
    !uuid.test(body.id) ||
    !scenarios.includes(body.scenario) ||
    !validRows(body.rows)
  )
    return c.text(
      "Check post types, media and ordered times for up to 50 posts.",
      400,
    );
  const { id, scenario, rows, accounts } = body;
  const targets = destinations(accounts);
  if (!targets) return c.text("Choose valid accounts.", 400);
  const digest = btoa(
    String.fromCharCode(
      ...new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(
            JSON.stringify({ scenario, rows, accounts }),
          ),
        ),
      ),
    ),
  );
  const db = c.env.DB;
  const receipt = () =>
    db
      .prepare("SELECT digest FROM bulk_receipts WHERE id=?")
      .bind(id)
      .first<string>("digest");
  const posts = rows.map((row) => ({
    id: row.kind === "carousel" ? crypto.randomUUID() : row.media[0].id,
    kind: row.kind,
    caption: row.caption,
    due: row.due,
    slides:
      row.kind === "carousel"
        ? row.media.map(({ id, video }) => ({ id, video }))
        : [],
  }));
  try {
    await db.batch([
      db
        .prepare("INSERT INTO bulk_receipts(id,digest) VALUES(?,?)")
        .bind(id, digest),
      db
        .prepare(
          `INSERT INTO posts(id,kind,caption,status,scenario,created_at,scheduled_at,slides,batch_id,account,destinations)
 SELECT value->>'id',value->>'kind',value->>'caption','scheduled',?,unixepoch(),
 value->>'due',value->'slides',?,?,? FROM json_each(?)`,
        )
        .bind(
          scenario,
          id,
          targets.account,
          targets.copies,
          JSON.stringify(posts),
        ),
    ]);
  } catch (error) {
    const saved = await receipt();
    if (saved === digest)
      return c.json({ id, count: rows.length * targets.count });
    if (saved) return c.text("Batch already saved. Check the calendar.", 409);
    if (String(error).includes("bulk_slot_taken"))
      return c.text(
        "A slot was taken or passed. Review the refreshed schedule and submit again.",
        409,
      );
    if (String(error).includes("bulk_media_invalid"))
      return c.text(
        "Media expired or was used elsewhere. Check uploads and try again.",
        422,
      );
    throw error;
  }
  return c.json({ id, count: rows.length * targets.count });
});
export default bulk;
