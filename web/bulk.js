// Weekly slots are wall-clock minutes in India. Existing jobs reserve their
// entire minute, even when a publish-now job has nonzero seconds.
function availableSlots(start, days, times, count, posts, now) {
  if (
    !start ||
    !count ||
    !days.length ||
    times.some((t) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(t))
  )
    return [];
  const first = localSeconds(start + "T00:00");
  if (!Number.isFinite(first) || start < dateKey(now)) return [];
  const occupied = new Set(
    posts
      .filter((p) =>
        ["scheduled", "processing", "published"].includes(p.status),
      )
      .map((p) => Math.floor(p.scheduled_at / 60)),
  );
  const slots = [...new Set(times)]
    .sort()
    .map((t) => Number(t.slice(0, 2)) * 3600 + Number(t.slice(3)) * 60);
  const result = [];
  for (
    let d = 0;
    d < 7 * (count + occupied.size + 1) && result.length < count;
    d++
  ) {
    const midnight = first + d * 86400;
    const weekday = new Date((midnight + 19800) * 1000).getUTCDay();
    if (!days.includes(weekday)) continue;
    for (const offset of slots) {
      const at = midnight + offset;
      if (at > now && !occupied.has(at / 60)) result.push(at);
      if (result.length === count) break;
    }
  }
  return result;
}
function bulkStudio() {
  return {
    bulkOpen: false,
    bulkBusy: false,
    rows: [],
    startDay: dateKey(Date.now() / 1000),
    weekdays: [1, 2, 3, 4, 5, 6, 0],
    times: ["09:00", "13:00", "18:00"],
    batchMode: "feed",
    batchScenario: "success",
    batchId: crypto.randomUUID(),
    frozen: [],
    batchProgress: "",
    batchControl: null,
    receipt: null,
    pending: null,
    toggleDay(i) {
      this.weekdays = this.weekdays.includes(i)
        ? this.weekdays.filter((x) => x !== i)
        : [...this.weekdays, i];
    },
    bulkFiles(list) {
      if (this.bulkBusy || this.pending) return;
      const files = Array.from(list);
      if (!files.length) return;
      if (files.length + this.rows.length > 50) {
        this.error =
          "Select up to 50 files at once, or group existing items first.";
        return;
      }
      const invalid = files.find(
        (file) =>
          !file.size ||
          (/\.(mov|mp4)$/i.test(file.name)
            ? file.size > 1e9
            : file.type !== "image/jpeg" || file.size > 8388608),
      );
      if (invalid) {
        this.error =
          invalid.name +
          " — choose a JPEG up to 8 MB or an MP4/MOV up to 1 GB.";
        return;
      }
      this.receipt = null;
      this.error = "";
      for (const file of files) {
        const video = /\.(mov|mp4)$/i.test(file.name);
        const key = crypto.randomUUID();
        let slot = 0,
          resumeKey;
        do {
          resumeKey =
            "postrelay:batch:" + JSON.stringify([file.name, file.size, slot++]);
        } while (
          this.rows.some((r) => r.media.some((m) => m.resumeKey === resumeKey))
        );
        const media = {
          key,
          video,
          file,
          src: URL.createObjectURL(file),
          resumeKey,
          sessionId: video ? localStorage.getItem(resumeKey) || "" : "",
          progress: 0,
          forget() {
            localStorage.removeItem(this.resumeKey);
            this.sessionId = "";
          },
        };
        this.rows.push({
          key,
          media: [media],
          selected: false,
          story: this.batchMode === "story",
          caption: "",
        });
      }
    },
    rowType(row) {
      if (row.media.length > 1) return "carousel";
      return row.story
        ? row.media[0].video
          ? "story_video"
          : "story_image"
        : row.media[0].video
          ? "reel"
          : "image";
    },
    reorder(list, i, direction) {
      const j = i + direction;
      if (j < 0 || j >= list.length) return;
      const copy = [...list];
      copy[j] = list[i];
      copy[i] = list[j];
      list.splice(0, list.length, ...copy);
    },
    groupSelected() {
      const chosen = this.rows.filter((r) => r.selected);
      if (chosen.length < 2 || chosen.length > 10) return;
      const group = {
        key: crypto.randomUUID(),
        media: chosen.flatMap((r) => r.media),
        caption: chosen
          .map((r) => r.caption.trim())
          .filter(Boolean)
          .join("\n"),
        story: false,
        selected: false,
      };
      if (group.caption.length > 2200) {
        this.error = "Shorten the selected captions before grouping.";
        return;
      }
      const index = this.rows.indexOf(chosen[0]);
      this.rows = this.rows.filter((r) => !r.selected);
      this.rows.splice(index, 0, group);
    },
    splitRow(i) {
      const group = this.rows[i];
      if (this.rows.length + group.media.length - 1 > 50) {
        this.error = "A batch can contain up to 50 posts.";
        return;
      }
      this.rows.splice(
        i,
        1,
        ...group.media.map((m, n) => ({
          key: m.key,
          media: [m],
          caption: n ? "" : group.caption,
          story: false,
          selected: false,
        })),
      );
    },
    releaseRow(row, discard) {
      for (const item of row.media) {
        URL.revokeObjectURL(item.src);
        if (discard && item.sessionId)
          uploadRequest("/" + item.sessionId, { method: "DELETE" }).catch(
            () => {},
          );
        item.forget();
      }
    },
    removeRow(i) {
      this.releaseRow(this.rows[i], true);
      this.rows.splice(i, 1);
      if (!this.rows.length) this.batchProgress = "";
    },
    clearBatch() {
      if (!confirm("Remove all unscheduled files from this batch?")) return;
      for (const row of this.rows) this.releaseRow(row, true);
      this.rows = [];
      this.batchProgress = "";
      this.error = "";
    },
    async stageItem(item, story, signal) {
      if (item.video) {
        const original = item.sessionId;
        if (original && item.progress === 100) {
          const status = await uploadRequest("/" + original + "/status", {
            signal,
          }).catch((e) => {
            if (e.status !== 404) throw e;
          });
          if (status?.state === "ready") return original;
        }
        return transferVideo(item, signal);
      }
      if (item.sessionId && item.story === story) return item.sessionId;
      const r = await fetch("/api/photos" + (story ? "?format=story" : ""), {
        method: "POST",
        body: item.file,
        signal,
      });
      if (!r.ok) throw Error((await r.text()).slice(0, 140));
      if (item.sessionId)
        uploadRequest("/" + item.sessionId, { method: "DELETE" }).catch(
          () => {},
        );
      item.story = story;
      item.sessionId = (await r.json()).id;
      item.progress = 100;
      return item.sessionId;
    },
    async scheduleBatch() {
      if (this.bulkBusy || !this.rows.length) return;
      this.error = "";
      this.frozen = this.pending
        ? this.pending.rows.map((r) => r.due)
        : this.proposed;
      if (this.frozen.length !== this.rows.length) {
        this.error = "Check the start date, weekdays and time slots.";
        return;
      }
      this.bulkBusy = true;
      let name = "";
      try {
        if (!this.pending) {
          this.batchControl = new AbortController();
          const signal = this.batchControl.signal;
          const rows = [];
          for (const [i, row] of this.rows.entries()) {
            const media = [];
            for (const item of row.media) {
              signal.throwIfAborted();
              name = item.file.name;
              this.batchProgress =
                "Uploading " +
                (i + 1) +
                " of " +
                this.rows.length +
                " · " +
                name;
              const id = await this.stageItem(item, row.story, signal);
              media.push({ id, video: item.video });
            }
            rows.push({
              kind: this.rowType(row),
              caption: row.story ? "" : row.caption.trim(),
              media,
              due: this.frozen[i],
            });
          }
          signal.throwIfAborted();
          this.pending = {
            id: this.batchId,
            scenario: this.batchScenario,
            rows,
          };
        }
        this.batchControl = null;
        this.batchProgress = "Checking availability and saving…";
        name = "";
        const response = await fetch("/api/bulk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(this.pending),
        });
        if (!response.ok) {
          if (response.status >= 500)
            throw Error("The server did not confirm the schedule.");
          this.pending = null;
          if (response.status === 422)
            for (const item of this.rows.flatMap((r) => r.media)) item.forget();
          await this.load();
          throw Error((await response.text()).slice(0, 170));
        }
        const result = await response.json();
        this.receipt = {
          count: result.count,
          first: this.frozen[0],
          last: this.frozen.at(-1),
        };
        for (const row of this.rows) this.releaseRow(row, false);
        this.rows = [];
        this.pending = null;
        this.batchId = crypto.randomUUID();
        this.batchProgress = "";
        await this.load();
      } catch (e) {
        this.batchProgress = this.pending
          ? "Confirmation pending. Retry the same request safely."
          : "No posts scheduled. Review the batch and try again.";
        if (e.name !== "AbortError")
          this.error = (name ? name + " — " : "") + e.message;
      } finally {
        this.batchControl = null;
        this.bulkBusy = false;
        this.frozen = [];
      }
    },
  };
}
