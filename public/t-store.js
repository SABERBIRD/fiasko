// The teacher's data on this device (docs/local-first.md).
// - Every change goes into this browser at once (IndexedDB), so a power cut
//   loses nothing.
// - The teacher's file holds the same data, encrypted with the account key:
//   saved at natural moments, opened in another browser or on another device.
// - Chrome and Edge on a computer keep writing into the file the teacher
//   chose; other browsers make a new copy in Downloads on each save.
function localDb(mode, fn) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("fiasko-local", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("data");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const t = db.transaction("data", mode);
      const r = fn(t.objectStore("data"));
      t.oncomplete = () => {
        db.close();
        resolve(r?.result);
      };
      t.onabort = t.onerror = () => {
        db.close();
        reject(t.error);
      };
    };
  });
}
const localGet = (key) => localDb("readonly", (s) => s.get(key));
const localPut = (key, value) => localDb("readwrite", (s) => s.put(value, key));
let sqliteModule = null;
async function loadSqlite() {
  if (!sqliteModule) {
    const { t: init } = await import("/sqlite3.mjs");
    sqliteModule = await init({ print: () => {}, printErr: () => {} });
  }
  return sqliteModule;
}
// profile: {name, vault, changed, saved, fileName}; vault is the wrapped key
// record (vault.js), which only the password opens.
let profile = null,
  local = null,
  savedState = "",
  persisting = null,
  fileHandle = null;
const fileHint =
  "Щоб відкрити тести на іншому пристрої чи в іншому браузері, збережіть їх у свій файл.";
async function loadProfile() {
  profile = (await localGet("profile").catch(() => null)) ?? null;
  fileHandle = (await localGet("fileHandle").catch(() => null)) ?? null;
  return profile;
}
async function saveProfile() {
  await localPut("profile", profile).catch(() => {});
}
// Starts the class server on this page with what this browser holds.
async function startLocal(saved) {
  const sqlite = await loadSqlite();
  saved ??= {
    home: await localGet("home").catch(() => null),
    rooms: (await localGet("rooms").catch(() => null)) ?? {},
  };
  local?.stop();
  local = LocalServer.localServer(sqlite, saved, persistSoon);
  savedState = local.written();
  keepAwake();
}
function persistSoon() {
  clearTimeout(persisting);
  persisting = setTimeout(persistNow, 600);
}
async function persistNow() {
  clearTimeout(persisting);
  persisting = null;
  if (!local) return;
  const state = local.written();
  if (state === savedState) return;
  const snap = local.snapshot();
  try {
    await localPut("home", snap.home);
    await localPut("rooms", snap.rooms);
    savedState = state;
    profile.changed = Date.now();
    await saveProfile();
  } catch {
    say("Браузер не дає зберігати дані. Збережіть їх у файл.");
  }
  paintSaveStatus();
  quietFileSave();
}
function unsaved() {
  return !!profile && (profile.changed ?? 0) > (profile.saved ?? 0);
}

