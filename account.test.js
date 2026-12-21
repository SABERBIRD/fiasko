import test from "node:test";
import assert from "node:assert/strict";
import initSqlite from "@sqlite.org/sqlite-wasm";
import kit from "./testkit.js";
import "./build.js";
const local = await import("./dist/local.mjs");

// docs/local-first.md: the teacher's own password wraps the keys; the file
// holds the records and class rooms sealed with the account key.
test("the teacher's file opens only with the password and brings everything back", async (t) => {
  const sqlite = await initSqlite({ print: () => {}, printErr: () => {} });
  const password = "Вишня-2026 весна";
  const { record, vault } = await kit.createVault(password);
  const server = local.localServer(sqlite, null);
  t.after(() => server.stop());
  const q = { type: "written", prompt: "Таємне питання про Хмельницького" };
  const saved = await server.request("docs", "POST", {
    writes: [
      {
        kind: "questions",
        id: "q1",
        revision: 0,
        data: await kit.seal(vault.account, q, "questions/q1"),
      },
    ],
  });
  assert.equal(saved.status, 200);
  const meta = {
    name: "Олена Петрівна",
    changed: 1766300000000,
    vault: record,
  };
  const bytes = await kit.packFile(server.snapshot(), vault.account, meta);

  // Anyone can see whose file it is and when it changed, nothing more.
  const file = kit.readFileHeader(bytes);
  assert.equal(file.header.name, "Олена Петрівна");
  assert.equal(file.header.changed, 1766300000000);
  assert.doesNotMatch(Buffer.from(bytes).toString("latin1"), /Хмельниц/);
  assert.doesNotMatch(Buffer.from(bytes).toString("utf8"), /Хмельниц/);

  // A wrong password does not open the keys.
  await assert.rejects(
    kit.unlockVault("вишня", file.header.vault),
    /Пароль не підходить/,
  );
  const keys = await kit.unlockVault(password, file.header.vault);
  const data = await kit.openFile(file, keys.account);
  const again = local.localServer(sqlite, data);
  t.after(() => again.stop());
  const docs = await (await again.request("docs")).json();
  assert.equal(docs.length, 1);
  assert.deepEqual(
    await kit.open(keys.account, docs[0].data, "questions/q1"),
    q,
  );

  // A changed byte is noticed; other files are not taken for ours.
  const broken = bytes.slice();
  broken[broken.length - 5] ^= 1;
  await assert.rejects(
    kit.openFile(kit.readFileHeader(broken), keys.account),
    /пошкоджений/,
  );
  assert.throws(
    () => kit.readFileHeader(new TextEncoder().encode("PK\x03\x04")),
    /не файл Фіаско/,
  );
  const newer = new TextEncoder().encode(
    'FIASKO\n{"format":"fiasko","version":2,"vault":{}}\n',
  );
  assert.throws(() => kit.readFileHeader(newer), /новішою версією/);
});
