export function parseSource(raw, bundle = {}) {
  const lines = raw.replace(/^\uFEFF/, "").split(/\r?\n/);
  const first = lines.findIndex((l) => l.trim());
  const last = lines.findLastIndex((l) => l.trim());
  if (
    /^\x60{3}(text|txt|json)?$/i.test(lines[first]?.trim()) &&
    lines[last]?.trim() === "\x60\x60\x60"
  )
    lines[first] = lines[last] = "";
  const source = lines.join("\n");
  if (source.trimStart().startsWith("{")) {
    let data;
    try {
      data = JSON.parse(source);
    } catch (e) {
      const position = Number(
        e.message.match(/position (\d+)/)?.[1] ?? source.length,
      );
      throw Error(
        "Помилка JSON. Рядок " + source.slice(0, position).split("\n").length,
      );
    }
    if (
      (data?.version !== 1 &&
        !(
          data?.version === 2 &&
          data.assets &&
          typeof data.assets === "object" &&
          !Array.isArray(data.assets)
        )) ||
      !Array.isArray(data.questions)
    )
      throw Error("Потрібен JSON версії 1 або 2 з масивом питань.");
    if (data.version === 2) bundle.assets = data.assets;
    // Track top-level array entries without counting braces inside strings.
    const offsets = [];
    let depth = 0,
      line = 1,
      inString = false,
      expect = false,
      questions = false;
    for (let i = 0; i < source.length; i++) {
      const c = source[i];
      if (c === "\n") line++;
      if (inString) {
        if (c === "\\") i++;
        else if (c === '"') inString = false;
        continue;
      }
      if (depth === 1 && source.startsWith('"questions"', i)) questions = true;
      if (questions && depth === 2 && expect && !/\s/.test(c)) {
        offsets.push(line);
        expect = false;
      }
      if (c === '"') inString = true;
      if (c === "[" || c === "{") {
        depth++;
        if (depth === 2) expect = true;
      }
      if (c === "," && depth === 2) expect = true;
      if (c === "]" || c === "}") {
        depth--;
        if (depth === 1) questions = false;
      }
    }
    return data.questions.map((question, i) => ({
      question,
      line: offsets[i] ?? 1,
    }));
  }
  return parseText(lines);
}

// Forgiving TXT reader. It never rejects the whole paste: every question
// becomes a row, fixes it made are listed in notes, and a row gets an error
// only when it cannot become a question without the teacher's input.
const dash = { "–": "-", "—": "-", "•": "-", "✓": "+", "✔": "+" };
const letter = /^([A-ZА-ЯІЇЄҐ])[).]\s+(.+)$/u;
const answerKey =
  /^(answer|відповідь|відповіді|правильна відповідь|правильні відповіді)\s*[:\-]\s*(.+)$/iu;
