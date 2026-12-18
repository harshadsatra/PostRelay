async function api(path = "", options) {
  const response = await fetch("/api/posts" + path, options);
  if (!response.ok) throw Error((await response.text()).slice(0, 180));
  return response.json();
}
document.addEventListener("alpine:init", () =>
  Alpine.data("studio", () => ({
    ...carouselComposer(),
    ...bulkStudio(),
    get proposed() {
      if (this.frozen.length) return this.frozen;
      if (this.pending) return this.pending.rows.map((r) => r.due);
      return availableSlots(
        this.startDay,
        this.weekdays,
        this.times,
        this.rows.length,
        this.posts,
        this.clock,
      );
    },
    get marked() {
      return this.rows.filter((r) => r.selected).length;
    },
    get current() {
      return this.slides[this.active];
    },
    story: false,
    clock: Date.now() / 1000,
    single(story) {
      if (
        this.carousel &&
        this.slides.length &&
        !confirm("Clear the carousel selection?")
      )
        return;
      if (this.carousel) {
        this.clearSlides();
        this.clearMedia();
      }
      this.story = story;
      this.error = "";
    },
    storyLabel(p) {
      if (!p.published_at)
        return p.kind === "story_video" ? "Video Story" : "Photo Story";
      const expiry = p.published_at + 86400;
      return this.clock >= expiry
        ? "Story expired"
        : "Visible until " + this.time(expiry);
    },
    video: false,
    details: "",
    sessionId: "",
    progress: 0,
    controller: null,
    get resumeKey() {
      return this.file
        ? "postrelay:" + JSON.stringify([this.file.name, this.file.size])
        : "";
    },
    forget() {
      if (this.resumeKey) localStorage.removeItem(this.resumeKey);
      this.sessionId = "";
    },
    async discard() {
      try {
        if (this.sessionId)
          await uploadRequest("/" + this.sessionId, { method: "DELETE" }).catch(
            (e) => {
              if (e.status !== 404) throw e;
            },
          );
        this.forget();
        this.clearMedia();
      } catch (e) {
        this.error = e.message;
      }
    },
    clearMedia() {
      URL.revokeObjectURL(this.preview);
      this.$refs.picker.value = "";
      Object.assign(this, {
        preview: "",
        file: null,
        details: "",
        video: false,
        sessionId: "",
        progress: 0,
        error: "",
      });
    },
    metadata(el) {
      if (!el.videoWidth || !Number.isFinite(el.duration) || el.duration <= 0) {
        this.error = "Choose a playable video";
        return;
      }
      this.details =
        el.videoWidth +
        " × " +
        el.videoHeight +
        " · " +
        Math.ceil(el.duration) +
        " s" +
        (this.file
          ? " · " + (this.file.size / 1000000).toFixed(2) + " MB"
          : "");
    },
    calendarOpen: false,
    calendarStart: null,
    loadVersion: 0,
    posts: [],
    editing: null,
    caption: "",
    date: "",
    later: false,
    preview: "",
    file: null,
    scenario: "success",
    busy: false,
    error: "",
    filter: "All",
    init() {
      this.load();
      setInterval(() => this.load(), 4000);
    },
    async load() {
      const version = ++this.loadVersion;
      try {
        this.clock = Date.now() / 1000;
        const rows = await api();
        if (version === this.loadVersion) this.posts = rows;
      } catch (e) {
        this.error = e.message;
      }
    },
    get filtered() {
      return this.posts.filter(
        (p) =>
          this.filter === "All" ||
          (this.filter === "Issues"
            ? ["failed", "needs_review"].includes(p.status)
            : p.status === this.filter.toLowerCase()),
      );
    },
    time(t) {
      return new Date(t * 1000).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        dateStyle: "medium",
        timeStyle: "short",
      });
    },
    choose(file) {
      if (!file || this.busy || this.editing) return;
      this.clearMedia();
      const video = /\.(mp4|mov)$/i.test(file.name);
      if (video && (!file.size || file.size > 1e9)) {
        this.error = "Choose a video up to 1 GB";
        return;
      }
      if (!video && (file.type !== "image/jpeg" || file.size > 8388608)) {
        this.error = "Choose a JPEG, MP4 or MOV";
        return;
      }
      this.error = "";
      URL.revokeObjectURL(this.preview);
      this.video = video;
      this.preview = URL.createObjectURL(file);
      this.file = file;
      if (video) this.sessionId = localStorage.getItem(this.resumeKey) || "";
    },
    reset() {
      this.story = false;
      this.clearSlides();
      URL.revokeObjectURL(this.preview);
      this.clearMedia();
      this.$refs.form.reset();
      Object.assign(this, {
        editing: null,
        caption: "",
        date: "",
        later: false,
        preview: "",
        file: null,
        scenario: "success",
        error: "",
      });
    },
    edit(p) {
      this.reset();
      this.editing = p;
      if (p.kind === "carousel") {
        this.carousel = true;
        this.slides = p.slides.map((s) => ({
          ...s,
          key: s.id,
          src: "/api/media/" + s.id,
        }));
      }
      this.story = p.kind.startsWith("story_");
      this.video = p.kind === "reel" || p.kind === "story_video";
      this.caption = p.caption;
      this.preview = this.carousel ? "" : "/api/media/" + p.id;
      this.scenario = p.scenario;
      this.later = !!p.scheduled_at;
      if (this.later)
        this.date = new Date((p.scheduled_at + 19800) * 1000)
          .toISOString()
          .slice(0, 16);
      window.scrollTo(0, 0);
    },
    async save(mode) {
      if (this.busy) return;
      this.busy = true;
      this.error = "";
      try {
        if (!this.carousel && !this.file && !this.editing)
          throw Error("Add a photo or video first.");
        const form = new FormData();
        if (this.story) form.set("format", "story");
        else form.set("caption", this.caption);
        form.set("scenario", this.scenario);
        form.set(
          "action",
          mode === "draft" ? "draft" : this.later ? "schedule" : "now",
        );
        form.set("due", String(Date.parse(this.date + ":00+05:30") / 1000));
        if (this.editing) form.set("revision", this.editing.revision);
        if (this.carousel) {
          if (this.slides.length < 2)
            throw Error("Add at least two slides to your carousel.");
          if (
            form.get("action") === "schedule" &&
            !(Number(form.get("due")) > Date.now() / 1000)
          )
            throw Error("Choose a future time in IST");
          this.controller = new AbortController();
          form.set("slides", await this.prepareSlides(this.controller.signal));
          this.controller.signal.throwIfAborted();
          this.controller = null;
        } else if (!this.editing && this.video) {
          if (!this.details)
            throw Error(
              "Wait for the video preview or choose a browser-compatible MP4.",
            );
          if (
            this.later &&
            mode !== "draft" &&
            !(Number(form.get("due")) > Date.now() / 1000)
          )
            throw Error("Choose a future time in IST");
          this.controller = new AbortController();
          form.set("upload", await transferVideo(this, this.controller.signal));
          this.controller.signal.throwIfAborted();
          this.controller = null;
        } else if (!this.editing) form.set("image", this.file);
        await api(this.editing ? "/" + this.editing.id : "", {
          method: this.editing ? "PATCH" : "POST",
          body: form,
        });
        for (const s of this.slides) s.forget?.();
        this.forget();
        this.reset();
        this.filter = "All";
        await this.load();
      } catch (e) {
        if (e.name !== "AbortError") this.error = e.message;
      } finally {
        this.controller = null;
        this.busy = false;
      }
    },
    async action(p, retry) {
      if (!retry && !confirm("Delete this post and its media?")) return;
      try {
        await api("/" + p.id + (retry ? "/retry" : "?revision=" + p.revision), {
          method: retry ? "POST" : "DELETE",
        });
        if (this.editing?.id === p.id) this.reset();
        this.filter = "All";
        await this.load();
      } catch (e) {
        this.error = e.message;
      }
    },
  })),
);
