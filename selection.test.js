import assert from "node:assert/strict";
import test from "node:test";
import { assign, resolvePools } from "./selection.js";
import { parseSource } from "./exchange.js";
test("A04: 1000 deterministic assignments, overlap, reserved items and shortage", () => {
  let seed = 42;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const bank = Array.from("ABCDEFG", (id) => ({
    id,
    weight: 1,
    options: [{ id: "wrong" }, { id: "key" }],
    correct: ["key"],
  }));
  const pool = (name, draw, required = []) => ({
    name,
    include: [...name],
    exclude: [],
    required,
    draw,
    random: true,
    mixOptions: true,
    mixQuestions: true,
  });
  const pools = resolvePools(
    [pool("AB", 1), pool("A", 1), pool("CDEFG", 2, ["E"]), pool("CD", 1)],
    bank,
  );
  const orders = new Set();
  for (let i = 0; i < 1000; i++) {
    const items = assign(pools, random);
    assert.deepEqual(
      items.map((q) => q.pool),
      [0, 1, 2, 2, 3],
    );
    assert.deepEqual(
      items.slice(0, 2).map((q) => q.id),
      ["B", "A"],
    );
    assert.equal(new Set(items.map((q) => q.id)).size, 5);
    assert.ok(items.slice(2, 4).some((q) => q.id === "E"));
    for (const item of items) {
      const q = bank.find((q) => q.id === item.id);
      assert.deepEqual(
        item.options.filter((o) => q.correct.includes(o)),
        ["key"],
      );
      orders.add(item.options.join());
    }
  }
  assert.equal(orders.size, 2);
  assert.throws(
    () => assign(resolvePools([pool("AB", 2), pool("A", 1)], bank)),
    /AB.*щонайменше 1/,
  );
  assert.throws(
    () => resolvePools([pool("AB", 1, ["A"]), pool("A", 1, ["A"])], bank),
    /повторне/,
  );
});
test("line numbers, fences, malformed markers and JSON versions", () => {
  for (const marker of ["! bad", "* -1", "+ A\n~", "+ A\n- a"]) {
    const [row] = parseSource("```text\n? X\n" + marker + "\n```");
    assert.ok(row.error, marker);
    assert.equal(row.line, 2);
    assert.equal(row.question.prompt.split("\n")[0], "X");
  }
  assert.throws(() => parseSource('{"version":2,"questions":[]}'), /версії/);
  assert.deepEqual(
    parseSource('{"version":1,"questions":[\n{},\n{}]}').map((r) => r.line),
    [2, 3],
  );
});

test("forgiving TXT: spacing, blank lines, AI formats and fixes listed as notes", () => {
  const rows = parseSource(
    [
      "#Історія/Козацтво",
      "@9 клас",
      "?У якому році?",
      "",
      "",
      "*1,5",
      "-1647",
      "+1648",
      "?Оберіть гетьманів.",
      "✓ Хмельницький",
      "• Мудрий",
      "+ Мазепа",
      "- мудрий",
      "",
      "1. Яка столиця України?",
      "A) Київ",
      "B) Львів",
      "ANSWER: A",
      "",
      "2. Друге питання",
      "А. так",
      "Б. ні",
      "**Відповідь:** Б",
      "",
      "? Поясніть причини.",
      "~ приклад відповіді",
      "",
      "Без позначки питання",
      "+ так",
    ].join("\n"),
  );
  assert.equal(rows.length, 6);
  const [a, b, c, d, e, f] = rows;
  assert.deepEqual(
    [
      a.question.prompt,
      a.question.weight,
      a.question.correct,
      a.question.folder,
      a.question.tags,
    ],
    ["У якому році?", 1.5, ["2"], ["Історія", "Козацтво"], ["9 клас"]],
  );
  assert.equal(b.question.type, "multiple");
  assert.deepEqual(b.question.correct, ["1", "3"]);
  assert.deepEqual(b.notes, ["Повторений варіант пропущено."]);
  assert.deepEqual(
    [c.question.prompt, c.question.correct, c.line],
    ["Яка столиця України?", ["1"], 15],
  );
  assert.deepEqual(d.question.correct, ["2"]);
  assert.equal(e.question.type, "written");
  assert.ok(e.notes.length);
  assert.ok(f.error);
  assert.equal(f.question.prompt, "Без позначки питання");
  assert.ok(rows.slice(0, 5).every((r) => !r.error));
});