const numbered = /^\d{1,3}[.)]\s+(.+)$/;
function parseText(lines) {
  let folder = ["Без категорії"],
    tags = [],
    q = null,
    blank = false;
  const rows = [];
  function start(line, prompt = "") {
    flush();
    q = {
      line,
      prompt,
      folder,
      tags,
      options: [],
      correct: [],
      weight: 1,
      written: false,
      labels: {},
      notes: [],
      pairs: [], // matching: [left, right]; left "" = an extra right item
      steps: [], // sequence: items in the right order
    };
  }
  function option(text, right) {
    const same = q.options.find(
      (o) => o.text.toLowerCase() === text.toLowerCase(),
    );
    if (same) {
      if (right && !q.correct.includes(same.id)) q.correct.push(same.id);
      q.notes.push("Повторений варіант пропущено.");
      return same;
    }
    const o = { id: String(q.options.length + 1), text };
    q.options.push(o);
    if (right) q.correct.push(o.id);
    return o;
  }
  function flush() {
    if (!q) return;
    const { line, notes, written, labels, pairs, steps, ...rest } = q;
    const question = { ...rest };
    q = null;
    let error = "";
    if (pairs.length || steps.length) {
      if (question.options.length || written)
        notes.push(
          "Варіанти з + і - пропущено: це питання на відповідність або послідовність.",
        );
      question.options = [];
      question.correct = [];
      if (pairs.length) {
        question.type = "match";
        const right = new Map();
        for (const [l, r] of pairs) {
          if (!right.has(r.toLowerCase())) {
            const o = { id: "r" + (right.size + 1), text: r, side: "right" };
            right.set(r.toLowerCase(), o);
          }
          if (!l) continue;
          const o = { id: String(question.options.length + 1), text: l };
          question.options.push(o);
          question.correct.push(o.id + ":" + right.get(r.toLowerCase()).id);
        }
        question.options.push(...right.values());
        if (question.correct.length < 2)
          error = "Потрібно щонайменше дві пари (рядки з =).";
      } else {
        question.type = "order";
        steps.forEach((text, i) => {
          question.options.push({ id: String(i + 1), text });
          question.correct.push(i + 1 + ":" + (i + 1));
        });
        if (steps.length < 2)
          error = "Потрібно щонайменше два кроки (рядки з >).";
      }
      if (!question.prompt) error = "Немає тексту питання.";
      const row = { line, question };
      if (notes.length) row.notes = [...new Set(notes)];
      if (error) row.error = error;
      rows.push(row);
      return;
    }
    if (written && question.options.length) {
      notes.push("Позначку ~ пропущено, бо є варіанти відповіді.");
    }
    if (!question.prompt) error = "Немає тексту питання.";
    else if (written && !question.options.length) {
      question.type = "written";
    } else if (question.options.length < 2)
      error =
        "Потрібно щонайменше два варіанти (+ і -) або ~ для письмової відповіді.";
    else if (!question.correct.length)
      error = "Позначте правильний варіант плюсом (+).";
    if (!question.type)
      question.type = question.correct.length > 1 ? "multiple" : "single";
    if (question.type === "written") question.correct = [];
    const row = { line, question };
    if (notes.length) row.notes = [...new Set(notes)];
    if (error) row.error = error;
    rows.push(row);
  }
  lines.forEach((raw, index) => {
    const line = index + 1;
    let s = raw.replace(/\*\*/g, "").trim();
    if (!s) {
      blank = true;
      return;
    }
    const wasBlank = blank;
    blank = false;
    if (dash[s[0]]) s = dash[s[0]] + s.slice(1);
    const marker = s[0],
      value = s.slice(1).trim();
    if (marker === "#" || marker === "@") {
      if (q?.prompt) flush();
      const list = value
        ? value.split(marker === "#" ? "/" : ",").map((t) => t.trim())
        : [];
      if (marker === "#") folder = list.filter(Boolean).length ? list : folder;
      else tags = list.filter(Boolean);
      if (q) Object.assign(q, { folder, tags });
      return;
    }
    if (marker === "?") {
      if (!q || q.prompt) start(line, value);
      else q.prompt = value;
      return;
    }
    if (marker === "*" && /^\d+([.,]\d+)?$/.test(value.replace(/\s/g, ""))) {
      if (!q) return;
      const w = Number(value.replace(/\s/g, "").replace(",", "."));
      if (w > 0) q.weight = w;
      else q.notes.push("Вагу пропущено: вона має бути більшою за нуль.");
      return;
    }
    // Matching: "= ліворуч = праворуч"; "= = праворуч" adds an extra right
    // item. Sequence: "> крок", in the right order.
    if (marker === "=") {
      if (!q) start(line);
      const at = value.indexOf("=");
      const left = at < 0 ? "" : value.slice(0, at).trim();
      const right = (at < 0 ? value : value.slice(at + 1)).trim();
      if (right) q.pairs.push([left, right]);
      else q.notes.push("Рядок з = без правої частини пропущено.");
      return;
    }
    if (marker === ">") {
      if (!q) start(line);
      if (value) q.steps.push(value);
      return;
    }
    if (marker === "~") {
      if (!q) start(line);
      q.written = true;
      if (value) q.notes.push("Текст після ~ пропущено.");
      return;
    }
    if (marker === "+" || marker === "-" || marker === "*") {
      if (!q) start(line);
      if (value) option(value, marker === "+");
      return;
    }
    const key = s.match(answerKey);
    if (key && q?.options.length) {
      for (const l of key[2]
        .toUpperCase()
        .split(/[\s,;]+/)
        .filter(Boolean)) {
        const id = q.labels[l.replace(/[).]$/, "")];
        if (id && !q.correct.includes(id)) q.correct.push(id);
      }
      if (!q.correct.length)
        q.notes.push("Не вдалося прочитати рядок з відповіддю.");
      return;
    }
    const labelled = s.match(letter);
    if (labelled && q?.prompt && !q.written) {
      const o = option(labelled[2].trim(), false);
      q.labels[labelled[1].toUpperCase()] = o.id;
      return;
    }
    const number = s.match(numbered);
    const done =
      !q || q.options.length || q.written || q.pairs.length || q.steps.length;
    if (number && (done || !q.prompt)) {
      start(line, number[1].trim());
      return;
    }
    if (done) {
      if (q?.options.length && !wasBlank) {
        q.options[q.options.length - 1].text += " " + s;
        return;
      }
      start(line, s);
      return;
    }
    q.prompt = q.prompt ? q.prompt + "\n" + s : s;
  });
  flush();
  return rows;
}
