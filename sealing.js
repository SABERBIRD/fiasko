// Turning the teacher's decrypted documents into a sealed run, and opening the
// learners' sealed answers again (docs/encryption.md, Flows). Shared by the
// teacher page, the student page and Node tests; uses vault.js, selection.js
// and attempt.js.

// What a learner may see of a question: never the correct options or zone.
export function studentItem(q) {
  const item = {
    type: q.type,
    prompt: q.prompt,
    options: (q.options ?? []).map((o) => ({
      id: o.id,
      text: o.text,
      ...(o.image ? { image: o.image } : {}),
      // Matching: the right-hand list (lettered) as opposed to the left.
      ...(o.side === "right" ? { side: "right" } : {}),
    })),
  };
  if (q.image) item.image = q.image;
  return item;
}
// Only these leave the teacher's browser, sealed in the teacher's copy.
function keyOf(q) {
  return {
    type: q.type,
    correct: q.correct ?? [],
    weight: q.weight ?? 1,
    ...(q.zone ? { zone: q.zone } : {}),
  };
}
function itemMedia(q) {
  return [q.image, ...(q.options ?? []).map((o) => o.image)]
    .filter(Boolean)
    .map((i) => i.id);
}
// Short label for the learner's name list: "Олена К.".
export function shortLabel(name, used) {
  const [first, last] = name.trim().split(/\s+/);
  const base = first + (last ? " " + last[0] + "." : "");
  let label = base,
    n = 1;
  while (used.has(label.toLowerCase())) label = base + " " + ++n;
  used.add(label.toLowerCase());
  return label;
}

// options: {perStudent, shuffle, back, edit, summary, minutes, limit, joinMinutes}
export async function prepareRun({
  runId,
  test,
  questions,
  cls,
  options,
  vault,
  random = Math.random,
}) {
  const ids = test.questions.filter((id) => questions[id]);
  if (!ids.length) throw Error("Додайте до тесту хоча б одне питання.");
  const students = cls.students.filter((s) => !s.archived);
  if (!students.length) throw Error("Додайте учнів до класу.");
  const draw = Math.min(options.perStudent || ids.length, ids.length);
  const pool = {
    name: test.name,
    draw,
    type: "",
    dynamic: false,
    folder: [],
    tags: [],
    include: ids,
    exclude: [],
    required: [],
    random: options.shuffle !== false || draw < ids.length,
    mixQuestions: options.shuffle !== false,
    mixOptions: options.shuffle !== false,
    weight: null,
  };
  const bank = ids.map((id) => ({
    id,
    type: questions[id].type,
    weight: questions[id].weight ?? 1,
    folder: [],
    tags: [],
    options: questions[id].options ?? [],
  }));
  const pools = resolvePools([pool], bank);
  const limit = options.limit ?? 1;
  const used = new Set();
  const roster = students.map((s) => ({
    seat: uuid(),
    student: s.id,
    name: s.name,
    label: shortLabel(s.name, used),
  }));
  const seats = roster.map((r) => ({
    seat: r.seat,
    plans: Array.from({ length: limit }, () =>
      assign(pools, random).map((x) => ({
        id: x.id,
        options: x.options,
        media: itemMedia(questions[x.id]),
      })),
    ),
  }));
  const run = await newAesKey();
  const link = toBase64(randomBytes(32));
  const items = Object.fromEntries(
    ids.map((id) => [id, studentItem(questions[id])]),
  );
  const student = await seal(
    run.key,
    {
      version: 1,
      name: test.name,
      roster: roster.map(({ seat, label }) => ({ seat, label })),
      items,
      publicKey: vault.publicKey,
      record: options.record !== false,
      observe: options.observe === true,
      mask: options.mask === true,
    },
    "student",
  );
  const teacher = await seal(
    vault.account,
    {
      version: 1,
      runKey: run.raw,
      link,
      test: { id: test.id, name: test.name, order: ids },
      classId: cls.id,
      className: cls.name,
      roster,
      keys: Object.fromEntries(ids.map((id) => [id, keyOf(questions[id])])),
      options,
    },
    "run/" + runId,
  );
  return {
    runKey: run.raw,
    link,
    request: {
      id: runId,
      link,
      seats,
      teacher,
      student,
      minutes: options.minutes,
      back: options.back !== false,
      edit: options.edit !== false,
      summary: options.summary !== false,
      limit,
      joinMinutes: options.joinMinutes ?? 10,
    },
  };
}
// The run key and the teacher key fingerprint travel after "#", which
// browsers never send to the server.
export function runLink(origin, link, runKey, fingerprint) {
  return origin + "/join#" + link + "." + runKey + "." + fingerprint;
}
export function parseRunLink(hash) {
  const [link, runKey, fingerprint] = hash.replace(/^#/, "").split(".");
  return { link, runKey, fingerprint };
}
export async function openTeacherRun(vault, run) {
  const t = await open(vault.account, run.teacher, "run/" + run.id);
  return { ...t, runKeyObject: await importAesKey(t.runKey) };
}
export async function openStudentBundle(runKey, box, fingerprint) {
  const key = typeof runKey === "string" ? await importAesKey(runKey) : runKey;
  const bundle = await open(key, box, "student");
  if (fingerprint && (await keyFingerprint(bundle.publicKey)) !== fingerprint)
    throw Error("Посилання не збігається з тестом. Зверніться до вчителя.");
  return bundle;
}

// Learner side. One box per answer; unchanged answers keep their box, so the
// server can tell that a locked answer did not change.
export function answerPlace(attempt, qid) {
  return "answer/" + attempt + "/" + qid;
}
export async function sealAnswer(publicKey, attempt, qid, value) {
  return sealTo(publicKey, { value }, answerPlace(attempt, qid));
}
export async function openAnswers(vault, attempt, draft) {
  const out = {};
  for (const [qid, box] of Object.entries(draft ?? {})) {
    try {
      out[qid] = (
        await openFrom(vault.privateKey, box, answerPlace(attempt, qid))
      ).value;
    } catch {
      out[qid] = undefined;
    }
  }
  return out;
}
export function historyPlace(attempt, generation, batch) {
  return "history/" + attempt + "/" + generation + "/" + batch;
}
export async function newAttemptKey(publicKey) {
  const k = await newAesKey();
  return {
    key: k.key,
    raw: k.raw,
    box: await sealTo(publicKey, { key: k.raw }, "attempt-key"),
  };
}
export async function openAttemptKey(vault, box) {
  const { key } = await openFrom(vault.privateKey, box, "attempt-key");
  return importAesKey(key);
}
export function summaryPlace(attempt) {
  return "summary/" + attempt;
}

// Teacher side: items for score() in the fixed test order.
export function scoringItems(bundle, plan) {
  const ids = new Set(plan.map((p) => p.id));
  return bundle.test.order
    .filter((id) => ids.has(id))
    .map((id) => ({ id, ...bundle.keys[id] }));
}
