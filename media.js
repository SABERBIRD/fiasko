// The browser re-encodes uploads. Exchange files and direct API calls are untrusted.
const mediaId = /^[0-9a-f]{64}$/;
function mediaFields(source) {
  if (source.media == null) return { media: null, alt: "" };
  requireValue(
    typeof source.media === "string" && mediaId.test(source.media),
    "Невірне посилання на зображення.",
  );
  requireValue(
    typeof source.alt === "string" &&
      source.alt.trim() &&
      source.alt.length <= 500,
    "Додайте опис зображення до 500 символів.",
  );
  return { media: source.media, alt: source.alt.trim().normalize() };
}
function mediaRefs(questions) {
  return [
    ...new Set(
      questions.flatMap((q) =>
        [q, ...q.options].map((x) => x.media).filter(Boolean),
      ),
    ),
  ];
}
const crcTable = Uint32Array.from({ length: 256 }, (_, v) => {
  for (let i = 0; i < 8; i++) v = v & 1 ? 0xedb88320 ^ (v >>> 1) : v >>> 1;
  return v;
});
async function decodeImage(id, data) {
  const invalid = "Пошкоджене або непідтримуване зображення PNG.";
  requireValue(
    typeof data === "string" &&
      data.length <= 349528 &&
      data.length > 0 &&
      (await digest(data)) === id,
    invalid,
  );
  let bytes;
  try {
    const binary = atob(data);
    requireValue(binary.length <= 262144 && btoa(binary) === data, invalid);
    bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    throw reply({ error: invalid }, 400);
  }
  const view = new DataView(bytes.buffer);
  requireValue(
    bytes.length >= 57 &&
      view.getUint32(0) === 0x89504e47 &&
      view.getUint32(4) === 0x0d0a1a0a,
    invalid,
  );
  const parts = [];
  let stride,
    height,
    ended = false;
  for (let pos = 8; pos < bytes.length;) {
    requireValue(pos + 12 <= bytes.length, invalid);
    const size = view.getUint32(pos),
      start = pos + 8,
      end = start + size;
    requireValue(end + 4 <= bytes.length, invalid);
    const tag = String.fromCharCode(...bytes.subarray(pos + 4, start));
    let crc = 0xffffffff;
    for (let i = pos + 4; i < end; i++)
      crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
    requireValue(view.getUint32(end) === (crc ^ 0xffffffff) >>> 0, invalid);
    if (pos === 8) {
      requireValue(tag === "IHDR" && size === 13, invalid);
      const width = view.getUint32(start);
      height = view.getUint32(start + 4);
      requireValue(
        width && height && width <= 1600 && height <= 1600,
        "Зображення має бути до 1600 × 1600 пікселів.",
      );
      const color = bytes[start + 9];
      requireValue(
        bytes[start + 8] === 8 &&
          [2, 6].includes(color) &&
          !bytes[start + 10] &&
          !bytes[start + 11] &&
          !bytes[start + 12],
        invalid,
      );
      stride = 1 + width * (color === 2 ? 3 : 4);
    } else if (tag === "IDAT") parts.push(bytes.slice(start, end));
    else if (tag === "IEND") {
      requireValue(!size && end + 4 === bytes.length, invalid);
      ended = true;
    } else
      requireValue(
        ["sRGB", "pHYs", "gAMA", "cHRM"].includes(tag) &&
          size <= 32 &&
          !parts.length,
        invalid,
      );
    pos = end + 4;
  }
  requireValue(ended && parts.length, invalid);
  // Bound inflate output by the declared scanline size, even for forged headers.
  try {
    let length = 0;
    const stream = new Blob(parts)
      .stream()
      .pipeThrough(new DecompressionStream("deflate"));
    for await (const chunk of stream) {
      if (length + chunk.length > height * stride) throw Error();
      for (
        let i = (stride - (length % stride)) % stride;
        i < chunk.length;
        i += stride
      )
        if (chunk[i] > 4) throw Error();
      length += chunk.length;
    }
    if (length !== height * stride) throw Error();
  } catch {
    throw reply({ error: invalid }, 400);
  }
  return bytes.buffer;
}
async function mediaWrites(
  sql,
  owner,
  questions,
  assets = {},
  portable = false,
) {
  const ids = mediaRefs(questions);
  if (!ids.length) return [];
  requireValue(
    assets && typeof assets === "object" && !Array.isArray(assets),
    "Перевірте зображення.",
  );
  const existing = portable
    ? []
    : (
        await sql(
          "SELECT id FROM media WHERE owner=? AND id IN (SELECT value FROM json_each(?))",
          owner,
          JSON.stringify(ids),
        ).all()
      ).results.map((r) => r.id);
  requireValue(ids.length <= 64, "Імпортуйте до 64 зображень за раз.");
  const statements = [];
  for (const id of ids) {
    if (existing.includes(id) && !Object.hasOwn(assets, id)) continue;
    const bytes = await decodeImage(id, assets[id]);
    statements.push(
      sql(
        "INSERT OR IGNORE INTO media(owner,id,bytes,created) VALUES(?,?,?,?)",
        owner,
        id,
        bytes,
        Date.now(),
      ),
    );
  }
  return statements;
}
async function imageResponse(sql, owner, id) {
  requireValue(mediaId.test(id), "Зображення недоступне.", 404);
  const row = await sql(
    "SELECT bytes FROM media WHERE owner=? AND id=?",
    owner,
    id,
  ).first();
  requireValue(row, "Зображення недоступне.", 404);
  return new Response(new Uint8Array(row.bytes), {
    headers: {
      "Content-Type": "image/png",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
function picture(x) {
  return x.media ? { media: x.media, alt: x.alt } : {};
}
