// Retention and deletion (docs/encryption.md, docs/architecture.md "Storage").
// A finished run keeps two files in R2: answers (kept) and history (typing,
// copy and paste, late drafts). The history file is deleted once the teacher's
// retention period has passed since the run was archived. Runs in a room are
// never older than a day, so the room itself needs no clean-up.
async function expireHistory(env, now, owner = null) {
  const db = env.DB;
  const old = (
    await db
      .prepare(
        `SELECT r.id,r.owner FROM run_index r LEFT JOIN privacy p ON p.owner=r.owner
 WHERE (? IS NULL OR r.owner=?) AND r.history IS NOT NULL AND r.archived<=?-86400000*coalesce(p.days,30) LIMIT 200`,
      )
      .bind(owner, owner, now)
      .all()
  ).results;
  for (const r of old) {
    const prefix = runPrefix(r.owner, r.id) + "history-";
    const listed = await env.FILES.list({ prefix });
    if (listed.objects.length)
      await env.FILES.delete(listed.objects.map((o) => o.key));
    await db
      .prepare("UPDATE run_index SET history=NULL WHERE id=?")
      .bind(r.id)
      .run();
  }
  await db
    .prepare(
      "DELETE FROM profile_seen WHERE admitted<=? AND (? IS NULL OR owner=?)",
    )
    .bind(profileCutoff(now), owner, owner)
    .run();
}
async function privacy(env, sql, owner, method, body, now) {
  if (method === "GET") {
    const row = await sql(
      "SELECT days FROM privacy WHERE owner=?",
      owner,
    ).first();
    return reply({ days: row?.days ?? 30 });
  }
  const b = await body();
  if (method === "PUT") {
    requireValue(
      Number.isInteger(b.days) && b.days >= 1 && b.days <= 30,
      "Укажіть від 1 до 30 днів.",
    );
    await sql(
      "INSERT INTO privacy VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET days=excluded.days",
      owner,
      b.days,
    ).run();
    await expireHistory(env, now, owner);
    return reply({});
  }
  // Deleting a learner: the server cannot read names, so the teacher's browser
  // lists the seats that belonged to that learner in finished runs. Each run's
  // room removes them and saves the run again without the old versions.
  requireValue(
    method === "DELETE" &&
      Array.isArray(b.seats) &&
      b.seats.length <= 1000 &&
      b.seats.every(
        (x) => x && typeof x.run === "string" && typeof x.seat === "string",
      ),
  );
  const byRun = new Map();
  for (const x of b.seats)
    byRun.set(x.run, [...(byRun.get(x.run) ?? []), x.seat]);
  const runs = [];
  for (const run of byRun.keys()) {
    const row = await sql(
      "SELECT id,closed,archived FROM run_index WHERE id=? AND owner=?",
      run,
      owner,
    ).first();
    if (!row) continue;
    requireValue(
      row.closed || row.archived,
      "Спочатку завершіть проведення за участю учня.",
      409,
    );
    runs.push(run);
  }
  for (const run of runs) {
    const res = await roomOperation(env, run, {
      op: "erase",
      owner,
      id: run,
      body: { seats: byRun.get(run) },
    });
    requireValue(res.ok, "Не вдалося видалити дані учня.", 500);
    await sql(
      `DELETE FROM reviews WHERE run=? AND attempt IN (SELECT value FROM json_each(?))`,
      run,
      JSON.stringify((await res.json()).attempts ?? []),
    ).run();
    await sql(
      `DELETE FROM profile_seen WHERE run=? AND seat IN (SELECT value FROM json_each(?))`,
      run,
      JSON.stringify(byRun.get(run)),
    ).run();
  }
  return reply({});
}
// Inside the room: remove everything about the given seats of this run.
async function eraseSeats(sql, db, run, seats) {
  requireValue(
    Array.isArray(seats) && seats.every((s) => typeof s === "string"),
  );
  const list = JSON.stringify(seats);
  const ids = (
    await sql(
      "SELECT id FROM attempts WHERE run=? AND seat IN (SELECT value FROM json_each(?))",
      run,
      list,
    ).all()
  ).results.map((r) => r.id);
  const scope = JSON.stringify(ids);
  const commands = [
    "journal",
    "former_writers",
    "conflicts",
    "deliveries",
    "observations",
    "trap",
    "activity",
  ].map((t) =>
    sql(
      `DELETE FROM ${t} WHERE attempt IN (SELECT value FROM json_each(?))`,
      scope,
    ),
  );
  commands.push(
    sql(
      `DELETE FROM run_actions WHERE EXISTS(SELECT 1 FROM json_each(?) t WHERE t.value=json_extract(details,'$.seat') OR t.value=json_extract(details,'$.target'))`,
      list,
    ),
    sql(
      "DELETE FROM agent_marks WHERE seat IN (SELECT value FROM json_each(?))",
      list,
    ),
    sql(
      "DELETE FROM attempts WHERE id IN (SELECT value FROM json_each(?))",
      scope,
    ),
  );
  await db.batch(commands);
  return reply({ attempts: ids });
}
