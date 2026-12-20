async function quarantine(sql, id, draft, reason, now) {
  const data = JSON.stringify({ version: 1, draft });
  await sql(
    "INSERT OR IGNORE INTO conflicts(attempt,arrival,data,reason,fingerprint) VALUES(?,?,?,?,?)",
    id,
    now,
    data,
    reason,
    await digest(reason + data),
  ).run();
}
async function diagnostics(sql, a, b, now) {
  const batch = clean(b.batch);
  const prev = await sql(
    "SELECT data FROM journal WHERE attempt=? AND generation=? AND batch=?",
    a.id,
    a.generation,
    batch,
  ).first();
  if (prev) return JSON.parse(prev.data).gap;
  const last = await sql(
    "SELECT MAX(last_seq) AS seq FROM journal WHERE attempt=? AND generation=?",
    a.id,
    a.generation,
  ).first();
  let seq = last.seq ?? 0,
    gap = false;
  const events = [];
  if (!Array.isArray(b.events)) gap = true;
  else
    for (const e of b.events) {
      if (
        !Number.isSafeInteger(e?.seq) ||
        e.seq <= seq ||
        typeof e.kind !== "string" ||
        e.kind.length > 40
      ) {
        gap = true;
        continue;
      }
      if (e.seq !== seq + 1 || ["gap", "offline", "resume"].includes(e.kind))
        gap = true;
      seq = e.seq;
      // Allow only replay fields, never arbitrary request metadata.
      const event = { seq, kind: e.kind };
      for (const key of [
        "segment",
        "ms",
        "elapsed",
        "before",
        "q",
        "at",
        "remove",
        "insert",
        "source",
        "state",
        "checked",
        "option",
        "from",
        "to",
        "length",
        "deadline",
        "parts",
        "duration",
        "moved",
        "automation",
      ]) {
        if (
          ["string", "boolean", "number"].includes(typeof e[key]) &&
          !(key === "parts" && e[key].length > 500)
        )
          event[key] = e[key];
      }
      if (
        e.kind === "snapshot" &&
        typeof e.snapshot === "string" &&
        e.snapshot.length <= 79000
      )
        event.snapshot = e.snapshot;
      events.push(event);
    }
  await sql(
    "INSERT OR IGNORE INTO journal(attempt,generation,batch,arrival,data,last_seq) VALUES(?,?,?,?,?,?)",
    a.id,
    a.generation,
    batch,
    now,
    JSON.stringify({
      version: 1,
      gap,
      events,
      stats: {
        arrival: now,
        transitions: events
          .filter(
            (e) =>
              e.kind === "visibility" &&
              Number.isFinite(e.ms) &&
              ["visible", "hidden"].includes(e.state),
          )
          .map(({ segment, ms, state }) => ({ segment, ms, state })),
        pastes: events.filter((e) => e.kind === "edit" && e.source === "paste")
          .length,
        hidden: events.filter(
          (e) => e.kind === "visibility" && e.state === "hidden",
        ).length,
        visibility: events
          .filter(
            (e) =>
              e.kind === "visibility" &&
              ["visible", "hidden"].includes(e.state),
          )
          .at(-1)?.state,
      },
    }),
    seq,
  ).run();
  return gap;
}
function ack(row) {
  return {
    batch: row.batch,
    revision: row.revision,
    arrival: row.arrival,
    receipt: row.receipt,
  };
}
async function deliver(sql, db, r, a, b, writer, now) {
  const batch = clean(b.batch ?? crypto.randomUUID());
  const fingerprint = await digest(
    JSON.stringify([
      b.generation,
      b.revision,
      b.position,
      b.furthest,
      b.draft,
      b.submit === true,
    ]),
  );
  const lookup = () =>
    sql(
      "SELECT * FROM deliveries WHERE attempt=? AND generation=? AND batch=?",
      a.id,
      a.generation,
      batch,
    ).first();
  const previous = await lookup();
  if (previous) {
    requireValue(
      previous.fingerprint === fingerprint,
      "Вміст пакета змінився.",
      409,
    );
    return reply({ ...projection(r, a, now), ack: ack(previous) });
  }
  if (a.submitted != null) {
    const late = JSON.stringify(b.draft) !== JSON.stringify(a.draft);
    if (late) await quarantine(sql, a.id, b.draft, "late", now);
    return reply({ ...projection(r, a, now), late });
  }
  if (b.generation !== a.generation || b.revision !== a.revision) {
    if (
      b.revision < a.revision &&
      JSON.stringify(b.draft) !== JSON.stringify(a.draft)
    )
      await quarantine(sql, a.id, b.draft, "stale", now);
    throw reply({ error: "Версія застаріла. Зверніться до вчителя." }, 409);
  }
  requireValue(phase(r, a, now) === "active", "Дочекайтеся початку.", 409);
  const draft = checkedDraft(a, b, r);
  const furthest = Math.max(a.furthest, b.position, b.furthest ?? 0);
  requireValue(Number.isInteger(furthest) && a.assignment[furthest]);
  const submitted = b.submit === true ? now : null;
  const receipt = submitted ? crypto.randomUUID() : null;
  const revision = a.revision + 1;
  const [result] = await db.batch([
    sql(
      `UPDATE attempts SET draft=?,position=?,furthest=?,received=?,revision=?,submitted=?,receipt=?
 WHERE id=? AND writer=? AND generation=? AND current=1 AND revision=? AND submitted IS NULL AND EXISTS(SELECT 1 FROM runs WHERE id=? AND revision=?)`,
      JSON.stringify(draft),
      b.position,
      furthest,
      now,
      revision,
      submitted,
      receipt,
      a.id,
      writer,
      a.generation,
      a.revision,
      r.id,
      r.revision,
    ),
    sql(
      "INSERT INTO deliveries SELECT ?,?,?,?,?,?,? WHERE changes()>0",
      a.id,
      a.generation,
      batch,
      fingerprint,
      revision,
      now,
      receipt,
    ),
  ]);
  if (!result.meta.changes) {
    const saved = await lookup();
    requireValue(
      saved?.fingerprint === fingerprint,
      "Оновлюємо стан спроби.",
      412,
    );
    const fresh = await sql(
      "SELECT * FROM attempts WHERE id=? AND writer=? AND current=1",
      a.id,
      writer,
    ).first();
    requireValue(fresh, "Доступ припинено.", 403);
    return reply({
      ...projection(r, unpackAttempt(fresh), now),
      ack: ack(saved),
    });
  }
  let gap = false;
  if (b.events?.length) {
    try {
      gap = await diagnostics(sql, a, { ...b, batch }, now);
    } catch {
      gap = true;
    }
  }
  return reply({
    ...projection(
      r,
      {
        ...a,
        draft,
        position: b.position,
        furthest,
        revision,
        submitted,
        receipt,
      },
      now,
    ),
    ack: { batch, revision, arrival: now, receipt },
    gap,
  });
}
