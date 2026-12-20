async function expireHistory(db, now, owner = null) {
  const statements = [];
  for (const [table, column] of [
    ["journal", "arrival"],
    ["conflicts", "arrival"],
    ["deliveries", "arrival"],
  ]) {
    statements.push(
      db
        .prepare(
          `DELETE FROM ${table} WHERE rowid IN (
 SELECT h.rowid FROM ${table} h JOIN attempts a ON a.id=h.attempt JOIN runs r ON r.id=a.run
 LEFT JOIN privacy p ON r.owner=p.owner WHERE (? IS NULL OR r.owner=?) AND h.${column}<=?-86400000*coalesce(p.days,30))`,
        )
        .bind(owner, owner, now),
    );
  }
  statements.push(
    db
      .prepare(
        `DELETE FROM former_writers WHERE attempt IN (SELECT a.id FROM attempts a JOIN runs r ON a.run=r.id LEFT JOIN privacy p ON p.owner=r.owner WHERE (? IS NULL OR r.owner=?) AND coalesce(r.closed,a.submitted)<=?-86400000*coalesce(p.days,30))`,
      )
      .bind(owner, owner, now),
  );
  statements.push(
    db
      .prepare(
        `UPDATE attempts SET writer=NULL,pending=NULL WHERE (writer IS NOT NULL OR pending IS NOT NULL) AND id IN (SELECT a.id FROM attempts a JOIN runs r ON a.run=r.id LEFT JOIN privacy p ON p.owner=r.owner WHERE (? IS NULL OR r.owner=?) AND coalesce(r.closed,a.submitted)<=?-86400000*coalesce(p.days,30))`,
      )
      .bind(owner, owner, now),
  );
  statements.push(
    db
      .prepare(
        "DELETE FROM observations WHERE admitted<=? AND attempt IN (SELECT a.id FROM attempts a JOIN runs r ON r.id=a.run WHERE (? IS NULL OR r.owner=?))",
      )
      .bind(profileCutoff(now), owner, owner),
  );
  return db.batch(statements);
}
async function privacy(sql, db, owner, method, body, now) {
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
    await expireHistory(db, now, owner);
    return reply({});
  }
  // Deleting a learner: the server cannot read names, so the teacher's browser
  // lists the seats that belonged to that learner in finished runs.
  requireValue(
    method === "DELETE" &&
      Array.isArray(b.seats) &&
      b.seats.length <= 1000 &&
      b.seats.every(
        (x) => x && typeof x.run === "string" && typeof x.seat === "string",
      ),
  );
  if (!b.seats.length) return reply({});
  const list = JSON.stringify(b.seats);
  const scope = `SELECT a.id FROM attempts a JOIN runs r ON r.id=a.run JOIN json_each(?) t ON json_extract(t.value,'$.run')=a.run AND json_extract(t.value,'$.seat')=a.seat WHERE r.owner=?`;
  const active = await sql(
    `SELECT r.id FROM runs r JOIN json_each(?) t ON json_extract(t.value,'$.run')=r.id WHERE r.owner=? AND r.closed IS NULL`,
    list,
    owner,
  ).first();
  requireValue(!active, "Спочатку завершіть проведення за участю учня.", 409);
  const commands = [
    "journal",
    "former_writers",
    "conflicts",
    "deliveries",
    "observations",
  ].map((t) =>
    sql(`DELETE FROM ${t} WHERE attempt IN (${scope})`, list, owner),
  );
  commands.push(
    sql(
      `DELETE FROM run_actions WHERE EXISTS(SELECT 1 FROM json_each(?) t WHERE json_extract(t.value,'$.run')=run_actions.run AND (json_extract(t.value,'$.seat')=json_extract(details,'$.seat') OR json_extract(t.value,'$.seat')=json_extract(details,'$.target'))) AND run IN (SELECT id FROM runs WHERE owner=?)`,
      list,
      owner,
    ),
  );
  commands.push(
    sql(`DELETE FROM attempts WHERE id IN (${scope})`, list, owner),
  );
  await db.batch(commands);
  return reply({});
}
