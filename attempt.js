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
    } else if (q.type === "match" || q.type === "order") {
      // Each right pair (or item in its right place) earns its share.
      const share = pairShare(answer, q.correct);
      earned += q.weight * share;
      if (share === 1) counts.correct++;
      else counts.incorrect++;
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
// Matching and sequence answers are pairs "row:column": a left item and its
// right item, or a place and the item put there (docs/design.md, Agreed
// additions). One pair per row counts; the share is right pairs / all pairs.
export function pairShare(answer, correct) {
  if (!Array.isArray(answer) || !correct?.length) return 0;
  const rows = new Set();
  let right = 0;
  for (const pair of answer) {
    if (typeof pair !== "string") continue;
    const row = pair.slice(0, pair.indexOf(":"));
    if (rows.has(row)) continue;
    rows.add(row);
    if (correct.includes(pair)) right++;
  }
  return right / correct.length;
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
