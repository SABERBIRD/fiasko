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
  let folder = ["Без категорії"],
    tags = [],
    block = [];
  const rows = [];
  function flush() {
    if (!block.length) return;
    const q = { folder, tags, options: [], correct: [], weight: 1 };
    let written = false,
      weighted = false,
      line = block[0].line;
    try {
      for (const item of block) {
        line = item.line;
        const marker = item.text[0],
          value = item.text.slice(1).trim();
        if (marker !== "~" && !value && marker !== "@")
          throw Error("Порожнє поле.");
        if (marker === "#" && !q.prompt)
          q.folder = folder = value.split("/").map((s) => s.trim());
        else if (marker === "@" && !q.prompt)
          q.tags = tags = value ? value.split(",").map((s) => s.trim()) : [];
        else if (marker === "?" && !q.prompt) q.prompt = value;
        else if (!q.prompt) throw Error("Очікується питання з позначкою ?.");
        else if (
          marker === "*" &&
          !weighted &&
          !written &&
          !q.options.length &&
          /^\d+(\.\d+)?$/.test(value)
        ) {
          q.weight = Number(value);
          weighted = true;
          if (!q.weight) throw Error("Вага має бути додатною.");
        } else if (marker === "~" && !value && !written && !q.options.length)
          written = true;
        else if (["+", "-"].includes(marker) && !written) {
          if (
            q.options.some((o) => o.text.toLowerCase() === value.toLowerCase())
          )
            throw Error("Варіант повторюється.");
          const id = String(q.options.length + 1);
          q.options.push({ id, text: value });
          if (marker === "+") q.correct.push(id);
        } else throw Error("Невідома або недоречна позначка.");
      }
      q.type = written
        ? "written"
        : q.correct.length > 1
          ? "multiple"
          : "single";
      rows.push({ line: block[0].line, question: q });
    } catch (e) {
      rows.push({ line, error: e.message });
    }
    block = [];
  }
  lines.forEach((s, i) => {
    if (s.trim()) block.push({ line: i + 1, text: s.trim() });
    else flush();
  });
  flush();
  return rows;
}
