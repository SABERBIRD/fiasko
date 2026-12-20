const link = location.hash.slice(1);
const storageKey = "fiasko:" + link;
let token,
  db,
  local,
  view,
  clock,
  busy = false,
  stopped = false,
  locked = false;
let segment = uuid(),
  seq = 0,
  dirty = false,
  remaining,
  editor,
  network;
const timer = el("strong"),
  indicator = el("p");
indicator.setAttribute("role", "status");
// One WebSocket to the class (room.js, docs/architecture.md). It carries the
// same request bodies as HTTP; whenever it is closed or slow, the request goes
// over HTTP instead, so a bad network never blocks the test. Everything stays
// recorded locally first, as before.
const channel = {
  ws: null,
  open: false,
  retry: 0,
  tries: 0,
  ping: 0,
  id: 0,
  waiting: new Map(),
};
function connect() {
  if (stopped || !token || channel.ws || channel.retry || !window.WebSocket)
    return;
  let ws;
  try {
    ws = new WebSocket(
      location.origin.replace(/^http/, "ws") + "/api/attempt/socket",
      ["fiasko", token],
    );
  } catch {
    return;
  }
  channel.ws = ws;
  ws.onopen = () => {
    channel.open = true;
    channel.tries = 0;
    // Answered by the server without waking the class object.
    channel.ping = setInterval(
      () => ws.readyState === 1 && ws.send("ping"),
      45000,
    );
    sync();
  };
  ws.onmessage = (e) => {
    if (e.data === "pong") return;
    let m;
    try {
      m = JSON.parse(e.data);
    } catch {
      return;
    }
    if (m.t === "reply") channel.waiting.get(m.id)?.(m);
    else if (m.t === "poke") schedule(0);
  };
  ws.onclose = () => {
    clearInterval(channel.ping);
    Object.assign(channel, { ws: null, open: false });
    for (const done of [...channel.waiting.values()]) done(null);
    if (stopped) return;
    // Back off with jitter so a whole class does not reconnect at once.
    channel.tries++;
    const wait =
      Math.min(30000, 1000 * 2 ** Math.min(channel.tries, 5)) *
      (0.5 + Math.random());
    channel.retry = setTimeout(() => {
      channel.retry = 0;
      connect();
    }, wait);
  };
}
function viaLink(data) {
  return new Promise((resolve) => {
    const id = ++channel.id;
    const timer = setTimeout(() => done(null), 12000);
    function done(m) {
      clearTimeout(timer);
      channel.waiting.delete(id);
      resolve(m);
    }
    channel.waiting.set(id, done);
    try {
      channel.ws.send(JSON.stringify({ t: "request", id, body: data }));
    } catch {
      done(null);
    }
  });
}
async function request(route, data) {
  if (route === "attempt" && channel.open && !data.media) {
    const m = await viaLink(data);
    if (m) {
      if (m.status >= 400)
        throw Object.assign(Error(m.data?.error), { code: m.status });
      return m.data;
    }
  }
  let res;
  try {
    res = await fetch("/api/" + route, {
      method: "POST",
      body: JSON.stringify(data),
      credentials: "omit",
      signal: timeoutSignal(12000),
    });
  } catch {
    throw Error("Немає зв’язку. Дані ще не отримано.");
  }
  const result = await res.json();
  if (!res.ok) throw Object.assign(Error(result.error), { code: res.status });
  return result;
}
function storageWarning() {
  if (!storageFailed && local && !stopped) schedule(400);
  storageFailed = true;
  status.textContent =
    "Локальне збереження недоступне. Не закривайте сторінку.";
}
function transaction(mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction("drafts", mode);
    const request = fn(t.objectStore("drafts"));
    t.oncomplete = () => resolve(request.result);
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
function record(kind, payload = {}) {
  if (!view || !local || locked || stopped) return;
  local.events.push({
    seq: ++seq,
    segment,
    ms: Math.round(performance.now()),
    elapsed: Math.max(0, Math.round(now() - (view.started ?? view.now))),
    q: view.items[local.position].id,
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
  if (storageFailed && !busy && !failures) schedule(400);
  dirty = true;
  persist();
  if (!storageFailed) planSend(kind);
}
// Send when something real happened: an answer a few seconds after the last
// change (at most every 10 s while typing), leaving the tab and finishing at
// once. Moving between questions, selections and the mouse are recorded and
// travel with the next send.
const sendNow = new Set(["submit", "timeout"]),
  sendSoon = new Set(["edit", "toggle", "clear"]);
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
    )) {
      if (JSON.parse(localStorage.getItem(old))?.expires <= Date.now())
        localStorage.removeItem(old);
    }
    const key = prefix + scope;
    let entry = JSON.parse(localStorage.getItem(key));
    if (!entry || entry.expires <= Date.now()) {
      const expiry = new Date();
      if (history) {
        const day = expiry.getUTCDate();
        expiry.setUTCDate(1);
        expiry.setUTCMonth(expiry.getUTCMonth() + 6);
        const last = new Date(expiry);
        last.setUTCMonth(last.getUTCMonth() + 1, 0);
        expiry.setUTCDate(Math.min(day, last.getUTCDate()));
      } else expiry.setUTCDate(expiry.getUTCDate() + 1);
      entry = { profile: uuid(), expires: +expiry };
      localStorage.setItem(key, JSON.stringify(entry));
    }
    return { scope, profile: entry.profile };
  } catch {
    return {};
  }
}
async function join() {
  const { roster, name, policy } = await request("join", { link });
  const names = el("select");
  names.add(new Option("Оберіть ім’я", ""));
  for (const s of roster) names.add(new Option(s.label, s.seat));
  section.replaceChildren(
    el("h1", name),
    form(
      "Підтвердити ім’я",
      async () => {
        if (!names.value) throw Error("Виберіть своє ім’я.");
        if (!confirm("Ви обрали " + names.selectedOptions[0].text + "?"))
          return;
        const data = await request("join", { link, seat: names.value });
        token = data.token;
        profileInfo = browserProfile(policy);
        try {
          localStorage.setItem(storageKey, token);
        } catch {
          storageWarning();
        }
        await resume();
      },
      label("Ваше ім’я", names),
    ),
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
      "Завершити доступ із цього браузера? Для повернення потрібен учитель. Незбережена робота залишиться окремо.",
    )
  )
    return;
  stopped = true;
  await clearImages();
  try {
    localStorage.removeItem(storageKey);
  } catch {
    throw Error("Не вдалося очистити доступ. Не передавайте пристрій.");
  }
  location.reload();
}
function exitButton() {
  return button("Передати пристрій", handover);
}
function now() {
  return view.now + performance.now() - clock;
}
function showReceipt(data) {
  stopped = true;
  clearImages();
  clearInterval(remaining);
  clearInterval(network);
  const c = data.counts;
  section.replaceChildren(
    el("h1", "Роботу прийнято"),
    el("p", "Квитанція " + data.receipt),
  );
  if (data.late)
    section.append("Час вичерпано. Пізні зміни передано вчителю окремо.");
  if (c)
    section.append(
      el(
        "p",
        `Правильні: ${c.correct} · Неправильні: ${c.incorrect} · Пропущені: ${c.blank} · Очікують перевірки: ${c.pending}`,
      ),
    );
  section.append(
    button("Перевірити повторне відкриття", () => location.reload()),
    exitButton(),
  );
  if (local) {
    local = {
      version: 2,
      delivered: true,
      expires: Date.now() + 86400000,
      generation: local.generation,
      events: local.events,
      chunk: local.chunk,
    };
    persist().then(sendHistory);
  }
}
function tick() {
  if (stopped || !local) return;
  const seconds = Math.max(0, Math.ceil((view.deadline - now()) / 1000));
  timer.textContent =
    "Залишилося " +
    Math.floor(seconds / 60) +
    ":" +
    String(seconds % 60).padStart(2, "0");
  if (!seconds && !locked) freeze("timeout");
}
function freeze(intent) {
  if (locked) return;
  record(intent);
  local.intent = intent;
  locked = true;
  editor.disabled = true;
  indicator.textContent = "Роботу зафіксовано. Очікуємо підтвердження.";
  persist();
  sync();
}
function checkpoint() {
  if (stopped || locked || !local || !editor) return;
  const snapshot = JSON.stringify(local.draft);
  if (JSON.stringify(snapshot).length <= 79000) {
    const input = editor.querySelector("textarea");
    record("snapshot", {
      snapshot,
      state: document.visibilityState,
      from: input?.selectionStart,
      to: input?.selectionEnd,
    });
  }
}
function question() {
  const index = local.position,
    q = view.items[index],
    answer = () => local.draft[q.id];
  const controls = el("div");
  function update(value, event) {
    if (locked) return;
    local.draft[q.id] = value;
    record(event.kind, event);
    indicator.textContent = "Є зміни для надсилання.";
  }
  if (q.type === "written") {
    const input = field(answer(), "textarea");
    input.rows = 8;
    input.maxLength = 20000;
    input.dataset.part = "answer";
    let hint,
      composing = false;
    input.oncompositionstart = () => {
      composing = true;
    };
    input.oncompositionend = () => {
      composing = false;
    };
    input.onpaste = () => {
      hint = "insertFromPaste";
      setTimeout(() => {
        if (hint === "insertFromPaste") hint = null;
      }, 0);
    };
    input.onbeforeinput = (e) => {
      if (hint !== "insertFromPaste") hint = e.inputType || hint;
    };
    input.oninput = (e) => {
      const value = input.value;
      if (value === (answer() ?? "")) {
        hint = null;
        return;
      }
      update(value, {
        before: (answer() ?? "").length,
        kind: "edit",
        ...replacement(answer() ?? "", value),
        source:
          hint === "insertFromPaste" || e.inputType === "insertFromPaste"
            ? "paste"
            : e.inputType ||
              hint ||
              (composing ? "insertCompositionText" : "unknown"),
      });
      hint = null;
    };
    controls.append(label("Ваша відповідь", input));
  } else {
    for (const o of q.options) {
      const input = field("", "checkbox");
      if (q.type === "single") {
        input.type = "radio";
        input.name = "answer";
      }
      input.checked = !!answer()?.includes(o.id);
      input.onchange = () =>
        update(
          [...controls.querySelectorAll("input")].flatMap((x, i) =>
            x.checked ? [q.options[i].id] : [],
          ),
          { kind: "toggle", option: o.id, checked: input.checked },
        );
      const text = el("span", o.text, studentImage(o));
      text.dataset.part = "o:" + o.id;
      controls.append(label(text, input));
    }
  }
  const nav = row();
  function move(to, jump = false) {
    local.position = to;
    local.furthest = Math.max(local.furthest, to);
    record(jump ? "jump" : to > index ? "next" : "previous");
    question();
  }
  if (view.back && index > 0)
    nav.append(button("Назад", () => move(index - 1)));
  if (index + 1 < view.items.length)
    nav.append(button("Далі", () => move(index + 1), true));
  if (view.back && view.items.length > 1) {
    const jump = el("select");
    view.items.forEach((item, i) =>
      jump.add(new Option(String(i + 1), String(i))),
    );
    jump.value = index;
    jump.onchange = () => move(+jump.value, true);
    nav.append(label("До питання", jump));
  }
  const clear = button("Очистити відповідь", () => {
    update(q.type === "written" ? "" : [], { kind: "clear" });
    question();
  });
  if (!view.edit && index < local.furthest) {
    controls
      .querySelectorAll("input,textarea")
      .forEach((x) => (x.disabled = true));
    clear.disabled = true;
  }
  const prompt = el("h2", q.prompt);
  prompt.dataset.part = "prompt";
  editor.replaceChildren(
    el("p", `Питання ${index + 1} з ${view.items.length}`),
    prompt,
    studentImage(q),
    controls,
    clear,
    nav,
    button("Здати роботу", () => {
      if (confirm("Здати роботу остаточно?")) freeze("submit");
    }),
  );
  record("open");
}
function display(data, offline = false) {
  if (stopped) return;
  if (data.state === "done") return showReceipt(data);
  if (data.state === "pending" || data.state === "waiting") {
    section.replaceChildren(
      el(
        "h1",
        data.state === "pending"
          ? "Очікуємо підтвердження вчителя"
          : "Очікуємо початку",
      ),
      data.label || "",
      exitButton(),
    );
    return;
  }
  const extended = view && data.deadline > view.deadline;
  view = data;
  loadImages(data.items);
  clock = performance.now();
  if (!local) {
    local = {
      version: 1,
      id: data.id,
      generation: data.generation,
      revision: data.revision,
      draft: data.draft,
      position: data.position,
      furthest: data.furthest,
      events: [],
      intent: null,
    };
  }
  const { draft, ...safe } = data;
  local.snapshot = safe;
  local.anchor = Date.now();
  if (!editor) {
    editor = el("fieldset");
    section.replaceChildren(
      row(el("h1", data.label), timer),
      indicator,
      imageStatus,
      editor,
      button("Синхронізувати", sync),
      exitButton(),
    );
    locked = !!local.intent;
    editor.disabled = locked;
    record(
      offline ? "resume" : "start",
      navigator.webdriver ? { automation: true } : {},
    );
    record("visibility", { state: document.visibilityState });
    checkpoint();
    question();
    remaining = setInterval(tick, 250);
    const sampling = setInterval(
      () => (stopped ? clearInterval(sampling) : checkpoint()),
      60000,
    );
  }
  if (extended && !locked) record("extension", { deadline: data.deadline });
  if (!offline && local.intent === "timeout" && data.deadline > now()) {
    local.intent = null;
    locked = false;
    editor.disabled = false;
    record("extension");
  }
  tick();
}
let failures = 0,
  followUp = false,
  historyBusy = false,
  storageFailed = false;
