function carouselComposer() {
  return {
    carousel: false,
    slides: [],
    active: 0,
    dragIndex: null,
    touch: null,
    uploadLabel: "",

    select(index) {
      if (index < 0 || index >= this.slides.length) return;
      this.active = index;
      this.$nextTick(() =>
        this.$refs.strip?.children[index + 1]?.scrollIntoView({
          block: "nearest",
          inline: "nearest",
        }),
      );
    },
    swipe(e) {
      const t = e.changedTouches[0];
      if (!this.touch || !t) return;
      const dx = t.clientX - this.touch.clientX,
        dy = t.clientY - this.touch.clientY;
      this.touch = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy))
        this.select(this.active + (dx < 0 ? 1 : -1));
    },
    move(from, to) {
      if (this.busy || from == null || to < 0 || to >= this.slides.length)
        return;
      const items = [...this.slides];
      items.splice(to, 0, ...items.splice(from, 1));
      this.slides = items;
      this.dragIndex = null;
      this.select(to);
    },
    clearSlides() {
      for (const item of this.slides)
        if (item.file) URL.revokeObjectURL(item.src);
      this.slides = [];
      this.active = 0;
      this.carousel = false;
      this.uploadLabel = "";
    },
    removeSlide() {
      if (this.busy || !this.current) return;
      const [item] = this.slides.splice(this.active, 1);
      releaseMedia(item, true);
      this.active = Math.max(0, Math.min(this.active, this.slides.length - 1));
    },
    startCarousel() {
      if (this.busy || this.editing) return;
      const file = this.file;
      this.clearMedia();
      this.story = false;
      this.carousel = true;
      if (file) this.addSlides([file]);
    },
    pick(list) {
      const files = Array.from(list);
      this.$refs.picker.value = "";
      if (this.busy || !files.length) return;
      if (this.story && files.length !== 1) {
        this.error = "Choose one file per Story.";
        return;
      }
      if (!this.carousel && files.length === 1) return this.choose(files[0]);
      if (!this.carousel) this.startCarousel();
      this.addSlides(files);
    },
    addSlides(files) {
      if (this.busy) return;
      if (files.length + this.slides.length > 10) {
        this.error = "A carousel can contain up to 10 slides.";
        return;
      }
      this.error = mediaError(files);
      if (this.error) return;
      const start = this.slides.length;
      this.slides.push(...newMedia(files, "slide", this.slides));
      this.select(start);
    },
    async prepareSlides(signal) {
      const result = [];
      for (const [i, item] of this.slides.entries()) {
        signal.throwIfAborted();
        this.uploadLabel = "Slide " + (i + 1) + " of " + this.slides.length;
        this.progress = 0;
        try {
          const id = await stageMedia(item, false, signal, (p) => {
            this.progress = p;
          });
          this.progress = 100;
          result.push({ id, video: item.video });
        } catch (e) {
          this.select(i);
          if (signal.aborted) throw e;
          throw Error("Slide " + (i + 1) + " — " + e.message);
        }
      }
      return JSON.stringify(result);
    },
  };
}
