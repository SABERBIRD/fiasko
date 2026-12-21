// Replay of one learner (docs/replay.md): event log, questions as blocks,
// scale. During a running test it opens live and plays new batches at the
// pace the learner wrote them.
function markText(text, ranges) {
  if (!ranges?.length) return [text];
  const out = [];
  let at = 0;
  for (const r of [...ranges].sort((a, b) => a.from - b.from)) {
    const from = Math.max(at, Math.min(text.length, r.from)),
      to = Math.min(text.length, r.to);
    if (from > at) out.push(text.slice(at, from));
    if (to > from) out.push(h("mark", null, text.slice(from, to)));
    at = Math.max(at, to);
  }
  out.push(text.slice(at));
  return out;
}
function describe(e, itemsIndex) {
  const n = (q) => (itemsIndex.has(q) ? itemsIndex.get(q) + 1 : "?");
  switch (e.kind) {
    case "start":
      return "почав роботу";
    case "resume":
      return "повернувся до роботи";
    case "open":
    case "next":
    case "previous":
    case "jump":
      return "перейшов до питання " + n(e.q);
    case "edit":
      return e.source === "paste"
        ? {
            text: "вставив з буфера " + (e.insert?.length ?? 0) + " символів",
            alert: true,
          }
        : e.insert?.length
          ? "набрав " + e.insert.length + " симв."
          : "стер " + (e.remove ?? 0) + " симв.";
    case "toggle":
      return e.checked
        ? "обрав варіант у питанні " + n(e.q)
        : "зняв вибір у питанні " + n(e.q);
    case "point":
      return "поставив позначку в питанні " + n(e.q);
    case "pair":
      return e.col
        ? "обрав пару в питанні " + n(e.q)
        : "зняв пару в питанні " + n(e.q);
    case "clear":
      return "стер відповідь у питанні " + n(e.q);
    case "visibility":
      return e.state === "hidden"
        ? { text: "вийшов з вкладки", alert: true }
        : "повернувся на вкладку";
    case "copy":
      return { text: "скопіював виділене", alert: true };
    case "selection":
      return "виділив текст";
    case "pointer":
      return (
        "рухав мишею " +
        Math.max(1, Math.round((e.duration ?? 0) / 1000)) +
        " с"
      );
    case "submit":
      return "здав роботу";
    case "timeout":
      return "час вийшов";
    case "received":
      return "роботу отримано";
    case "extension":
      return "додано час";
    case "gap":
      return { text: "частина запису відсутня", alert: true };
    default:
      return null;
  }
}
// Consecutive typing in one question becomes one log row.
function logRows(events, itemsIndex) {
  const rows = [];
  events.forEach((e, i) => {
    const d = describe(e, itemsIndex);
    if (!d) return;
    const last = rows[rows.length - 1];
    if (
      e.kind === "edit" &&
      e.source !== "paste" &&
      last?.kind === "edit" &&
      last.q === e.q &&
      e.time - last.end < 4000
    ) {
      last.typed += e.insert?.length ?? 0;
      last.end = e.time;
      last.last = i;
      last.text =
        "набрав " +
        last.typed +
        " симв. за " +
        Math.max(1, Math.round((last.end - last.time) / 1000)) +
        " с";
      return;
    }
    const text = typeof d === "string" ? d : d.text;
    rows.push({
      kind: e.kind === "edit" && e.source !== "paste" ? "edit" : e.kind,
      q: e.q,
      time: e.time,
      end: e.time,
      first: i,
      last: i,
      typed: e.insert?.length ?? 0,
      text,
      alert: typeof d === "object" && d.alert,
    });
  });
  return rows;
}

