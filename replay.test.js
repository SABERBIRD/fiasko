import test from "node:test";
import assert from "node:assert/strict";
import { replacement } from "./attempt.js";
import {
  initialReplay,
  replayStep,
  replayEvents,
  indexReplay,
  replayMetrics,
  median,
  selectionParts,
} from "./replay.js";
const items = [
  { id: "w", type: "written", options: [] },
  { id: "s", type: "single", options: [{ id: "a" }, { id: "b" }] },
  { id: "m", type: "multiple", options: [{ id: "a" }, { id: "b" }] },
];
const ids = new Map(items.map((q) => [q.id, q]));
test("A11: UTF-16 Ukrainian edits, emoji, replacement, undo, selection and clear", () => {
  let s = initialReplay(items);
  for (const value of [
    "Моя відповідь",
    "Моя думка",
    "Моя думка 🙂",
    "Моя думка 😁",
    "Моя думка 🙂",
    "Їжак",
    "",
  ]) {
    const before = s.draft.w ?? "";
    s = replayStep(
      s,
      { kind: "edit", q: "w", ...replacement(before, value) },
      ids,
    );
    assert.equal(s.draft.w, value);
  }
  for (const q of ["s", "m"])
    for (const option of ["b", "a"])
      s = replayStep(s, { kind: "toggle", checked: true, q, option }, ids);
  assert.deepEqual(s.draft.s, ["a"]);
  assert.deepEqual(s.draft.m, ["a", "b"]);
  s = replayStep(s, { kind: "clear", q: "s" }, ids);
  assert.deepEqual(s.draft.s, []);
});
test("A12: random seeks equal sequential playback across missing revisions, transfer and reload", () => {
  const first = Array.from({ length: 350 }, (_, i) => ({
    seq: i + 1,
    elapsed: 100 * i,
    segment: "a",
    kind: "edit",
    q: "w",
    at: i,
    remove: 0,
    insert: "я",
  }));
  const later = [
    {
      seq: 352,
      elapsed: 40000,
      segment: "a",
      kind: "edit",
      q: "w",
      at: 351,
      remove: 0,
      insert: "x",
    },
    {
      seq: 353,
      elapsed: 43000,
      segment: "a",
      kind: "snapshot",
      q: "w",
      snapshot: '{"w":"Так"}',
    },
    { seq: 354, elapsed: 45000, segment: "b", kind: "open", q: "s" },
  ];
  const events = replayEvents(
    items,
    [
      { generation: 1, version: 1, arrival: 39000, events: first },
      { generation: 1, version: 1, arrival: 46000, events: later },
      {
        generation: 2,
        version: 1,
        arrival: 80000,
        events: [
          {
            seq: 1,
            elapsed: 55000,
            segment: "c",
            kind: "snapshot",
            q: "w",
            snapshot: '{"w":"Так"}',
          },
          {
            seq: 2,
            elapsed: 56000,
            segment: "c",
            kind: "selection",
            q: "w",
            from: 1,
            to: 2,
          },
          {
            seq: 3,
            elapsed: 70000,
            segment: "c",
            kind: "edit",
            q: "w",
            at: 3,
            remove: 0,
            insert: "!",
          },
        ],
      },
    ],
    0,
  );
  const index = indexReplay(items, events);
  assert.ok(index.checkpoints.length >= 5);
  assert.equal(index.seek(39000).known, false);
  assert.equal(index.seek(44000).draft.w, "Так");
  assert.equal(index.seek(50000).known, false);
  assert.deepEqual(index.seek(59000).selection, [1, 2]);
  assert.equal(index.seek(90000).draft.w, "Так!");
  assert.ok(events.some((e) => e.reason === "transfer"));
  let seed = 35;
  for (let i = 0; i < 1000; i++) {
    seed = (seed * 16807) % 2147483647;
    const t = seed % 80000;
    const expected = events
      .filter((e) => e.time <= t)
      .reduce((s, e) => replayStep(s, e, ids), initialReplay(items));
    assert.deepEqual(index.seek(t), expected);
  }
});
test("bad edit cannot fabricate a draft. Latest acknowledged snapshot restores known state", () => {
  const raw = replayEvents(
    items,
    [
      {
        version: 1,
        generation: 1,
        arrival: 1000,
        events: [
          {
            kind: "edit",
            seq: 1,
            elapsed: 1,
            q: "w",
            at: 3,
            remove: 0,
            insert: "!",
          },
        ],
      },
    ],
    0,
    { generation: 1, arrival: 2000, draft: { w: "Текст" }, position: 0 },
  );
  const index = indexReplay(items, raw);
  assert.equal(index.seek(500).known, false);
  assert.equal(index.seek(2000).draft.w, "Текст");
  assert.equal(replayEvents(items, [], 0, { draft: { w: "x" } }).length, 0);
});
test("comparison excludes missing time and counts later-deleted pasted text", () => {
  const events = [
    { time: 0, kind: "open", q: "w" },
    { time: 0, kind: "visibility", state: "visible" },
    { kind: "copy", time: 100 },
    { kind: "visibility", state: "hidden", time: 200 },
    { kind: "visibility", state: "visible", time: 500 },
    { kind: "edit", q: "w", source: "paste", time: 600, insert: "abcd" },
    { kind: "edit", q: "w", remove: 4, insert: "12", time: 700 },
    { kind: "gap", time: 800 },
    { kind: "snapshot", q: "w", time: 5000 },
    { kind: "open", q: "s", time: 5400 },
    { kind: "submit", time: 6000 },
  ];
  const {
    questions: [m, s],
    flags,
  } = replayMetrics(items, events);
  assert.equal(m.delay, 600);
  assert.equal(m.dwell, 1100);
  assert.equal(m.visible, 400);
  assert.equal(m.hidden, 300);
  assert.equal(m.pasteSize, 4);
  assert.equal(m.share, (100 * 4) / 6);
  assert.equal(m.corrections, 1);
  assert.equal(m.interval, 100);
  assert.equal(s.share, null);
  assert.deepEqual(flags, ["sequence"]);
  assert.equal(median([null, 3, 5, 7, 9]), 6);
});
test("rapid completion, bulk insertion and regular intervals are descriptive filters", () => {
  const events = Array.from({ length: 5 }, (_, i) => ({
    kind: "edit",
    q: "w",
    time: i * 200,
    insert: "x".repeat(50),
    source: "unknown",
  }));
  events.push({ kind: "submit", q: "w", time: 2000 });
  const { flags, questions } = replayMetrics(items, events);
  assert.deepEqual(flags.sort(), ["bulk", "rapid", "regular"]);
  assert.equal(questions[0].pasted, 0);
  assert.equal(questions[0].interval, 200);
});

