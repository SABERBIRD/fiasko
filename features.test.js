import test from "node:test";
import assert from "node:assert/strict";
import { score, pairShare } from "./attempt.js";
import { parseSource } from "./exchange.js";
import { initialReplay, replayStep } from "./replay.js";

// docs/design.md, Agreed additions: matching and sequence with partial points.
test("matching and sequence earn a share per right pair or place", () => {
  const match = {
    id: "m",
    type: "match",
    weight: 4,
    correct: ["1:a", "2:b", "3:c", "4:d"],
  };
  const order = {
    id: "o",
    type: "order",
    weight: 3,
    correct: ["1:x", "2:y", "3:z"],
  };
  const three = score([match], { m: ["1:a", "2:b", "3:c", "4:e"] });
  assert.equal(three.earned, 3);
  assert.deepEqual(three.counts, {
    correct: 0,
    incorrect: 1,
    blank: 0,
    pending: 0,
  });
  const all = score([match, order], {
    m: ["4:d", "3:c", "2:b", "1:a"],
    o: ["1:x", "2:z", "3:y"],
  });
  assert.equal(all.earned, 4 + 1);
  assert.equal(all.counts.correct, 1);
  assert.equal(score([order], { o: [] }).counts.blank, 1);
  // One answer per row counts; a second pick for the same row is ignored.
  assert.equal(pairShare(["1:a", "1:b", "2:b"], ["1:a", "2:b"]), 1);
  assert.equal(pairShare(["1:b", "1:a"], ["1:a", "2:b"]), 0);
  // "Several answers" stays all-or-nothing.
  const multi = { id: "x", type: "multiple", weight: 2, correct: ["a", "b"] };
  assert.equal(score([multi], { x: ["a"] }).earned, 0);
});

test("pasted matching and sequence questions", () => {
  const rows = parseSource(
    "? Діяч і подія\n* 2\n= Хмельницький = Зборівський договір\n= Мазепа = Полтавська битва\n= = Переяславська рада\n\n? Порядок\n> Перше\n> Друге\n\n? Одна пара\n= А = Б\n",
  );
  assert.equal(rows[0].question.type, "match");
  assert.equal(rows[0].question.weight, 2);
  assert.deepEqual(rows[0].question.correct, ["1:r1", "2:r2"]);
  assert.equal(
    rows[0].question.options.filter((o) => o.side === "right").length,
    3,
  );
  assert.equal(rows[1].question.type, "order");
  assert.deepEqual(rows[1].question.correct, ["1:1", "2:2"]);
  assert.match(rows[2].error, /дві пари/);
});

test("replay rebuilds pairs from taps", () => {
  const items = [{ id: "m", type: "match", options: [] }];
  const ids = new Map(items.map((q) => [q.id, q]));
  let s = initialReplay(items);
  for (const e of [
    { kind: "pair", q: "m", row: "1", col: "a" },
    { kind: "pair", q: "m", row: "2", col: "b" },
    { kind: "pair", q: "m", row: "1", col: "c" },
    { kind: "pair", q: "m", row: "2", col: null },
  ])
    s = replayStep(s, e, ids);
  assert.deepEqual(s.draft.m, ["1:c"]);
});
