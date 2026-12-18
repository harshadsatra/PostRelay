async function uploadRequest(path, options = {}) {
  const response = await fetch("/api/uploads" + path, options);
  if (!response.ok) {
    const err = new Error((await response.text()).slice(0, 150));
    err.status = response.status;
    throw err;
  }
  return response.json();
}
async function transferVideo(ui, signal) {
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
  }
  await uploadRequest("/" + id + "/complete", { method: "POST", signal });
  return id;
}
