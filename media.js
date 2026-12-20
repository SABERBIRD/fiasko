// Pictures are sealed in the teacher's browser in small chunks (vault.js),
// so the server stores opaque bytes. A learner's page can fetch the rest of a
// picture from any offset after a broken connection and show the part it has.
const mediaId = /^[A-Za-z0-9_-]{16,64}$/;
const mediaLimit = 262144;
// files is the R2 bucket; sql lists pictures in D1 so the owner's total stays
// visible. Object key: media/<owner>/<id>.
async function storeMedia(files, sql, owner, id, req, now) {
  requireValue(mediaId.test(id), "Невірне посилання на зображення.");
  const bytes = new Uint8Array(await req.arrayBuffer());
  requireValue(
    bytes.length >= 32 && bytes.length <= mediaLimit,
    "Зображення завелике.",
  );
  const added = await sql(
    "INSERT OR IGNORE INTO media(owner,id,size,created) VALUES(?,?,?,?)",
    owner,
    id,
    bytes.length,
    now,
  ).run();
  if (added.meta.changes) await files.put("media/" + owner + "/" + id, bytes);
  return reply({}, 201);
}
async function mediaResponse(files, owner, id, from = 0) {
  requireValue(
    typeof id === "string" &&
      mediaId.test(id) &&
      Number.isSafeInteger(from) &&
      from >= 0,
    "Зображення недоступне.",
    404,
  );
  const key = "media/" + owner + "/" + id;
  // A learner's page continues a broken download from the byte it has.
  let object = await files
    .get(key, from ? { range: { offset: from } } : undefined)
    .catch(() => null);
  if (!object && from) {
    const head = await files.head(key);
    requireValue(head, "Зображення недоступне.", 404);
    return new Response(new Uint8Array(0), {
      headers: mediaHeaders(head.size),
    });
  }
  requireValue(object, "Зображення недоступне.", 404);
  return new Response(object.body, { headers: mediaHeaders(object.size) });
}
function mediaHeaders(total) {
  return {
    "Content-Type": "application/octet-stream",
    "X-Total-Length": String(total),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
    ...robots,
  };
}
