// Results of a run and one learner's answers with points and grade.
async function gradeRun(state) {
  const rows = [];
  for (const a of state.run.attempts.filter((x) => x.current)) {
    const answers = await openAnswers(keys, a.id, a.draft);
    let review = null;
    if (a.review)
      review = await open(keys.account, a.review, "review/" + a.id).catch(
        () => null,
      );
    const items = scoringItems(state.own, a.plan);
    const result = score(items, answers, review?.marks ?? {});
    const scale = review?.scale ?? 12;
    rows.push({
      a,
      answers,
      review,
      items,
      result,
      scale,
      ...assessment(result, scale),
    });
  }
  return rows;
}
function gradeOf(r) {
  return r.review?.grade ?? (r.a.state === "done" ? r.suggestion : null);
}
function numberUk(x) {
  return x == null ? "—" : String(Math.round(x * 10) / 10).replace(".", ",");
}
routes.results = async (ticket, id) => {
  const state = await openRun(id);
  if (!runsCache) await loadRuns();
  if (ticket !== generation) return;
  sendSummaries(state);
  const rows = await gradeRun(state);
  const { own } = state;
  const done = rows.filter((r) => r.a.state === "done");
  const waiting = done.filter((r) => r.result.counts.pending);
  const graded = done.map(gradeOf).filter((g) => g != null);
  const avg = graded.length
    ? graded.reduce((s, g) => s + g, 0) / graded.length
    : null;
  const firstWaiting = waiting[0] ?? done[0];
  const stat = (title, value) =>
    el(
      "div",
      h("span", { class: "mut mono", style: "font-size: .8rem" }, title),
      h(
        "p",
        { class: "timer", style: "font-size: 1.4rem; margin-top: 6px" },
        value,
      ),
    );
  const others = (runsCache ?? []).filter((r) => r.own.test.id === own.test.id);
  const pick = select(
    Object.fromEntries(
      others.map((r) => [
        r.id,
        r.own.className + ", " + new Date(r.created).toLocaleDateString("uk"),
      ]),
    ),
    id,
  );
  pick.setAttribute("aria-label", "Яке проведення");
  pick.style.width = "auto";
  pick.onchange = () => go("#/results/" + pick.value);
  const view = { mode: "students" };
  const body = el("div");
  function students() {
    const tbody = h("tbody");
    const sorted = [...own.roster].sort((x, y) =>
      x.name.localeCompare(y.name, "uk"),
    );
    for (const s of sorted) {
      const r = rows.find((x) => x.a.seat === s.seat);
      let st;
      if (!r) st = h("span", { class: "inv" }, "НЕ ЗАЙШОВ");
      else if (r.a.state !== "done")
        st = h("span", { class: "inv" }, "НЕ ЗДАНО");
      else if (r.result.counts.pending)
        st = h(
          "a",
          { class: "inv", href: "#/learner/" + id + "/" + r.a.id },
          "ПЕРЕВІРИТИ",
        );
      else
        st = h(
          "span",
          { class: "dim" },
          r.review ? "перевірено" : "оцінено автоматично",
        );
      const link = r
        ? h("a", { href: "#/learner/" + id + "/" + r.a.id }, s.name)
        : s.name;
      tbody.append(
        h(
          "tr",
          null,
          h("th", { scope: "row", style: "font-weight: 400" }, link),
          h(
            "td",
            null,
            r
              ? numberUk(r.result.earned) + " з " + numberUk(r.result.possible)
              : "—",
          ),
          h("td", null, r?.percent != null ? Math.round(r.percent) + "%" : "—"),
          h("td", { class: "hi" }, r ? String(gradeOf(r) ?? "—") : "—"),
          h("td", { class: "wrap" }, st),
        ),
      );
    }
    return h(
      "div",
      { class: "crt" },
      h(
        "div",
        {
          style: "max-height: 440px; overflow: auto",
          tabindex: "0",
          "aria-label": "Результати учнів",
        },
        h(
          "table",
          null,
          h(
            "thead",
            null,
            h(
              "tr",
              null,
              ...[
                ["УЧЕНЬ", 28],
                ["БАЛИ", 14],
                ["%", 10],
                ["ОЦІНКА", 12],
                ["СТАН", 36],
              ].map(([t, w]) =>
                h("th", { scope: "col", style: "width: " + w + "%" }, t),
              ),
            ),
          ),
          tbody,
        ),
      ),
      h(
        "p",
        { class: "dim", style: "margin-top: 10px" },
        "усі " +
          own.roster.length +
          " учнів, список гортається · ім’я відкриває роботу",
      ),
    );
  }
  function questions() {
    const list = h("ol", { class: "list" });
    for (const qid of own.test.order) {
      const item = state.bundle.items[qid];
      const answered = rows.filter(
        (r) => r.a.state === "done" && r.items.some((i) => i.id === qid),
      );
      const right = answered.filter((r) => {
        const one = score(
          r.items.filter((i) => i.id === qid),
          r.answers,
          r.review?.marks ?? {},
        );
        return one.counts.correct;
      }).length;
      list.append(
        h(
          "li",
          { class: "qrow" },
          h("span", { class: "num" }, String(list.children.length + 1)),
          h("span", { class: "prompt" }, item.prompt),
          h(
            "span",
            { class: "meta" },
            answered.length
              ? Math.round((100 * right) / answered.length) + "% правильно"
              : "—",
          ),
        ),
      );
    }
    return list;
  }
  function paint() {
    body.replaceChildren(
      view.mode === "students"
        ? win(own.className + " · результати", 2, students())
        : win("питання", 2, questions()),
    );
    if (view.mode === "students")
      body.querySelector(".wb").classList.add("flush");
    tabs
      .querySelectorAll("button")
      .forEach((b) =>
        b.setAttribute(
          "aria-current",
          b.dataset.mode === view.mode ? "page" : "false",
        ),
      );
  }
  const tabs = h(
    "nav",
    { class: "sub", "aria-label": "Вигляд" },
    ...[
      ["students", "Учні"],
      ["questions", "Питання"],
    ].map(([mode, text]) => {
      const b = h(
        "button",
        { type: "button", class: "tab", "data-mode": mode },
        text,
      );
      b.onclick = () => {
        view.mode = mode;
        paint();
      };
      return b;
    }),
  );
  const download = button("Завантажити таблицю", () => {
    const table = [["Учень", "Бали", "З", "%", "Оцінка", "Стан"]];
    for (const s of own.roster) {
      const r = rows.find((x) => x.a.seat === s.seat);
      table.push([
        s.name,
        r ? r.result.earned : "",
        r ? r.result.possible : "",
        r?.percent != null ? Math.round(r.percent) : "",
        r ? (gradeOf(r) ?? "") : "",
        !r
          ? "не зайшов"
          : r.a.state !== "done"
            ? "не здано"
            : r.result.counts.pending
              ? "перевірити"
              : "перевірено",
      ]);
    }
    const a = h("a", {
      href: URL.createObjectURL(new Blob([csv(table)], { type: "text/csv" })),
      download: own.test.name + " " + own.className + ".csv",
    });
    a.click();
  });
  show(
    "Тести",
    own.test.name +
      " · " +
      own.className +
      " · " +
      new Date(state.run.created).toLocaleDateString("uk"),
    win(
      "підсумок",
      1,
      h(
        "div",
        { class: "row", style: "gap: 2rem" },
        stat("Середня оцінка", avg == null ? "—" : numberUk(avg) + " з 12"),
        stat("Здали", done.length + "/" + own.roster.length),
        stat("Чекають перевірки", String(waiting.length)),
        h("span", { style: "flex: 1" }),
        firstWaiting
          ? h(
              "a",
              {
                class: "b primary",
                href: "#/learner/" + id + "/" + firstWaiting.a.id,
              },
              "Перевірити по черзі",
            )
          : null,
      ),
    ),
    h(
      "div",
      { class: "row", style: "justify-content: space-between" },
      tabs,
      row(pick, download),
    ),
    body,
  );
  paint();
};

