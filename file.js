// The teacher's file (docs/local-first.md): "FIASKO", a readable header with
// the name, the time of the last change and the wrapped keys (vault.js),
// then everything else encrypted with the account key. Without the password
// the file shows only whose it is and when it changed.
const fileMagic = "FIASKO\n";
function packBytes(parts) {
  const index = parts.map(([name, bytes]) => ({ name, size: bytes.length }));
  const head = new TextEncoder().encode(JSON.stringify(index) + "\n");
  const all = new Uint8Array(
    head.length + parts.reduce((n, [, b]) => n + b.length, 0),
  );
  all.set(head);
  let at = head.length;
  for (const [, b] of parts) {
    all.set(b, at);
    at += b.length;
  }
  return all;
}
function unpackBytes(all) {
  const nl = all.indexOf(10);
  const index = JSON.parse(new TextDecoder().decode(all.subarray(0, nl)));
  const out = {};
  let at = nl + 1;
  for (const { name, size } of index) {
    out[name] = all.slice(at, at + size);
    at += size;
  }
  return out;
}
async function squeeze(bytes, direction) {
  const Stream =
    direction === "in"
      ? globalThis.CompressionStream
      : globalThis.DecompressionStream;
  const stream = new Blob([bytes]).stream().pipeThrough(new Stream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
// The file: a readable header (name, time, the wrapped keys) and the data,
// encrypted with the account key. snap: {home, rooms} as localServer gives
// them; meta: {name, changed, vault}.
export async function packFile(snap, account, meta) {
  const parts = [["home", snap.home]];
  for (const [id, bytes] of Object.entries(snap.rooms))
    parts.push(["room:" + id, bytes]);
  let plain = await packBytes(parts);
  const compressed = !!globalThis.CompressionStream;
  if (compressed) plain = await squeeze(plain, "in");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealedData = new Uint8Array(
    await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: new TextEncoder().encode("fiasko-file-v1"),
      },
      account,
      plain,
    ),
  );
  const header = new TextEncoder().encode(
    fileMagic +
      JSON.stringify({
        format: "fiasko",
        version: 1,
        name: meta.name,
        changed: meta.changed ?? Date.now(),
        vault: meta.vault,
        compressed,
      }) +
      "\n",
  );
  const out = new Uint8Array(header.length + 12 + sealedData.length);
  out.set(header);
  out.set(iv, header.length);
  out.set(sealedData, header.length + 12);
  return out;
}
// Reads the header only; the data opens with the password later.
export function readFileHeader(bytes) {
  const magic = new TextEncoder().encode(fileMagic);
  if (!magic.every((b, i) => bytes[i] === b)) throw Error("Це не файл Фіаско.");
  const end = bytes.indexOf(10, magic.length);
  let header;
  try {
    header = JSON.parse(
      new TextDecoder().decode(bytes.subarray(magic.length, end)),
    );
  } catch {
    throw Error("Файл пошкоджений.");
  }
  if (header.format !== "fiasko" || header.version !== 1 || !header.vault)
    throw Error("Цей файл зроблено новішою версією Фіаско.");
  return { header, body: bytes.subarray(end + 1) };
}
export async function openFile(file, account) {
  const { header, body } = file;
  let plain;
  try {
    plain = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: body.subarray(0, 12),
          additionalData: new TextEncoder().encode("fiasko-file-v1"),
        },
        account,
        body.subarray(12),
      ),
    );
  } catch {
    throw Error("Файл пошкоджений або не підходить до пароля.");
  }
  if (header.compressed) plain = await squeeze(plain, "out");
  const parts = unpackBytes(plain);
  const rooms = {};
  for (const [name, bytes] of Object.entries(parts))
    if (name.startsWith("room:")) rooms[name.slice(5)] = bytes;
  return { home: parts.home, rooms };
}
