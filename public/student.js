// The learner's page (docs/design.md, Question blocks; docs/encryption.md).
// Answers are recorded locally first, sealed to the teacher's public key and
// sent over the class socket or, failing that, over HTTP.
const hashParts = parseRunLink(location.hash);
const link = hashParts.link;
const storageKey = "fiasko:" + link;
let token,
  attemptKeyRaw,
  db,
  local,
  view,
  bundle,
  publicKey,
  clockBase,
  busy = false,
  stopped = false,
  locked = false;
let segment = uuid(),
  seq = 0,
  dirty = false,
  remaining,
  card,
  network;
const indicator = h("p", {
  role: "status",
  class: "mut mono",
  style: "font-size: .8rem",
});
const timer = h("span", {
  class: "crt",
  style: "padding: 4px 10px; font-size: 1.1rem",
  "aria-live": "off",
});
const sealedAnswers = new Map(); // qid -> {json, box}

// ---- The link to the teacher's page (link.js, docs/local-first.md) ----
// The class runs on the teacher's device. The page meets it at the class
// link's meeting point and talks to it directly when the network allows.
// Until the learner has a seat (token) there is nothing to ask again.
const channel = guestLink(link, {
  onpoke: () => token && schedule(0),
  onstate: (on) => {
    if (on && token && !stopped) schedule(0);
  },
});
// Use and error counts of this page go to the teacher's page during the
// lesson, never to the site directly (stats.js).
statsPrefix = "учень · ";
watchErrors();
countDevice();
setInterval(() => {
  if (!token || !channel.host) return;
  const days = statsTake(true);
  if (days)
    request("report", { days }).then(
      () => statsSent(days),
      () => {},
    );
}, 120000);
async function request(route, data) {
  let m;
  try {
    m = await channel.request(route, data, data.media ? 30000 : 15000);
  } catch {
    throw Error(
      channel.host
        ? "Немає зв’язку. Дані ще не отримано."
        : "Комп’ютер учителя зараз не на зв’язку. Відповіді збережено на телефоні.",
    );
  }
  if (m.status >= 400)
    throw Object.assign(
      Error(m.data?.error || "Помилка на комп’ютері вчителя."),
      {
        code: m.status,
      },
    );
  return m.data;
}

// ---- Local storage on the device ----
let storageFailed = false;
function storageWarning() {
  if (!storageFailed && local && !stopped) schedule(400);
  storageFailed = true;
  say("Локальне збереження недоступне. Не закривайте сторінку.");
}
function transaction(mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction("drafts", mode);
    const r = fn(t.objectStore("drafts"));
    t.oncomplete = () => resolve(r.result);
    t.onabort = () => reject(t.error);
  });
}
async function persist() {
  if (!db || !local) return;
  try {
    await transaction("readwrite", (store) => store.put(local, token));
  } catch {
    storageWarning();
  }
}

// ---- Recording ----
function now() {
  return view.now + performance.now() - clockBase;
}
function currentItem() {
  return view.plan[local.position];
}
function record(kind, payload = {}) {
  if (!view?.plan || !local || locked || stopped) return;
  if (
    bundle &&
    bundle.record === false &&
    !["start", "resume", "submit", "timeout"].includes(kind)
  )
    return;
  local.events.push({
    seq: ++seq,
    segment,
    ms: Math.round(performance.now()),
    elapsed: Math.max(0, Math.round(now() - (view.started ?? view.now))),
    q: currentItem()?.id,
    kind,
    ...payload,
  });
  if (local.events.length > 10000)
    local.events = [
      ...local.events.slice(0, local.chunk?.count ?? 0),
      { seq: ++seq, segment, ms: Math.round(performance.now()), kind: "gap" },
    ];
  local.seq = seq;
  local.dirty = true;
  dirty = true;
  persist();
  if (!storageFailed) planSend(kind);
}
// Send when something real happened: an answer a few seconds after the last
// change (at most every 10 s while typing), leaving the tab and finishing at once.
const sendNow = new Set(["submit", "timeout"]),
  sendSoon = new Set(["edit", "toggle", "clear", "point", "pair"]);
let firstUnsent = 0;
function planSend(kind) {
  if (stopped || failures) return;
  if (
    sendNow.has(kind) ||
    (kind === "visibility" && document.visibilityState === "hidden")
  ) {
    firstUnsent = 0;
    return schedule(0);
  }
  if (!sendSoon.has(kind)) return;
  const t = Date.now();
  firstUnsent ||= t;
  schedule(Math.max(0, Math.min(3000, firstUnsent + 10000 - t)));
}
let profileInfo = {};
function browserProfile({ scope, history }) {
  try {
    const prefix = "fiasko-profile:";
    for (const old of Object.keys(localStorage).filter((k) =>
      k.startsWith(prefix),
    ))
      if (JSON.parse(localStorage.getItem(old))?.expires <= Date.now())
        localStorage.removeItem(old);
    const key = prefix + scope;
    let entry = JSON.parse(localStorage.getItem(key));
    if (!entry || entry.expires <= Date.now()) {
      const expiry = new Date();
      if (history) expiry.setUTCMonth(expiry.getUTCMonth() + 6);
      else expiry.setUTCDate(expiry.getUTCDate() + 1);
      entry = { profile: uuid(), expires: +expiry };
      localStorage.setItem(key, JSON.stringify(entry));
    }
    return { scope, profile: entry.profile };
  } catch {
    return {};
  }
}

