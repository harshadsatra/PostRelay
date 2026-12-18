async function api(path = "", options) {
  const response = await fetch("/api/posts" + path, options);
  if (!response.ok) throw Error((await response.text()).slice(0, 180));
  return response.json();
}
document.addEventListener("alpine:init", () =>
  Alpine.data("studio", () => ({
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
      try {
        this.posts = await api();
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
      if (!file) return;
      if (file.type !== "image/jpeg" || file.size > 8388608) {
        this.error = "Choose a JPEG up to 8 MB";
        return;
      }
      this.error = "";
      URL.revokeObjectURL(this.preview);
      this.preview = URL.createObjectURL(file);
      this.file = file;
    },
    reset() {
      URL.revokeObjectURL(this.preview);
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
      this.caption = p.caption;
      this.preview = "/api/media/" + p.id;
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
      try {
        if (!this.file && !this.editing) throw Error("Add a photo first.");
        const form = new FormData();
        form.set("caption", this.caption);
        form.set("scenario", this.scenario);
        form.set(
          "action",
          mode === "draft" ? "draft" : this.later ? "schedule" : "now",
        );
        form.set("due", String(Date.parse(this.date + ":00+05:30") / 1000));
        if (this.editing) form.set("revision", this.editing.revision);
        else form.set("image", this.file);
        await api(this.editing ? "/" + this.editing.id : "", {
          method: this.editing ? "PATCH" : "POST",
          body: form,
        });
        this.reset();
        this.filter = "All";
        await this.load();
      } catch (e) {
        this.error = e.message;
      } finally {
        this.busy = false;
      }
    },
    async action(p, retry) {
      if (!retry && !confirm("Delete this post and its photo?")) return;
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
