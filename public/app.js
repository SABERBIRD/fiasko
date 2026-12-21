// Shared page helpers. Everything before "async function api(" is also part
// of the student page (build.js), so keep it free of teacher-only code.
const section = document.querySelector("section"),
  status = document.querySelector("[role=status]");
const system = window.matchMedia?.("(prefers-color-scheme: light)");
function savedTheme() {
  try {
    return localStorage.theme || "auto";
  } catch {
    return "auto";
  }
}
function paint(choice = savedTheme()) {
  document.documentElement.dataset.theme =
    choice === "auto" ? (system?.matches ? "light" : "dark") : choice;
}
system?.addEventListener?.("change", () => paint());
paint();

function el(tag, ...children) {
  const node = document.createElement(tag);
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
}
// h("div", {class: "row", onclick, "aria-label": "…"}, ...children)
function h(tag, props, ...children) {
  const node = el(tag, ...children);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "style") node.style.cssText = v;
    else if (k.startsWith("on")) node[k] = v;
    else if (k in node && typeof v !== "string") node[k] = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  return node;
}
function row(...items) {
  return h("div", { class: "row" }, ...items);
}
function label(text, input) {
  return el("label", text, input);
}
function field(value = "", type = "text") {
  const input = el(type === "textarea" ? "textarea" : "input");
  if (type !== "textarea") input.type = type;
  if (type === "checkbox" || type === "radio") input.checked = !!value;
  else input.value = value ?? "";
  return input;
}
function select(values, current) {
  const s = el("select");
  for (const [value, text] of Object.entries(values))
    s.add(new Option(text, value));
  if (current !== undefined) s.value = current;
  return s;
}
function say(text) {
  status.textContent = text || "";
  if (text) status.scrollIntoView({ block: "nearest" });
}
function action(fn) {
  return async (event) => {
    event?.preventDefault?.();
    say("");
    try {
      await fn(event);
    } catch (error) {
      say(error.message);
    }
  };
}
function button(text, fn, primary = false, props = {}) {
  const b = h("button", { type: "button", ...props }, text);
  b.onclick = action(fn);
  if (primary) b.classList.add("primary");
  return b;
}
function form(text, fn, ...items) {
  const submit = h("button", { type: "submit" }, text);
  const f = el("form", ...items, submit);
  f.onsubmit = action(async () => {
    submit.disabled = true;
    try {
      await fn();
    } finally {
      submit.disabled = false;
    }
  });
  return f;
}
// A retro window (docs/design.md, Components): coloured title bar with
// decorative dots that are not buttons.
function win(title, color = 1, ...children) {
  const dots = h(
    "span",
    { class: "dots", "aria-hidden": "true" },
    el("i"),
    el("i"),
    el("i"),
  );
  const body = h("div", { class: "wb" }, ...children);
  return h(
    "section",
    { class: "w", "aria-label": title },
    h("div", { class: "tb t" + color }, el("span", title), dots),
    body,
  );
}
function stack(...children) {
  return h("div", { class: "stack" }, ...children);
}
function muted(text, tag = "p") {
  return h(tag, { class: "mut" }, text);
}
// Ukrainian plural: 1 питання, 2 питання, 5 питань.
function countText(n, one, few, many) {
  const tens = n % 100,
    last = n % 10;
  const word =
    tens > 10 && tens < 20
      ? many
      : last === 1
        ? one
        : last >= 2 && last <= 4
          ? few
          : many;
  return n + " " + word;
}
function clock(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
function timeOf(t) {
  return new Date(t).toLocaleTimeString("uk", {
    hour: "2-digit",
    minute: "2-digit",
  });
}
// Fallbacks for Safari before 15.4 and 16 (iOS 15 phones are still common in classrooms).
function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const x = [...b].map((v) => v.toString(16).padStart(2, "0")).join("");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
function timeoutSignal(ms) {
  if (AbortSignal.timeout) return AbortSignal.timeout(ms);
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}
// Opens a sealed picture as it arrives and shows the part already received.
// The frame keeps the picture's size from the start, so nothing jumps.
function pictureFrame(image, fetchBytes) {
  const frame = h("div", {
    class: "pic",
    style: `aspect-ratio: ${image.w} / ${image.h}; max-width: ${image.w}px`,
  });
  const img = h("img", { alt: image.alt || "" });
  frame.append(img);
  let stopped = false,
    url = null;
  (async () => {
    const key = await importAesKey(image.key);
    let have = new Uint8Array(0),
      shown = new Uint8Array(0),
      wait = 1000;
    for (;;) {
      if (stopped || (!frame.isConnected && have.length)) return;
      try {
        const { bytes, total } = await fetchBytes(image.id, have.length);
        const all = new Uint8Array(have.length + bytes.length);
        all.set(have);
        all.set(bytes, have.length);
        have = all;
        const opened = await openChunks(key, have);
        if (opened.plain.length > shown.length) {
          shown = opened.plain;
          if (url) URL.revokeObjectURL(url);
          url = URL.createObjectURL(
            new Blob([shown], { type: image.type || "image/jpeg" }),
          );
          img.src = url;
        }
        if (have.length >= total) {
          frame.classList.add("loaded");
          return;
        }
        wait = 1000;
      } catch {
        // Keep trying until the picture is here: slow networks recover.
        await new Promise((r) => setTimeout(r, wait));
        wait = Math.min(30000, wait * 2);
      }
    }
  })();
  frame.stop = () => (stopped = true);
  return frame;
}
async function api(path, method = "GET", body) {
  const res = await fetch("/api/teacher/" + path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw Error("Немає зв’язку із сервером.");
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && path !== "session") login();
    throw Object.assign(Error(data.error || "Помилка сервера."), {
      code: res.status,
    });
  }
  return data;
}
async function teacherBytes(id, from) {
  const res = await fetch("/api/teacher/media/" + id);
  if (!res.ok) throw Error("Зображення недоступне.");
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { bytes: bytes.subarray(from), total: bytes.length };
}

