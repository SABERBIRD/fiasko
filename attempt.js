export function deadline(run, a) {
  return run.started == null
    ? null
    : run.started + run.data.minutes * 60000 + run.extra + a.extra;
}
export function phase(run, a, now) {
  if (a.submitted != null) return "done";
  if (run.closed != null) return "expired";
  if (run.started == null) return "waiting";
  return now >= deadline(run, a) ? "expired" : "active";
}
export function score(items, draft, marks = {}) {
  const counts = { correct: 0, incorrect: 0, blank: 0, pending: 0 };
  let earned = 0,
    possible = 0,
    assessed = 0;
  for (const q of items) {
    const answer = draft[q.id];
    possible += q.weight;
    if (
      answer == null ||
      (q.type !== "point" && !answer.length) ||
      (typeof answer === "string" && !answer.trim())
    )
      counts.blank++;
    else if (q.type === "written") {
      if (marks[q.id] == null) {
        counts.pending++;
        continue;
      }
      earned += marks[q.id];
    } else if (q.type === "point") {
      if (inZone(answer, q.zone)) {
        counts.correct++;
        earned += q.weight;
      } else counts.incorrect++;
    } else if (
      answer.length === q.correct.length &&
      q.correct.every((id) => answer.includes(id))
    ) {
      counts.correct++;
      earned += q.weight;
    } else counts.incorrect++;
    assessed += q.weight;
  }
  return { counts, earned, possible, assessed };
}
// A point answer {x, y} and a zone {x, y, r} in fractions of the picture
// (r of its width), so the result does not depend on screen size.
export function inZone(p, zone, aspect = 1) {
  if (!p || !zone || !Number.isFinite(p.x) || !Number.isFinite(p.y))
    return false;
  const dx = p.x - zone.x,
    dy = (p.y - zone.y) * (zone.aspect ?? aspect);
  return dx * dx + dy * dy <= zone.r * zone.r;
}
export function replacement(before, after) {
  let at = 0,
    end = 0;
  while (at < before.length && before[at] === after[at]) at++;
  while (
    end < Math.min(before.length, after.length) - at &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  )
    end++;
  return {
    at,
    remove: before.length - at - end,
    insert: after.slice(at, after.length - end),
  };
}
