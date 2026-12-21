// The class screen: one screen before and during the test (docs/design.md,
// Screens, «Клас»). Sealed answers and history are opened here, in the
// teacher's browser.
const sealedCache = new Map();
async function openHistory(attempt, batch) {
  const key = attempt + "/" + batch.generation + "/" + batch.batch;
  if (!sealedCache.has(key))
    sealedCache.set(
      key,
      openFrom(
        keys.privateKey,
        batch.box,
        historyPlace(attempt, batch.generation, batch.batch),
      )
        .then((x) => (Array.isArray(x.events) ? x.events : []))
        .catch(() => []),
    );
  return sealedCache.get(key);
}
// One live view of a run, shared by the class, results and replay screens.
async function openRun(id) {
  let run = await api("runs/" + id);
  // Answers that arrive after the test ended (the learner had no connection,
  // or closed the page and came back later) were recorded on the learner's
  // phone before the end: the page stops taking answers at its own deadline.
  // They are taken in and marked as sent late (owner, 21 December 2026).
  const late = (run.conflicts ?? []).filter(
    (c) => c.reason === "late" && !c.decision,
  );
  for (const c of late) {
    const a = run.attempts.find((x) => x.id === c.attempt && x.current);
    if (!a) continue;
    await api("runs/" + id, "PATCH", {
      action: "resolve",
      attempt: a.id,
      conflict: c.id,
      accept: true,
      revision: a.revision,
    }).catch(() => {});
  }
  if (late.length) run = await api("runs/" + id);
  const sentLate = new Set(
    (run.conflicts ?? [])
      .filter((c) => c.reason === "late" && c.decision === "accepted")
      .map((c) => c.attempt),
  );
  for (const a of run.attempts) a.late = sentLate.has(a.id);
  const own = await openTeacherRun(keys, run);
  const bundle = await openStudentBundle(own.runKeyObject, run.student);
  return { run, own, bundle };
}
function learnerName(own, seat) {
  return own.roster.find((r) => r.seat === seat)?.name ?? "учень";
}
function learnerLabel(own, seat) {
  return own.roster.find((r) => r.seat === seat)?.label ?? "учень";
}
function bar(done, total, width = 12) {
  const d = total ? Math.round((done / total) * width) : 0;
  return "█".repeat(d) + "░".repeat(width - d);
}
// Counts for the learner after submitting, when the teacher allowed it.
async function sendSummaries(state) {
  if (!state.run.summary) return;
  for (const a of state.run.attempts) {
    if (!a.current || a.state !== "done" || a.summary || !a.akey || a.sending)
      continue;
    a.sending = true;
    try {
      const answers = await openAnswers(keys, a.id, a.draft);
      const result = score(scoringItems(state.own, a.plan), answers, {});
      const k = await openAttemptKey(keys, a.akey);
      const box = await seal(k, { counts: result.counts }, summaryPlace(a.id));
      await api("runs/" + state.run.id, "PATCH", {
        action: "summary",
        attempt: a.id,
        summary: box,
      });
      a.summary = box;
    } catch {
      a.sending = false;
    }
  }
}

