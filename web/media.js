const isVideo = (file) => /\.(mp4|mov)$/i.test(file.name);
function mediaError(files) {
  const bad = files.find(
    (file) =>
      !file.size ||
      (isVideo(file)
        ? file.size > 1e9
        : file.type !== "image/jpeg" || file.size > 8388608),
  );
  return bad
    ? bad.name + " — use a JPEG up to 8 MB or an MP4/MOV up to 1 GB."
    : "";
}

function forgetUpload() {
  if (this.resumeKey) localStorage.removeItem(this.resumeKey);
  this.sessionId = "";
}

// Keep separate slots for same-name files and preserve the existing storage keys.
function newMedia(files, scope, existing) {
  const keys = new Set(existing.map((item) => item.resumeKey));
  return files.map((file) => {
    const video = isVideo(file);
    let slot = 0,
      resumeKey;
    do {
      resumeKey =
        "postrelay:" +
        scope +
        ":" +
        JSON.stringify([file.name, file.size, slot++]);
    } while (keys.has(resumeKey));
    keys.add(resumeKey);
    return {
      key: crypto.randomUUID(),
      file,
      video,
      src: URL.createObjectURL(file),
      resumeKey,
      sessionId: video ? localStorage.getItem(resumeKey) || "" : "",
      progress: 0,
      forget: forgetUpload,
    };
  });
}

function releaseMedia(item, discard) {
  if (!item.file) return;
  URL.revokeObjectURL(item.src);
  if (discard && item.sessionId)
    uploadRequest("/" + item.sessionId, { method: "DELETE" }).catch(() => {});
  item.forget();
}

async function stageMedia(item, story, signal, report) {
  if (item.id) return item.id;
  if (item.video) return transferVideo(item, signal, report);
  if (item.sessionId && item.story === story) return item.sessionId;
  const r = await fetch("/api/photos" + (story ? "?format=story" : ""), {
    method: "POST",
    body: item.file,
    signal,
  });
  if (!r.ok) throw Error((await r.text()).slice(0, 140));
  const { id } = await r.json();
  if (item.sessionId)
    uploadRequest("/" + item.sessionId, { method: "DELETE" }).catch(() => {});
  item.story = story;
  item.sessionId = id;
  item.progress = 100;
  return id;
}

async function uploadRequest(path, options = {}) {
  const response = await fetch("/api/uploads" + path, options);
  if (!response.ok) {
    const err = new Error((await response.text()).slice(0, 150));
    err.status = response.status;
    throw err;
  }
  return response.json();
}
async function transferVideo(ui, signal, report) {
  const file = ui.file;
  let session;
  if (ui.sessionId) {
    try {
      session = await uploadRequest("/" + ui.sessionId + "/status", { signal });
    } catch (e) {
      if (e.status !== 404) throw e;
      ui.forget();
    }
  }
  if (!session) {
    session = await uploadRequest("", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bytes: file.size,
        mime: /\.mov$/i.test(file.name) ? "video/quicktime" : "video/mp4",
      }),
      signal,
    });
    ui.sessionId = session.id;
    localStorage.setItem(ui.resumeKey, session.id);
  }
  // A reselected file starts at zero. Verify its saved chunks even if the
  // server completed the upload before the previous page closed.
  if (session.state === "ready" && ui.progress === 100) return session.id;
  const { chunk, id, parts } = session;
  for (let start = 0; start < file.size; start += chunk) {
    signal.throwIfAborted();
    const part = start / chunk + 1;
    const bytes = file.slice(start, start + chunk);
    const old = parts.find((p) => p.partNumber === part);
    if (old) {
      const hash = await crypto.subtle.digest(
        "SHA-256",
        await bytes.arrayBuffer(),
      );
      if (btoa(String.fromCharCode(...new Uint8Array(hash))) !== old.digest)
        throw Error(
          "This video differs from the paused upload. Discard the upload and try again.",
        );
    } else {
      await uploadRequest("/" + id + "/" + part, {
        method: "PUT",
        body: bytes,
        signal,
      });
    }
    ui.progress = Math.floor(((start + bytes.size) * 100) / file.size);
    report?.(ui.progress);
  }
  await uploadRequest("/" + id + "/complete", { method: "POST", signal });
  return id;
}