function schedule(delay) {
  clearTimeout(network);
  if (!stopped) network = setTimeout(sync, delay);
}
function snapshot() {
  return {
    version: 2,
    batch: uuid(),
    generation: local.generation,
    revision: local.revision,
    position: local.position,
    furthest: local.furthest,
    draft: JSON.parse(JSON.stringify(local.draft)),
    submit: local.intent === "submit",
    seq: local.seq ?? 0,
  };
}
async function sendHistory() {
  if (historyBusy || !local) return;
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
          if (size + length > 80000 || count === 200) break;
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
      const res = await request("attempt", {
        token,
        history: true,
        generation: local.generation,
        batch,
        events: local.events.slice(0, count),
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
async function sync() {
  if (stopped) return;
  if (busy) {
    followUp = true;
    return;
  }
  busy = true;
  clearTimeout(network);
  firstUnsent = 0;
  connect();
  try {
    if (local && !local.pending && (dirty || local.intent)) {
      local.pending = snapshot();
      await persist();
    }
    const sent = local?.pending;
    let data = await request("attempt", {
      token,
      ...profileInfo,
      ...(sent ?? { heartbeat: !!view }),
    });
    if (stopped) return;
    if (data.state !== "pending") profileInfo = {};
    if (data.state === "done") {
      locked = true;
      if (editor) editor.disabled = true;
      if (
        local &&
        JSON.stringify(local.draft) !== JSON.stringify(sent?.draft)
      ) {
        data = await request("attempt", { token, ...snapshot() });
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
        dirty = (local.seq ?? 0) > sent.seq;
        if (local.intent === "submit") followUp = true;
      }
      if (!data.items) data = { ...view, ...data };
    }
    failures = 0;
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
        : "Збережено на сервері.";
  } catch (e) {
    failures++;
    indicator.textContent = "Надсилання не підтверджено. " + e.message;
    if (!editor) section.replaceChildren(indicator, exitButton());
    if (e.code === 403 || e.code === 409) {
      if (
        local?.pending &&
        JSON.stringify(local.pending.draft) !== JSON.stringify(local.draft)
      ) {
        // Preserve edits made while a now-revoked batch was in flight.
        await request("attempt", { token, ...snapshot() }).catch(() => {});
      }
      stopped = true;
      channel.ws?.close();
      await clearImages();
      if (editor) editor.disabled = true;
      indicator.textContent = e.message + " Зміни не підтверджено.";
    }
  } finally {
    busy = false;
    const delay = failures
      ? Math.min(60000, 1000 * 2 ** Math.min(failures - 1, 6))
      : channel.open
        ? // The class tells the page about starts and extensions, so this is
          // only a safety check.
          editor
          ? 180000
          : 60000
        : editor
          ? 15000
          : 5000;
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
  section.replaceChildren(indicator);
  if (local?.delivered) {
    await sendHistory();
    if (local.events.length && local.expires > Date.now()) {
      const receipt = await request("attempt", { token }).catch(() => null);
      if (receipt?.state === "done") {
        showReceipt(receipt);
        return;
      }
    }
    local = null;
  }
  if (local) {
    dirty = local.dirty ?? true;
    seq = local.seq || 0;
    if (local.snapshot) {
      const restored = {
        ...local.snapshot,
        now: local.snapshot.now + Math.max(0, Date.now() - local.anchor),
      };
      display(restored, true);
      indicator.textContent = "Локальна копія. Очікуємо з’єднання.";
    }
  }
  await sync();
}
async function resume() {
  if (!navigator.locks) return startWriter();
  navigator.locks
    .request("fiasko-writer-" + token, { ifAvailable: true }, async (lock) => {
      if (!lock) {
        section.replaceChildren(
          el("p", "Роботу відкрито в іншій вкладці."),
          button("Спробувати знову", resume),
        );
        return;
      }
      await startWriter();
      await new Promise((resolve) =>
        window.addEventListener("pagehide", resolve, { once: true }),
      );
    })
    .catch(storageWarning);
}
async function init() {
  if ("serviceWorker" in navigator)
    navigator.serviceWorker
      .register("/offline.js", { scope: "/join" })
      .catch(() => {
        status.textContent = "Офлайн-перезавантаження недоступне.";
      });
  else status.textContent = "Офлайн-перезавантаження недоступне.";
  try {
    token = localStorage.getItem(storageKey);
  } catch {
    storageWarning();
  }
  try {
    db = await new Promise((resolve, reject) => {
      const req = indexedDB.open("fiasko-classroom", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("drafts");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch {
    storageWarning();
  }
  section.append(
    el("h1", "Участь у тесті"),
    el(
      "p",
      "Учитель бачить відповіді та перебіг роботи, зокрема редагування, вставлення тексту й час, коли сторінка тесту була прихована. Для порівняння входів використовується випадковий код браузера.",
    ),
    el(
      "details",
      el("summary", "Докладніше про дані"),
      el(
        "p",
        "Школа й учитель використовують ці дані для перевірки роботи. Учитель бачить поточну чернетку, а в журналі можуть залишитися видалені фрагменти. Чернетка також зберігається у браузері до підтвердження. Журнал і окремі чернетки зберігаються до 30 днів. За погодженням зі школою вчитель може порівнювати входи між проведеннями до шести місяців. Код не підтверджує особу. Строки зберігання результатів визначає школа. Для доступу, виправлення чи видалення даних зверніться до вчителя або адміністрації школи.",
      ),
    ),
    token
      ? row(button("Повернутися до роботи", resume, true), exitButton())
      : button("Перейти до списку", join, true),
  );
}
document.addEventListener("visibilitychange", () => {
  record("visibility", { state: document.visibilityState });
  if (token && editor) sync();
});
for (const kind of ["focus", "blur", "online", "offline"])
  window.addEventListener(kind, () => {
    record(kind);
    if ((kind === "online" || kind === "focus") && editor) sync();
  });
document.addEventListener("copy", (e) => {
  if (
    !editor?.contains(e.target) &&
    !editor?.contains(getSelection()?.anchorNode)
  )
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
    editor?.contains(active) &&
    active.selectionEnd > active.selectionStart
  )
    return "answer:" + active.selectionStart + "-" + active.selectionEnd;
  const sel = getSelection();
  if (!editor || !sel?.rangeCount || sel.isCollapsed) return "";
  const range = sel.getRangeAt(0),
    parts = [];
  for (const node of editor.querySelectorAll("[data-part]")) {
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
  if (e.pointerType === "mouse" && editor?.contains(e.target))
    record("press", { moved: performance.now() - moveLast < 1500 });
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
init();

const imageStatus = el("small"),
  imageURLs = new Map();
imageStatus.setAttribute("role", "status");
let fetchingImages = false;
function studentImage(x) {
  if (!x.media) return "";
  const img = el("img");
  img.alt = x.alt;
  img.dataset.media = x.media;
  if (imageURLs.has(x.media)) img.src = imageURLs.get(x.media);
  return img;
}
async function clearImages() {
  for (const url of imageURLs.values()) URL.revokeObjectURL(url);
  imageURLs.clear();
  const prefix = "image:" + token + ":";
  if (db)
    await transaction("readwrite", (s) =>
      s.delete(IDBKeyRange.bound(prefix, prefix + "~")),
    ).catch(storageWarning);
}
async function loadImages(items) {
  if (fetchingImages) return;
  const ids = new Set(
    items.flatMap((q) => [q, ...q.options].map((x) => x.media).filter(Boolean)),
  );
  if (!ids.size || ids.size === imageURLs.size) return;
  fetchingImages = true;
  imageStatus.textContent = "Завантажуємо зображення…";
  for (const id of ids) {
    if (stopped) break;
    if (imageURLs.has(id)) continue;
    const key = "image:" + token + ":" + id;
    try {
      let blob =
        db &&
        (await transaction("readonly", (s) => s.get(key)).catch(() => null));
      if (!blob) {
        const res = await fetch("/api/attempt", {
          method: "POST",
          credentials: "omit",
          body: JSON.stringify({ token, media: id }),
        });
        if (!res.ok || res.headers.get("Content-Type") !== "image/png")
          continue;
        blob = await res.blob();
        if (db && !stopped)
          await transaction("readwrite", (s) => s.put(blob, key)).catch(
            storageWarning,
          );
      }
      if (stopped) break;
      const url = URL.createObjectURL(blob);
      imageURLs.set(id, url);
      for (const img of document.querySelectorAll("img[data-media]"))
        if (img.dataset.media === id) img.src = url;
    } catch {
      /* Retry missing images on the next sync. */
    }
  }
  imageStatus.textContent =
    imageURLs.size === ids.size
      ? ""
      : "Частина зображень недоступна. Перевірте зв’язок і синхронізуйте.";
  fetchingImages = false;
}
