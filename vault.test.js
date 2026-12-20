import test from "node:test";
import assert from "node:assert/strict";
import {
  createVault,
  unlockVault,
  seal,
  open,
  sealTo,
  openFrom,
  importPublicKey,
  newAesKey,
  importAesKey,
  keyProof,
  keyFingerprint,
  sealBytes,
  sealChunks,
  openChunks,
  openBytes,
} from "./vault.js";
import { createHash } from "node:crypto";

const teacherKey = "Ab3dEf6hIj9kLm2nOp5qRs";

test("the teacher key creates and later unlocks the same vault", async () => {
  const { record, vault } = await createVault(teacherKey);
  assert.equal(record.rounds, 600000);
  assert.doesNotMatch(JSON.stringify(record), new RegExp(teacherKey));
  const again = await unlockVault(" " + teacherKey + "\n", record);
  const box = await seal(vault.account, { prompt: "Таємне питання" }, "q/1");
  assert.deepEqual(await open(again.account, box, "q/1"), {
    prompt: "Таємне питання",
  });
  assert.equal(again.fingerprint, vault.fingerprint);
  await assert.rejects(
    unlockVault("Zz3dEf6hIj9kLm2nOp5qRs", record),
    /Ключ не підходить/,
  );
});

test("a sealed record is bound to its place and cannot be read elsewhere", async () => {
  const { key } = await newAesKey();
  const box = await seal(key, { a: 1 }, "classes/a");
  await assert.rejects(open(key, box, "classes/b"), /розшифрувати/);
  const tampered = { ...box, ct: box.ct.slice(0, -2) + "AA" };
  await assert.rejects(open(key, tampered, "classes/a"), /розшифрувати/);
  assert.doesNotMatch(JSON.stringify(box), /"a"/);
});

test("students seal answers to the teacher's public key", async () => {
  const { vault } = await createVault(teacherKey);
  const publicKey = await importPublicKey(vault.publicKey);
  const box = await sealTo(publicKey, { answer: "1648" }, "attempt/7/item/0");
  assert.deepEqual(await openFrom(vault.privateKey, box, "attempt/7/item/0"), {
    answer: "1648",
  });
  await assert.rejects(
    openFrom(vault.privateKey, box, "attempt/8/item/0"),
    /розшифрувати/,
  );
  assert.equal(await keyFingerprint(vault.publicKey), vault.fingerprint);
});

test("sign-in proof is SHA-256 of the trimmed key, as the Worker expects", async () => {
  assert.equal(
    await keyProof(teacherKey + " "),
    createHash("sha256").update(teacherKey).digest("hex"),
  );
});

test("pictures are sealed as bytes with their own key", async () => {
  const { raw } = await newAesKey();
  const key = await importAesKey(raw);
  const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
  const box = await sealBytes(key, bytes);
  assert.deepEqual(await openBytes(key, box), bytes);
});

test("the Worker stores the wrapped keys once and never sees the key", async (t) => {
  const { start } = await import("./dev.js");
  const mf = await start(teacherKey);
  t.after(() => mf.dispose());
  const { origin } = await mf.ready;
  const post = (path, body, cookie = "", method = "POST") =>
    fetch(origin + "/api/teacher/" + path, {
      method,
      headers: { origin, cookie },
      body: JSON.stringify(body),
    });
  assert.equal((await post("session", { password: teacherKey })).status, 400);
  const login = await post("session", { proof: await keyProof(teacherKey) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const get = async () =>
    (
      await fetch(origin + "/api/teacher/vault", { headers: { cookie } })
    ).json();
  assert.deepEqual(await get(), {});
  const { record } = await createVault(teacherKey);
  assert.equal(
    (await post("vault", { vault: record }, cookie, "PUT")).status,
    201,
  );
  assert.equal(
    (await post("vault", { vault: record }, cookie, "PUT")).status,
    409,
  );
  const stored = (await get()).vault;
  assert.deepEqual(stored, record);
  const db = await mf.getD1Database("DB");
  const raw = (await db.prepare("SELECT data FROM vaults").first()).data;
  assert.doesNotMatch(raw, new RegExp(teacherKey));
  await unlockVault(teacherKey, stored);
});

test("pictures in chunks open piece by piece, as they arrive", async () => {
  const { key } = await newAesKey();
  const bytes = Uint8Array.from({ length: 40000 }, (_, i) => i % 251);
  const sealedBytes = await sealChunks(key, bytes);
  const half = await openChunks(key, sealedBytes.subarray(0, 20000));
  assert.equal(half.plain.length, 16384);
  assert.deepEqual(half.plain, bytes.subarray(0, 16384));
  const rest = await openChunks(key, sealedBytes.subarray(half.used));
  assert.deepEqual(new Uint8Array([...half.plain, ...rest.plain]), bytes);
});
