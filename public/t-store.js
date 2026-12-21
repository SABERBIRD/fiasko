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
      let t, r;
      try {
        t = db.transaction("data", mode);
        r = fn(t.objectStore("data"));
      } catch (e) {
        db.close();
        return reject(e);
      }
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
// Starts the class server on this page with what this browser holds, or
// with a file just opened.
let nextData = null;
async function startLocal(saved) {
  const sqlite = await loadSqlite();
  saved ??= nextData;
  nextData = null;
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
  keepAwake();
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
function fileName() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `Фіаско ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}.fiasko`;
}
async function fileBytes() {
  await persistNow();
  return packFile(local.snapshot(), keys.account, profile);
}
// A file opened in this browser becomes its data.
async function adoptFile(header, data, handle) {
  local?.stop();
  local = null;
  nextData = data;
  await localPut("home", data.home).catch(() => {});
  await localPut("rooms", data.rooms).catch(() => {});
  profile = {
    name: header.name,
    vault: header.vault,
    changed: header.changed,
    saved: header.changed,
  };
  await saveProfile();
  fileHandle = handle ?? null;
  await localPut("fileHandle", fileHandle).catch(() => {});
  pendingFile = null;
}
function download(bytes) {
  const url = URL.createObjectURL(
    new Blob([bytes], { type: "application/octet-stream" }),
  );
  const a = h("a", { href: url, download: fileName() });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
// A separate copy (before another file replaces this browser's data).
async function saveCopy() {
  if (local && keys) download(await fileBytes());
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
    download(bytes);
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
// Launching a class with changes not yet in the file: save first.
// Errors in the teacher's page are counted (stats.js); learners' pages hand
// theirs over during a lesson (local/host.js).
watchErrors();
globalThis.fiaskoReport = statsMerge;
// Finished days of use and error counts go to the site once a day, with the
// usage request the page makes anyway when possible (stats.js).
async function sendStats() {
  const days = statsTake();
  if (!days) return null;
  try {
    const res = await fetch("/api/usage", {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ days }),
    });
    if (!res.ok) return null;
    statsSent(days);
    return await res.json();
  } catch {
    return null;
  }
}
// The shared free limit (docs/architecture.md, «The shared free limit»):
// from 80% the teacher is warned before opening a class, from 95% no new
// class is opened today. Unknown numbers never stop a class.
async function limitCheck(learners) {
  let u = await sendStats();
  try {
    if (!u) {
      const res = await fetch("/api/usage", { credentials: "omit" });
      // Cloudflare itself refuses once the whole limit is used up.
      u = res.status === 429 ? { known: true, percent: 100 } : await res.json();
    }
  } catch {
    return true;
  }
  if (!u?.known || u.percent < 80) return true;
  const reset = new Date(
    u.reset ?? new Date().setUTCHours(24, 0, 0, 0),
  ).toLocaleTimeString("uk", { hour: "2-digit", minute: "2-digit" });
  return new Promise((resolve) => {
    const done = (answer) => {
      m.close();
      resolve(answer);
    };
    const m =
      u.percent >= 95
        ? modal(
            "відкрити вхід для учнів",
            2,
            el("p", h("b", null, "Сьогодні новий клас уже не відкрити.")),
            el(
              "p",
              "Спільний безкоштовний ліміт на сьогодні майже скінчився. Решту ми лишаємо для уроків, які вже йдуть, щоб їх не обірвати.",
            ),
            el(
              "p",
              "Новий клас можна відкрити після " +
                reset +
                ". Ваші тести й результати на місці.",
            ),
            row(button("Зрозуміло", () => done(false), true)),
          )
        : modal(
            "відкрити вхід для учнів",
            4,
            el(
              "p",
              h(
                "b",
                null,
                "Спільний безкоштовний ліміт на сьогодні майже вичерпано: всі вчителі разом використали " +
                  u.percent +
                  "%.",
              ),
            ),
            el(
              "p",
              "Урок для класу з " +
                learners +
                " учнів забере приблизно " +
                Math.max(0.1, (learners * 3 + 5) / 1000)
                  .toFixed(1)
                  .replace(".", ",") +
                "%.",
            ),
            el(
              "p",
              "Якщо ліміт скінчиться під час уроку, учні, які вже в тесті, пишуть далі. А той, хто закриє сторінку чи втратить зв’язок, зможе повернутися лише після " +
                reset +
                ".",
            ),
            row(
              button("Відкрити вхід для учнів", () => done(true), true),
              button("Скасувати", () => done(false)),
            ),
          );
    m.dialog.addEventListener("cancel", () => resolve(false));
  });
}
function saveBeforeStart(title, facts) {
  if (!unsaved()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const m = modal(
      title.length > 40 ? title.slice(0, 39) + "…" : title,
      1,
      h(
        "dl",
        { class: "facts" },
        ...facts.flatMap(([k, v]) => [el("dt", k), el("dd", v)]),
      ),
      el(
        "p",
        "Перед стартом збережемо все у ваш файл, щоб результати класу точно не загубилися.",
      ),
      row(
        button(
          "Зберегти і почати",
          async () => {
            if (await saveToFile()) {
              m.close();
              resolve(true);
            }
          },
          true,
        ),
        button("Скасувати", () => {
          m.close();
          resolve(false);
        }),
      ),
    );
    m.dialog.addEventListener("cancel", () => resolve(false));
  });
}
// The class screen when time is up and the results are not in the file yet.
function unsavedResults() {
  if (!unsaved()) return null;
  return h(
    "div",
    { class: "row unsaved-line" },
    el("span", "Результати ще не збережено у файл."),
    button(
      "Зберегти",
      async () => {
        if (await saveToFile()) say("Збережено у файл.");
      },
      true,
    ),
  );
}
// Phones and tablets, iPads that call themselves a Mac included.
function onPhoneOrTablet() {
  return (
    navigator.userAgentData?.mobile === true ||
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}
// While a class runs, the screen stays on (where the browser allows).
let wakeLock = null;
async function keepAwake() {
  try {
    if (local?.running() && document.visibilityState === "visible")
      wakeLock ??= await navigator.wakeLock?.request("screen");
    else if (wakeLock && !local?.running()) {
      const held = wakeLock;
      wakeLock = null;
      await held.release();
    }
  } catch {}
}
window.addEventListener("online", () => local?.host.wake());
document.addEventListener("visibilitychange", () => {
  wakeLock = null;
  keepAwake();
  if (document.visibilityState === "visible") local?.host.wake();
  if (document.visibilityState === "hidden") persistNow();
});
window.addEventListener("pagehide", () => persistNow());
