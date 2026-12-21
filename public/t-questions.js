// Question blocks for the teacher (docs/design.md, Question blocks): editing,
// browsing and picking, and the shared one-line summary of a question.
const typeNames = {
  single: "одна відповідь",
  multiple: "кілька відповідей",
  written: "письмова",
  point: "точка на картинці",
  match: "відповідність",
  order: "послідовність",
};
// Matching: left items and right items (side "right"), pairs in correct as
// "left:right". Sequence: items in the right order, correct as "place:item".
const leftItems = (q) => (q.options ?? []).filter((o) => o.side !== "right");
const rightItems = (q) => (q.options ?? []).filter((o) => o.side === "right");
// Pairs as words: "Мазепа → Полтавська битва" or "2. Полтавська битва".
function pairsText(q, pairs) {
  const text = (id) => q.options?.find((o) => o.id === id)?.text ?? "?";
  const split = (p) => [
    p.slice(0, p.indexOf(":")),
    p.slice(p.indexOf(":") + 1),
  ];
  const list = (pairs ?? []).map(split);
  if (q.type === "order")
    return list
      .sort((a, b) => a[0] - b[0])
      .map(([place, id]) => place + ". " + text(id));
  return list.map(([l, r]) => text(l) + " → " + text(r));
}
function orderKey(q) {
  q.correct = (q.options ?? []).map((o, i) => i + 1 + ":" + o.id);
}
function questionMeta(q) {
  const n = q.options?.length ?? 0;
  if (q.type === "written") return "письмова";
  if (q.type === "point") return "точка на картинці";
  if (q.type === "match")
    return (
      "відповідність · " + countText(leftItems(q).length, "пара", "пари", "пар")
    );
  if (q.type === "order")
    return "послідовність · " + countText(n, "крок", "кроки", "кроків");
  const pictures = q.options?.some((o) => o.image) ? " · картинки" : "";
  return (
    (q.type === "single" ? "одна" : "кілька") +
    " · " +
    n +
    " варіанти" +
    pictures
  );
}
function questionProblem(q) {
  if (!q.prompt?.trim()) return "немає тексту";
  if (q.type === "point") return q.image && q.zone ? "" : "немає зони";
  if (q.type === "written") return "";
  if (q.type === "match") {
    const left = leftItems(q).filter((o) => o.text.trim());
    if (left.length < 2) return "замало пар";
    if (left.some((o) => !q.correct?.some((c) => c.startsWith(o.id + ":"))))
      return "не всі пари";
    return "";
  }
  if (q.type === "order")
    return (q.options ?? []).filter((o) => o.text.trim()).length < 2
      ? "замало кроків"
      : "";
  if ((q.options ?? []).filter((o) => o.text.trim() || o.image).length < 2)
    return "замало варіантів";
  if (!q.correct?.length) return "немає правильної";
  if (q.type === "single" && q.correct.length > 1) return "кілька правильних";
  return "";
}
function warnChip(text) {
  return text
    ? h("span", { class: "chip warn", style: "margin-left: 8px" }, text)
    : null;
}
function thumb(image) {
  return image ? pictureFrame(image, teacherBytes) : null;
}
function foldedRow(n, q, onopen) {
  const pics = [q.image, ...(q.options ?? []).map((o) => o.image)].filter(
    Boolean,
  );
  const li = h(
    "li",
    {
      class: "qrow fold",
      tabindex: "0",
      role: "button",
      "aria-label": "Питання " + n + ": редагувати",
    },
    h("span", { class: "num" }, String(n)),
    h(
      "span",
      { class: "prompt" },
      q.prompt || "без тексту",
      warnChip(questionProblem(q)),
    ),
    h("span", { class: "meta" }, questionMeta(q)),
  );
  if (pics.length)
    li.append(
      h("div", { class: "body thumbs" }, ...pics.slice(0, 4).map(thumb)),
    );
  li.onclick = onopen;
  li.onkeydown = (e) =>
    (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onopen());
  return li;
}

// Picture button: asks for a file, uploads it sealed, calls back with the image.
function pictureButton(text, done) {
  const input = h("input", {
    type: "file",
    accept: "image/png,image/jpeg,image/webp",
    hidden: true,
  });
  const b = button(text, () => input.click(), false, { class: "tool" });
  input.onchange = action(async () => {
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    b.disabled = true;
    say("Шифруємо й завантажуємо картинку…");
    try {
      done(await uploadPicture(file));
      say("");
    } finally {
      b.disabled = false;
    }
  });
  return el("span", b, input);
}