// ---- Pictures: kept sealed on the device, opened as they arrive ----
const pictureBytes = new Map(); // id -> Uint8Array received so far
const pictureTotal = new Map();
async function studentBytes(id, from) {
  if (!pictureBytes.has(id) && db) {
    const saved = await transaction("readonly", (s) =>
      s.get("image:" + token + ":" + id),
    ).catch(() => null);
    if (saved) {
      pictureBytes.set(id, saved);
      pictureTotal.set(id, saved.length);
    }
  }
  const have = pictureBytes.get(id) ?? new Uint8Array(0);
  if (pictureTotal.get(id) === have.length && have.length)
    return { bytes: have.subarray(from), total: have.length };
  if (have.length > from)
    return {
      bytes: have.subarray(from),
      total: pictureTotal.get(id) ?? Infinity,
    };
  const got = await request("attempt", { token, media: id, from: have.length });
  if (typeof got.b64 !== "string") throw Error("Зображення недоступне.");
  const total = +got.total;
  const part = Uint8Array.from(atob(got.b64), (c) => c.charCodeAt(0));
  const all = new Uint8Array(have.length + part.length);
  all.set(have);
  all.set(part, have.length);
  pictureBytes.set(id, all);
  pictureTotal.set(id, total);
  if (all.length >= total && db)
    transaction("readwrite", (s) =>
      s.put(all, "image:" + token + ":" + id),
    ).catch(() => {});
  return { bytes: all.subarray(from), total };
}
async function preloadPictures() {
  const ids = [...new Set(view.plan.flatMap((p) => p.media))];
  for (const id of ids) {
    for (let wait = 1000; !stopped; wait = Math.min(30000, wait * 2)) {
      try {
        let got = await studentBytes(id, 0);
        while (pictureBytes.get(id).length < got.total)
          got = await studentBytes(id, pictureBytes.get(id).length);
        break;
      } catch {
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  }
}
async function clearPictures() {
  pictureBytes.clear();
  const prefix = "image:" + token + ":";
  if (db)
    await transaction("readwrite", (s) =>
      s.delete(IDBKeyRange.bound(prefix, prefix + "~")),
    ).catch(() => {});
}

// ---- Screens ----
function phone(...children) {
  section.replaceChildren(h("div", { class: "phone" }, ...children));
}
function topBar(withTimer = true) {
  return h(
    "div",
    { class: "row", style: "justify-content: space-between; min-height: 40px" },
    h("span", { class: "logo", style: "font-size: .9rem" }, "ФІАСКО"),
    withTimer
      ? timer
      : h(
          "span",
          { class: "mut mono", style: "font-size: .8rem" },
          bundle?.name ?? "",
        ),
  );
}
async function join() {
  const first = await request("join", { link });
  bundle = await openStudentBundle(
    hashParts.runKey,
    first.student,
    hashParts.fingerprint,
  );
  const names = h("div", {
    class: "choices",
    role: "radiogroup",
    "aria-label": "Ваше ім’я",
  });
  let seat = null;
  for (const s of bundle.roster) {
    const input = h("input", { type: "radio", name: "who", value: s.seat });
    input.onchange = () => (seat = s.seat);
    names.append(h("label", { class: "choice" }, input, s.label));
  }
  const confirmButton = button(
    "Це я",
    async () => {
      if (!seat) throw Error("Виберіть своє ім’я.");
      publicKey = await importPublicKey(bundle.publicKey);
      const k = await newAttemptKey(publicKey);
      const data = await request("join", { link, seat, key: k.box });
      token = data.token;
      attemptKeyRaw = k.raw;
      if (bundle.observe) profileInfo = browserProfile(first.policy);
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify({ token, key: k.raw, trap: trapNow() }),
        );
      } catch {
        storageWarning();
      }
      await resume();
    },
    true,
  );
  phone(
    topBar(false),
    win(
      "хто ви?",
      1,
      h("div", { style: "max-height: 60vh; overflow: auto" }, names),
      muted(
        "Учитель побачить ваші відповіді і те, як ви їх писали: набір тексту, копіювання й вставку, вихід із вкладки.",
      ),
    ),
    h("div", { style: "flex: 1" }),
    confirmButton,
  );
}
async function handover() {
  if (local && !stopped) {
    await sync();
    if (local && (dirty || busy || local.intent))
      throw Error("Спочатку дочекайтеся підтвердження надсилання.");
  }
  if (
    !confirm(
      "Завершити доступ із цього браузера? Для повернення потрібен учитель.",
    )
  )
    return;
  stopped = true;
  await clearPictures();
  try {
    localStorage.removeItem(storageKey);
  } catch {
    throw Error("Не вдалося очистити доступ. Не передавайте пристрій.");
  }
  location.reload();
}
function waiting(data) {
  const first = (
    bundle?.roster.find((r) => r.seat === data.seat)?.label ?? ""
  ).split(" ")[0];
  phone(
    topBar(false),
    allNote,
    win(
      data.state === "pending" ? "чекаємо вчителя" : "чекаємо початку",
      3,
      h(
        "p",
        { style: "font-size: 1.4rem; font-weight: 700" },
        first ? "Привіт, " + first + "!" : "Привіт!",
      ),
      el(
        "p",
        data.state === "pending"
          ? "Учитель має підтвердити, що це ваш пристрій."
          : "Тест почнеться, коли вчитель натисне «Почати».",
      ),
      bundle
        ? muted(
            countText(
              Object.keys(bundle.items).length,
              "питання",
              "питання",
              "питань",
            ),
          )
        : null,
    ),
    h("div", { style: "flex: 1" }),
    button("Це не я", handover),
  );
}
async function showReceipt(data) {
  stopped = true;
  screenLock?.release?.().catch(() => {});
  screenLock = null;
  clearPictures();
  clearInterval(remaining);
  clearInterval(network);
  // Counts come from the class room, or sealed by the teacher's page, or from
  // this phone if it already showed them.
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey) || "null");
  } catch {}
  let counts = data.counts ?? saved?.counts ?? null;
  if (!counts && data.summary && attemptKeyRaw)
    try {
      counts = (
        await open(
          await importAesKey(attemptKeyRaw),
          data.summary,
          summaryPlace(data.id ?? local?.id ?? view?.id),
        )
      ).counts;
    } catch {}
  const name =
    bundle?.roster.find((r) => r.seat === (view?.seat ?? data.seat))?.label ??
    "";
  phone(
    topBar(false),
    win(
      "роботу прийнято",
      3,
      h(
        "p",
        {
          class: "timer",
          style: "font-size: 2.5rem; text-align: center; padding: 10px 0",
        },
        "✓",
      ),
      h(
        "p",
        { style: "text-align: center; font-weight: 700; font-size: 1.25rem" },
        "Роботу прийнято",
      ),
      h(
        "p",
        { class: "mut", style: "text-align: center" },
        [name, data.submitted ? timeOf(data.submitted) : ""]
          .filter(Boolean)
          .join(" · "),
      ),
      h(
        "div",
        { class: "crt" },
        el(
          "p",
          "квитанція ",
          h(
            "span",
            { class: "hi" },
            String(data.receipt ?? "")
              .slice(0, 6)
              .toUpperCase(),
          ),
        ),
        counts
          ? el(
              "p",
              "правильно ........ ",
              h("span", { class: "hi" }, String(counts.correct)),
            )
          : null,
        counts ? el("p", "неправильно ...... " + counts.incorrect) : null,
        counts && counts.pending
          ? el("p", "перевірить учитель " + counts.pending)
          : null,
      ),
      data.late
        ? el("p", "Час вичерпано. Пізні зміни передано вчителю окремо.")
        : null,
      h(
        "p",
        { style: "text-align: center" },
        "Оцінку поставить учитель. Сторінку можна закрити.",
      ),
    ),
  );
  // Without counts yet (an older run, or the room lost them), the teacher's
  // page may still send them a little later. Ask a few times, slowly.
  if (counts && saved && !saved.counts)
    try {
      localStorage.setItem(storageKey, JSON.stringify({ ...saved, counts }));
    } catch {}
  if (!counts && token && (data.polls ?? 0) < 20)
    setTimeout(async () => {
      const next = await request("attempt", { token }).catch(() => null);
      if (next?.state === "done")
        showReceipt({ ...next, polls: (data.polls ?? 0) + 1 });
      else showReceipt({ ...data, polls: (data.polls ?? 0) + 1 });
    }, 30000);
  if (local) {
    local = {
      version: 3,
      delivered: true,
      expires: Date.now() + 86400000,
      generation: local.generation,
      id: local.id,
      events: local.events,
      chunk: local.chunk,
    };
    persist().then(sendHistory);
  }
}
function tick() {
  if (stopped || !local || !view?.deadline) return;
  const seconds = Math.max(0, Math.ceil((view.deadline - now()) / 1000));
  timer.textContent =
    Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  timer.setAttribute(
    "aria-label",
    "Залишилося " + Math.floor(seconds / 60) + " хв " + (seconds % 60) + " с",
  );
  if (!seconds && !locked) freeze("timeout");
}
function freeze(intent) {
  if (locked) return;
  record(intent);
  local.intent = intent;
  locked = true;
  indicator.textContent = "Роботу зафіксовано. Очікуємо підтвердження.";
  persist();
  render();
  sync();
}
function checkpoint() {
  if (stopped || locked || !local) return;
  const snapshot = JSON.stringify(local.draft);
  if (snapshot.length <= 79000) {
    const input = section.querySelector("textarea");
    record("snapshot", {
      snapshot,
      state: document.visibilityState,
      from: input?.selectionStart,
      to: input?.selectionEnd,
    });
  }
}

