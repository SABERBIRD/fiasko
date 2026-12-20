export function assessment(result, scale = 12) {
  const { earned, possible, assessed, counts } = result;
  return {
    percent: assessed > 0 ? (100 * earned) / assessed : null,
    suggestion:
      counts.pending || !possible
        ? null
        : Math.max(1, Math.min(scale, Math.round((scale * earned) / possible))),
  };
}
export function csv(rows) {
  function cell(value) {
    let s = String(value ?? "");
    if (/^[\s\u0000-\u001f]*[=+@\-]/u.test(s) || /^[\r\n\t]/.test(s))
      s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  }
  return (
    "\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n"
  );
}
export function profileCutoff(now) {
  const date = new Date(now);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - 6);
  const end = new Date(date);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  date.setUTCDate(Math.min(day, end.getUTCDate()));
  return date.getTime();
}
export function freshness(age) {
  // Pages on the class socket ping every 45 s (room.js).
  return age <= 60000
    ? "зв’язок є"
    : age <= 120000
      ? "затримка"
      : "стан зв’язку невідомий";
}