// Point zone: click the picture to place the circle, the slider sets its size.
function zoneEditor(q, redraw) {
  const frame = pictureFrame(q.image, teacherBytes);
  frame.style.cursor = "crosshair";
  const ring = h("div", { class: "zone", "aria-hidden": "true" });
  frame.append(ring);
  const size = h("input", {
    type: "range",
    min: "2",
    max: "40",
    value: String(Math.round((q.zone?.r ?? 0.08) * 100)),
  });
  function place() {
    if (!q.zone) return (ring.hidden = true);
    ring.hidden = false;
    const aspect = q.image.h / q.image.w;
    ring.style.cssText = `left:${(q.zone.x - q.zone.r) * 100}%;top:${(q.zone.y - q.zone.r / aspect) * 100}%;width:${q.zone.r * 200}%;height:${(q.zone.r * 200) / aspect}%`;
  }
  frame.onclick = (e) => {
    const r = frame.getBoundingClientRect();
    q.zone = {
      x: (e.clientX - r.left) / r.width,
      y: (e.clientY - r.top) / r.height,
      r: +size.value / 100,
      aspect: q.image.h / q.image.w,
    };
    place();
    redraw?.();
  };
  size.oninput = () => {
    if (q.zone) q.zone.r = +size.value / 100;
    place();
  };
  place();
  return el(
    "div",
    frame,
    label("Розмір кола", size),
    muted(
      "Натисніть на картинку, щоб поставити правильну зону. Учень отримає бал, якщо поставить позначку всередині кола.",
    ),
  );
}