// ---- Sealed documents, opened in memory after sign-in ----
let keys = null;
const store = {
  questions: new Map(),
  classes: new Map(),
  tests: new Map(),
  settings: new Map(),
};
async function loadStore() {
  for (const m of Object.values(store)) m.clear();
  for (const d of await api("docs")) {
    try {
      const value = await open(keys.account, d.data, d.kind + "/" + d.id);
      store[d.kind].set(d.id, {
        id: d.id,
        revision: d.revision,
        created: d.created,
        updated: d.updated,
        value,
      });
    } catch {
      // A record that does not open is skipped rather than breaking the page.
    }
  }
}
// changes: [{kind, id, value}] or {kind, id, archived: true}; all or nothing.
async function saveDocs(changes) {
  const writes = [];
  for (const c of changes) {
    const old = store[c.kind].get(c.id);
    writes.push(
      c.archived
        ? { kind: c.kind, id: c.id, revision: old.revision, archived: true }
        : {
            kind: c.kind,
            id: c.id,
            revision: old?.revision ?? 0,
            data: await seal(keys.account, c.value, c.kind + "/" + c.id),
          },
    );
  }
  for (let i = 0; i < writes.length; i += 400) {
    const part = writes.slice(i, i + 400);
    const { revisions } = await api("docs", "POST", { writes: part });
    part.forEach((w, j) => {
      const c = changes[i + j];
      if (w.archived) store[c.kind].delete(c.id);
      else
        store[c.kind].set(c.id, {
          ...store[c.kind].get(c.id),
          id: c.id,
          revision: revisions[j],
          created: store[c.kind].get(c.id)?.created ?? Date.now(),
          updated: Date.now(),
          value: c.value,
        });
    });
  }
}
function settings() {
  return {
    launch: {
      minutes: 30,
      perStudent: 0,
      shuffle: true,
      back: true,
      summary: true,
      joinMinutes: 10,
      limit: 1,
      record: true,
      observe: false,
      mask: false,
    },
    retention: 30,
    ...store.settings.get("main")?.value,
  };
}

// ---- Pictures: resized, sealed in chunks with their own key, uploaded ----
async function uploadPicture(file, alt = "") {
  if (file.size > 10485760) throw Error("Файл має бути до 10 МіБ.");
  const image = await createImageBitmap(file).catch(() => {
    throw Error("Не вдалося прочитати зображення.");
  });
  let blob, w, hgt;
  try {
    const canvas = el("canvas");
    for (
      let scale = Math.min(1, 1600 / Math.max(image.width, image.height));
      ;
      scale *= 0.8
    ) {
      w = canvas.width = Math.max(1, Math.round(image.width * scale));
      hgt = canvas.height = Math.max(1, Math.round(image.height * scale));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, hgt);
      ctx.drawImage(image, 0, 0, w, hgt);
      // JPEG shows from the top while it is still arriving.
      blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.85));
      if (!blob) throw Error("Не вдалося обробити зображення.");
      if (blob.size <= 250000) break;
    }
  } finally {
    image.close?.();
  }
  const k = await newAesKey();
  const sealedBytes = await sealChunks(
    k.key,
    new Uint8Array(await blob.arrayBuffer()),
  );
  const id = uuid().replaceAll("-", "");
  const res = await fetch("/api/teacher/media/" + id, {
    method: "PUT",
    body: sealedBytes,
  });
  if (!res.ok)
    throw Error(
      (await res.json().catch(() => ({}))).error ||
        "Не вдалося завантажити зображення.",
    );
  return { id, key: k.raw, w, h: hgt, alt, type: "image/jpeg" };
}

