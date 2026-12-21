// End-to-end encryption with the teacher key (docs/encryption.md).
// Runs in the teacher's and the student's browser and in Node tests; the Worker
// never loads it. Only built-in WebCrypto: PBKDF2, HKDF, AES-256-GCM, ECDH P-256.
const VAULT_VERSION = 1;
const PBKDF2_ROUNDS = 600000;
const subtle = globalThis.crypto.subtle;
const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();

export function toBase64(bytes) {
  let s = "";
  const u = new Uint8Array(bytes);
  for (let i = 0; i < u.length; i += 32768)
    s += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
export function fromBase64(text) {
  const s = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
export function randomBytes(n) {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}
export async function sha256Hex(text) {
  const bytes = new Uint8Array(
    await subtle.digest("SHA-256", utf8.encode(text)),
  );
  return Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
}

// Sign-in sends SHA-256 of the key; the key itself never leaves the browser.
export function keyProof(teacherKey) {
  return sha256Hex(teacherKey.trim());
}

// PBKDF2 → HKDF → AES-GCM key that wraps the account key.
async function wrappingKey(teacherKey, salt) {
  const base = await subtle.importKey(
    "raw",
    utf8.encode(teacherKey.trim()),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const stretched = await subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ROUNDS },
    base,
    256,
  );
  const hkdf = await subtle.importKey("raw", stretched, "HKDF", false, [
    "deriveKey",
  ]);
  return subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(0),
      info: utf8.encode("fiasko account wrap v1"),
    },
    hkdf,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function aesEncrypt(key, bytes, aad) {
  const iv = randomBytes(12);
  const ct = await subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      ...(aad ? { additionalData: utf8.encode(aad) } : {}),
    },
    key,
    bytes,
  );
  return { iv: toBase64(iv), ct: toBase64(ct) };
}
async function aesDecrypt(key, box, aad) {
  try {
    return new Uint8Array(
      await subtle.decrypt(
        {
          name: "AES-GCM",
          iv: fromBase64(box.iv),
          ...(aad ? { additionalData: utf8.encode(aad) } : {}),
        },
        key,
        fromBase64(box.ct),
      ),
    );
  } catch {
    throw Error("Не вдалося розшифрувати дані.");
  }
}

export function importAesKey(raw, extractable = true) {
  return subtle.importKey(
    "raw",
    typeof raw === "string" ? fromBase64(raw) : raw,
    "AES-GCM",
    extractable,
    ["encrypt", "decrypt"],
  );
}
export async function newAesKey() {
  const raw = randomBytes(32);
  return { raw: toBase64(raw), key: await importAesKey(raw) };
}

// A JSON value sealed with a symmetric key. `aad` binds it to where it is stored
// (for example "questions/<id>"), so the server cannot swap records around.
export async function seal(key, value, aad) {
  return {
    v: VAULT_VERSION,
    ...(await aesEncrypt(key, utf8.encode(JSON.stringify(value)), aad)),
  };
}
export async function open(key, box, aad) {
  if (!box || box.v !== VAULT_VERSION) throw Error("Невідомий формат даних.");
  return JSON.parse(fromUtf8.decode(await aesDecrypt(key, box, aad)));
}
export async function sealBytes(key, bytes) {
  return aesEncrypt(key, bytes);
}
export async function openBytes(key, box) {
  return aesDecrypt(key, box);
}

// Sealing to the teacher's public key: ephemeral ECDH P-256, HKDF, AES-GCM.
// Cheap enough for weak phones: one key agreement per batch.
async function sharedKey(privateKey, publicKey, ephemeralRaw) {
  const bits = await subtle.deriveBits(
    { name: "ECDH", public: publicKey },
    privateKey,
    256,
  );
  const hkdf = await subtle.importKey("raw", bits, "HKDF", false, [
    "deriveKey",
  ]);
  return subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: ephemeralRaw,
      info: utf8.encode("fiasko sealed box v1"),
    },
    hkdf,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
export function importPublicKey(raw) {
  return subtle.importKey(
    "raw",
    typeof raw === "string" ? fromBase64(raw) : raw,
    { name: "ECDH", namedCurve: "P-256" },
    true,
    [],
  );
}
export async function sealTo(publicKey, value, aad) {
  const eph = await subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const ephemeralRaw = new Uint8Array(
    await subtle.exportKey("raw", eph.publicKey),
  );
  const key = await sharedKey(eph.privateKey, publicKey, ephemeralRaw);
  return {
    v: VAULT_VERSION,
    e: toBase64(ephemeralRaw),
    ...(await aesEncrypt(key, utf8.encode(JSON.stringify(value)), aad)),
  };
}
export async function openFrom(privateKey, box, aad) {
  if (!box || box.v !== VAULT_VERSION || !box.e)
    throw Error("Невідомий формат даних.");
  const ephemeralRaw = fromBase64(box.e);
  const key = await sharedKey(
    privateKey,
    await importPublicKey(ephemeralRaw),
    ephemeralRaw,
  );
  return JSON.parse(fromUtf8.decode(await aesDecrypt(key, box, aad)));
}