// ---- The file ----
const fileMagic = "FIASKO\n";
function fileName() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `Фіаско ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}.fiasko`;
}
async function packBytes(parts) {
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
    direction === "in" ? window.CompressionStream : window.DecompressionStream;
  const stream = new Blob([bytes]).stream().pipeThrough(new Stream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
// The file: a readable header (name, time, the wrapped keys) and the data,
// encrypted with the account key.
async function fileBytes() {
  await persistNow();
  const snap = local.snapshot();
  const parts = [["home", snap.home]];
  for (const [id, bytes] of Object.entries(snap.rooms))
    parts.push(["room:" + id, bytes]);
  let plain = await packBytes(parts);
  const compressed = !!window.CompressionStream;
  if (compressed) plain = await squeeze(plain, "in");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealedData = new Uint8Array(
    await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: new TextEncoder().encode("fiasko-file-v1"),
      },
      keys.account,
      plain,
    ),
  );
  const header = new TextEncoder().encode(
    fileMagic +
      JSON.stringify({
        format: "fiasko",
        version: 1,
        name: profile.name,
        changed: profile.changed ?? Date.now(),
        vault: profile.vault,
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
function readFileHeader(bytes) {
  const magic = new TextEncoder().encode(fileMagic);
  if (!magic.every((b, i) => bytes[i] === b))
    throw Error("Це не файл Фіаско.");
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
async function openFileData(file, account) {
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
// Save into the chosen file where the browser allows (Chrome, Edge), else a
// new copy in Downloads. ask: the teacher pressed a button just now.
async function saveToFile({ ask = true } = {}) {
  if (!local || !keys) return false;
  const bytes = await fileBytes();
  if (window.showSaveFilePicker) {
    try {
      if (fileHandle) {
        let allowed = await fileHandle.queryPermission({ mode: "readwrite" });
        if (allowed !== "granted" && ask)
          allowed = await fileHandle.requestPermission({ mode: "readwrite" });
        if (allowed !== "granted") {
          if (!ask) return false;
          fileHandle = null;
        }
      }
      if (!fileHandle) {
        if (!ask) return false;
        fileHandle = await window.showSaveFilePicker({
          suggestedName: fileName(),
          types: [
            {
              description: "Файл Фіаско",
              accept: { "application/octet-stream": [".fiasko"] },
            },
          ],
        });
        await localPut("fileHandle", fileHandle).catch(() => {});
      }
      const w = await fileHandle.createWritable();
      await w.write(bytes);
      await w.close();
    } catch (e) {
      if (e?.name === "AbortError") return false;
      // The chosen file went away: start over with a new one.
      fileHandle = null;
      await localPut("fileHandle", null).catch(() => {});
      if (!ask) return false;
      throw Error("Не вдалося записати файл. Спробуйте ще раз.");
    }
  } else {
    if (!ask) return false;
    const url = URL.createObjectURL(
      new Blob([bytes], { type: "application/octet-stream" }),
    );
    const a = h("a", { href: url, download: fileName() });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  profile.saved = Math.max(profile.changed ?? 0, Date.now());
  await saveProfile();
  paintSaveStatus();
  return true;
}
// Chrome and Edge: once the teacher allowed it, changes go into the file
// quietly between the natural moments.
let quietTimer = null;
function quietFileSave() {
  if (!fileHandle || !window.showSaveFilePicker) return;
  clearTimeout(quietTimer);
  quietTimer = setTimeout(
    () => unsaved() && saveToFile({ ask: false }).catch(() => {}),
    5000,
  );
}
// The file picker: Chrome and Edge keep the handle to write back later.
async function pickFile() {
  if (window.showOpenFilePicker) {
    try {
      const [handle] = await window.showOpenFilePicker();
      return { file: await handle.getFile(), handle };
    } catch (e) {
      if (e?.name === "AbortError") return null;
    }
  }
  // Other browsers: a plain picker with no type filter, so iPhone, iPad and
  // Android show the file too.
  return new Promise((resolve) => {
    const input = h("input", { type: "file" });
    input.onchange = () =>
      resolve(input.files[0] ? { file: input.files[0] } : null);
    input.click();
  });
}

// ---- Status in the top bar: «Збережено у файл о …» or «Є незбережені зміни»
function saveStatus() {
  if (!profile) return null;
  const pending = unsaved();
  const text = pending
    ? "Є незбережені зміни"
    : profile.saved
      ? "Збережено у файл о " + timeOf(profile.saved)
      : "Ще не збережено у файл";
  const b = button(text, async () => {
    if (await saveToFile()) say("Збережено у файл.");
  });
  b.classList.add("save-state", pending ? "unsaved" : "saved");
  b.title = fileHint;
  return b;
}
function paintSaveStatus() {
  const old = document.querySelector("body > header .save-state");
  const fresh = saveStatus();
  if (old && fresh) old.replaceWith(fresh);
}
// Leaving with unsaved changes: the browser asks in its own words; if the
// teacher stays, our window offers to save.
window.addEventListener("beforeunload", (e) => {
  if (!keys || !unsaved()) return;
  e.preventDefault();
  e.returnValue = true;
  setTimeout(() => {
    if (keys && unsaved()) remindFile();
  }, 500);
});
// A window over the page (the same <dialog> as the question picker).
function modal(title, color, ...children) {
  const dialog = h("dialog", {
    class: "w",
    style: "max-width: 34rem; width: 95vw; padding: 0",
  });
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  dialog.append(win(title, color, ...children));
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, close };
}
function remindFile() {
  if (document.querySelector("dialog.remind-file")) return;
  const m = modal(
    "Не забудьте файл",
    2,
    el("p", "Останні зміни ще не у вашому файлі. Збережемо зараз?"),
    muted(
      "У браузері вони теж лишаються, тож без файлу нічого не зникне, поки ви не очистите дані браузера.",
    ),
    row(
      button(
        "Зберегти",
        async () => {
          if (await saveToFile()) m.close();
        },
        true,
      ),
      button("Не зараз", () => m.close()),
    ),
  );
  m.dialog.classList.add("remind-file");
}
// While a class runs, the screen stays on (where the browser allows).
let wakeLock = null;
async function keepAwake() {
  try {
    if (local?.live().length && document.visibilityState === "visible")
      wakeLock ??= await navigator.wakeLock?.request("screen");
  } catch {}
}
document.addEventListener("visibilitychange", () => {
  wakeLock = null;
  keepAwake();
  if (document.visibilityState === "hidden") persistNow();
});
