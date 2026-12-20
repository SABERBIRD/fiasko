// Pictures are sealed in the teacher's browser in small chunks (vault.js),
// so the server stores opaque bytes. A learner's page can fetch the rest of a
// picture from any offset after a broken connection and show the part it has.
const mediaId = /^[A-Za-z0-9_-]{16,64}$/;
const mediaLimit = 262144;
async function storeMedia(sql, owner, id, req, now) {
  requireValue(mediaId.test(id), "Невірне посилання на зображення.");
  const bytes = new Uint8Array(await req.arrayBuffer());
  requireValue(
    bytes.length >= 32 && bytes.length <= mediaLimit,
    "Зображення завелике.",
  );
  await sql(
    "INSERT OR IGNORE INTO media(owner,id,bytes,created) VALUES(?,?,?,?)",
    owner,
    id,
    bytes,
    now,
  ).run();
  return reply({}, 201);
}
async function mediaResponse(sql, owner, id, from = 0) {
  requireValue(
    typeof id === "string" &&
      mediaId.test(id) &&
      Number.isSafeInteger(from) &&
      from >= 0,
    "Зображення недоступне.",
    404,
  );
  const row = await sql(
    "SELECT bytes FROM media WHERE owner=? AND id=?",
    owner,
    id,
  ).first();
  requireValue(row, "Зображення недоступне.", 404);
  const all = new Uint8Array(row.bytes);
  return new Response(all.subarray(Math.min(from, all.length)), {
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Total-Length": String(all.length),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      ...robots,
    },
  });
}
