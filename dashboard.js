// Browser marks (docs/agents.md). The room keeps per-run aliases for "same
// browser, different names" in its own observations table; when the teacher
// turned on history across runs, a digest also goes to D1 (profile_seen).
// sql.d1 is the shared database when this runs inside a room.
async function profileScope(sql, r) {
  const setting = await (sql.d1 ?? sql)(
    "SELECT epoch FROM profile_settings WHERE owner=?",
    r.owner,
  ).first();
  return {
    scope: await digest(r.owner + "|" + (setting?.epoch ?? r.id)),
    history: !!setting,
  };
}
async function observe(sql, r, a, b, now) {
  if (!/^[a-f0-9-]{36}$/.test(b.profile)) return;
  const policy = await profileScope(sql, r);
  if (b.scope !== policy.scope) return;
  const alias = await digest(r.id + "|" + b.profile);
  const history = policy.history
    ? await digest(policy.scope + "|" + b.profile)
    : null;
  const shared = history
    ? !!(await sql
        .d1(
          "SELECT 1 FROM profile_seen WHERE history=? AND shared=1 AND admitted>? LIMIT 1",
          history,
          profileCutoff(now),
        )
        .first())
    : false;
  const added = await sql(
    `INSERT OR IGNORE INTO observations(attempt,generation,admitted,alias,history,shared)
 SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM attempts WHERE id=? AND generation=? AND writer=? AND current=1)`,
    a.id,
    a.generation,
    now,
    alias,
    history,
    +shared,
    a.id,
    a.generation,
    a.writer,
  ).run();
  if (history && added.meta.changes)
    await sql
      .d1(
        "INSERT OR IGNORE INTO profile_seen(owner,run,seat,attempt,generation,admitted,history,shared) VALUES(?,?,?,?,?,?,?,?)",
        r.owner,
        r.id,
        a.seat,
        a.id,
        a.generation,
        now,
        history,
        +shared,
      )
      .run();
}
function aliasName(hash) {
  return hash ? "B-" + hash.slice(0, 8).toUpperCase() : null;
}
async function profileHistory(sql, db, owner, method, body, now) {
  const cutoff = profileCutoff(now);
  if (method === "PUT") {
    const b = await body();
    requireValue(typeof b.enabled === "boolean");
    if (b.enabled)
      await sql(
        "INSERT OR IGNORE INTO profile_settings VALUES(?,?)",
        owner,
        crypto.randomUUID(),
      ).run();
    else
      await db.batch([
        sql("DELETE FROM profile_settings WHERE owner=?", owner),
        sql("DELETE FROM profile_seen WHERE owner=?", owner),
      ]);
    return reply({});
  }
  const enabled = !!(await sql(
    "SELECT owner FROM profile_settings WHERE owner=?",
    owner,
  ).first());
  if (method === "PATCH") {
    const b = await body();
    requireValue(
      enabled &&
        typeof b.attempt === "string" &&
        Number.isInteger(b.generation) &&
        typeof b.shared === "boolean",
    );
    const result = await sql(
      `UPDATE profile_seen SET shared=? WHERE owner=? AND history=(SELECT history FROM profile_seen WHERE attempt=? AND generation=? AND owner=? AND admitted>?)`,
      +b.shared,
      owner,
      b.attempt,
      b.generation,
      owner,
      cutoff,
    ).run();
    requireValue(result.meta.changes, "Запис недоступний.", 404);
    return reply({});
  }
  requireValue(method === "GET");
  if (!enabled) return reply({ enabled, rows: [] });
  const rows = (
    await sql(
      `SELECT attempt,generation,admitted,history,shared,run,seat,admitted AS lastAnswer
 FROM profile_seen WHERE owner=? AND admitted>? ORDER BY admitted`,
      owner,
      cutoff,
    ).all()
  ).results;
  return reply({
    enabled,
    rows: rows.map(({ history, ...x }) => ({
      ...x,
      alias: aliasName(history),
    })),
  });
}
// Live class feed. Attempts that changed since the cursor, plus sealed replay
// batches that arrived since the journal cursor; the teacher's browser opens
// them, scores and counts copy and paste.
async function changes(sql, owner, id, after, now, journalAfter = 0) {
  requireValue(Number.isSafeInteger(after) && after >= 0, "Невірний курсор.");
  requireValue(
    Number.isSafeInteger(journalAfter) && journalAfter >= 0,
    "Невірний курсор.",
  );
  const row = await sql(
    "SELECT * FROM runs WHERE owner=? AND id=?",
    owner,
    id,
  ).first();
  requireValue(row, "Не знайдено.", 404);
  const r = unpackRun(row);
  const end = deadline(r, { extra: 0 });
  if (r.closed || (end && now >= end)) {
    await sql(
      `UPDATE attempts SET submitted=?,receipt=lower(hex(randomblob(24))),revision=revision+1 WHERE run=? AND current=1 AND submitted IS NULL AND (? IS NOT NULL OR ?+extra<=?) AND EXISTS(SELECT 1 FROM runs WHERE id=? AND revision=?)`,
      now,
      id,
      r.closed,
      end,
      now,
      id,
      r.revision,
    ).run();
  }
  const entries = (
    await sql(
      `SELECT a.*,c.cursor,c.receipt_id,
 EXISTS(SELECT 1 FROM conflicts k WHERE k.attempt=a.id AND k.decision IS NULL) AS conflict,
 EXISTS(SELECT 1 FROM journal j WHERE j.attempt=a.id AND json_extract(j.data,'$.gap')=1) AS historyGap,
 (SELECT json_group_array(json_object('alias',substr(o.alias,1,8),'time',o.admitted,'generation',o.generation)) FROM observations o WHERE o.attempt=a.id AND o.admitted>?) AS observations,
 (SELECT json_object('opened',t.opened,'passed',t.passed,'layer',t.layer) FROM trap t WHERE t.attempt=a.id) AS trap
 FROM activity c JOIN attempts a ON a.id=c.attempt WHERE c.run=? AND c.cursor>? ORDER BY c.cursor`,
      profileCutoff(now),
      id,
      after,
    ).all()
  ).results;
  const attempts = entries.map((entry) => {
    const a = unpackAttempt(entry);
    return attemptView(r, a, now, {
      cursor: undefined,
      receiptId: entry.receipt_id,
      conflict: !!entry.conflict,
      historyGap: !!entry.historyGap,
      trap: entry.trap ? JSON.parse(entry.trap) : null,
      observations: JSON.parse(entry.observations).map((o) => ({
        ...o,
        alias: aliasName(o.alias),
      })),
    });
  });
  const journal = (
    await sql(
      `SELECT j.rowid AS ordinal,j.attempt,j.generation,j.batch,j.arrival,j.data FROM journal j JOIN attempts a ON a.id=j.attempt WHERE a.run=? AND j.rowid>? ORDER BY j.rowid LIMIT 500`,
      id,
      journalAfter,
    ).all()
  ).results.map(({ data, ...meta }) => ({ ...meta, ...JSON.parse(data) }));
  const agents = (
    await sql(
      "SELECT seat,at FROM agent_marks WHERE run=? ORDER BY at DESC LIMIT 20",
      id,
    ).all()
  ).results;
  const all = (
    await sql(
      "SELECT extra,current,submitted FROM attempts WHERE run=?",
      id,
    ).all()
  ).results;
  return reply({
    ...runMeta(r, now, all),
    agents,
    cursor: entries.at(-1)?.cursor ?? after,
    journalCursor: journal.at(-1)?.ordinal ?? journalAfter,
    attempts,
    journal,
  });
}