// Matching in the editor: each row is a pair, left = right; extra right
// items (without a pair) make guessing harder, as in the NMT.
function matchEditor(q, repaint, li) {
  q.options ??= [];
  q.correct ??= [];
  const box = el("div");
  const input = (o, placeholder) => {
    const t = h("input", {
      class: "edit",
      value: o.text,
      placeholder,
      "aria-label": placeholder,
    });
    t.oninput = () => (o.text = t.value);
    return t;
  };
  const drop = (...items) =>
    button(
      "×",
      () => {
        const ids = items.map((o) => o.id);
        q.options = q.options.filter((o) => !ids.includes(o.id));
        q.correct = q.correct.filter(
          (c) =>
            !ids.some((id) => c.startsWith(id + ":") || c.endsWith(":" + id)),
        );
        repaint();
      },
      false,
      { class: "tool", "aria-label": "Прибрати" },
    );
  for (const left of leftItems(q)) {
    const pair = q.correct.find((c) => c.startsWith(left.id + ":"));
    let right = q.options.find((o) => o.id === pair?.split(":")[1]);
    if (!right) {
      right = { id: uuid().slice(0, 8), text: "", side: "right" };
      q.options.push(right);
      q.correct.push(left.id + ":" + right.id);
    }
    box.append(
      h(
        "div",
        { class: "opt pairrow" },
        input(left, "Ліворуч"),
        h("span", { "aria-hidden": "true" }, "="),
        input(right, "Праворуч"),
        drop(left, right),
      ),
    );
  }
  const paired = new Set(q.correct.map((c) => c.split(":")[1]));
  for (const extra of rightItems(q).filter((o) => !paired.has(o.id)))
    box.append(
      h(
        "div",
        { class: "opt pairrow" },
        muted("без пари", "span"),
        h("span", { "aria-hidden": "true" }, "="),
        input(extra, "Зайвий варіант праворуч"),
        drop(extra),
      ),
    );
  box.append(
    row(
      button(
        "+ пара",
        () => {
          const l = { id: uuid().slice(0, 8), text: "" };
          const r = { id: uuid().slice(0, 8), text: "", side: "right" };
          q.options.push(l, r);
          q.correct.push(l.id + ":" + r.id);
          repaint();
          li.querySelectorAll(".pairrow input")[
            leftItems(q).length * 2 - 2
          ]?.focus();
        },
        false,
        { class: "tool" },
      ),
      button(
        "+ зайвий праворуч",
        () => {
          q.options.push({ id: uuid().slice(0, 8), text: "", side: "right" });
          repaint();
        },
        false,
        { class: "tool" },
      ),
    ),
    muted(
      "Учень бачить ліві пункти з цифрами, праві з літерами, і для кожної цифри обирає літеру. Бал ділиться на пари: 3 з 4 правильних пар дають 3/4 ваги.",
    ),
  );
  return box;
}
// Sequence in the editor: the items in the right order; the learner gets
// them mixed.
function orderEditor(q, repaint, li) {
  q.options ??= [];
  orderKey(q);
  const box = el("div");
  q.options.forEach((o, i) => {
    const t = h("input", {
      class: "edit",
      value: o.text,
      "aria-label": "Крок " + (i + 1),
    });
    t.oninput = () => (o.text = t.value);
    const move = (to) => () => {
      q.options.splice(i, 1);
      q.options.splice(to, 0, o);
      orderKey(q);
      repaint();
    };
    box.append(
      h(
        "div",
        { class: "opt" },
        h("span", { class: "num" }, String(i + 1)),
        t,
        i > 0
          ? button("↑", move(i - 1), false, {
              class: "tool",
              "aria-label": "Вище",
            })
          : null,
        i < q.options.length - 1
          ? button("↓", move(i + 1), false, {
              class: "tool",
              "aria-label": "Нижче",
            })
          : null,
        button(
          "×",
          () => {
            q.options = q.options.filter((x) => x !== o);
            orderKey(q);
            repaint();
          },
          false,
          { class: "tool", "aria-label": "Прибрати крок" },
        ),
      ),
    );
  });
  const ghost = h("input", {
    class: "edit mut",
    placeholder: "+ крок",
    "aria-label": "Новий крок",
  });
  ghost.oninput = () => {
    q.options.push({ id: uuid().slice(0, 8), text: ghost.value });
    orderKey(q);
    repaint();
    const inputs = li.querySelectorAll(".opt input.edit");
    const last = inputs[inputs.length - 1];
    last.focus();
    last.setSelectionRange(last.value.length, last.value.length);
  };
  box.append(
    h("div", { class: "opt" }, h("span", { class: "num" }, "+"), ghost),
    muted(
      "Запишіть кроки в правильному порядку, учні отримають їх перемішаними. Бал ділиться на місця: кожен крок на своєму місці дає свою частку ваги.",
    ),
  );
  return box;
}
// The open question: text, type, weight, picture and answer rows in place.
function questionEditor(n, q, actions) {
  const li = h("li", { class: "qrow active" });
  function paint() {
    const prompt = h("input", {
      class: "edit prompt",
      value: q.prompt ?? "",
      "aria-label": "Текст питання",
      placeholder: "Текст питання",
    });
    prompt.oninput = () => (q.prompt = prompt.value);
    const type = select(typeNames, q.type);
    type.setAttribute("aria-label", "Тип питання");
    type.className = "chip";
    type.onchange = () => {
      const was = q.type;
      q.type = type.value;
      if (q.type === "match" || was === "match") {
        q.options = (q.options ?? []).filter((o) => o.side !== "right");
        q.correct = [];
        for (const o of q.options) delete o.side;
      }
      if (q.type === "order") orderKey(q);
      else if (was === "order") q.correct = [];
      if (q.type === "written") q.options = [];
      if (q.type === "single") q.correct = (q.correct ?? []).slice(0, 1);
      paint();
    };
    const weight = h("input", {
      class: "chip",
      type: "number",
      min: "0.5",
      step: "0.5",
      value: String(q.weight ?? 1),
      "aria-label": "Вага",
      style: "width: 5rem",
    });
    weight.oninput = () => (q.weight = Math.max(0.5, +weight.value || 1));
    const body = h("div", { class: "body" });
    if (q.image) {
      if (q.type === "point") body.append(zoneEditor(q));
      else body.append(pictureFrame(q.image, teacherBytes));
    }
    body.append(
      row(
        pictureButton(q.image ? "Замінити картинку" : "+ Картинка", (image) => {
          q.image = image;
          paint();
        }),
        q.image
          ? button(
              "Прибрати картинку",
              () => {
                delete q.image;
                delete q.zone;
                paint();
              },
              false,
              { class: "tool" },
            )
          : null,
      ),
    );
    if (q.type === "match") body.append(matchEditor(q, paint, li));
    if (q.type === "order") body.append(orderEditor(q, paint, li));
    if (q.type === "single" || q.type === "multiple") {
      q.options ??= [];
      q.correct ??= [];
      const multi = q.type === "multiple";
      for (const o of q.options) {
        const on = q.correct.includes(o.id);
        const mark = h(
          "button",
          {
            type: "button",
            class: "mark" + (multi ? "" : " round") + (on ? " on" : ""),
            "aria-label": on ? "Правильна відповідь" : "Позначити правильною",
            "aria-pressed": on ? "true" : "false",
          },
          on ? "✓" : "",
        );
        mark.onclick = () => {
          if (multi)
            q.correct = on
              ? q.correct.filter((x) => x !== o.id)
              : [...q.correct, o.id];
          else q.correct = on ? [] : [o.id];
          paint();
        };
        const text = h("input", {
          class: "edit",
          value: o.text,
          "aria-label": "Варіант",
        });
        text.oninput = () => (o.text = text.value);
        body.append(
          h(
            "div",
            { class: "opt" + (on ? " right" : "") },
            mark,
            o.image ? h("span", { class: "thumbs" }, thumb(o.image)) : null,
            text,
            pictureButton(o.image ? "інша" : "картинка", (image) => {
              o.image = image;
              paint();
            }),
            button(
              "×",
              () => {
                q.options = q.options.filter((x) => x !== o);
                q.correct = q.correct.filter((x) => x !== o.id);
                paint();
              },
              false,
              { class: "tool", "aria-label": "Прибрати варіант" },
            ),
          ),
        );
      }
      const ghost = h("input", {
        class: "edit mut",
        placeholder: "+ варіант",
        "aria-label": "Новий варіант",
      });
      ghost.oninput = () => {
        const o = { id: uuid().slice(0, 8), text: ghost.value };
        q.options.push(o);
        paint();
        const inputs = li.querySelectorAll(".opt input.edit");
        const last = inputs[inputs.length - 1];
        last.focus();
        last.setSelectionRange(last.value.length, last.value.length);
      };
      body.append(
        h(
          "div",
          { class: "opt" },
          h("span", {
            class: "mark" + (multi ? "" : " round"),
            style: "opacity: .35",
          }),
          ghost,
        ),
      );
    }
    body.append(
      row(
        button("Прибрати питання", actions.remove, false, { class: "tool" }),
        actions.extra ?? null,
      ),
    );
    li.replaceChildren(
      h("span", { class: "num" }, String(n)),
      prompt,
      h("span", { class: "meta row", style: "gap: 6px" }, type, weight),
      body,
    );
  }
  paint();
  li.focusPrompt = () => li.querySelector(".prompt")?.focus();
  return li;
}

