// Calendar keys represent India wall time, independent of the browser zone.
const istStamp = (seconds) => new Date((seconds + 19800) * 1000).toISOString();
const dateKey = (seconds) => istStamp(seconds).slice(0, 10);
const localSeconds = (value) => Date.parse(value + "+05:30") / 1000;
const formats = {
  image: "Photo",
  reel: "Reel",
  carousel: "Carousel",
  story_image: "Photo Story",
  story_video: "Video Story",
};
function planner() {
  return {
    selected: dateKey(Date.now() / 1000),
    moving: null,
    over: "",
    target: null,
    when: "",
    saving: false,
    notice: "",
    previous: null,
    problem: "",
    get today() {
      return dateKey(this.clock);
    },
    get month() {
      return this.selected.slice(0, 7);
    },
    label(key, options = { weekday: "long", day: "numeric", month: "long" }) {
      return new Date(key + "T00:00:00Z").toLocaleDateString("en-GB", {
        timeZone: "UTC",
        ...options,
      });
    },
    changeMonth(step) {
      const d = new Date(this.month + "-01T00:00:00Z");
      d.setUTCMonth(d.getUTCMonth() + step);
      this.selected = d.toISOString().slice(0, 10);
    },
    get calendarPosts() {
      return this.calendarFilter
        ? this.posts.filter((p) => p.account === this.calendarFilter)
        : this.posts;
    },
    get drafts() {
      return this.calendarPosts.filter((p) => p.status === "draft");
    },
    get agenda() {
      const groups = {};
      for (const p of this.calendarPosts) {
        const at = p.published_at || p.scheduled_at;
        if (!at || p.status === "draft") continue;
        const key = dateKey(at);
        (groups[key] ??= []).push({ ...p, at });
      }
      for (const events of Object.values(groups))
        events.sort((a, b) => a.at - b.at);
      return groups;
    },
    get days() {
      const first = new Date(this.month + "-01T00:00:00Z");
      const offset = (first.getUTCDay() + 6) % 7;
      const next = new Date(first);
      next.setUTCMonth(first.getUTCMonth() + 1);
      const size = Math.ceil((offset + (next - first) / 86400000) / 7) * 7;
      const groups = this.agenda;
      return Array.from({ length: size }, (_, i) => {
        const key = new Date(first.getTime() + (i - offset) * 86400000)
          .toISOString()
          .slice(0, 10);
        return {
          key,
          number: Number(key.slice(-2)),
          events: groups[key] || [],
        };
      });
    },
    title(p) {
      return (
        formats[p.kind] +
        " · @" +
        p.account +
        (p.caption ? " · " + p.caption : "")
      );
    },
    hour(p) {
      return istStamp(p.at).slice(11, 16);
    },
    movable(p) {
      return (
        !this.saving &&
        ["draft", "scheduled"].includes(p.status) &&
        this.editing?.id !== p.id
      );
    },
    begin(e, p) {
      if (!this.movable(p)) {
        e.preventDefault();
        return;
      }
      this.moving = p;
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", p.id);
    },
    end() {
      this.moving = null;
      this.over = "";
    },
    dropOn(day) {
      const p = this.moving;
      this.end();
      if (!p) return;
      if (!p.scheduled_at) {
        this.openTime(p, day);
        return;
      }
      const due = localSeconds(
        day + "T" + istStamp(p.scheduled_at).slice(11, 19),
      );
      if (due === p.scheduled_at) return;
      if (due <= Date.now() / 1000) {
        this.openTime(p, day);
        this.problem = "Choose a future time in IST.";
        return;
      }
      this.movePost(p, due);
    },
    openTime(p, key) {
      if (!this.movable(p)) return;
      this.target = p;
      this.problem = "";
      const next = istStamp(Date.now() / 1000 + 3600);
      const date =
        key || (p.scheduled_at ? dateKey(p.scheduled_at) : this.selected);
      this.when =
        date +
        "T" +
        (p.scheduled_at
          ? istStamp(p.scheduled_at).slice(11, 16)
          : date === next.slice(0, 10)
            ? next.slice(11, 16)
            : "10:00");
      this.$refs.timeDialog.showModal();
    },
    async movePost(p, due) {
      if (!this.movable(p)) return;
      if (!Number.isSafeInteger(due) || due <= Date.now() / 1000) {
        this.problem = "Choose a future time in IST.";
        return;
      }
      this.saving = true;
      this.problem = "";
      this.notice = "";
      this.previous = null;
      try {
        const result = await api("/" + p.id + "/schedule", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ due, revision: p.revision }),
        });
        this.loadVersion++;
        this.posts = this.posts.map((row) =>
          row.id === p.id ? { ...row, ...result } : row,
        );
        this.selected = dateKey(due);
        this.notice =
          formats[p.kind] +
          " for @" +
          p.account +
          " scheduled for " +
          this.time(due) +
          " IST.";
        if (p.scheduled_at > Date.now() / 1000)
          this.previous = { post: { ...p, ...result }, due: p.scheduled_at };
        this.$refs.timeDialog.close();
      } catch (e) {
        await this.load();
        this.$refs.timeDialog.close();
        this.error = e.message;
      } finally {
        this.saving = false;
      }
    },
    submitTime() {
      return this.movePost(this.target, localSeconds(this.when));
    },
    undoMove() {
      const old = this.previous;
      this.previous = null;
      if (old.due <= Date.now() / 1000) {
        this.error = "The previous time has passed.";
        return;
      }
      return this.movePost(old.post, old.due);
    },
  };
}