test("selection is mapped to content parts, old textarea ranges still work", () => {
  assert.deepEqual(selectionParts("prompt:0-12;o:a:1-3;answer:4-4;bad"), [
    { part: "prompt", from: 0, to: 12 },
    { part: "o:a", from: 1, to: 3 },
  ]);
  assert.equal(selectionParts(""), null);
  let s = initialReplay(items);
  s = replayStep(s, { kind: "open", q: "s", seq: 1 }, ids);
  s = replayStep(
    s,
    { kind: "selection", q: "s", seq: 2, parts: "prompt:2-5;o:b:0-1" },
    ids,
  );
  assert.deepEqual(
    s.highlight.map((p) => p.part),
    ["prompt", "o:b"],
  );
  assert.equal(s.selection, null);
  s = replayStep(s, { kind: "open", q: "w", seq: 3 }, ids);
  assert.equal(s.highlight, null);
  s = replayStep(s, { kind: "selection", q: "w", seq: 4, from: 0, to: 0 }, ids);
  assert.deepEqual(s.selection, [0, 0]);
});
test("signs of automation are flags, never verdicts", () => {
  const long = [{ ...items[1], prompt: "x".repeat(100) }];
  const events = [
    { kind: "start", q: "s", time: 0, automation: true },
    { kind: "press", q: "s", time: 100, moved: false },
    { kind: "toggle", q: "s", time: 500, option: "a", checked: true },
  ];
  assert.deepEqual(replayMetrics(long, events).flags.sort(), [
    "automation",
    "still",
  ]);
  const quick = [
    { ...items[1], id: "a", prompt: "x".repeat(100) },
    { ...items[1], id: "b", prompt: "x".repeat(100) },
    { ...items[1], id: "c", prompt: "x".repeat(100) },
  ];
  const fast = ["a", "b", "c"].flatMap((q, i) => [
    { kind: "jump", q, time: i * 3000 },
    { kind: "toggle", q, time: i * 3000 + 500, option: "a", checked: true },
  ]);
  assert.deepEqual(replayMetrics(quick, fast).flags, ["quick"]);
  const slow = fast.map((e) =>
    e.kind === "toggle" ? { ...e, time: e.time + 2000 } : e,
  );
  assert.deepEqual(replayMetrics(quick, slow).flags, []);
});