// ---- One question per screen ----
const colours = [1, 2, 3, 4];
let colourIndex = Math.floor(Math.random() * 4);
function hint(text) {
  return h("p", { class: "mut mono", style: "font-size: .8rem" }, text);
}
function render() {
  const index = local.position,
    p = view.plan[index],
    q = bundle.items[p.id];
  const answer = () => local.draft[p.id];
  const disabled = locked || (!view.edit && index < local.furthest);
  function update(value, event) {
    if (disabled) return;
    if (
      value == null ||
      (Array.isArray(value) && !value.length) ||
      value === ""
    )
      delete local.draft[p.id];
    else local.draft[p.id] = value;
    record(event.kind, event);
    indicator.textContent = "Є зміни для надсилання.";
  }
  const body = [];
  const prompt = h(
    "h1",
    { class: "prompt", style: "font-size: 1.25rem", "data-part": "prompt" },
    q.prompt,
  );
  body.push(prompt);
  keepScreenOn();
  const aloud = readAloud(q, p);
  if (aloud) body.push(aloud);
  if (q.image && q.type !== "point")
    body.push(pictureFrame(q.image, studentBytes));
  if (q.type === "written") {
    body.push(hint("Напишіть відповідь"));
    const input = h("textarea", {
      rows: "7",
      maxlength: "20000",
      "aria-label": "Ваша відповідь",
      "data-part": "answer",
      disabled,
    });
    input.value = answer() ?? "";
    let source,
      composing = false;
    input.oncompositionstart = () => (composing = true);
    input.oncompositionend = () => (composing = false);
    input.onpaste = () => {
      source = "insertFromPaste";
      setTimeout(() => source === "insertFromPaste" && (source = null), 0);
    };
    input.onbeforeinput = (e) => {
      if (source !== "insertFromPaste") source = e.inputType || source;
    };
    input.oninput = (e) => {
      const before = answer() ?? "",
        value = input.value;
      if (value === before) return;
      update(value, {
        before: before.length,
        kind: "edit",
        ...replacement(before, value),
        source:
          source === "insertFromPaste" || e.inputType === "insertFromPaste"
            ? "paste"
            : e.inputType ||
              source ||
              (composing ? "insertCompositionText" : "unknown"),
      });
      source = null;
    };
    body.push(input);
  } else if (q.type === "point") {
    body.push(
      pointPicker(q, answer(), disabled, (pt) =>
        update(pt, { kind: "point", x: pt.x, y: pt.y }),
      ),
    );
  } else if (q.type === "match" || q.type === "order") {
    body.push(
      hint(
        q.type === "match"
          ? "Для кожної цифри оберіть літеру"
          : "Для кожного місця оберіть літеру: що перше, що друге…",
      ),
      gridPicker(q, p, answer(), disabled, update),
    );
  } else {
    const multi = q.type === "multiple";
    body.push(
      hint(
        multi ? "Оберіть усі правильні відповіді" : "Оберіть одну відповідь",
      ),
    );
    const list = h("div", { class: "choices" });
    for (const oid of p.options) {
      const o = q.options.find((x) => x.id === oid);
      if (!o) continue;
      const input = h("input", {
        type: multi ? "checkbox" : "radio",
        name: "answer",
        checked: !!answer()?.includes(o.id),
        disabled,
      });
      input.onchange = () => {
        const picked = [...list.querySelectorAll("input")].flatMap((x, i) =>
          x.checked ? [p.options[i]] : [],
        );
        update(picked, {
          kind: "toggle",
          option: o.id,
          checked: input.checked,
        });
        list
          .querySelectorAll(".choice")
          .forEach((c) =>
            c.classList.toggle("on", c.querySelector("input").checked),
          );
      };
      list.append(
        h(
          "label",
          { class: "choice" + (input.checked ? " on" : "") },
          input,
          o.image
            ? h(
                "span",
                { style: "width: 64px; flex-shrink: 0" },
                pictureFrame(o.image, studentBytes),
              )
            : null,
          h("span", { "data-part": "o:" + o.id }, o.text),
        ),
      );
    }
    body.push(list);
  }
  body.push(indicator);
  const colour = colours[colourIndex % 4];
  card = win(
    "питання " + (index + 1) + " з " + view.plan.length,
    colour,
    ...body,
  );
  const move = (to, jump = false) => {
    window.speechSynthesis?.cancel?.();
    local.position = to;
    local.furthest = Math.max(local.furthest, to);
    colourIndex++;
    record(jump ? "jump" : to > index ? "next" : "previous");
    render();
    window.scrollTo(0, 0);
  };
  // After the last question «Далі» goes to the first one still without an
  // answer, or to handing in when all have one (docs/design.md, Agreed
  // additions). Only where going back is allowed.
  const handIn = () => confirm("Здати роботу остаточно?") && freeze("submit");
  const nextOpen = () =>
    view.plan.findIndex((x, i) => i !== index && local.draft[x.id] == null);
  const last = index + 1 >= view.plan.length;
  const navRow = h(
    "div",
    { class: "row", style: "flex-wrap: nowrap" },
    view.back && index > 0
      ? button("Назад", () => move(index - 1), false, { style: "flex: 1" })
      : h("span", { style: "flex: 1" }),
    !last
      ? button("Далі", () => move(index + 1), true, { style: "flex: 1" })
      : view.back && !locked
        ? button(
            "Далі",
            () => {
              const j = nextOpen();
              if (j >= 0) move(j, true);
              else
                confirm(
                  "Усі питання мають відповідь. Здати роботу остаточно?",
                ) && freeze("submit");
            },
            true,
            { style: "flex: 1" },
          )
        : h("span", { style: "flex: 1" }),
  );
  phone(
    topBar(true),
    offlineNote,
    allNote,
    card,
    h("div", { style: "flex: 1" }),
    h(
      "div",
      { class: "foot" },
      navRow,
      // «Список питань» shares a row with handing in, so «Далі» stays low.
      h(
        "div",
        { class: "row", style: "flex-wrap: nowrap" },
        view.back && view.plan.length > 1
          ? button("Список питань", () => questionList(index, move), false, {
              style: "flex: 1",
            })
          : null,
        locked
          ? null
          : button("Здати роботу", handIn, false, { style: "flex: 1" }),
      ),
    ),
  );
}
// Read aloud (docs/design.md, Agreed additions): the device's own voice
// reads the question and its options, only when pressed. Hidden without a
// Ukrainian voice and when text masking against AI is on.
function ukrainianVoice() {
  try {
    return window.speechSynthesis
      ?.getVoices()
      .find((v) => /^uk/i.test(v.lang || ""));
  } catch {
    return null;
  }
}
window.speechSynthesis?.addEventListener?.("voiceschanged", () => {
  const b = document.querySelector(".aloud");
  if (b) b.hidden = !ukrainianVoice();
});
function readAloud(q, p) {
  if (
    !window.speechSynthesis ||
    !window.SpeechSynthesisUtterance ||
    bundle?.mask
  )
    return null;
  const b = button("Прочитати вголос", () => {
    const synth = window.speechSynthesis;
    if (synth.speaking) {
      synth.cancel();
      b.textContent = "Прочитати вголос";
      return;
    }
    const lines = [q.prompt];
    if (q.type === "match" || q.type === "order") {
      const { rows, cols } = gridParts(q, p);
      if (q.type === "match")
        for (const r of rows) lines.push(r.label + ". " + r.text);
      for (const c of cols) lines.push(c.label + ". " + c.text);
    } else
      for (const [i, oid] of p.options.entries()) {
        const o = q.options.find((x) => x.id === oid);
        if (o?.text) lines.push("Варіант " + (i + 1) + ". " + o.text);
      }
    const speech = new SpeechSynthesisUtterance(lines.join(".\n"));
    const voice = ukrainianVoice();
    if (voice) speech.voice = voice;
    speech.lang = "uk-UA";
    speech.onend = speech.onerror = () => (b.textContent = "Прочитати вголос");
    b.textContent = "Зупинити читання";
    synth.speak(speech);
  });
  b.classList.add("aloud", "tool");
  b.hidden = !ukrainianVoice();
  return b;
}
// «Список питань»: the learner's questions in their own order, each marked
// answered or not; a tap opens one.
function questionList(index, move) {
  // A plain overlay rather than <dialog>: iOS 15.0–15.3 have no showModal.
  const dialog = h("div", {
    class: "qlist",
    role: "dialog",
    "aria-modal": "true",
    "aria-label": "Список питань",
  });
  const close = () => {
    document.removeEventListener("keydown", onKey);
    dialog.remove();
  };
  const onKey = (e) => e.key === "Escape" && close();
  document.addEventListener("keydown", onKey);
  const items = view.plan.map((p, i) => {
    const q = bundle.items[p.id];
    const done = local.draft[p.id] != null;
    const prompt = String(q?.prompt ?? "").replace(/\s+/g, " ");
    const b = button(
      "",
      () => {
        close();
        if (i !== index) move(i, true);
      },
      false,
      {
        class: "qitem" + (i === index ? " here" : ""),
        "aria-current": i === index ? "true" : null,
      },
    );
    b.append(
      h("b", null, String(i + 1)),
      h(
        "span",
        { class: "qtext" },
        prompt.length > 70 ? prompt.slice(0, 69) + "…" : prompt,
      ),
      h(
        "span",
        { class: done ? "qdone" : "qopen" },
        done ? "✓ є відповідь" : "без відповіді",
      ),
    );
    return b;
  });
  dialog.append(
    win(
      "список питань",
      3,
      h("div", { class: "stack" }, ...items),
      button("Закрити", close),
    ),
  );
  document.body.append(dialog);
  dialog.querySelector(".here")?.focus();
}
// While the learner works, the phone's screen stays on (where the browser
// allows); taken again when the page comes back to the front.
let screenLock = null;
async function keepScreenOn() {
  try {
    if (!stopped && view?.plan && document.visibilityState === "visible")
      screenLock ??= await navigator.wakeLock?.request("screen");
  } catch {}
}
document.addEventListener("visibilitychange", () => {
  screenLock = null;
  keepScreenOn();
});
// Matching and sequence (docs/design.md, Agreed additions): a grid like the
// NMT answer sheet. Rows are the numbered left items (or places 1, 2, 3…),
// columns the lettered right items (or the items to put in order). A tap on
// a cell joins its row to its column, a second tap undoes it. No dragging,
// so it works the same with a finger, a mouse and a keyboard.
const letters = "АБВГДЕЖЗИКЛМНОПРСТУ";
function gridParts(q, p) {
  const all = p.options
    .map((id) => q.options.find((o) => o.id === id))
    .filter(Boolean);
  const lettered = (items) =>
    items.map((o, i) => ({ id: o.id, label: letters[i], text: o.text }));
  if (q.type === "match") {
    const left = all.filter((o) => o.side !== "right");
    return {
      rows: left.map((o, i) => ({
        id: o.id,
        label: String(i + 1),
        text: o.text,
      })),
      cols: lettered(all.filter((o) => o.side === "right")),
    };
  }
  return {
    rows: all.map((o, i) => ({ id: String(i + 1), label: String(i + 1) })),
    cols: lettered(all),
  };
}
function gridPicker(q, p, value, disabled, done) {
  const { rows, cols } = gridParts(q, p);
  const chosen = new Map(
    (value ?? []).map((x) => [
      x.slice(0, x.indexOf(":")),
      x.slice(x.indexOf(":") + 1),
    ]),
  );
  const list = (items) =>
    h(
      "ul",
      { class: "gridlist" },
      ...items.map((it) =>
        h(
          "li",
          null,
          h("b", null, it.label),
          h("span", { "data-part": "o:" + it.id }, it.text),
        ),
      ),
    );
  const table = h("table", { class: "grid-answer" });
  function paint() {
    table.replaceChildren(
      h(
        "thead",
        null,
        h(
          "tr",
          null,
          h("td"),
          ...cols.map((c) => h("th", { scope: "col" }, c.label)),
        ),
      ),
      h(
        "tbody",
        null,
        ...rows.map((r) =>
          h(
            "tr",
            null,
            h("th", { scope: "row" }, r.label),
            ...cols.map((c) => {
              const on = chosen.get(r.id) === c.id;
              const b = h(
                "button",
                {
                  type: "button",
                  class: "cell" + (on ? " on" : ""),
                  "aria-pressed": on ? "true" : "false",
                  "aria-label":
                    (q.type === "order" ? "Місце " : "") +
                    r.label +
                    " — " +
                    c.label,
                  disabled,
                },
                on ? "✕" : "",
              );
              b.onclick = () => {
                const col = on ? null : c.id;
                if (col) chosen.set(r.id, col);
                else chosen.delete(r.id);
                done(
                  [...chosen].map(([a, b]) => a + ":" + b),
                  { kind: "pair", row: r.id, col },
                );
                paint();
                table
                  .querySelector(
                    `tbody tr:nth-child(${rows.indexOf(r) + 1}) td:nth-child(${cols.indexOf(c) + 2}) button`,
                  )
                  ?.focus();
              };
              return h("td", null, b);
            }),
          ),
        ),
      ),
    );
  }
  paint();
  return h(
    "div",
    { class: "stack" },
    q.type === "match" ? list(rows) : null,
    list(cols),
    table,
  );
}
// Point on a picture: zoom with + and −, drag to pan on touch, a tap puts the
// mark; with a mouse the zoomed picture follows the pointer the other way;
// arrow keys pan and Enter marks the centre.
function pointPicker(q, value, disabled, done) {
  const at = { zoom: 1, x: 0.5, y: 0.5 }; // zoom and transform origin, 0..1
  const frame = pictureFrame(q.image, studentBytes);
  const pin = h("div", { class: "pin", "aria-hidden": "true" });
  frame.append(pin);
  const box = h(
    "div",
    {
      class: "pan",
      tabindex: "0",
      role: "application",
      "aria-label":
        "Картинка. Стрілки посувають, Enter ставить позначку в центрі.",
    },
    frame,
  );
  const tip = hint("");
  function apply() {
    at.x = Math.min(1, Math.max(0, at.x));
    at.y = Math.min(1, Math.max(0, at.y));
    frame.style.transformOrigin = `${at.x * 100}% ${at.y * 100}%`;
    frame.style.transform = `scale(${at.zoom})`;
    pin.hidden = !value;
    if (value)
      pin.style.cssText = `left: ${value.x * 100}%; top: ${value.y * 100}%; transform: translate(-50%, -100%) scale(${1 / at.zoom})`;
    tip.textContent = disabled
      ? ""
      : value
        ? "Позначку поставлено. Торкніться ще раз, щоб змінити."
        : "Торкніться, щоб поставити позначку. Тягніть пальцем, щоб посунути картинку.";
  }
  function place(clientX, clientY) {
    if (disabled) return;
    const r = frame.getBoundingClientRect(); // already scaled
    value = {
      x: Math.min(1, Math.max(0, (clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (clientY - r.top) / r.height)),
    };
    done(value);
    apply();
  }
  // Moving the shown part by a share of the box moves the origin by share/(zoom-1).
  const shift = (share) => (at.zoom > 1 ? share / (at.zoom - 1) : 0);
  let drag = null;
  box.onpointerdown = (e) => {
    drag = {
      x: e.clientX,
      y: e.clientY,
      ox: at.x,
      oy: at.y,
      moved: false,
      mouse: e.pointerType === "mouse",
    };
    if (!drag.mouse) box.setPointerCapture?.(e.pointerId);
  };
  box.onpointermove = (e) => {
    const r = box.getBoundingClientRect();
    if (e.pointerType === "mouse") {
      // Inverse hover pan: pointing at an edge shows that edge.
      if (at.zoom > 1) {
        at.x = (e.clientX - r.left) / r.width;
        at.y = (e.clientY - r.top) / r.height;
        apply();
      }
      return;
    }
    if (!drag) return;
    const dx = (e.clientX - drag.x) / r.width,
      dy = (e.clientY - drag.y) / r.height;
    if (Math.abs(dx) + Math.abs(dy) > 0.03) drag.moved = true;
    at.x = drag.ox - shift(dx);
    at.y = drag.oy - shift(dy);
    apply();
  };
  box.onpointerup = (e) => {
    if (drag && !drag.moved) place(e.clientX, e.clientY);
    drag = null;
  };
  box.onpointercancel = () => (drag = null);
  box.onkeydown = (e) => {
    const step = shift(0.15) || 0;
    if (e.key === "ArrowLeft") at.x -= step;
    else if (e.key === "ArrowRight") at.x += step;
    else if (e.key === "ArrowUp") at.y -= step;
    else if (e.key === "ArrowDown") at.y += step;
    else if (e.key === "Enter" && !disabled) {
      // The centre of the part that is shown.
      value = {
        x: at.x * (1 - 1 / at.zoom) + 0.5 / at.zoom,
        y: at.y * (1 - 1 / at.zoom) + 0.5 / at.zoom,
      };
      done(value);
    } else return;
    e.preventDefault();
    apply();
  };
  const zoom = (factor) => () => {
    at.zoom = Math.min(4, Math.max(1, at.zoom * factor));
    apply();
  };
  apply();
  return el(
    "div",
    h(
      "div",
      { class: "pan-wrap" },
      box,
      h(
        "div",
        { class: "zoom" },
        button("+", zoom(1.5), false, { "aria-label": "Збільшити" }),
        button("−", zoom(1 / 1.5), false, { "aria-label": "Зменшити" }),
      ),
    ),
    tip,
  );
}
const offlineNote = h(
  "div",
  {
    class: "chip warn",
    style: "justify-content: center; padding: 6px 8px; white-space: normal",
    hidden: true,
  },
  "Немає інтернету. Відповіді збережені на телефоні й відправляться самі.",
);

// The teacher's message to all (docs/design.md, Agreed additions): on top of
// the question until the learner closes it; a closed one stays closed.
const allNote = h("div", { class: "notice-all", role: "alert", hidden: true });
let messageId = null;
async function showMessage(m) {
  if (!m?.id || m.id === messageId) return;
  messageId = m.id;
  const seenKey = storageKey + ":message";
  try {
    if (localStorage.getItem(seenKey) === m.id) return;
  } catch {}
  try {
    const { text } = await open(
      await importAesKey(hashParts.runKey),
      m.box,
      "message",
    );
    allNote.replaceChildren(
      h(
        "p",
        null,
        h("b", null, "Від учителя: "),
        String(text ?? "").slice(0, 200),
      ),
      button("Закрити", () => {
        allNote.hidden = true;
        try {
          localStorage.setItem(seenKey, m.id);
        } catch {}
      }),
    );
    allNote.hidden = false;
  } catch {}
}
function display(data, offline = false) {
  if (stopped) return;
  if (data.message) showMessage(data.message);
  if (data.state === "done") return showReceipt(data);
  if (data.state === "pending" || data.state === "waiting")
    return waiting(data);
  const extended = view && data.deadline > view.deadline;
  view = { ...view, ...data };
  clockBase = performance.now();
  if (!local)
    local = {
      version: 3,
      id: data.id,
      generation: data.generation,
      revision: data.revision,
      draft: {},
      position: data.position,
      furthest: data.furthest,
      events: [],
      intent: null,
    };
  const { draft, student, ...safe } = view;
  local.snapshot = safe;
  // The questions stay on the phone with the answers, so the test opens
  // again without a connection (owner's question, 21 December 2026).
  if (bundle && !local.bundle) {
    local.bundle = bundle;
    persist();
  }
  local.anchor = Date.now();
  if (!card) {
    locked = !!local.intent;
    record(
      offline ? "resume" : "start",
      navigator.webdriver ? { automation: true } : {},
    );
    record("visibility", { state: document.visibilityState });
    checkpoint();
    render();
    remaining = setInterval(tick, 250);
    const sampling = setInterval(
      () => (stopped ? clearInterval(sampling) : checkpoint()),
      60000,
    );
    preloadPictures();
  }
  if (extended && !locked) record("extension", { deadline: data.deadline });
  if (!offline && local.intent === "timeout" && data.deadline > now()) {
    local.intent = null;
    locked = false;
    record("extension");
    render();
  }
  tick();
}

// ---- The agent game on this device (docs/agents.md, measure 6) ----
// The game page counts its opens and passed levels in this browser. The
// numbers since joining ride along with the next request, only when they grow.
function trapNow() {
  try {
    const g = JSON.parse(localStorage.getItem("fiasko-play") || "null");
    return {
      opened: g?.stats?.opened ?? 0,
      passed: g?.stats?.passed ?? 0,
      layer: g?.from,
    };
  } catch {
    return { opened: 0, passed: 0 };
  }
}
let trapSent = "";
function trapReport() {
  let base = { opened: 0, passed: 0 };
  try {
    base = JSON.parse(localStorage.getItem(storageKey) || "null")?.trap ?? base;
  } catch {}
  const now = trapNow();
  const trap = {
    opened: Math.max(0, now.opened - base.opened),
    passed: Math.max(0, now.passed - base.passed),
    layer: now.layer,
  };
  const text = JSON.stringify(trap);
  if ((!trap.opened && !trap.passed) || text === trapSent) return {};
  trapSent = text;
  return { trap };
}

// ---- Sending ----
let failures = 0,
  followUp = false,
  historyBusy = false;
function schedule(delay) {
  clearTimeout(network);
  if (!stopped) network = setTimeout(sync, delay);
}
async function sealedDraft() {
  const out = {};
  for (const [qid, value] of Object.entries(local.draft)) {
    const json = JSON.stringify(value);
    const cached = sealedAnswers.get(qid) ?? local.boxes?.[qid];
    // An unchanged answer keeps its box: the server checks locked answers by it.
    if (cached?.json === json) out[qid] = cached.box;
    else {
      const box = await sealAnswer(publicKey, local.id, qid, value);
      sealedAnswers.set(qid, { json, box });
      out[qid] = box;
    }
  }
  local.boxes = Object.fromEntries([...sealedAnswers]);
  return out;
}
// Choices for questions with a right answer; a written answer is sent only as
// "answered", never its text (docs/encryption.md, "Counts for the learner").
function scoreSheet() {
  const sheet = {};
  for (const [qid, value] of Object.entries(local.draft)) {
    const type = bundle?.items[qid]?.type;
    if (type === "written") sheet[qid] = String(value ?? "").trim() ? 1 : 0;
    else if (type) sheet[qid] = value;
  }
  return sheet;
}
async function snapshot() {
  return {
    version: 3,
    batch: uuid(),
    generation: local.generation,
    revision: local.revision,
    position: local.position,
    furthest: local.furthest,
    draft: await sealedDraft(),
    plain: JSON.stringify(local.draft),
    submit: local.intent === "submit",
    // On handing in, the choices go along so the class room can count them.
    score: local.intent ? scoreSheet() : undefined,
    seq: local.seq ?? 0,
  };
}
async function sendHistory() {
  if (historyBusy || !local || !publicKey) return;
  if (local.delivered && local.expires <= Date.now()) {
    if (db)
      await transaction("readwrite", (s) => s.delete(token)).catch(
        storageWarning,
      );
    return;
  }
  historyBusy = true;
  try {
    while (local?.events.length) {
      if (!local.chunk) {
        let size = 0,
          count = 0;
        for (const e of local.events) {
          const length = JSON.stringify(e).length;
          if (size + length > 60000 || count === 200) break;
          size += length;
          count++;
        }
        if (!count) {
          local.events[0] = { seq: local.events[0].seq, kind: "gap" };
          continue;
        }
        local.chunk = { batch: uuid(), count };
        await persist();
      }
      const { count, batch } = local.chunk;
      const events = local.events.slice(0, count);
      const res = await request("attempt", {
        token,
        history: true,
        generation: local.generation,
        batch,
        first: events[0].seq,
        last: events[events.length - 1].seq,
        gap: events.some((e) => ["gap", "offline", "resume"].includes(e.kind)),
        box: await sealTo(
          publicKey,
          { events },
          historyPlace(local.id, local.generation, batch),
        ),
      });
      if (res.batch !== batch) return;
      local.events.splice(0, count);
      local.chunk = null;
      await persist();
    }
    if (local?.delivered && db)
      await transaction("readwrite", (s) => s.delete(token));
  } catch {
    if (local?.delivered && stopped) setTimeout(sendHistory, 30000);
  } finally {
    historyBusy = false;
  }
}
async function needBundle(data) {
  if (bundle || data.state !== "active") return data;
  const full = data.student
    ? data
    : await request("attempt", { token, full: true });
  bundle = await openStudentBundle(
    hashParts.runKey,
    full.student,
    hashParts.fingerprint,
  );
  publicKey = await importPublicKey(bundle.publicKey);
  return { ...data, ...full };
}
async function sync() {
  if (stopped) return;
  if (busy) {
    followUp = true;
    return;
  }
  busy = true;
  clearTimeout(network);
  firstUnsent = 0;
  try {
    if (local && publicKey && !local.pending && (dirty || local.intent)) {
      local.pending = await snapshot();
      await persist();
    }
    const sent = local?.pending;
    const { plain, seq: sentSeq, ...body } = sent ?? {};
    let data = await request("attempt", {
      token,
      ...profileInfo,
      ...trapReport(),
      ...(sent ? body : { heartbeat: !!view, full: !bundle }),
    });
    if (stopped) return;
    if (data.state !== "pending") profileInfo = {};
    data = await needBundle(data);
    if (data.state === "done") {
      locked = true;
      if (local && sent && JSON.stringify(local.draft) !== sent.plain) {
        const { plain: _, seq: __, ...again } = await snapshot();
        data = await request("attempt", { token, ...again });
      }
      showReceipt(data);
      return;
    }
    if (local && data.state === "active") {
      if (
        data.id !== local.id ||
        data.generation !== local.generation ||
        (sent
          ? data.ack?.batch !== sent.batch ||
            data.ack.revision !== data.revision
          : data.revision !== local.revision)
      )
        throw Object.assign(
          Error("Інша версія роботи. Зверніться до вчителя."),
          { code: 409 },
        );
      if (sent) {
        local.revision = data.ack.revision;
        local.pending = null;
        dirty = (local.seq ?? 0) > sentSeq;
        if (local.intent === "submit") followUp = true;
      }
    }
    failures = 0;
    offlineNote.hidden = true;
    display(data);
    if (local) {
      local.dirty = dirty;
      await persist();
      sendHistory();
    }
    indicator.textContent = locked
      ? "Очікуємо підтвердження."
      : dirty
        ? "Є зміни для надсилання."
        : "збережено ✓";
  } catch (e) {
    trapSent = "";
    failures++;
    offlineNote.hidden = !card;
    indicator.textContent = "Збережено на телефоні · чекає інтернету";
    if (!card && !view) say("Надсилання не підтверджено. " + e.message);
    if (e.code === 403 || e.code === 409) {
      stopped = true;
      channel.close();
      await clearPictures();
      say(e.message + " Зміни не підтверджено.");
    }
  } finally {
    busy = false;
    const delay = failures
      ? Math.min(60000, 1000 * 2 ** Math.min(failures - 1, 6))
      : dirty
        ? 10000 // something was recorded while sending: send it soon
        : card
          ? 180000
          : 60000;
    schedule(followUp ? 0 : delay);
    followUp = false;
  }
}
async function startWriter() {
  if (db)
    try {
      local = await transaction("readonly", (s) => s.get(token));
    } catch {
      storageWarning();
    }
  if (local?.delivered) {
    await sendHistory();
    const receipt = await request("attempt", { token }).catch(() => null);
    if (receipt?.state === "done") return showReceipt(receipt);
    local = null;
  }
  if (local) {
    dirty = local.dirty ?? true;
    seq = local.seq || 0;
    for (const [qid, v] of Object.entries(local.boxes ?? {}))
      sealedAnswers.set(qid, v);
    if (local.snapshot && local.bundle) {
      bundle = local.bundle;
      publicKey = await importPublicKey(bundle.publicKey);
      display(
        {
          ...local.snapshot,
          now: local.snapshot.now + Math.max(0, Date.now() - local.anchor),
        },
        true,
      );
      indicator.textContent = "Локальна копія. Очікуємо з’єднання.";
    }
  }
  await sync();
  if (local && bundle && !local.bundle) {
    local.bundle = bundle;
    persist();
  }
}
async function resume() {
  if (!navigator.locks) return startWriter();
  navigator.locks
    .request("fiasko-writer-" + token, { ifAvailable: true }, async (lock) => {
      if (!lock) {
        phone(
          el("p", "Роботу відкрито в іншій вкладці."),
          button("Спробувати знову", resume),
        );
        return;
      }
      await startWriter();
      await new Promise((r) =>
        window.addEventListener("pagehide", r, { once: true }),
      );
    })
    .catch(storageWarning);
}
async function init() {
  if ("serviceWorker" in navigator)
    navigator.serviceWorker
      .register("/offline.js", { scope: "/join" })
      .catch(() => {});
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
    token = saved?.token;
    attemptKeyRaw = saved?.key;
  } catch {
    storageWarning();
  }
  try {
    db = await new Promise((resolve, reject) => {
      const r = indexedDB.open("fiasko-classroom", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("drafts");
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  } catch {
    storageWarning();
  }
  if (!link || !hashParts.runKey) {
    phone(
      topBar(false),
      win(
        "посилання неповне",
        4,
        el(
          "p",
          "Відкрийте посилання від учителя повністю або наведіть камеру на QR-код ще раз.",
        ),
      ),
    );
    return;
  }
  if (token) return resume();
  phone(
    topBar(false),
    win(
      "участь у тесті",
      1,
      el(
        "p",
        "Учитель бачить відповіді та перебіг роботи: набір тексту, копіювання й вставку, вихід із вкладки.",
      ),
      h(
        "details",
        { class: "more" },
        h("summary", null, "Докладніше про дані"),
        el(
          "p",
          "Відповіді шифруються на цьому телефоні, і прочитати їх може лише учитель. Журнал роботи зберігається до 30 днів. Для доступу, виправлення чи видалення даних зверніться до вчителя або адміністрації школи.",
        ),
      ),
    ),
    h("div", { style: "flex: 1" }),
    button("Перейти до списку", join, true),
  );
}
document.addEventListener("visibilitychange", () => {
  record("visibility", { state: document.visibilityState });
  if (token && card) sync();
});
for (const kind of ["focus", "blur", "online", "offline"])
  window.addEventListener(kind, () => {
    record(kind);
    if ((kind === "online" || kind === "focus") && card) sync();
  });
document.addEventListener("copy", (e) => {
  if (!card?.contains(e.target) && !card?.contains(getSelection()?.anchorNode))
    return;
  const input = e.target;
  record("copy", {
    length:
      input.tagName === "TEXTAREA"
        ? input.selectionEnd - input.selectionStart
        : getSelection()?.toString().length || 0,
  });
});
// Selection is recorded against content (question text, option, answer field)
// as character ranges, never as screen geometry. See docs/replay.md.
function textOffset(node, container, offset) {
  const r = document.createRange();
  r.setStart(node, 0);
  r.setEnd(container, offset);
  return r.toString().length;
}
function selectionParts() {
  const active = document.activeElement;
  if (
    active?.dataset?.part === "answer" &&
    card?.contains(active) &&
    active.selectionEnd > active.selectionStart
  )
    return "answer:" + active.selectionStart + "-" + active.selectionEnd;
  const sel = getSelection();
  if (!card || !sel?.rangeCount || sel.isCollapsed) return "";
  const range = sel.getRangeAt(0),
    parts = [];
  for (const node of card.querySelectorAll("[data-part]")) {
    if (node.tagName === "TEXTAREA" || !range.intersectsNode(node)) continue;
    const whole = document.createRange();
    whole.selectNodeContents(node);
    const length = node.textContent.length;
    const from =
      range.compareBoundaryPoints(Range.START_TO_START, whole) > 0
        ? textOffset(node, range.startContainer, range.startOffset)
        : 0;
    const to =
      range.compareBoundaryPoints(Range.END_TO_END, whole) < 0
        ? textOffset(node, range.endContainer, range.endOffset)
        : length;
    if (to > from) parts.push(node.dataset.part + ":" + from + "-" + to);
  }
  return parts.join(";").slice(0, 500);
}
let selectionTimer,
  lastSelection = "";
document.addEventListener("selectionchange", () => {
  clearTimeout(selectionTimer);
  selectionTimer = setTimeout(() => {
    const parts = selectionParts();
    if (parts && parts !== lastSelection) record("selection", { parts });
    lastSelection = parts;
  }, 400);
});
// Mouse movement is kept only as "moved for N ms", without coordinates.
let moveStart = 0,
  moveLast = 0,
  moveTimer;
window.addEventListener(
  "pointermove",
  (e) => {
    if (e.pointerType !== "mouse") return;
    const t = performance.now();
    if (!moveStart) moveStart = t;
    moveLast = t;
    clearTimeout(moveTimer);
    moveTimer = setTimeout(() => {
      record("pointer", { duration: Math.round(moveLast - moveStart) });
      moveStart = 0;
    }, 700);
  },
  { passive: true },
);
window.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse" && card?.contains(e.target))
    record("press", { moved: performance.now() - moveLast < 1500 });
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
init();