routes.replay = async (ticket, id, attemptId) => {
  const state = await openRun(id);
  if (ticket !== generation) return;
  const { own, bundle } = state;
  const attempt = state.run.attempts.find((a) => a.id === attemptId);
  if (!attempt) return go("#/class/" + id);
  const order = own.test.order.filter((q) =>
    attempt.plan.some((p) => p.id === q),
  );
  // Items in the learner's own option order, so replayed toggles match.
  const items = attempt.plan.map((p) => {
    const q = bundle.items[p.id];
    return {
      id: p.id,
      type: q.type,
      prompt: q.prompt,
      options: p.options
        .map((oid) => q.options.find((o) => o.id === oid))
        .filter(Boolean),
    };
  });
  const itemsIndex = new Map(order.map((q, i) => [q, i]));
  let batches = [],
    cursor = 0,
    index = null,
    events = [],
    rows = [],
    time = 0,
    playing = false,
    speed = 1,
    live = attempt.state !== "done" && !state.run.closed,
    latest = null,
    stopped = false;
  async function load() {
    const d = await api(
      "runs/" + id + "/replay?attempt=" + attemptId + "&after=" + cursor,
    );
    cursor = d.cursor;
    for (const b of d.batches) {
      batches.push({
        version: 1,
        events: await openHistory(attemptId, b),
        gap: b.gap,
        generation: b.generation,
        arrival: b.arrival,
        order: b.ordinal,
      });
    }
    const answers = await openAnswers(keys, attemptId, d.draft);
    latest = {
      arrival: d.submitted ?? d.received,
      position: d.position,
      draft: answers,
      generation: d.generation,
      submitted: d.submitted,
    };
    if (d.submitted) live = false;
    events = replayEvents(
      items,
      batches,
      state.run.started ?? d.now,
      d.submitted ? latest : null,
    );
    index = indexReplay(items, events);
    events = index.events;
    rows = logRows(events, itemsIndex);
  }
  await load();
  if (ticket !== generation) return;
  time = live ? index.duration : 0;
  const logBox = h("div", {
    class: "crt",
    style: "min-height: 520px; max-height: 620px; overflow: auto",
  });
  const questions = h("ol", { class: "list" });
  const scaleTime = h("span", { class: "mono", style: "font-weight: 600" });
  const track = h("input", {
    type: "range",
    min: "0",
    max: "1000",
    value: "0",
    "aria-label": "Шкала",
    style: "width: 100%",
  });
  const playButton = h("button", { type: "button" });
  const liveButton = h(
    "button",
    { type: "button", class: "primary" },
    h("span", { class: "live" }, h("span", { class: "dot" }), "Наживо"),
  );
  function paintLog(active) {
    logBox.replaceChildren(
      h(
        "ul",
        { class: "list plain" },
        ...rows.map((r, i) => {
          const li = h(
            "li",
            { style: "padding: 4px 0; cursor: pointer" },
            clock(r.time) + "  ",
            r.alert ? h("span", { class: "inv" }, r.text) : r.text,
          );
          if (i === active) li.classList.add("hi");
          li.onclick = () => {
            time = r.time;
            playing = false;
            live = false;
            paint();
          };
          return li;
        }),
      ),
      live
        ? h("p", null, h("span", { class: "cursor" }, "█"))
        : h(
            "p",
            { class: "dim", style: "margin-top: 8px" },
            "↑↓ події · пробіл відтворити",
          ),
    );
    logBox.querySelector("li.hi")?.scrollIntoView({ block: "nearest" });
  }
  function paintQuestions(s) {
    questions.replaceChildren();
    for (const [i, qid] of order.entries()) {
      const q = bundle.items[qid];
      const answer = s.draft[qid];
      const here = s.q === qid;
      const marks = here ? s.highlight : null;
      const of = (part) => marks?.filter((m) => m.part === part);
      const body = h("div", { class: "body" });
      if (q.image)
        body.append(
          h(
            "div",
            { style: "max-width: 260px" },
            pictureFrame(q.image, teacherBytes),
          ),
        );
      if (q.type === "written")
        body.append(
          h(
            "div",
            { class: "answer mono" },
            ...markText(answer ?? "", of("answer")),
            here && playing ? h("span", { class: "cursor" }, "▌") : null,
          ),
        );
      else if (q.type === "point")
        body.append(
          el(
            "p",
            answer ? "позначка поставлена" : muted("ще немає позначки", "span"),
          ),
        );
      else if (q.type === "match" || q.type === "order") {
        const pairs = pairsText(q, answer);
        body.append(
          ...(pairs.length
            ? pairs.map((t) => h("div", { class: "opt" }, t))
            : [muted("ще немає пар")]),
        );
      } else
        for (const o of q.options) {
          const on = (answer ?? []).includes?.(o.id);
          body.append(
            h(
              "div",
              { class: "opt" },
              h(
                "span",
                {
                  class:
                    "mark" +
                    (q.type === "single" ? " round" : "") +
                    (on ? " on" : ""),
                },
                on ? "✓" : "",
              ),
              h("span", null, ...markText(o.text, of("o:" + o.id))),
            ),
          );
        }
      const li = h(
        "li",
        { class: "qrow" + (here ? " active" : "") },
        h("span", { class: "num" }, String(i + 1)),
        h("span", { class: "prompt" }, ...markText(q.prompt, of("prompt"))),
        h(
          "span",
          { class: "meta" },
          here
            ? "учень тут"
            : answer == null || answer?.length === 0
              ? ""
              : "відповів",
        ),
        body,
      );
      questions.append(li);
    }
  }
  function paint() {
    const s = index.seek(time);
    const count = index.countAt(time);
    const active = rows.findIndex(
      (r) => r.first < count && r.last >= count - 1,
    );
    paintLog(active >= 0 ? active : rows.findLastIndex((r) => r.first < count));
    paintQuestions(s);
    scaleTime.textContent = clock(time) + " / " + clock(index.duration);
    track.value = String(
      index.duration ? Math.round((time / index.duration) * 1000) : 0,
    );
    playButton.textContent = playing ? "❚❚ Пауза" : "▶ Відтворити";
    liveButton.hidden = attempt.state === "done" || state.run.closed;
    liveButton.setAttribute("aria-pressed", live ? "true" : "false");
  }
  track.oninput = () => {
    time = (+track.value / 1000) * index.duration;
    live = false;
    paint();
  };
  playButton.onclick = () => {
    playing = !playing;
    if (playing && time >= index.duration) time = 0;
    paint();
  };
  liveButton.onclick = () => {
    live = true;
    playing = true;
    paint();
  };
  const step = (dir) => () => {
    const count = index.countAt(time);
    const r =
      dir > 0
        ? rows.find((x) => x.first >= count)
        : [...rows].reverse().find((x) => x.time < time);
    if (r) time = r.time;
    live = false;
    playing = false;
    paint();
  };
  const speedSelect = select({ 1: "1×", 2: "2×", 4: "4×", 8: "8×" });
  speedSelect.setAttribute("aria-label", "Швидкість");
  speedSelect.style.width = "auto";
  speedSelect.onchange = () => (speed = +speedSelect.value);
  // Playback clock: real time, or live at the learner's own pace.
  let last = performance.now();
  const tick = setInterval(() => {
    const t = performance.now(),
      dt = t - last;
    last = t;
    if (playing || live) {
      const before = time;
      time = Math.min(index.duration, time + dt * (live ? 1 : speed));
      if (time >= index.duration && !live) playing = false;
      if (time !== before) paint();
    }
  }, 100);
  let poll = 0;
  async function follow() {
    if (stopped || !live) return;
    try {
      await load();
    } catch {}
    paint();
    poll = setTimeout(follow, 4000);
  }
  if (live) {
    playing = true;
    follow();
  }
  onLeave(() => {
    stopped = true;
    clearInterval(tick);
    clearTimeout(poll);
  });
  document.onkeydown = (e) => {
    if (e.target.closest("input, select, textarea")) return;
    if (e.key === " ") {
      e.preventDefault();
      playButton.click();
    }
    if (e.key === "ArrowDown" || e.key === "ArrowRight") step(1)();
    if (e.key === "ArrowUp" || e.key === "ArrowLeft") step(-1)();
  };
  onLeave(() => (document.onkeydown = null));
  const prev = button("‹ Назад", step(-1));
  const next = button("Далі ›", step(1));
  show(
    "Тести",
    "Відтворення · " + learnerName(own, attempt.seat),
    h(
      "div",
      { class: "row", style: "justify-content: space-between" },
      h(
        "a",
        {
          class: "b",
          href:
            attempt.state === "done"
              ? "#/learner/" + id + "/" + attemptId
              : "#/class/" + id,
        },
        attempt.state === "done" ? "← Робота учня" : "← Клас",
      ),
    ),
    h(
      "div",
      { class: "cols log-left" },
      (() => {
        const w = win("журнал подій", 2, logBox);
        w.querySelector(".wb").classList.add("flush");
        return w;
      })(),
      win(learnerName(own, attempt.seat) + " · відтворення", 1, questions),
    ),
    win(
      "шкала",
      3,
      h(
        "div",
        { class: "row" },
        prev,
        playButton,
        next,
        speedSelect,
        h("span", { style: "flex: 1" }),
        liveButton,
        scaleTime,
      ),
      track,
      live || attempt.state !== "done"
        ? muted(
            "Дані з телефона приходять кожні кілька секунд. Набір тексту програється в тому темпі, як учень писав, тому відставання до 10 с. Можна перемотати назад, кнопка «Наживо» повертає до кінця.",
          )
        : null,
    ),
  );
  paint();
};
