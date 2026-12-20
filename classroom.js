const secret = () => crypto.randomUUID() + crypto.randomUUID();
const unpackRun = (r) => ({ ...r, data: JSON.parse(r.data) });
const unpackAttempt = (a) => ({
  ...a,
  assignment: JSON.parse(a.assignment),
  draft: JSON.parse(a.draft),
  marks: JSON.parse(a.marks),
});
function duration(n) {
  requireValue(
    Number.isInteger(n) && n > 0 && n <= 1440,
    "Укажіть від 1 до 1440 хвилин.",
  );
  return n;
}
function draw(data) {
  const pools = resolvePools(data.test.pools, data.questions);
  return assign(pools).map((item) => {
    const q = data.questions.find((q) => q.id === item.id);
    const options = item.options.map((id, i) => {
      const option = q.options.find((o) => o.id === id);
      return {
        id: String(i),
        text: option.text,
        ...picture(option),
      };
    });
    return {
      id: q.id,
      type: q.type,
      prompt: q.prompt,
      ...picture(q),
      options,
      correct: options
        .filter((o) => q.correct.includes(item.options[+o.id]))
        .map((o) => o.id),
      weight: item.weight,
    };
  });
}
function projection(r, a, now) {
  const state = phase(r, a, now);
  if (state === "done")
    return {
      state,
      receipt: a.receipt,
      submitted: a.submitted,
      counts: r.data.summary ? score(a.assignment, a.draft).counts : undefined,
    };
  const info = {
    state,
    started: r.started,
    now,
    id: a.id,
    generation: a.generation,
    revision: a.revision,
    deadline: deadline(r, a),
    label: r.data.roster.find((s) => s.seat === a.seat).label,
  };
  if (state !== "active") return info;
  return {
    ...info,
    back: r.data.back,
    edit: r.data.edit,
    position: a.position,
    furthest: a.furthest,
    draft: a.draft,
    items: a.assignment.map(({ id, type, prompt, options, ...rest }) => ({
      ...picture(rest),
      id,
      type,
      prompt,
      options,
    })),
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
    const q = a.assignment.find((q) => q.id === id);
    requireValue(q);
    if (q.type === "written")
      requireValue(typeof value === "string" && value.length <= 20000);
    else
      requireValue(
        Array.isArray(value) &&
          value.every((x) => q.options.some((o) => o.id === x)) &&
          new Set(value).size === value.length &&
          (q.type !== "single" || value.length <= 1),
      );
    draft[id] = value;
  }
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
  if (agent)
    await refuseAgent(
      sql,
      r.id,
      r.data.roster.some((s) => s.seat === b.seat) ? b.seat : null,
      now,
    );
  const latest = await sql(
    "SELECT COALESCE(MAX(extra),0) AS extra FROM attempts WHERE run=? AND current=1 AND submitted IS NULL",
    r.id,
  ).first();
  requireValue(
    !r.started || now < deadline(r, latest),
    "Час входу вичерпано.",
    404,
  );
  const roster = r.data.roster.map(({ seat, label }) => ({ seat, label }));
  if (!b.seat)
    return reply({
      roster,
      name: r.data.test.name,
      policy: await profileScope(sql, r),
    });
  requireValue(roster.some((s) => s.seat === b.seat));
  if (r.started && now >= deadline(r, { extra: 0 })) {
    const seat = await sql(
      "SELECT extra FROM attempts WHERE run=? AND seat=? AND current=1 AND submitted IS NULL",
      r.id,
      b.seat,
    ).first();
    requireValue(seat && now < deadline(r, seat), "Час входу вичерпано.", 404);
  }
  const token = secret(),
    writer = await digest(token);
  const id = crypto.randomUUID();
  const insert = await sql(
    `INSERT OR IGNORE INTO attempts(id,run,seat,ordinal,writer,assignment,received)
 SELECT ?,?,?,COALESCE((SELECT max(ordinal) FROM attempts WHERE run=? AND seat=?),0)+1,?,?,?
 WHERE EXISTS(SELECT 1 FROM runs WHERE id=? AND link=? AND revision=? AND closed IS NULL)
 AND (SELECT count(*) FROM attempts WHERE run=? AND seat=? AND disposition IS NOT 'released')<?`,
    id,
    r.id,
    b.seat,
    r.id,
    b.seat,
    writer,
    JSON.stringify(draw(r.data)),
    now,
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
        mediaRefs(a.assignment).includes(b.media),
      "Зображення недоступне.",
      404,
    );
    return imageResponse(sql, r.owner, b.media);
  }
  if (b.history) {
    requireValue(b.generation === a.generation, "Покоління змінилося.", 409);
    return reply({ batch: b.batch, gap: await diagnostics(sql, a, b, now) });
  }
  if (b.draft) return deliver(sql, db, r, a, b, writer, now);
  if (b.heartbeat && phase(r, a, now) === "active") {
    if (now - a.received >= 14000)
      await sql(
        "UPDATE attempts SET received=? WHERE id=? AND writer=? AND received=?",
        now,
        a.id,
        writer,
        a.received,
      ).run();
    return reply({
      state: "active",
      now,
      deadline: deadline(r, a),
      generation: a.generation,
      revision: a.revision,
      id: a.id,
    });
  }
  return reply(projection(r, a, now));
}
async function classroom({ sql, owner, method, id, now, body, db, attemptId }) {
  if (!id && method === "GET")
    return reply(
      (
        await sql(
          "SELECT id,created,started,closed,json_extract(data,'$.className') AS className,json_extract(data,'$.test.name') AS name FROM runs WHERE owner=? ORDER BY created DESC",
          owner,
        ).all()
      ).results,
    );
  const b = method === "GET" ? {} : await body();
  if (!id && method === "POST") {
    requireValue(typeof b.classId === "string" && typeof b.testId === "string");
    const [c, t, bank] = await db.batch([
      sql(
        "SELECT data,revision FROM records WHERE owner=? AND kind='classes' AND id=? AND archived=0",
        owner,
        b.classId,
      ),
      sql(
        "SELECT data,revision FROM authoring WHERE owner=? AND kind='tests' AND id=? AND archived=0",
        owner,
        b.testId,
      ),
      sql(
        "SELECT data,id,revision FROM records WHERE owner=? AND kind='questions' AND archived=0 ORDER BY created,rowid",
        owner,
      ),
    ]);
    requireValue(c.results.length && t.results.length, "Оберіть клас і тест.");
    const group = JSON.parse(c.results[0].data);
    const roster = group.students
      .filter((s) => !s.archived)
      .map((s) => ({ ...s, seat: crypto.randomUUID() }));
    requireValue(roster.length, "Додайте учнів до класу.");
    const test = {
      ...JSON.parse(t.results[0].data),
      id: b.testId,
      revision: t.results[0].revision,
    };
    const pools = solve(() =>
      resolvePools(
        test.pools,
        bank.results.map((q) => ({
          ...JSON.parse(q.data),
          id: q.id,
          revision: q.revision,
        })),
      ),
    );
    solve(() => assign(pools));
    const questions = [...new Set(pools.flatMap((p) => p.candidates))];
    const limit = b.limit ?? 1;
    requireValue(Number.isInteger(limit) && limit >= 1 && limit <= 10);
    const data = JSON.stringify({
      version: 1,
      classId: b.classId,
      className: group.name,
      roster,
      test,
      questions,
      minutes: duration(b.minutes),
      back: b.back !== false,
      edit: b.edit !== false,
      summary: b.summary !== false,
      limit,
    });
    requireValue(
      new TextEncoder().encode(data).length < 1800000,
      "Зменште обсяг тесту.",
    );
    const runId = crypto.randomUUID(),
      link = secret();
    const created = await sql(
      "INSERT INTO runs(id,owner,data,link,expires,created) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM records WHERE owner=? AND kind='classes' AND id=? AND revision=? AND archived=0)",
      runId,
      owner,
      data,
      await digest(link),
      now + 86400000,
      now,
      owner,
      b.classId,
      c.results[0].revision,
    ).run();
    requireValue(
      created.meta.changes,
      "Список змінився. Оновіть сторінку.",
      409,
    );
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
      const { writer, pending, ...safe } = a;
      attempts.push({
        ...safe,
        pending: !!pending,
        state: phase(r, a, now),
        deadline: deadline(r, a),
        score: score(a.assignment, a.draft, a.marks),
      });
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
      id,
      now,
      name: r.data.test.name,
      className: r.data.className,
      roster: r.data.roster,
      limit: r.data.limit,
      started: r.started,
      closed: r.closed,
      expires: r.started
        ? Math.min(
            r.expires,
            Math.max(
              deadline(r, { extra: 0 }),
              ...attempts
                .filter((a) => a.current && !a.submitted)
                .map((a) => a.deadline),
            ),
          )
        : r.expires,
      open:
        !!r.link &&
        now < r.expires &&
        (!r.started ||
          now < deadline(r, { extra: 0 }) ||
          attempts.some((a) => a.current && !a.submitted && now < a.deadline)),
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
          (["extend", "reject"].includes(action)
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
      clean(b.reason);
      if (action === "release" && !r.started)
        change = edit(
          "current=0,writer=NULL,pending=NULL,disposition='released'",
        );
      if (action === "invalidate")
        change = edit(
          "current=0,writer=NULL,pending=NULL,disposition='invalid'",
        );
      if (action === "reassign") {
        requireValue(r.data.roster.some((s) => s.seat === b.seat));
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
    if (action === "extend" && !a.submitted && !r.closed)
      change = edit("extra=extra+?", duration(b.minutes) * 60000);
    if (action === "reopen" && a.submitted && !r.closed)
      change = edit(
        "submitted=NULL,receipt=NULL,grade=NULL,marks='{}',extra=extra+?",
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
          r,
        );
        change = edit("draft=?,grade=NULL,marks='{}'", JSON.stringify(draft));
      } else change = edit("marks=marks");
    }
    if (action === "review" && a.submitted) {
      requireValue(
        b.marks && typeof b.marks === "object" && !Array.isArray(b.marks),
      );
      for (const [key, value] of Object.entries(b.marks)) {
        const q = a.assignment.find(
          (q) => q.id === key && q.type === "written",
        );
        requireValue(
          q &&
            a.draft[key]?.trim() &&
            Number.isFinite(value) &&
            value >= 0 &&
            value <= q.weight,
          "Перевірте бали за письмову відповідь.",
        );
      }
      const scale = b.scale ?? a.scale,
        grade = b.grade === undefined ? a.grade : b.grade;
      requireValue(
        Number.isInteger(scale) && scale >= 1 && scale <= 100,
        "Виберіть шкалу від 1 до 100.",
      );
      const result = score(a.assignment, a.draft, b.marks);
      requireValue(
        grade === null ||
          (!result.counts.pending &&
            Number.isInteger(grade) &&
            grade >= 1 &&
            grade <= scale),
        "Перевірте всі відповіді й оцінку за шкалою.",
      );
      requireValue(
        b.revision === undefined || b.revision === a.revision,
        "Оновіть роботу перед оцінюванням.",
        409,
      );
      change = edit(
        "marks=?,scale=?,grade=?",
        JSON.stringify(b.marks),
        scale,
        grade,
      );
    }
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
        reason: b.reason,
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
