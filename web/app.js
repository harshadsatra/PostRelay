async function api(path = "", options) {
  const response = await fetch("/api/posts" + path, options);
  if (!response.ok) throw Error((await response.text()).slice(0, 180));
  return response.json();
}
document.addEventListener("alpine:init", () =>
  Alpine.data("studio", () => ({
    ...carouselComposer(),
    ...bulkStudio(),
    accounts: [],
    activeAccount: "postrelay_demo",
    extra: [],
    bulkExtra: [],
    calendarFilter: "",
    get activePosts() {
      return this.posts.filter((p) => p.account === this.activeAccount);
    },
    get recipients() {
      return [
        this.activeAccount,
        ...(this.view === "bulk" ? this.bulkExtra : this.extra),
      ];
    },
    color(name) {
      return this.accounts.find((a) => a.username === name)?.color || "#2354cf";
    },
    switchAccount(name) {
      this.activeAccount = name;
      this.extra = [];
      this.bulkExtra = [];
      this.filter = "All";
      localStorage.setItem("postrelay:active", name);
    },
    toggleAccount(name) {
      if (name === this.activeAccount) return;
      const key = this.view === "bulk" ? "bulkExtra" : "extra";
      this[key] = this[key].includes(name)
        ? this[key].filter((a) => a !== name)
        : [...this[key], name];
    },
    get proposed() {
      if (this.frozen.length) return this.frozen;
      if (this.pending) return this.pending.rows.map((r) => r.due);
      return availableSlots(
        this.startDay,
        this.weekdays,
        this.times,
        this.rows.length,
        this.posts.filter(
          (p) =>
            this.bulkExtra.includes(p.account) ||
            p.account === this.activeAccount,
        ),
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
    forget: forgetUpload,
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
    view: "studio",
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
    async init() {
      try {
        this.accounts = (await (await fetch("/api/me")).json()).accounts;
        const saved = localStorage.getItem("postrelay:active");
        if (this.accounts.some((a) => a.username === saved))
          this.activeAccount = saved;
      } catch {
        this.error = "Could not load mock accounts. Refresh to retry.";
      }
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
      return this.activePosts.filter(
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
      this.error = mediaError([file]);
      if (this.error) return;
      this.video = isVideo(file);
      this.preview = URL.createObjectURL(file);
      this.file = file;
      if (this.video)
        this.sessionId = localStorage.getItem(this.resumeKey) || "";
    },
    reset() {
      this.story = false;
      this.extra = [];
      this.clearSlides();
      this.clearMedia();
      this.$refs.form.reset();
      Object.assign(this, {
        editing: null,
        caption: "",
        date: "",
        later: false,
        scenario: "success",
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
      this.preview = this.carousel ? "" : "/api/media/" + (p.media_key || p.id);
      this.scenario = p.scenario;
      this.later = !!p.scheduled_at;
      if (this.later) this.date = istStamp(p.scheduled_at).slice(0, 16);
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
        if (!this.editing)
          for (const name of this.recipients) form.append("account", name);
        if (this.story) form.set("format", "story");
        else form.set("caption", this.caption);
        form.set("scenario", this.scenario);
        const action =
          mode === "draft" ? "draft" : this.later ? "schedule" : "now";
        form.set("action", action);
        if (action === "schedule") {
          const due = localSeconds(this.date);
          if (!(due > Date.now() / 1000))
            throw Error("Choose a future time in IST");
          form.set("due", String(due));
        }
        if (this.editing) form.set("revision", this.editing.revision);
        if (this.carousel && this.slides.length < 2)
          throw Error("Add at least two slides to your carousel.");
        if (!this.editing && this.video && !this.details)
          throw Error(
            "Wait for the video preview or choose a browser-compatible MP4.",
          );
        if (this.carousel || (!this.editing && this.video)) {
          this.controller = new AbortController();
          const { signal } = this.controller;
          if (this.carousel)
            form.set("slides", await this.prepareSlides(signal));
          else form.set("upload", await transferVideo(this, signal));
          signal.throwIfAborted();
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