// ---- Sign-in ----
let generation = 0;
async function unlock(teacherKey) {
  const { vault } = await api("vault");
  if (vault) keys = await unlockVault(teacherKey, vault);
  else {
    const made = await createVault(teacherKey);
    await api("vault", "PUT", { vault: made.record });
    keys = made.vault;
  }
}
// ---- Keys remembered on this device (docs/encryption.md, "Staying signed in")
// The unwrapped keys are non-extractable CryptoKeys kept in IndexedDB: this
// page can use them after a reload, but no script can read them out.
function keyStore(mode, fn) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("fiasko-teacher", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("keys");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const t = db.transaction("keys", mode);
      const r = fn(t.objectStore("keys"));
      t.oncomplete = () => {
        db.close();
        resolve(r.result);
      };
      t.onabort = () => {
        db.close();
        reject(t.error);
      };
    };
  });
}
const rememberedKeys = () => keyStore("readonly", (s) => s.get("vault"));
const rememberKeys = (v) => keyStore("readwrite", (s) => s.put(v, "vault"));
const forgetKeys = () =>
  keyStore("readwrite", (s) => s.delete("vault")).catch(() => {});
async function enter() {
  await loadStore();
  say("");
  paint(settings().theme ?? savedTheme());
  go(location.hash || "#/tests");
}
async function login() {
  const ticket = ++generation;
  keys = null;
  header();
  // A remembered device opens straight away while its session lasts.
  const saved = await rememberedKeys().catch(() => null);
  if (ticket !== generation) return;
  if (saved?.account && saved.privateKey) {
    const res = await fetch("/api/teacher/session").catch(() => null);
    if (ticket !== generation) return;
    if (res?.ok) {
      keys = saved;
      try {
        return await enter();
      } catch (e) {
        keys = null;
        say(e.message);
      }
    }
  }
  const password = field("", "password");
  password.autocomplete = "current-password";
  const forget = field(false, "checkbox");
  const signIn = form(
    "Увійти",
    async () => {
      say("Відкриваємо зашифровані дані…");
      const remember = !forget.checked;
      await api("session", "POST", {
        proof: await keyProof(password.value),
        remember,
      });
      await unlock(password.value);
      password.value = "";
      if (remember) await rememberKeys(keys).catch(() => {});
      else await forgetKeys();
      await enter();
    },
    label("Ключ учителя", password),
    h(
      "label",
      { class: "inline" },
      forget,
      "Не запам’ятовувати на цьому пристрої",
    ),
  );
  signIn.classList.add("bare");
  const box = win(
    "вхід для вчителя",
    1,
    signIn,
    muted(
      "Дані зашифровані вашим ключем. Сервер не бачить ні питань, ні відповідей учнів. Якщо ключ загубити, дані не повернути. На чужому комп’ютері поставте галочку, щоб ключ не лишився на ньому.",
    ),
  );
  box.style.cssText = "max-width: 28rem; margin: 2rem auto";
  section.replaceChildren(box);
}

// ---- Header and navigation ----
const gear =
  '<svg viewBox="0 0 24 24" aria-hidden="true" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"></circle><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"></path></svg>';
function header(current, sub = "") {
  const top = document.querySelector("body > header");
  const logo = h("a", { class: "logo", href: "#/tests" }, "ФІАСКО");
  if (!keys) return top.replaceChildren(logo);
  const tabs = h("nav", { "aria-label": "Розділи" });
  for (const [name, href] of [
    ["Тести", "#/tests"],
    ["Класи", "#/classes"],
    ["Питання", "#/bank"],
  ])
    tabs.append(
      h("a", { href, "aria-current": name === current ? "page" : null }, name),
    );
  const settingsLink = h("a", {
    class: "b",
    href: "#/settings",
    "aria-label": "Налаштування",
    "aria-current": current === "Налаштування" ? "page" : null,
    style: "padding: 0 10px",
  });
  settingsLink.innerHTML = gear;
  top.replaceChildren(
    logo,
    tabs,
    h(
      "div",
      { class: "row" },
      h("span", { class: "mut mono", style: "font-size: .875rem" }, sub),
      settingsLink,
    ),
  );
}
function subTabs(current) {
  return h(
    "nav",
    { class: "sub", "aria-label": "Тести" },
    ...[
      ["Мої тести", "#/tests"],
      ["Проведені", "#/runs"],
    ].map(([name, href]) =>
      h(
        "a",
        {
          class: "tab",
          href,
          "aria-current": name === current ? "page" : null,
        },
        name,
      ),
    ),
  );
}
function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}
// Each screen registers itself here: routes.name = async (ticket, ...args).
const routes = {};
let leaving = null;
async function route() {
  if (!keys) return login();
  const ticket = ++generation;
  leaving?.();
  leaving = null;
  say("");
  const [name, ...args] = location.hash.replace(/^#\/?/, "").split("/");
  const screen = routes[name] || routes.tests;
  try {
    await screen(ticket, ...args.map(decodeURIComponent));
  } catch (e) {
    say(e.message);
  }
}
window.addEventListener("hashchange", () => keys && route());
// Screens call this when the screen is replaced, to stop timers and sockets.
function onLeave(fn) {
  const previous = leaving;
  leaving = () => {
    previous?.();
    fn();
  };
}
function show(current, sub, ...children) {
  header(current, sub);
  section.replaceChildren(...children);
}
// build.js calls login() after every screen has registered its route.
