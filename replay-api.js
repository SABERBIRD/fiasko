async function replayRoute(sql, owner, id, params, now) {
  const run = await sql(
    `SELECT r.started,coalesce(p.days,30) AS days FROM runs r LEFT JOIN privacy p ON p.owner=r.owner WHERE r.owner=? AND r.id=?`,
    owner,
    id,
  ).first();
  requireValue(run, "Проведення недоступне.", 404);
  const since = now - run.days * 86400000;
  const compare = params.get("compare") === "1";
  const attempt = params.get("attempt");
  const offset = Number(params.get("offset") ?? 0);
  requireValue(
    Number.isSafeInteger(offset) && offset >= 0 && (compare || attempt),
  );
  const rows = (
    await sql(
      `SELECT a.id,a.generation,a.submitted,a.seat,a.position,a.assignment,a.draft,a.received,c.cursor,
 EXISTS(SELECT 1 FROM observations o JOIN observations other ON other.alias=o.alias JOIN attempts peer ON peer.id=other.attempt WHERE o.attempt=a.id AND peer.run=a.run AND peer.seat<>a.seat AND o.admitted>? AND other.admitted>?) AS repeated,
 (SELECT count(*) FROM journal j WHERE j.attempt=a.id AND j.arrival>?) AS retained
 FROM attempts a JOIN activity c ON c.attempt=a.id WHERE a.run=? AND ${compare ? "a.current=1" : "a.id=?"} ORDER BY a.id LIMIT 5 OFFSET ?`,
      profileCutoff(now),
      profileCutoff(now),
      since,
      id,
      ...(compare ? [] : [attempt]),
      compare ? offset : 0,
    ).all()
  ).results;
  if (!compare) requireValue(rows.length, "Спроба недоступна.", 404);
  const summaries = [];
  for (const row of rows) {
    const cursor = row.cursor + "-" + row.retained;
    if (!compare && params.get("cursor") === cursor)
      return reply({ now, cursor, unchanged: true, received: row.received });
    const items = JSON.parse(row.assignment).map(
      ({ id, prompt, type, options, ...rest }) => ({
        id,
        prompt,
        type,
        options,
        ...picture(rest),
      }),
    );
    const batches = row.retained
      ? (
          await sql(
            "SELECT rowid AS ordinal,generation,arrival,data FROM journal WHERE attempt=? AND arrival>? ORDER BY generation,arrival,rowid",
            row.id,
            since,
          ).all()
        ).results.map((b) => ({
          ...JSON.parse(b.data),
          generation: b.generation,
          arrival: b.arrival,
          order: b.ordinal,
        }))
      : [];
    const latest = {
      arrival: row.submitted ?? row.received,
      position: row.position,
      draft: JSON.parse(row.draft),
      generation: row.generation,
      submitted: row.submitted,
    };
    const events = replayEvents(items, batches, run.started ?? now, latest);
    const received = Math.max(row.received, batches.at(-1)?.arrival ?? 0);
    if (!compare)
      return reply({
        version: 1,
        cursor,
        items,
        events,
        received,
        now,
        submitted: row.submitted,
        repeated: !!row.repeated,
      });
    if (!events.length) continue;
    const summary = replayMetrics(items, indexReplay(items, events).events);
    if (row.repeated) summary.flags.push("browser");
    summaries.push({ id: row.id, seat: row.seat, ...summary });
  }
  return reply({ summaries, next: rows.length === 5 ? offset + 5 : null });
}