routes.class = async (ticket, id) => {
  const state = await openRun(id);
  if (ticket !== generation) return;
  const { own } = state;
  const byId = new Map(state.run.attempts.map((a) => [a.id, a]));
  let cursor = 0,
    journalCursor = 0,
    seen = {},
    selected = null,
    sortBy = "name",
    sortDir = 1;
  const counts = new Map(); // attempt -> {copy, paste, lastCopy, lastPaste}
  async function absorb(journal) {
    for (const b of journal) {
      const events = await openHistory(b.attempt, b);
      const c = counts.get(b.attempt) ?? {
        copy: 0,
        paste: 0,
        lastCopy: 0,
        lastPaste: 0,
      };
      for (const e of events) {
        if (e.kind === "copy") {
          c.copy++;
          c.lastCopy = b.arrival;
        }
        if (e.kind === "edit" && e.source === "paste") {
          c.paste++;
          c.lastPaste = b.arrival;
        }
      }
      counts.set(b.attempt, c);
    }
  }
  async function refresh() {
    const d = await api(
      "runs/" + id + "/changes?after=" + cursor + "&journal=" + journalCursor,
    );
    cursor = d.cursor;
    journalCursor = d.journalCursor;
    Object.assign(state.run, {
      started: d.started,
      closed: d.closed,
      extra: d.extra,
      expires: d.expires,
      open: d.open,
      joinUntil: d.joinUntil,
      now: d.now,
    });
    for (const a of d.attempts) byId.set(a.id, { ...byId.get(a.id), ...a });
    state.run.attempts = [...byId.values()];
    state.offset = d.now - Date.now();
    await absorb(d.journal);
    sendSummaries(state);
  }
  await refresh();
  if (ticket !== generation) return;

  // ---- live connection to the class room on this device ----
  let socket = null,
    poll = 0,
    timer = 0,
    closed = false;
  function later(ms) {
    clearTimeout(poll);
    poll = setTimeout(async () => {
      try {
        await refresh();
        paint();
      } catch {}
      later(socket?.readyState === 1 ? 60000 : 10000);
    }, ms);
  }
  function connect() {
    if (closed) return;
    socket = local.listen(id, (e) => {
      const m = JSON.parse(e.data);
      if (m.t === "presence") {
        seen = m.seen ?? {};
        state.offset = m.now - Date.now();
        paint();
      } else if (m.t === "changed") later(800);
    });
    socket.send(JSON.stringify({ t: "presence" }));
  }
  connect();
  later(socket ? 60000 : 10000);
  // Presence is asked for again now and then: learners' pings arrive quietly.
  const keepAlive = setInterval(
    () => socket?.send(JSON.stringify({ t: "presence" })),
    15000,
  );
  timer = setInterval(() => paintTime(), 1000);
  onLeave(() => {
    closed = true;
    clearTimeout(poll);
    clearInterval(timer);
    clearInterval(keepAlive);
    socket?.close();
  });

  const now = () => Date.now() + (state.offset ?? 0);
  const current = () => state.run.attempts.filter((a) => a.current);
  const seatAttempt = (seat) => current().find((a) => a.seat === seat);
  function contact(a) {
    const t = Math.max(seen[a.id] ?? 0, a.received ?? 0);
    return now() - t < 60000 ? "зараз" : timeOf(t);
  }
  function lost(a) {
    const t = Math.max(seen[a.id] ?? 0, a.received ?? 0);
    return a.state === "active" && now() - t > 120000;
  }

  // The class runs in this tab (docs/local-first.md). On a computer the
  // teacher may switch to other tabs and programs; phones and tablets put a
  // page in the background to sleep, so there the teacher stays on it.
  // running: the test has started; only then the screen is kept on and
  // the note says so (owner, 21 December 2026).
  function awayHint(running = false) {
    return muted(
      (running && navigator.wakeLock
        ? "Поки йде тест, екран не згасне. "
        : "") +
        (onPhoneOrTablet()
          ? "Тримайте Фіаско на екрані: якщо перемкнутися на інший застосунок, телефон чи планшет призупинить клас. Учні працюють далі, а їхні відповіді дійдуть, щойно ви повернетеся."
          : "Можна перемикатися на інші вкладки й програми, лише не закривайте цю вкладку."),
    );
  }
  // ---- left column ----
  const timeBox = el("div");
  const learnerBox = el("div");
  const joinBox = el("div");
  // A message to all learners: one line on top of their question until they
  // close it. Sealed with the run key, like the questions.
  const messageBox = el("div");
  let lastMessage = null;
  function paintMessage() {
    if (state.run.closed) return messageBox.replaceChildren();
    const text = h("input", {
      maxlength: "200",
      placeholder: "Наприклад: у питанні 5 помилка, пропустіть його",
      "aria-label": "Повідомлення всім учням",
    });
    const send = form(
      "Надіслати всім",
      async () => {
        const line = text.value.trim();
        if (!line) throw Error("Напишіть повідомлення.");
        await api("runs/" + id, "PATCH", {
          action: "message",
          box: await seal(own.runKeyObject, { text: line }, "message"),
        });
        lastMessage = { text: line, at: Date.now() };
        paintMessage();
      },
      text,
    );
    send.classList.add("bare");
    messageBox.replaceChildren(
      win(
        "повідомлення всім",
        3,
        send,
        lastMessage
          ? muted(
              "Надіслано о " +
                timeOf(lastMessage.at) +
                ": «" +
                lastMessage.text +
                "»",
            )
          : muted("Учні побачать його над питанням, поки не закриють."),
      ),
    );
  }
  paintMessage();
  function paintTime() {
    const r = state.run;
    if (!r.started) {
      timeBox.replaceChildren(
        win(
          "час",
          4,
          el("p", r.minutes + " хв на тест"),
          button(
            "Почати для всіх",
            async () => {
              // The answer key goes to the class room for this test only, so
              // learners see their counts even when this screen is closed.
              await api("runs/" + id, "PATCH", {
                action: "start",
                scoring: state.run.summary ? own.keys : undefined,
              });
              await refresh();
              paint();
            },
            true,
          ),
          muted("Учні бачать перше питання одразу після натискання."),
          awayHint(),
        ),
      );
      return;
    }
    const common = r.minutes * 60000 + r.extra;
    const most = Math.max(
      0,
      ...current()
        .filter((a) => !a.submitted)
        .map((a) => a.extra),
    );
    const passed = Math.min(now() - r.started, common + most);
    const total = common + most;
    timeBox.replaceChildren(
      win(
        "час",
        4,
        h(
          "span",
          { class: "mut mono", style: "font-size: .8rem" },
          r.closed ? "Завершено" : "Минуло",
        ),
        h("span", { class: "timer" }, clock(passed)),
        h(
          "div",
          {
            class: "timebar",
            role: "img",
            "aria-label":
              "Минуло " +
              Math.floor(passed / 60000) +
              " хв з " +
              Math.round(common / 60000),
          },
          h("span", {
            class: "common",
            style: "width: " + (common / total) * 100 + "%",
          }),
          h("span", { class: "extra" }),
          h("span", {
            class: "passed",
            style: "width: " + Math.min(100, (passed / total) * 100) + "%",
          }),
        ),
        el(
          "p",
          "Почали о ",
          h("b", null, new Date(r.started).toLocaleTimeString("uk")),
          " · " + Math.round(common / 60000) + " хв усім",
        ),
        most
          ? muted(
              "Жовте: додатковий час, найдовший +" +
                Math.round(most / 60000) +
                " хв",
            )
          : null,
        (r.closed || passed >= total) && unsaved()
          ? stack(
              h("b", null, r.closed ? "Тест завершено." : "Час вийшов."),
              unsavedResults(),
            )
          : null,
        r.closed ? null : awayHint(true),
        r.closed
          ? null
          : button("+2 хв усім", async () => {
              await api("runs/" + id, "PATCH", {
                action: "extend",
                minutes: 2,
              });
              await refresh();
              paint();
            }),
        r.closed
          ? h(
              "a",
              { class: "b primary", href: "#/results/" + id },
              "Результати",
            )
          : button(
              "Завершити і зберегти",
              async () => {
                if (
                  !confirm(
                    "Завершити тест для всіх? Незданні роботи буде здано автоматично.",
                  )
                )
                  return;
                await api("runs/" + id, "PATCH", { action: "close" });
                // The results go into the teacher's file at once.
                await saveToFile().catch((e) => say(e.message));
                go("#/results/" + id);
              },
              true,
            ),
      ),
    );
  }
  function paintLearner() {
    const a = selected && byId.get(selected);
    if (!a) return learnerBox.replaceChildren();
    const extend = (m) => async () => {
      await api("runs/" + id, "PATCH", {
        action: "extend",
        attempt: a.id,
        minutes: m,
      });
      await refresh();
      paint();
    };
    learnerBox.replaceChildren(
      win(
        learnerName(own, a.seat),
        1,
        el("p", "Питання " + (a.position + 1) + " з " + a.plan.length),
        a.state === "done"
          ? el("p", "Здано о " + timeOf(a.submitted))
          : lost(a)
            ? h(
                "p",
                { style: "color: var(--danger)" },
                "Немає зв’язку з " + contact(a),
              )
            : el("p", "Зв’язок: " + contact(a)),
        a.extra
          ? muted("Додано +" + Math.round(a.extra / 60000) + " хв")
          : null,
        trapLine(a),
        a.pending
          ? row(
              button(
                "Підтвердити новий пристрій",
                async () => {
                  await api("runs/" + id, "PATCH", {
                    action: "approve",
                    attempt: a.id,
                  });
                  await refresh();
                  paint();
                },
                true,
              ),
              button("Відхилити", async () => {
                await api("runs/" + id, "PATCH", {
                  action: "reject",
                  attempt: a.id,
                });
                await refresh();
                paint();
              }),
            )
          : null,
        a.state === "done"
          ? null
          : h(
              "div",
              { class: "grid2" },
              button("+2 хв", extend(2)),
              button("−2 хв", extend(-2)),
            ),
        a.state === "done"
          ? h(
              "a",
              { class: "b", href: "#/learner/" + id + "/" + a.id },
              "Відкрити роботу",
            )
          : h(
              "a",
              { class: "b", href: "#/replay/" + id + "/" + a.id },
              "Дивитися наживо",
            ),
      ),
    );
  }
  function paintJoin() {
    const r = state.run;
    const url = runLink(
      location.origin,
      own.link,
      own.runKey,
      keys.fingerprint,
    );
    const code = qrCanvas(url, 150);
    const open = r.open && !r.closed;
    joinBox.replaceChildren(
      win(
        "вхід для учнів",
        3,
        h("div", { style: "display: flex; justify-content: center" }, code),
        button("Копіювати посилання", async () => {
          await navigator.clipboard.writeText(url);
          say("Посилання скопійовано.");
        }),
        button("Копіювати QR-код", async () => {
          const blob = await new Promise((res) =>
            code.toBlob(res, "image/png"),
          );
          await navigator.clipboard.write([
            new ClipboardItem({ "image/png": blob }),
          ]);
          say("QR-код скопійовано.");
        }),
        open && r.joinUntil
          ? el("p", "Учні можуть зайти до ", h("b", null, timeOf(r.joinUntil)))
          : el("p", "Вхід закрито"),
        r.closed
          ? null
          : button("Ще 10 хв на вхід", async () => {
              await api("runs/" + id, "PATCH", { action: "join", minutes: 10 });
              await refresh();
              paint();
            }),
      ),
    );
  }

  // ---- class table (terminal) and summary ----
  const tableBox = el("div");
  const summaryBox = el("div");
  const columns = [
    ["name", "УЧЕНЬ", 20],
    ["progress", "ПИТАННЯ", 24],
    ["state", "СТАН", 18],
    ["copy", "CTRL-C", 9],
    ["paste", "CTRL-V", 9],
    ["extra", "+ЧАС", 7],
    ["contact", "ЗВ’ЯЗОК", 13],
  ];
  function value(key, seat) {
    const a = seatAttempt(seat);
    const c = (a && counts.get(a.id)) || {};
    if (key === "name") return learnerLabel(own, seat);
    if (!a) return -1;
    if (key === "progress") return Object.keys(a.draft ?? {}).length;
    if (key === "state")
      return a.state === "done" ? 3 : lost(a) ? 0 : a.pending ? 1 : 2;
    if (key === "copy") return c.copy ?? 0;
    if (key === "paste") return c.paste ?? 0;
    if (key === "extra") return a.extra;
    if (key === "contact") return Math.max(seen[a.id] ?? 0, a.received ?? 0);
    return 0;
  }
  function paintTable() {
    const seats = own.roster
      .filter((r) => seatAttempt(r.seat))
      .map((r) => r.seat);
    seats.sort((x, y) => {
      const a = value(sortBy, x),
        b = value(sortBy, y);
      // Names A→Я by default; numbers from more to less; a second click reverses.
      const base =
        sortBy === "name" ? String(a).localeCompare(String(b), "uk") : b - a;
      return base * sortDir;
    });
    const head = h("tr");
    for (const [key, title, w] of columns) {
      const sorted = key === sortBy;
      const th = h(
        "th",
        {
          scope: "col",
          style: "width: " + w + "%",
          "aria-sort": sorted
            ? (sortDir === 1) === (key === "name")
              ? "ascending"
              : "descending"
            : null,
        },
        h(
          "button",
          { type: "button" },
          title + " ",
          h(
            "span",
            { class: sorted ? "" : "so", "aria-hidden": "true" },
            sorted ? (sortDir === 1 ? "▲" : "▼") : "↕",
          ),
        ),
      );
      th.firstChild.onclick = () => {
        if (sortBy === key) sortDir = -sortDir;
        else {
          sortBy = key;
          sortDir = 1;
        }
        paintTable();
      };
      head.append(th);
    }
    const body = h("tbody");
    const fresh = (t) => t && now() - t < 120000;
    for (const seat of seats) {
      const a = seatAttempt(seat);
      const c = counts.get(a.id) ?? {};
      const total = a.plan.length,
        done = Object.keys(a.draft ?? {}).length;
      let st;
      if (a.state === "done") st = h("span", { class: "hi" }, "ЗДАНО ✓");
      else if (a.pending) st = h("span", { class: "inv" }, "НОВИЙ ПРИСТРІЙ");
      else if (lost(a)) st = h("span", { class: "inv" }, "НЕМАЄ ЗВ’ЯЗКУ");
      else if (a.state === "waiting") st = "ЗАЙШОВ";
      else st = "ПИШЕ";
      const name = h(
        "a",
        { href: "#", class: selected === a.id ? "inv" : "" },
        learnerLabel(own, seat).toUpperCase(),
      );
      name.onclick = (e) => {
        e.preventDefault();
        selected = a.id;
        paintLearner();
        paintTable();
      };
      const count = (n, t) =>
        n
          ? fresh(t)
            ? h("span", { class: "inv" }, String(n))
            : String(n)
          : h("span", { class: "dim" }, "·");
      body.append(
        h(
          "tr",
          null,
          h("th", { scope: "row", style: "font-weight: 400" }, name),
          h(
            "td",
            null,
            h("span", { "aria-hidden": "true" }, bar(done, total)),
            " " + String(done).padStart(2) + "/" + total,
          ),
          h("td", { class: "wrap" }, st),
          h("td", null, count(c.copy, c.lastCopy)),
          h("td", null, count(c.paste, c.lastPaste)),
          h(
            "td",
            { class: "dim" },
            a.extra ? "+" + Math.round(a.extra / 60000) : "",
          ),
          h("td", { class: "dim" }, a.state === "done" ? "" : contact(a)),
        ),
      );
    }
    tableBox.replaceChildren(
      win(
        own.className + " · клас",
        2,
        h(
          "div",
          { class: "crt" },
          h(
            "div",
            {
              style: "max-height: 760px; overflow: auto",
              tabindex: "0",
              "aria-label": "Учні класу",
            },
            h("table", null, h("thead", null, head), body),
          ),
          h(
            "p",
            { class: "dim", style: "margin-top: 10px" },
            "Натисніть заголовок, щоб сортувати · свіже копіювання й вставка підсвічені 2 хв",
          ),
        ),
      ),
    );
    tableBox.firstChild.querySelector(".wb").classList.add("flush");
  }
  function paintSummary() {
    const cur = current();
    const missing = own.roster
      .filter((r) => !seatAttempt(r.seat))
      .map((r) => r.name);
    const submitted = cur.filter((a) => a.state === "done").length;
    const offline = cur.filter((a) => lost(a)).length;
    summaryBox.replaceChildren(
      win(
        "підсумок",
        1,
        el(
          "p",
          "Здали ",
          h("b", null, String(submitted)),
          " з " + own.roster.length + " · пишуть ",
          h(
            "b",
            null,
            String(cur.filter((a) => a.state === "active" && !lost(a)).length),
          ),
          " · без зв’язку ",
          h("b", null, String(offline)),
        ),
        trapCount(cur)
          ? h(
              "p",
              { class: "chip warn" },
              "Грали в гру для ШІ-агентів: " + trapCount(cur),
            )
          : null,
        missing.length
          ? el(
              "p",
              "Ще не зайшли: " +
                missing.sort((a, b) => a.localeCompare(b, "uk")).join(", "),
            )
          : null,
      ),
    );
  }
  function paint() {
    paintTime();
    paintLearner();
    paintJoin();
    paintTable();
    paintSummary();
  }
  show(
    "Тести",
    own.test.name + " · " + own.className,
    h(
      "div",
      { class: "cols side-left" },
      stack(timeBox, messageBox, learnerBox, joinBox),
      stack(tableBox, summaryBox),
    ),
  );
  paint();
};
function qrCanvas(text, size) {
  const m = qrMatrix(text);
  const quiet = 4,
    n = m.length + quiet * 2;
  const scale = Math.max(
    1,
    Math.floor((size * (window.devicePixelRatio || 1)) / n),
  );
  const c = h("canvas", {
    width: n * scale,
    height: n * scale,
    role: "img",
    "aria-label": "QR-код для входу учнів",
    style: `width: ${size}px; height: ${size}px; image-rendering: pixelated; background: #fff`,
  });
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "#1a1024";
  m.forEach((r, y) =>
    r.forEach(
      (dark, x) =>
        dark &&
        ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale),
    ),
  );
  return c;
}

// The agent trap (docs/agents.md, measure 6). A person rarely goes through
// several levels, so a mark appears only from the third level on.
const trapLevels = 3;
function trapLine(a) {
  if (!a.trap) return null;
  return a.trap.passed >= trapLevels
    ? h(
        "p",
        { class: "chip warn", style: "white-space: normal" },
        "Пройшов " + a.trap.passed + " рівнів гри для ШІ-агентів",
      )
    : muted("Відкривав гру для ШІ-агентів");
}
function trapCount(attempts) {
  return attempts.filter((a) => (a.trap?.passed ?? 0) >= trapLevels).length;
}