// Short fingerprint of the teacher's public key, carried in run links so a
// student's browser notices a substituted key.
export async function keyFingerprint(publicRaw) {
  const bytes = new Uint8Array(
    await subtle.digest(
      "SHA-256",
      typeof publicRaw === "string" ? fromBase64(publicRaw) : publicRaw,
    ),
  );
  return toBase64(bytes.slice(0, 16));
}

// First use: create the account key and the key pair, wrapped by the teacher key.
export async function createVault(teacherKey) {
  const salt = randomBytes(16);
  const wrap = await wrappingKey(teacherKey, salt);
  const account = await newAesKey();
  const pair = await subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const publicRaw = toBase64(await subtle.exportKey("raw", pair.publicKey));
  const privatePkcs8 = toBase64(
    await subtle.exportKey("pkcs8", pair.privateKey),
  );
  const record = {
    version: VAULT_VERSION,
    rounds: PBKDF2_ROUNDS,
    salt: toBase64(salt),
    account: await seal(wrap, account.raw, "account"),
    publicKey: publicRaw,
    privateKey: await seal(account.key, privatePkcs8, "private"),
  };
  return {
    record,
    vault: await vaultFrom(account.raw, privatePkcs8, publicRaw),
  };
}
// Both keys are made non-extractable: a page can use them, never read them,
// so they can be remembered on the device (app.js) without exposing them.
async function vaultFrom(accountRaw, privatePkcs8, publicRaw) {
  return {
    account: await importAesKey(accountRaw, false),
    privateKey: await subtle.importKey(
      "pkcs8",
      fromBase64(privatePkcs8),
      { name: "ECDH", namedCurve: "P-256" },
      false,
      ["deriveBits"],
    ),
    publicKey: publicRaw,
    fingerprint: await keyFingerprint(publicRaw),
  };
}
// Every later sign-in: unwrap the keys locally.
export async function unlockVault(teacherKey, record) {
  if (
    !record ||
    record.version !== VAULT_VERSION ||
    record.rounds < PBKDF2_ROUNDS
  )
    throw Error("Невідомий формат ключів.");
  const wrap = await wrappingKey(teacherKey, fromBase64(record.salt));
  let accountRaw;
  try {
    accountRaw = await open(wrap, record.account, "account");
  } catch {
    throw Error("Ключ не підходить до збережених даних.");
  }
  const account = await importAesKey(accountRaw);
  const privatePkcs8 = await open(account, record.privateKey, "private");
  return vaultFrom(accountRaw, privatePkcs8, record.publicKey);
}

// Pictures: sealed in chunks of 16 KiB so a learner's page can open and show
// each chunk as soon as it arrives. Layout per chunk: 4-byte length (big
// endian) of iv+ciphertext, 12-byte iv, ciphertext.
export async function sealChunks(key, bytes, size = 16384) {
  const parts = [];
  for (let at = 0; at < bytes.length; at += size) {
    const iv = randomBytes(12);
    const ct = new Uint8Array(
      await subtle.encrypt(
        { name: "AES-GCM", iv },
        key,
        bytes.subarray(at, at + size),
      ),
    );
    const head = new Uint8Array(4);
    new DataView(head.buffer).setUint32(0, 12 + ct.length);
    parts.push(head, iv, ct);
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
// Opens every complete chunk; `used` tells how many input bytes were consumed,
// so the caller keeps the rest until more bytes arrive.
export async function openChunks(key, bytes) {
  const parts = [];
  let at = 0;
  while (at + 4 <= bytes.length) {
    const n = new DataView(bytes.buffer, bytes.byteOffset + at, 4).getUint32(0);
    if (n < 28 || at + 4 + n > bytes.length) break;
    const iv = bytes.subarray(at + 4, at + 16);
    try {
      parts.push(
        new Uint8Array(
          await subtle.decrypt(
            { name: "AES-GCM", iv },
            key,
            bytes.subarray(at + 16, at + 4 + n),
          ),
        ),
      );
    } catch {
      throw Error("Не вдалося розшифрувати зображення.");
    }
    at += 4 + n;
  }
  const plain = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    plain.set(p, o);
    o += p.length;
  }
  return { plain, used: at };
}
