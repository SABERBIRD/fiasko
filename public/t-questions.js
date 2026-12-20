// Question blocks for the teacher (docs/design.md, Question blocks): editing,
// browsing and picking, and the shared one-line summary of a question.
const typeNames = {
  single: "одна відповідь",
  multiple: "кілька відповідей",
  written: "письмова",
  point: "точка на картинці",
};
function questionMeta(q) {
  const n = q.options?.length ?? 0;
  if (q.type === "written") return "письмова";
  if (q.type === "point") return "точка на картинці";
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
      q.type = type.value;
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
    }));
    const correct = (src.correct ?? [])
      .map((c) => {
        const i = (src.options ?? []).findIndex((o) => o.id === c || o === c);
        return options[i]?.id;
      })
      .filter(Boolean);
    added.push({
      type: ["single", "multiple", "written"].includes(src.type)
        ? src.type
        : options.length
          ? "single"
          : "written",
      prompt: String(src.prompt ?? ""),
      options,
      correct,
      weight: Number(src.weight) > 0 ? Number(src.weight) : 1,
    });
  }
  return { added, problems };
}
