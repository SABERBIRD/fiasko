function menu(items) {
  const s = el("select");
  for (const x of items) s.add(new Option(x.name, x.id));
  return s;
}
async function runsPage(ticket) {
  const [runs, classes, tests] = await Promise.all(
    ["runs", "classes", "tests"].map((k) => api(k)),
  );
  if (generation !== ticket) return;
  const group = menu(classes),
    test = menu(tests),
    minutes = number(45),
    limit = number(1);
  const back = field(true, "checkbox"),
    edit = field(true, "checkbox"),
    summary = field(true, "checkbox");
  section.append(
    form(
      "Відкрити лобі",
      async () => {
        const { id, link } = await api("runs", "POST", {
          classId: group.value,
          testId: test.value,
          minutes: +minutes.value,
          limit: +limit.value,
          back: back.checked,
          edit: edit.checked,
          summary: summary.checked,
        });
        await runView(id, link);
      },
      row(label("Клас", group), label("Тест", test)),
      row(label("Тривалість у хвилинах", minutes), label("Ліміт спроб", limit)),
      row(
        label("Дозволити повернення", back),
        label("Змінювати попередні відповіді", edit),
        label("Показати підсумок", summary),
      ),
    ),
  );
  for (const r of runs)
    section.append(
      el(
        "article",
        el("h2", r.className + " · " + r.name),
        new Date(r.created).toLocaleString("uk"),
        r.closed ? "Завершено" : r.started ? "Розпочато" : "Лобі",
        button("Відкрити", () => runView(r.id)),
      ),
    );
}
const stateNames = {
  waiting: "У лобі",
  active: "Працює",
  done: "Здано",
  expired: "Час вичерпано",
};
async function runView(id, link) {
  const ticket = ++generation,
    path = "runs/" + id;
  const r = await api(path + "/changes?after=0");
  if (ticket !== generation) return;
  const minutes = number(2);
  async function change(action, a, more = {}) {
    const result = await api(path, "PATCH", {
      action,
      attempt: a?.id,
      minutes: +minutes.value,
      ...more,
    });
    if (generation === ticket) await runView(id, result.link || link);
  }
  function control(title, action, a) {
    return button(title, () => {
      if (confirm(title + "?")) return change(action, a);
    });
  }
  section.replaceChildren(
    el("h1", r.className + " · " + r.name),
    row(
      button("Оновити", () => runView(id, link)),
      button("До проведень", () => openPage("runs")),
    ),
  );
  if (!r.closed) {
    if (link && r.open) {
      const url = field(location.origin + "/join#" + link);
      url.readOnly = true;
      section.append(
        label("Посилання для класу", url),
        button("Копіювати посилання", async () => {
          url.select();
          try {
            await navigator.clipboard.writeText(url.value);
            status.textContent = "Скопійовано.";
          } catch {
            status.textContent = "Скопіюйте виділене посилання.";
          }
        }),
      );
    }
    section.append(
      el(
        "p",
        r.open
          ? "Вхід відкрито до " +
              new Date(r.expires).toLocaleString("uk") +
              ". Збережіть посилання перед виходом."
          : "Вхід закрито.",
      ),
      row(
        control("Замінити посилання", "rotate"),
        control("Закрити вхід", "lock"),
        control("Завершити проведення", "close"),
      ),
    );
    if (!r.started)
      section.append(button("Розпочати для всіх", () => change("start"), true));
    section.append(
      row(
        label("Додаткові хвилини", minutes),
        button("Додати всім", () => change("extend")),
      ),
    );
  }
  const refreshClock = liveClock(r, ticket);
  const list = el("div");
  section.append(list);
  const heading = el("div"),
    notices = el("div"),
    archive = el("div");
  const cards = new Map(r.roster.map((s) => [s.seat, el("article")]));
  list.append(heading, notices, ...cards.values(), archive);
  function render(run, pulses = new Set(), changed = null) {
    heading.replaceChildren(
      el(
        "h2",
        "Учні · " +
          run.attempts.filter((a) => a.current).length +
          " з " +
          run.roster.length,
      ),
    );
    notices.replaceChildren(matchesPanel(run));
    for (const s of run.roster) {
      const a = run.attempts.find((a) => a.current && a.seat === s.seat);
      const card = cards.get(s.seat);
      const previous = card.dataset.attempt;
      if (changed && previous === (a?.id ?? "") && !changed.has(previous))
        continue;
      const editing = previous === a?.id && card.querySelector("details");
      const focus = card.contains(document.activeElement)
        ? document.activeElement
        : null;
      const oldButton = focus?.tagName === "BUTTON" ? focus.textContent : null;
      card.dataset.attempt = a?.id ?? "";
      const dot = el("span");
      dot.className = "sync-dot";
      dot.setAttribute("aria-hidden", "true");
      card.replaceChildren(el("h2", dot, s.name + " · " + s.label));
      if (!a) {
        card.append("Очікуємо");
        continue;
      }
      if (pulses.has(a.id)) pulse(dot);
      const contact = el("p", contactLine(a, run.now));
      contact.dataset.contact = a.id;
      const observation = a.observations.find(
        (o) => o.generation === a.generation,
      );
      card.append(
        [
          stateNames[a.state],
          "Спроба " + a.ordinal,
          "Питання " + (a.state === "waiting" ? "—" : a.position + 1),
          "Відповідей " + a.answered + " з " + a.assigned,
        ].join(" · "),
        contact,
        [
          "Вставлень: " + a.pastes,
          "Приховувань: " +
            a.hidden +
            (a.intervals.length
              ? " (" +
                a.intervals.map((ms) => durationText(ms)).join(", ") +
                ")"
              : ""),
          "Браузер: " + (observation?.alias ?? "невідомий"),
          "Додатково: " + a.extra / 60000 + " хв",
        ].join(" · "),
      );
      if (a.submitted)
        card.append(
          "Бали " +
            a.score.earned +
            " з " +
            a.score.possible +
            " · Оцінка: " +
            (a.grade ?? "—"),
        );
      if (a.historyGap)
        card.append(el("p", "У журналі є перерва або відновлення зв’язку."));
      if (a.deadline)
        card.append("До " + new Date(a.deadline).toLocaleTimeString("uk"));
      if (a.conflict) card.append(el("strong", "Зміни для звірки"));
      if (a.pending)
        card.append(
          el("strong", "Запит на перенесення"),
          row(
            control("Підтвердити перенесення", "approve", a),
            control("Відхилити", "reject", a),
          ),
        );
      const controls = row(
        button("Переглянути роботу", () => review(a, s, run)),
        button("Відтворити роботу", () => replayView(run, a.id, link)),
      );
      if (!run.closed) {
        if (a.submitted)
          controls.append(control("Відкрити повторно", "reopen", a));
        else controls.append(button("Додати час", () => change("extend", a)));
        controls.append(control("Від’єднати", "disconnect", a));
        const correction = el(
          "details",
          el("summary", "Виправити вибір імені"),
        );
        const reason = field(),
          target = menu(
            run.roster
              .filter((s) => !run.attempts.some((at) => at.seat === s.seat))
              .map((s) => ({ id: s.seat, name: s.name })),
          );
        function correct(text, action) {
          return button(text, () => {
            if (confirm(text + "?"))
              return change(action, a, {
                reason: reason.value,
                seat: target.value,
              });
          });
        }
        correction.append(
          label("Причина", reason),
          label("Вільне місце", target),
          row(
            correct("Перепризначити й від’єднати", "reassign"),
            correct("Анулювати спробу", "invalidate"),
          ),
        );
        if (!run.started)
          correction.append(correct("Звільнити місце", "release"));
        card.append(editing || correction);
        if (
          run.attempts.filter(
            (x) => x.seat === a.seat && x.disposition !== "released",
          ).length < run.limit
        )
          controls.append(control("Дозволити нову спробу", "retry", a));
      }
      card.append(controls);
      const restore = oldButton
        ? [...card.querySelectorAll("button")].find(
            (btn) => btn.textContent === oldButton,
          )
        : focus;
      if (restore && card.contains(restore))
        restore.focus({ preventScroll: true });
    }
    archive.replaceChildren();
    for (const a of run.attempts.filter((a) => !a.current)) {
      const s = run.roster.find((s) => s.seat === a.seat);
      archive.append(
        button(
          s.name +
            (a.disposition === "invalid"
              ? " · Анульовано "
              : a.disposition === "released"
                ? " · Звільнено "
                : " · Попередня спроба ") +
            a.ordinal,
          () => review(a, s, run),
        ),
      );
    }
  }
  async function review(summary, s) {
    const run = await api(path + "?attempt=" + encodeURIComponent(summary.id));
    if (ticket !== generation) return;
    const a = run.attempts.find((x) => x.id === summary.id);
    if (!a) throw Error("Спроба недоступна.");
    generation++;
    const scores = [];
    const details = el("div");
    for (const q of a.assignment) {
      const answer = a.draft[q.id];
      const item = el(
        "article",
        el("h2", q.prompt),
        illustration(q),
        "Вага " + q.weight,
      );
      if (q.type === "written") {
        item.append(el("p", answer || "Без відповіді"));
        if (a.current && a.submitted && answer?.trim()) {
          const points = number(a.marks[q.id] ?? "");
          points.min = 0;
          points.max = q.weight;
          scores.push([q.id, points]);
          item.append(label("Бали", points));
        }
      } else
        for (const o of q.options)
          item.append(
            el(
              "div",
              (answer?.includes(o.id) ? "Вибрано · " : "") +
                (q.correct.includes(o.id) ? "Правильно · " : "") +
                o.text,
              illustration(o),
            ),
          );
      details.append(item);
    }
    const { earned, possible, assessed, counts } = a.score;
    section.replaceChildren(
      el("h1", s.name),
      button("До класу", () => runView(id, link)),
      button("Відтворити роботу", () => replayView(r, a.id, link)),
      el(
        "p",
        `Бали ${earned} з ${possible} · Перевірено на ${assessed} · Очікують перевірки ${counts.pending}`,
      ),
      details,
    );
    for (const c of run.conflicts.filter((c) => c.attempt === a.id)) {
      const draft = JSON.parse(c.data).draft;
      const panel = el(
        "article",
        el(
          "h2",
          c.reason === "late" ? "Пізня доставка" : "Окрема чернетка для звірки",
        ),
        new Date(c.arrival).toLocaleString("uk"),
      );
      for (const q of a.assignment) {
        const value = draft?.[q.id];
        panel.append(
          el("p", q.prompt),
          el(
            "p",
            Array.isArray(value)
              ? q.options
                  .filter((o) => value.includes(o.id))
                  .map((o) => o.text)
                  .join(", ")
              : String(value ?? "Без відповіді"),
          ),
        );
      }
      async function decide(accept) {
        if (
          !confirm(
            accept
              ? "Замінити відповіді цією чернеткою й скинути ручні бали?"
              : "Залишити чинні відповіді?",
          )
        )
          return;
        await api(path, "PATCH", {
          action: "resolve",
          attempt: a.id,
          revision: a.revision,
          conflict: c.id,
          accept,
        });
        await runView(id, link);
      }
      if (c.decision)
        panel.append(
          c.decision === "accepted"
            ? "Чернетку прийнято"
            : "Залишено чинні відповіді",
        );
      else if (a.current && a.submitted)
        panel.append(
          row(
            button("Прийняти чернетку", () => decide(true)),
            button("Залишити чинну роботу", () => decide(false)),
          ),
        );
      section.append(panel);
    }
    if (a.submitted && a.current) {
      const controls = gradeControls(a, scores);
      section.append(
        controls.node,
        button(
          "Зберегти бали",
          async () => {
            await api(path, "PATCH", {
              action: "review",
              attempt: a.id,
              ...controls.values(),
            });
            await runView(id, link);
          },
          true,
        ),
      );
    }
  }
  render(r);
  refreshClock(false);
  // The class object (room.js) pushes "changed" hints and who is connected.
  // Without the socket the page polls every 10 s as before; with it, only
  // every 60 s as a safety net.
  let socket = null,
    pollTimer = 0,
    polling = false;
  function later(delay) {
    clearTimeout(pollTimer);
    if (ticket === generation && !r.closed) pollTimer = setTimeout(poll, delay);
  }
  async function poll() {
    if (ticket !== generation) return socket?.close();
    if (polling) return later(1000);
    polling = true;
    try {
      const next = await api(path + "/changes?after=" + r.cursor);
      if (ticket !== generation) return;
      if (next.revision !== r.revision || next.open !== r.open)
        return runView(id, link);
      const pulses = mergeRun(r, next);
      if (next.attempts.length)
        render(r, pulses, new Set(next.attempts.map((a) => a.id)));
      refreshClock(false);
    } catch {
      if (ticket === generation) refreshClock(true);
    } finally {
      polling = false;
    }
    later(socket?.readyState === 1 ? 60000 : 10000);
  }
  function listen() {
    if (ticket !== generation || r.closed || !window.WebSocket) return;
    try {
      socket = new WebSocket(
        location.origin.replace(/^http/, "ws") +
          "/api/teacher/" +
          path +
          "/socket",
      );
    } catch {
      return;
    }
    const keep = setInterval(() => {
      if (ticket !== generation) {
        clearInterval(keep);
        socket?.close();
      } else if (socket?.readyState === 1)
        socket.send(JSON.stringify({ t: "presence" }));
    }, 50000);
    socket.onmessage = (e) => {
      if (ticket !== generation) return socket.close();
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.t === "presence") {
        r.presence = m;
        refreshClock(false);
      } else if (m.t === "changed") later(800);
    };
    socket.onopen = () => socket.send(JSON.stringify({ t: "presence" }));
    socket.onclose = () => {
      clearInterval(keep);
      socket = null;
      if (ticket === generation && !r.closed)
        setTimeout(listen, 15000 * (0.5 + Math.random()));
    };
  }
  listen();
  if (!r.closed) later(10000);
}
async function privacyPage(ticket) {
  const { days, students } = await api("privacy");
  if (ticket !== generation) return;
  const period = number(days);
  period.min = 1;
  period.max = 30;
  period.step = 1;
  const names = menu(
    students.map((s) => ({ id: s.id, name: s.className + " · " + s.name })),
  );
  section.append(
    el("h2", "Зберігання даних"),
    form(
      "Зберегти й очистити історію",
      async () => {
        if (
          !confirm(
            "Видалити давні записи журналу й окремі чернетки? Відновити їх буде неможливо.",
          )
        )
          return;
        await api("privacy", "PUT", { days: +period.value });
        status.textContent = "Налаштування збережено. Старі записи видалено.";
      },
      label("Дні зберігання журналу та конфліктів (1–30)", period),
      el("p", "Результати та списки залишаються до окремого видалення."),
    ),
  );
  if (students.length)
    section.append(
      form(
        "Видалити дані учня",
        async () => {
          const selected = students[names.selectedIndex];
          if (
            !confirm(
              "Видалити " +
                selected.name +
                " зі списку, усіх завершених проведень цього класу, результатів і журналів без можливості відновлення?",
            )
          )
            return;
          await api("privacy", "DELETE", {
            id: selected.id,
            classId: selected.classId,
          });
          await openPage("settings");
        },
        label("Учень або учениця", names),
      ),
    );
}
