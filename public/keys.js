// Teacher keys (encryption stage 1, docs/encryption.md). Runs in the teacher's
// browser. The server receives only derived authentication values and keys
// wrapped here; it never sees the password, the recovery phrase or a raw key.
const utf8 = new TextEncoder();
const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toHex = (bytes) =>
  [...bytes].map((x) => x.toString(16).padStart(2, "0")).join("");
const fromHex = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16));
const phraseAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const accountUsages = ["encrypt", "decrypt", "wrapKey", "unwrapKey"];

export async function secretKeys(bits) {
  const base = await crypto.subtle.importKey("raw", bits, "HKDF", false, [
    "deriveBits",
    "deriveKey",
  ]);
  const params = (info) => ({
    name: "HKDF",
    hash: "SHA-256",
    salt: new Uint8Array(32),
    info: utf8.encode(info),
  });
  return {
    auth: toB64(
      await crypto.subtle.deriveBits(params("fiasko auth v1"), base, 256),
    ),
    wrap: await crypto.subtle.deriveKey(
      params("fiasko wrap v1"),
      base,
      { name: "AES-GCM", length: 256 },
      false,
      ["wrapKey", "unwrapKey"],
    ),
  };
}
export function newKdf() {
  return {
    name: "PBKDF2",
    hash: "SHA-256",
    iterations: 600000,
    salt: toHex(crypto.getRandomValues(new Uint8Array(16))),
  };
}
export async function passwordKeys(password, kdf) {
  const base = await crypto.subtle.importKey(
    "raw",
    utf8.encode(password.normalize()),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: fromHex(kdf.salt),
      iterations: kdf.iterations,
    },
    base,
    256,
  );
  return secretKeys(bits);
}
// 20 random bytes as 32 Crockford base32 characters in groups of four.
export function newPhrase() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let bits = "";
  for (const b of bytes) bits += b.toString(2).padStart(8, "0");
  let text = "";
  for (let i = 0; i < 160; i += 5)
    text += phraseAlphabet[parseInt(bits.slice(i, i + 5), 2)];
  return text.match(/.{4}/g).join("-");
}
export function phraseBytes(phrase) {
  const text = String(phrase)
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (text.length !== 32 || /U/.test(text))
    throw Error("Фраза відновлення має 32 знаки, наприклад ABCD-1234-…");
  let bits = "";
  for (const c of text)
    bits += phraseAlphabet.indexOf(c).toString(2).padStart(5, "0");
  return Uint8Array.from(bits.match(/.{8}/g), (b) => parseInt(b, 2));
}
export function recoveryKeys(phrase) {
  return secretKeys(phraseBytes(phrase));
}
async function sealKey(format, key, wrap) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return {
    iv: toB64(iv),
    data: toB64(
      await crypto.subtle.wrapKey(format, key, wrap, { name: "AES-GCM", iv }),
    ),
  };
}
export async function openAccountKey(sealed, wrap, extractable = false) {
  try {
    return await crypto.subtle.unwrapKey(
      "raw",
      fromB64(sealed.data),
      wrap,
      { name: "AES-GCM", iv: fromB64(sealed.iv) },
      { name: "AES-GCM" },
      extractable,
      accountUsages,
    );
  } catch {
    throw Error("Не вдалося відкрити ключі. Перевірте пароль або фразу.");
  }
}
// Everything a new account needs. The caller sends `request` to the server
// and must show `phrase` to the teacher once.
export async function createKeys(password) {
  const phrase = newPhrase(),
    kdf = newKdf();
  const [pw, rk] = await Promise.all([
    passwordKeys(password, kdf),
    recoveryKeys(phrase),
  ]);
  const accountKey = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    accountUsages,
  );
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveKey", "deriveBits"],
  );
  const keys = {
    version: 1,
    byPassword: await sealKey("raw", accountKey, pw.wrap),
    byRecovery: await sealKey("raw", accountKey, rk.wrap),
    privateKey: await sealKey("pkcs8", pair.privateKey, accountKey),
    publicKey: toB64(await crypto.subtle.exportKey("spki", pair.publicKey)),
  };
  return {
    phrase,
    request: { kdf, auth: pw.auth, recovery: rk.auth, keys },
  };
}
// Non-extractable keys for use during the session.
export async function unlockKeys(keys, wrap, copy = "byPassword") {
  const accountKey = await openAccountKey(keys[copy], wrap);
  const privateKey = await crypto.subtle
    .unwrapKey(
      "pkcs8",
      fromB64(keys.privateKey.data),
      accountKey,
      { name: "AES-GCM", iv: fromB64(keys.privateKey.iv) },
      { name: "ECDH", namedCurve: "P-256" },
      false,
      ["deriveKey", "deriveBits"],
    )
    .catch(() => {
      throw Error("Ключі пошкоджено.");
    });
  return { accountKey, privateKey, publicKey: keys.publicKey };
}
// New password: re-wrap the account key, keep the other copies.
export async function rewrapPassword(keys, accountKey, password) {
  const kdf = newKdf(),
    pw = await passwordKeys(password, kdf);
  return {
    kdf,
    auth: pw.auth,
    keys: { ...keys, byPassword: await sealKey("raw", accountKey, pw.wrap) },
  };
}
// New recovery phrase: re-wrap the backup copy.
export async function rewrapRecovery(keys, accountKey) {
  const phrase = newPhrase(),
    rk = await recoveryKeys(phrase);
  return {
    phrase,
    recovery: rk.auth,
    keys: { ...keys, byRecovery: await sealKey("raw", accountKey, rk.wrap) },
  };
}
