// Runs and attempts with end-to-end encryption (docs/encryption.md).
// The server orders, times and stores sealed boxes; it never sees questions,
// names, answers or scores. Structure it still checks: which items an attempt
// has, the position, deadlines, who may write, and that locked answers stay
// byte-for-byte the same.
const secret = () => crypto.randomUUID() + crypto.randomUUID();
const idPattern = /^[A-Za-z0-9_-]{1,64}$/;
const unpackRun = (r) => ({ ...r, data: JSON.parse(r.data) });
const unpackAttempt = (a) => ({
  ...a,
  assignment: JSON.parse(a.assignment),
  draft: JSON.parse(a.draft),
});
function duration(n) {
  requireValue(
    Number.isInteger(n) && n > 0 && n <= 1440,
    "Укажіть від 1 до 1440 хвилин.",
  );
  return n;
}
function opaque(s) {
  requireValue(typeof s === "string" && idPattern.test(s));
  return s;
}
// A sealed box: {v, iv, ct} or, sealed to a public key, also {e}.
function sealed(x, max = 300000) {
  requireValue(
    x &&
      typeof x === "object" &&
      x.v === 1 &&
      typeof x.iv === "string" &&
      x.iv.length <= 24 &&
      typeof x.ct === "string" &&
      x.ct.length <= max &&
      (x.e === undefined || (typeof x.e === "string" && x.e.length <= 120)),
    "Невірний формат зашифрованих даних.",
  );
  return x.e === undefined
    ? { v: 1, iv: x.iv, ct: x.ct }
    : { v: 1, e: x.e, iv: x.iv, ct: x.ct };
}
// Plan of one attempt: item ids, option order and pictures. Opaque ids only.
function plan(items) {
  requireValue(
    Array.isArray(items) && items.length && items.length <= 200,
    "Від 1 до 200 питань у варіанті.",
  );
  const p = items.map((x) => {
    requireValue(
      x &&
        Array.isArray(x.options) &&
        x.options.length <= 20 &&
        (x.media === undefined ||
          (Array.isArray(x.media) && x.media.length <= 9)),
    );
    return {
      id: opaque(x.id),
      options: x.options.map(opaque),
      media: (x.media ?? []).map(opaque),
    };
  });
  requireValue(new Set(p.map((x) => x.id)).size === p.length);
  return p;
}
function projection(r, a, now) {
  const state = phase(r, a, now);
  if (state === "done")
    return {
      state,
      id: a.id,
      receipt: a.receipt,
      submitted: a.submitted,
      summary: a.summary ? JSON.parse(a.summary) : undefined,
    };
  const info = {
    state,
    started: r.started,
    now,
    id: a.id,
    seat: a.seat,
    generation: a.generation,
    revision: a.revision,
    deadline: deadline(r, a),
  };
  if (state !== "active") return info;
  return {
    ...info,
    back: r.data.back,
    edit: r.data.edit,
    position: a.position,
    furthest: a.furthest,
    draft: a.draft,
    plan: a.assignment,
  };
}
function checkedDraft(a, b, r) {
  requireValue(
    b.draft &&
      typeof b.draft === "object" &&
      !Array.isArray(b.draft) &&
      Number.isInteger(b.position) &&
      a.assignment[b.position],
  );
  if (!r.data.back)
    requireValue(b.position >= a.position, "Повернення вимкнено.");
  const draft = {};
  for (const [id, value] of Object.entries(b.draft)) {
    requireValue(a.assignment.some((q) => q.id === id));
    draft[id] = sealed(value, 60000);
  }
  // Locked answers must stay exactly as stored: the learner's browser resends
  // the same box for an unchanged answer, so equal text means unchanged.
  for (const [i, q] of a.assignment.entries()) {
    if ((!r.data.edit || !r.data.back) && i < a.furthest)
      requireValue(
        JSON.stringify(draft[q.id]) === JSON.stringify(a.draft[q.id]),
        "Редагування завершено.",
      );
  }
  return draft;
}
async function finishExpired(sql, r, a, now) {
  if (phase(r, a, now) !== "expired") return a;
  const receipt = crypto.randomUUID();
  const result = await sql(
    "UPDATE attempts SET submitted=?,receipt=?,revision=revision+1 WHERE id=? AND revision=? AND extra=? AND current=1 AND submitted IS NULL AND EXISTS(SELECT 1 FROM runs WHERE id=? AND revision=?)",
    now,
    receipt,
    a.id,
    a.revision,
    a.extra,
    r.id,
    r.revision,
  ).run();
  requireValue(result.meta.changes, "Оновіть стан спроби.", 409);
  return { ...a, submitted: now, receipt, revision: a.revision + 1 };
}
async function admission(sql, b, now, agent = false) {
  const hash = await digest(clean(b.link));
  const row = await sql(
    "SELECT * FROM runs WHERE link=? AND closed IS NULL AND expires>?",
    hash,
    now,
  ).first();
  requireValue(row, "Вхід закрито або посилання застаріло.", 404);
  const r = unpackRun(row);
  const seats = r.data.seats.map((s) => s.seat);
  if (agent)
    await refuseAgent(sql, r.id, seats.includes(b.seat) ? b.seat : null, now);
  if (!b.seat)
    return reply({
      seats,
      student: JSON.parse(r.student),
      minutes: r.data.minutes,
      policy: await profileScope(sql, r),
    });
  requireValue(seats.includes(b.seat));
  // Joining stays open until join_until; a learner who already has a running
  // attempt can still come back (the teacher approves the new device).
  const running = await sql(
    "SELECT extra FROM attempts WHERE run=? AND seat=? AND current=1 AND submitted IS NULL",
    r.id,
    b.seat,
  ).first();
  requireValue(
    now < (r.join_until ?? Infinity) ||
      (running && (!r.started || now < deadline(r, running))),
    "Час входу вичерпано.",
    404,
  );
  const key = sealed(b.key, 400);
  const token = secret(),
    writer = await digest(token);
  const id = crypto.randomUUID();
  const ordinalSql =
    "COALESCE((SELECT max(ordinal) FROM attempts WHERE run=? AND seat=?),0)+1";
  const seat = r.data.seats.find((s) => s.seat === b.seat);
  const previous = (
    await sql(`SELECT ${ordinalSql} AS n`, r.id, b.seat).first()
  ).n;
  const assignment = seat.plans[Math.min(previous, seat.plans.length) - 1];
  const insert = await sql(
    `INSERT OR IGNORE INTO attempts(id,run,seat,ordinal,writer,assignment,received,akey)
 SELECT ?,?,?,${ordinalSql},?,?,?,?
 WHERE EXISTS(SELECT 1 FROM runs WHERE id=? AND link=? AND revision=? AND closed IS NULL)
 AND (SELECT count(*) FROM attempts WHERE run=? AND seat=? AND disposition IS NOT 'released')<?`,
    id,
    r.id,
    b.seat,
    r.id,
    b.seat,
    writer,
    JSON.stringify(assignment),
    now,
    JSON.stringify(key),
    r.id,
    hash,
    r.revision,
    r.id,
    b.seat,
    r.data.limit,
  ).run();
  if (!insert.meta.changes) {
    const result = await sql(
      "UPDATE attempts SET pending=? WHERE run=? AND seat=? AND current=1 AND pending IS NULL AND EXISTS(SELECT 1 FROM runs WHERE id=? AND link=? AND closed IS NULL)",
      writer,
      r.id,
      b.seat,
      r.id,
      hash,
    ).run();
    requireValue(
      result.meta.changes,
      "Зверніться до вчителя для підтвердження.",
      409,
    );
  }
  return reply({ token });
}
async function student(sql, b, now, db, agent = false) {
  const writer = await digest(clean(b.token));
  const row = await sql(
    "SELECT * FROM attempts WHERE writer=? AND current=1",
    writer,
  ).first();
  if (!row) {
    if (
      await sql(
        "SELECT id FROM attempts WHERE pending=? AND current=1",
        writer,
      ).first()
    )
      return reply({ state: "pending" });
    if (b.draft) {
      const former = await sql(
        "SELECT attempt FROM former_writers WHERE digest=?",
        writer,
      ).first();
      if (former)
        await quarantine(sql, former.attempt, b.draft, "transfer", now);
    }
    throw reply({ error: "Доступ припинено. Зверніться до вчителя." }, 403);
  }
  if (agent) await refuseAgent(sql, row.run, row.seat, now);
  let a = unpackAttempt(row);
  const r = unpackRun(
    await sql("SELECT * FROM runs WHERE id=?", a.run).first(),
  );
  a = await finishExpired(sql, r, a, now);
  if (b.profile && !a.submitted)
    await observe(sql, r, a, b, now).catch(() => {});
  if (b.media) {
    requireValue(
      phase(r, a, now) === "active" &&
        a.assignment.some((q) => q.media.includes(b.media)),
      "Зображення недоступне.",
      404,
    );
    return mediaResponse(sql, r.owner, b.media, b.from);
  }
  if (b.history) {
    requireValue(b.generation === a.generation, "Покоління змінилося.", 409);
    return reply({ batch: b.batch, gap: await diagnostics(sql, a, b, now) });
  }
  if (b.draft) return deliver(sql, db, r, a, b, writer, now);
  const view = projection(r, a, now);
  // The sealed questions travel once, when the page asks for them.
  if (b.full && view.state === "active") view.student = JSON.parse(r.student);
  if (b.heartbeat && view.state === "active") {
    if (now - a.received >= 14000)
      await sql(
        "UPDATE attempts SET received=? WHERE id=? AND writer=? AND received=?",
        now,
        a.id,
        writer,
        a.received,
      ).run();
    const { draft, plan, ...light } = view;
    return reply(b.full ? view : light);
  }
  return reply(view);
}
function attemptView(r, a, now, extra = {}) {
  const { writer, pending, assignment, ...safe } = a;
  return {
    ...safe,
    plan: assignment,
    akey: a.akey ? JSON.parse(a.akey) : null,
    summary: a.summary ? JSON.parse(a.summary) : null,
    review: a.review ? JSON.parse(a.review) : null,
    pending: !!pending,
    state: phase(r, a, now),
    deadline: deadline(r, a),
    ...extra,
  };
}
function runMeta(r, now, attempts) {
  const end = r.started
    ? Math.max(
        deadline(r, { extra: 0 }),
        ...attempts
          .filter((a) => a.current && !a.submitted)
          .map((a) => deadline(r, a)),
      )
    : null;
  const expires = end ? Math.min(r.expires, end) : r.expires;
  return {
    id: r.id,
    revision: r.revision,
    created: r.created,
    started: r.started,
    closed: r.closed,
    now,
    minutes: r.data.minutes,
    extra: r.extra,
    limit: r.data.limit,
    back: r.data.back,
    edit: r.data.edit,
    summary: r.data.summary,
    seats: r.data.seats.map((s) => s.seat),
    joinUntil: r.join_until,
    teacher: JSON.parse(r.teacher),
    expires,
    open: !!r.link && now < expires && now < (r.join_until ?? Infinity),
  };
}
async function classroom({ sql, owner, method, id, now, body, db, attemptId }) {
  if (!id && method === "GET")
    return reply(
      (
        await sql(
          `SELECT r.id,r.created,r.started,r.closed,r.extra,r.teacher,r.revision,json_extract(r.data,'$.minutes') AS minutes,
 (SELECT count(*) FROM attempts a WHERE a.run=r.id AND a.current=1 AND a.submitted IS NOT NULL) AS submitted,
 (SELECT count(*) FROM attempts a WHERE a.run=r.id AND a.current=1 AND a.submitted IS NOT NULL AND a.review IS NOT NULL) AS reviewed,
 (SELECT count(*) FROM attempts a WHERE a.run=r.id AND a.current=1) AS joined,
 json_array_length(r.data,'$.seats') AS seats
 FROM runs r WHERE r.owner=? ORDER BY r.created DESC`,
          owner,
        ).all()
      ).results.map((r) => ({ ...r, teacher: JSON.parse(r.teacher) })),
    );
  const b = method === "GET" ? {} : await body();
  if (!id && method === "POST") {
    const runId = opaque(b.id);
    requireValue(
      Array.isArray(b.seats) && b.seats.length && b.seats.length <= 500,
      "Додайте учнів до класу.",
    );
    const limit = b.limit ?? 1;
    requireValue(Number.isInteger(limit) && limit >= 1 && limit <= 10);
    const seats = b.seats.map((s) => {
      requireValue(
        s && Array.isArray(s.plans) && s.plans.length === limit,
        "Перевірте варіанти учнів.",
      );
      return { seat: opaque(s.seat), plans: s.plans.map(plan) };
    });
    requireValue(new Set(seats.map((s) => s.seat)).size === seats.length);
    const data = JSON.stringify({
      version: 2,
      seats,
      minutes: duration(b.minutes),
      back: b.back !== false,
      edit: b.edit !== false,
      summary: b.summary !== false,
      limit,
    });
    const teacher = JSON.stringify(sealed(b.teacher, 1500000));
    const studentBox = JSON.stringify(sealed(b.student, 1500000));
    requireValue(
      data.length + teacher.length + studentBox.length < 1900000,
      "Зменште обсяг тесту.",
    );
    // The link secret is made in the teacher's browser and kept in the
    // teacher's sealed copy, so the QR code can be shown again later.
    const link = clean(b.link, 200);
    requireValue(link.length >= 32 && idPattern.test(link.slice(0, 64)));
    const created = await sql(
      "INSERT OR IGNORE INTO runs(id,owner,data,link,expires,created,teacher,student,join_until) VALUES(?,?,?,?,?,?,?,?,?)",
      runId,
      owner,
      data,
      await digest(link),
      now + 86400000,
      now,
      teacher,
      studentBox,
      now + duration(b.joinMinutes ?? 10) * 60000,
    ).run();
    requireValue(created.meta.changes, "Проведення вже існує.", 409);
    return reply({ id: runId, link }, 201);
  }
  requireValue(id, "Не знайдено.", 404);
  const row = await sql(
    "SELECT * FROM runs WHERE id=? AND owner=?",
    id,
    owner,
  ).first();
  requireValue(row, "Не знайдено.", 404);
  const r = unpackRun(row);
  if (method === "GET") {
    const attempts = [];
    for (const entry of (
      await sql(
        `SELECT a.*, EXISTS(SELECT 1 FROM journal j WHERE j.attempt=a.id AND json_extract(j.data,'$.gap')=1) AS historyGap FROM attempts a WHERE a.run=? AND (? IS NULL OR a.id=?) ORDER BY a.ordinal`,
        id,
        attemptId,
        attemptId,
      ).all()
    ).results) {
      const a = entry.current
        ? await finishExpired(sql, r, unpackAttempt(entry), now)
        : unpackAttempt(entry);
      attempts.push(attemptView(r, a, now));
    }
    const conflicts = (
      await sql(
        "SELECT c.rowid AS id,c.* FROM conflicts c JOIN attempts a ON a.id=c.attempt WHERE a.run=? AND (? IS NULL OR a.id=?)",
        id,
        attemptId,
        attemptId,
      ).all()
    ).results;
    return reply({
      ...runMeta(r, now, attempts),
      student: JSON.parse(r.student),
      attempts,
      conflicts,
    });
  }
  requireValue(method === "PATCH", "Дія недоступна.", 405);
  const action = b.action;
  let change, link, a;
  const update = (set, ...args) =>
    sql(
      "UPDATE runs SET " +
        set +
        ",revision=revision+1 WHERE id=? AND owner=? AND revision=?",
      ...args,
      id,
      owner,
      r.revision,
    );
  if (action === "start" && !r.started && !r.closed)
    change = update("started=?", now);
  else if (action === "rotate" && !r.closed) {
    link = secret();
    change = update("link=?,expires=?", await digest(link), now + 86400000);
  } else if (action === "lock") change = update("link=NULL");
  else if (action === "close") change = update("closed=?,link=NULL", now);
  else if (action === "extend" && !b.attempt && !r.closed)
    change = update("extra=extra+?", duration(b.minutes) * 60000);
  else if (action === "join" && !r.closed && r.link)
    change = update(
      "join_until=max(coalesce(join_until,0),?)+?",
      now,
      duration(b.minutes) * 60000,
    );
  else {
    requireValue(typeof b.attempt === "string");
    const entry = await sql(
      "SELECT * FROM attempts WHERE id=? AND run=? AND current=1",
      b.attempt,
      id,
    ).first();
    requireValue(entry, "Немає активної спроби.", 404);
    a = unpackAttempt(entry);
    const edit = (set, ...args) =>
      sql(
        "UPDATE attempts SET " +
          set +
          (["extend", "reject", "summary"].includes(action)
            ? ""
            : ",revision=revision+1") +
          " WHERE id=? AND run=? AND current=1 AND revision=? AND pending IS ?",
        ...args,
        a.id,
        id,
        a.revision,
        a.pending,
      );
    if (["release", "invalidate", "reassign"].includes(action)) {
      if (action === "release" && !r.started)
        change = edit(
          "current=0,writer=NULL,pending=NULL,disposition='released'",
        );
      if (action === "invalidate")
        change = edit(
          "current=0,writer=NULL,pending=NULL,disposition='invalid'",
        );
      if (action === "reassign") {
        requireValue(r.data.seats.some((s) => s.seat === b.seat));
        change = sql(
          "UPDATE attempts SET seat=?,writer=NULL,pending=NULL,generation=generation+1,revision=revision+1 WHERE id=? AND revision=? AND current=1 AND NOT EXISTS(SELECT 1 FROM attempts WHERE run=? AND seat=?)",
          b.seat,
          a.id,
          a.revision,
          id,
          b.seat,
        );
      }
    }
    if (action === "approve" && a.pending)
      change = edit("writer=pending,pending=NULL,generation=generation+1");
    if (action === "reject" && a.pending) change = edit("pending=NULL");
    if (action === "disconnect")
      change = edit("writer=NULL,pending=NULL,generation=generation+1");
    if (action === "extend" && !a.submitted && !r.closed) {
      const minutes = b.minutes;
      requireValue(
        Number.isInteger(minutes) && minutes !== 0 && Math.abs(minutes) <= 1440,
        "Укажіть хвилини.",
      );
      change = edit("extra=max(0,extra+?)", minutes * 60000);
    }
    if (action === "reopen" && a.submitted && !r.closed)
      change = edit(
        "submitted=NULL,receipt=NULL,summary=NULL,extra=extra+?",
        Math.max(0, now - deadline(r, a)) + duration(b.minutes) * 60000,
      );
    if (
      action === "retry" &&
      !r.closed &&
      (
        await sql(
          "SELECT count(*) AS n FROM attempts WHERE run=? AND seat=? AND disposition IS NOT 'released'",
          id,
          a.seat,
        ).first()
      ).n < r.data.limit
    )
      change = edit("current=0,writer=NULL,pending=NULL");
    if (action === "resolve") {
      const conflict = await sql(
        "SELECT * FROM conflicts WHERE rowid=? AND attempt=? AND decision IS NULL",
        b.conflict,
        a.id,
      ).first();
      requireValue(conflict, "Чернетка недоступна.", 409);
      if (b.accept === true) {
        requireValue(
          a.submitted && b.revision === a.revision,
          "Оновіть дані після завершення роботи.",
          409,
        );
        const draft = checkedDraft(
          a,
          { position: a.position, draft: JSON.parse(conflict.data).draft },
          { data: { ...r.data, back: true, edit: true } },
        );
        change = edit("draft=?,review=NULL", JSON.stringify(draft));
      } else change = edit("review=review");
    }
    // Points and grade, sealed by the teacher's browser.
    if (action === "review" && a.submitted) {
      requireValue(
        b.revision === undefined || b.revision === a.revision,
        "Оновіть роботу перед оцінюванням.",
        409,
      );
      change = edit("review=?", JSON.stringify(sealed(b.review, 100000)));
    }
    // Counts for the learner, sealed with the attempt key by the teacher.
    if (action === "summary" && a.submitted && r.data.summary)
      change = edit("summary=?", JSON.stringify(sealed(b.summary, 2000)));
  }
  requireValue(change, "Ця дія зараз недоступна.");
  const commands = [
    change,
    sql(
      "INSERT INTO run_actions SELECT ?,?,?,? WHERE changes()>0",
      id,
      owner,
      now,
      JSON.stringify({
        action,
        attempt: a?.id,
        seat: a?.seat,
        target: b.seat,
        minutes: b.minutes,
        conflict: b.conflict,
        accept: b.accept,
      }),
    ),
  ];
  if (
    a?.writer &&
    [
      "approve",
      "disconnect",
      "retry",
      "release",
      "reassign",
      "invalidate",
    ].includes(action)
  )
    commands.push(
      sql(
        "INSERT OR IGNORE INTO former_writers SELECT ?,?,? WHERE changes()>0",
        a.writer,
        a.id,
        a.generation,
      ),
    );
  if (action === "resolve")
    commands.push(
      sql(
        "UPDATE conflicts SET decision=? WHERE rowid=? AND attempt=? AND changes()>0",
        b.accept === true ? "accepted" : "kept",
        b.conflict,
        a.id,
      ),
    );
  const [result] = await db.batch(commands);
  requireValue(result.meta.changes, "Стан змінився. Оновіть сторінку.", 409);
  return reply({ link });
}