// ---- One learner's answers (approved answers block) ----
routes.learner = async (ticket, id, attemptId) => {
  const state = await openRun(id);
  if (ticket !== generation) return;
  const rows = await gradeRun(state);
  const r = rows.find((x) => x.a.id === attemptId);
  if (!r) return go("#/results/" + id);
  const { own, bundle } = state;
  const order = rows
    .filter((x) => x.a.state === "done")
    .sort((x, y) =>
      learnerName(own, x.a.seat).localeCompare(
        learnerName(own, y.a.seat),
        "uk",
      ),
    );
  const at = order.findIndex((x) => x.a.id === attemptId);
  const marks = { ...(r.review?.marks ?? {}) };
  const list = h("ol", { class: "list" });
  let saveTimer = 0;
  const grade = h("input", {
    type: "number",
    min: "1",
    max: "12",
    value: String(r.review?.grade ?? r.suggestion ?? ""),
  });
  const total = el("p");
  const suggestionLine = muted("");
  function recount() {
    const result = score(r.items, r.answers, marks);
    const as = assessment(result, 12);
    total.replaceChildren(
      h(
        "span",
        { class: "timer", style: "font-size: 1.4rem" },
        numberUk(result.earned) + "/" + numberUk(result.possible),
      ),
    );
    suggestionLine.textContent =
      (as.percent != null ? Math.round(as.percent) + "%" : "—") +
      (as.suggestion
        ? " · пропонуємо оцінку " + as.suggestion
        : result.counts.pending
          ? " · є неоцінені відповіді"
          : "");
    return { result, as };
  }
  // Saved a few seconds after the last change, as one small sealed record.
  function queueSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 3000);
  }
  async function saveNow() {
    clearTimeout(saveTimer);
    const g = grade.value
      ? Math.max(1, Math.min(12, Math.round(+grade.value)))
      : null;
    const box = await seal(
      keys.account,
      { marks, grade: g, scale: 12 },
      "review/" + r.a.id,
    );
    try {
      await api("runs/" + id, "PATCH", {
        action: "review",
        attempt: r.a.id,
        review: box,
      });
      say("Збережено.");
    } catch (e) {
      say(e.message);
    }
  }
  onLeave(() => saveTimer && saveNow());
  grade.oninput = queueSave;
  for (const [i, item] of r.items.entries()) {
    const q = bundle.items[item.id];
    const answer = r.answers[item.id];
    const one = score([item], r.answers, marks);
    let shown, verdict;
    if (item.type === "written") {
      shown = answer?.trim() ? answer : "—";
      const points = h("input", {
        type: "number",
        min: "0",
        max: String(item.weight),
        step: "0.5",
        value: marks[item.id] ?? "",
        style: "width: 6rem",
      });
      points.oninput = () => {
        if (points.value === "") delete marks[item.id];
        else marks[item.id] = Math.max(0, Math.min(item.weight, +points.value));
        recount();
        queueSave();
      };
      verdict = h(
        "label",
        { class: "inline" },
        "Бали ",
        points,
        " з " + item.weight,
      );
    } else if (item.type === "point") {
      shown = answer
        ? "позначка " + (one.counts.correct ? "в зоні" : "поза зоною")
        : "—";
      verdict = null;
    } else if (item.type === "match" || item.type === "order") {
      const texts = pairsText({ ...q, type: item.type }, answer);
      shown = texts.length ? texts.join("; ") : "—";
    } else {
      const texts = (answer ?? []).map(
        (oid) => q.options.find((o) => o.id === oid)?.text ?? "?",
      );
      shown = texts.length ? texts.join(", ") : "—";
    }
    const partial =
      (item.type === "match" || item.type === "order") &&
      one.earned > 0 &&
      !one.counts.correct;
    const tag = partial
      ? h(
          "span",
          { class: "verdict chip warn" },
          "частково: " + numberUk(one.earned) + " з " + numberUk(item.weight),
        )
      : one.counts.correct
        ? h(
            "span",
            { class: "verdict", style: "color: var(--ok)" },
            "✓ " + numberUk(item.weight) + " з " + numberUk(item.weight),
          )
        : one.counts.pending
          ? h("span", { class: "verdict chip warn" }, "чекає оцінки")
          : item.type === "written" && marks[item.id] != null
            ? h(
                "span",
                { class: "verdict" },
                numberUk(marks[item.id]) + " з " + numberUk(item.weight),
              )
            : h(
                "span",
                { class: "verdict", style: "color: var(--danger)" },
                "✗ 0 з " + numberUk(item.weight),
              );
    const body = h("div", { class: "body" });
    if (q.image)
      body.append(
        h(
          "div",
          { style: "max-width: 260px" },
          pictureFrame(q.image, teacherBytes),
        ),
      );
    body.append(
      el(
        "p",
        h(
          "span",
          { class: "mut", style: "font-size: .85rem" },
          "Відповідь учня: ",
        ),
        shown,
      ),
    );
    if (item.type === "match" || item.type === "order") {
      body.append(
        h(
          "details",
          { class: "more" },
          h(
            "summary",
            null,
            h("span", { class: "arr" }, "▸"),
            " правильні " + (item.type === "match" ? "пари" : "місця"),
          ),
          ...pairsText({ ...q, type: item.type }, item.correct).map((t) =>
            h("div", { class: "opt right" }, t),
          ),
        ),
      );
    } else if (q.options?.length) {
      const more = h(
        "details",
        { class: "more" },
        h("summary", null, h("span", { class: "arr" }, "▸"), " усі варіанти"),
      );
      for (const o of q.options) {
        const right = item.correct.includes(o.id),
          chose = (answer ?? []).includes?.(o.id);
        more.append(
          h(
            "div",
            { class: "opt" + (right ? " right" : "") },
            h(
              "span",
              {
                class:
                  "mark" +
                  (item.type === "single" ? " round" : "") +
                  (right ? " on" : ""),
              },
              right ? "✓" : "",
            ),
            o.text,
            chose
              ? h(
                  "span",
                  { class: "mut", style: "font-size: .85rem" },
                  " · вибір учня",
                )
              : null,
          ),
        );
      }
      body.append(more);
    }
    if (verdict) body.append(verdict);
    list.append(
      h(
        "li",
        { class: "qrow" },
        h("span", { class: "num" }, String(i + 1)),
        h("span", { class: "prompt" }, q.prompt),
        tag,
        body,
      ),
    );
  }
  recount();
  const counts = (state.counts = new Map());
  let copy = 0,
    paste = 0,
    hidden = 0;
  try {
    const replay = await api("runs/" + id + "/replay?attempt=" + attemptId);
    for (const b of replay.batches)
      for (const e of await openHistory(attemptId, b)) {
        if (e.kind === "copy") copy++;
        if (e.kind === "edit" && e.source === "paste") paste++;
        if (e.kind === "visibility" && e.state === "hidden") hidden++;
      }
  } catch {}
  const nav = h(
    "div",
    { class: "row", style: "justify-content: space-between" },
    h("a", { class: "b", href: "#/results/" + id }, "← Результати"),
    row(
      at > 0
        ? h(
            "a",
            {
              class: "b",
              href: "#/learner/" + id + "/" + order[at - 1].a.id,
              "aria-label": "Попередній учень",
            },
            "‹",
          )
        : null,
      h("span", { class: "mut mono" }, at + 1 + " з " + order.length),
      at >= 0 && at < order.length - 1
        ? h(
            "a",
            {
              class: "b",
              href: "#/learner/" + id + "/" + order[at + 1].a.id,
              "aria-label": "Наступний учень",
            },
            "›",
          )
        : null,
    ),
  );
  const observed = (r.a.observations ?? []).length > 1;
  show(
    "Тести",
    own.test.name + " · " + own.className,
    nav,
    h(
      "div",
      { class: "cols side-right" },
      win(
        "відповіді · " +
          countText(r.items.length, "питання", "питання", "питань"),
        3,
        list,
      ),
      stack(
        win(
          learnerName(own, r.a.seat),
          2,
          r.a.late
            ? h(
                "p",
                { class: "chip warn" },
                "Надіслано із запізненням: не було зв’язку, відповіді записано до кінця тесту.",
              )
            : null,
          total,
          suggestionLine,
          label("Оцінка з 12", grade),
          button("Зберегти оцінку", saveNow, true),
        ),
        win(
          "як писав",
          1,
          el(
            "p",
            `Копіювань: ${copy}. Вставлень: ${paste}. Виходів з вкладки: ${hidden}.`,
          ),
          h(
            "a",
            { class: "b primary", href: "#/replay/" + id + "/" + attemptId },
            "Відтворити роботу",
          ),
        ),
        (r.a.trap?.passed ?? 0) >= trapLevels
          ? win(
              "гра для ШІ",
              4,
              el(
                "p",
                "У цьому браузері пройдено " +
                  r.a.trap.passed +
                  " рівнів гри для ШІ-агентів.",
              ),
              muted(
                "Людина так далеко зазвичай не заходить, але це спостереження, не доказ.",
              ),
            )
          : null,
        observed
          ? win(
              "позначка",
              4,
              el("p", "У цьому браузері також заходили під іншим іменем."),
              muted(
                "Це лише спостереження, не доказ: можливо, учні передали телефон.",
              ),
            )
          : null,
      ),
    ),
  );
};
