// Replay data for one attempt: the plan, the sealed answers and the sealed
// history batches. The teacher's browser opens and replays them (replay.js).
// Runs inside the class room; days is the teacher's retention period from D1.
async function replayRoute(sql, owner, id, params, now, days = 30) {
  const run = await sql(
    "SELECT started FROM runs WHERE owner=? AND id=?",
    owner,
    id,
  ).first();
  requireValue(run, "Проведення недоступне.", 404);
  const since = now - days * 86400000;
  const attempt = params.get("attempt");
  requireValue(typeof attempt === "string" && attempt);
  const after = Number(params.get("after") ?? 0);
  requireValue(Number.isSafeInteger(after) && after >= 0);
  const row = await sql(
    `SELECT a.id,a.generation,a.submitted,a.seat,a.position,a.assignment,a.draft,a.received,a.akey,
 EXISTS(SELECT 1 FROM observations o JOIN observations other ON other.alias=o.alias JOIN attempts peer ON peer.id=other.attempt WHERE o.attempt=a.id AND peer.run=a.run AND peer.seat<>a.seat AND o.admitted>? AND other.admitted>?) AS repeated
 FROM attempts a WHERE a.run=? AND a.id=?`,
    profileCutoff(now),
    profileCutoff(now),
    id,
    attempt,
  ).first();
  requireValue(row, "Спроба недоступна.", 404);
  const batches = (
    await sql(
      "SELECT rowid AS ordinal,generation,batch,arrival,data FROM journal WHERE attempt=? AND arrival>? AND rowid>? ORDER BY generation,arrival,rowid",
      row.id,
      since,
      after,
    ).all()
  ).results.map(({ data, ...meta }) => ({ ...meta, ...JSON.parse(data) }));
  return reply({
    version: 2,
    started: run.started,
    now,
    id: row.id,
    seat: row.seat,
    plan: JSON.parse(row.assignment),
    draft: JSON.parse(row.draft),
    akey: row.akey ? JSON.parse(row.akey) : null,
    position: row.position,
    generation: row.generation,
    submitted: row.submitted,
    received: row.received,
    repeated: !!row.repeated,
    batches,
    cursor: Math.max(after, ...batches.map((b) => b.ordinal)),
  });
}
