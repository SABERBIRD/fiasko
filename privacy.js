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
    const students = (
      await sql(
        `SELECT c.id AS classId,json_extract(c.data,'$.name') AS className,json_extract(s.value,'$.id') AS id,json_extract(s.value,'$.name') AS name FROM records c,json_each(c.data,'$.students') s WHERE c.owner=? AND c.kind='classes'`,
        owner,
      ).all()
    ).results;
    return reply({ days: row?.days ?? 30, students });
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
  requireValue(
    method === "DELETE" &&
      typeof b.id === "string" &&
      typeof b.classId === "string",
  );
  // Resolve membership inside the transaction, before removing roster references.
  const membership = `SELECT r.id AS run,json_extract(s.value,'$.seat') AS seat FROM runs r,json_each(r.data,'$.roster') s
 WHERE r.owner=? AND json_extract(r.data,'$.classId')=? AND json_extract(s.value,'$.id')=?`;
  const args = [owner, b.classId, b.id];
  const scope =
    membership +
    " AND NOT EXISTS(SELECT 1 FROM runs open WHERE open.owner=r.owner AND open.closed IS NULL AND json_extract(open.data,'$.classId')=json_extract(r.data,'$.classId') AND EXISTS(SELECT 1 FROM json_each(open.data,'$.roster') member WHERE json_extract(member.value,'$.id')=json_extract(s.value,'$.id')))";
  const targets = `SELECT a.id FROM attempts a JOIN (${scope}) x ON x.run=a.run AND x.seat=a.seat`;
  const active = await sql(
    `SELECT id FROM runs WHERE closed IS NULL AND id IN (SELECT run FROM (${membership}))`,
    ...args,
  ).first();
  requireValue(!active, "Спочатку завершіть проведення за участю учня.", 409);
  const commands = ["journal", "former_writers", "conflicts", "deliveries"].map(
    (t) => sql(`DELETE FROM ${t} WHERE attempt IN (${targets})`, ...args),
  );
  commands.push(
    sql(
      `DELETE FROM run_actions WHERE EXISTS(SELECT 1 FROM (${scope}) x WHERE x.run=run_actions.run AND (x.seat=json_extract(details,'$.seat') OR x.seat=json_extract(details,'$.target')))`,
      ...args,
    ),
  );
  commands.push(sql(`DELETE FROM attempts WHERE id IN (${targets})`, ...args));
  commands.push(
    sql(
      `UPDATE runs SET data=json_remove(data,'$.roster['||(SELECT key FROM json_each(runs.data,'$.roster') WHERE json_extract(value,'$.id')=?)||']'),revision=revision+1 WHERE id IN(SELECT run FROM (${scope}))`,
      b.id,
      ...args,
    ),
  );
  commands.push(
    sql(
      `UPDATE records SET data=json_remove(data,'$.students['||(SELECT key FROM json_each(records.data,'$.students') WHERE json_extract(value,'$.id')=?)||']'),updated=?,revision=revision+1 WHERE owner=? AND kind='classes' AND id=? AND EXISTS(SELECT 1 FROM json_each(records.data,'$.students') WHERE json_extract(value,'$.id')=?) AND NOT EXISTS(SELECT 1 FROM (${membership}))`,
      b.id,
      now,
      ...args,
      ...args,
    ),
  );
  const results = await db.batch(commands);
  requireValue(results.at(-1).meta.changes, "Учня не знайдено.", 404);
  return reply({});
}