// Questions from pasted text (TXT or JSON, docs/exchange.md), forgiving.
function questionsFromText(text) {
  const rows = parseSource(text);
  const added = [],
    problems = [];
  for (const r of rows) {
    // A question that needs a fix is still added and marked, so nothing is lost.
    if (r.error) problems.push("рядок " + r.line + ": " + r.error);
    const src = r.question;
    if (!src?.prompt) continue;
    const options = (src.options ?? []).map((o) => ({
      id: uuid().slice(0, 8),
      text: String(o.text ?? o),
      ...(o?.side === "right" ? { side: "right" } : {}),
    }));
    const newId = (old) =>
      options[(src.options ?? []).findIndex((o) => o.id === old || o === old)]
        ?.id;
    // Pairs "a:b" (matching, sequence) keep their shape with the new ids.
    const correct = (src.correct ?? [])
      .map((c) => {
        if (src.type === "match") {
          const [l, r] = String(c).split(":");
          return newId(l) && newId(r) ? newId(l) + ":" + newId(r) : null;
        }
        if (src.type === "order") return null;
        return newId(c);
      })
      .filter(Boolean);
    const q = {
      type: ["single", "multiple", "written", "match", "order"].includes(
        src.type,
      )
        ? src.type
        : options.length
          ? "single"
          : "written",
      prompt: String(src.prompt ?? ""),
      options,
      correct,
      weight: Number(src.weight) > 0 ? Number(src.weight) : 1,
    };
    if (q.type === "order") orderKey(q);
    added.push(q);
  }
  return { added, problems };
}
