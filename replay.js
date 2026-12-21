// Replay clocks are approximate. Sequence within a writer generation is authoritative.
export function replayEvents(items, batches, start, latest) {
  const all = [];
  const ids = new Map(items.map((q) => [q.id, q]));
  const sorted = [...batches].sort(
    (a, b) =>
      a.generation - b.generation || a.arrival - b.arrival || a.order - b.order,
  );
  let generation = 1,
    seq = 0,
    segment,
    offset = 0,
    time = 0;
  function gap(reason) {
    if (all.at(-1)?.kind !== "gap")
      all.push({ kind: "gap", time, generation, seq, reason });
  }
  for (const batch of sorted) {
    const arrival = Math.max(0, batch.arrival - start);
    if (batch.generation !== generation) {
      generation = batch.generation;
      seq = 0;
      segment = null;
      gap("transfer");
    }
    if (batch.version !== 1 || !Array.isArray(batch.events)) {
      gap("version");
      continue;
    }
    if (batch.gap && !batch.events.length) gap("missing");
    for (const e of batch.events) {
      if (!Number.isSafeInteger(e?.seq) || e.seq <= seq) {
        gap("order");
        continue;
      }
      if (e.seq !== seq + 1) gap("missing");
      if (segment !== undefined && e.segment !== segment && seq) gap("reload");
      const ms = Number.isFinite(e.ms) && e.ms >= 0 ? e.ms : 0;
      if (!seq || segment !== e.segment) {
        segment = e.segment;
        offset =
          arrival -
          (batch.events.findLast(
            (x) => x.segment === segment && Number.isFinite(x.ms),
          )?.ms ?? ms);
      }
      seq = e.seq;
      const estimate = Number.isFinite(e.elapsed) ? e.elapsed : offset + ms;
      time = Math.max(time, Math.min(arrival, estimate));
      if (e.kind === "gap") {
        gap("missing");
        continue;
      }
      if (e.q && !ids.has(e.q)) {
        gap("question");
        continue;
      }
      if (e.kind === "snapshot") {
        try {
          const draft = JSON.parse(e.snapshot);
          if (!ids.has(e.q) || !validSnapshot(ids, draft)) throw Error();
          all.push({
            kind: "snapshot",
            q: e.q,
            draft,
            time,
            seq,
            generation,
            visibility: e.state,
            from: e.from,
            to: e.to,
          });
        } catch {
          gap("snapshot");
        }
        continue;
      }
      all.push({ ...e, time, generation });
    }
  }
  if (latest && all.length) {
    const at = Math.max(time, latest.arrival - start);
    const state = all.reduce(
      (s, e) => replayStep(s, e, ids),
      initialReplay(items),
    );
    if (
      !state.known ||
      latest.generation !== generation ||
      items[latest.position]?.id !== state.q ||
      items.some(
        (q) =>
          JSON.stringify(latest.draft[q.id]) !==
          JSON.stringify(state.draft[q.id]),
      )
    ) {
      gap("receipt");
      all.push({
        time: at,
        generation: latest.generation,
        seq,
        kind: "snapshot",
        draft: latest.draft,
        q: items[latest.position]?.id,
        server: true,
      });
    }
    if (latest.submitted && all.at(-1)?.kind !== "submit")
      all.push({
        time: at,
        generation: latest.generation,
        seq,
        kind: "received",
      });
  }
  return all;
}
function validSnapshot(ids, draft) {
  return (
    draft &&
    typeof draft === "object" &&
    !Array.isArray(draft) &&
    Object.entries(draft).every(([id, v]) => {
      const q = ids.get(id);
      return (
        q &&
        (q.type === "written"
          ? typeof v === "string" && v.length <= 20000
          : q.type === "point"
            ? v === null || (Number.isFinite(v?.x) && Number.isFinite(v?.y))
            : q.type === "match" || q.type === "order"
              ? Array.isArray(v) &&
                v.length <= 20 &&
                v.every((x) => typeof x === "string" && x.length <= 80)
              : Array.isArray(v) &&
                new Set(v).size === v.length &&
                (q.type !== "single" || v.length <= 1) &&
                v.every((x) => q.options.some((o) => o.id === x)))
      );
    })
  );
}
export function initialReplay(items) {
  return {
    version: 1,
    order: items.map((q) => q.id),
    q: items[0]?.id,
    draft: {},
    known: true,
    visibility: null,
    focus: null,
    selection: null,
    highlight: null,
    seq: 0,
    generation: 1,
    submitted: false,
  };
}
// "prompt:0-12;o:a:0-5;answer:3-9" -> [{ part, from, to }]
export function selectionParts(text) {
  if (typeof text !== "string") return null;
  const parts = [];
  for (const item of text.split(";")) {
    const cut = item.lastIndexOf(":");
    const [from, to] = item
      .slice(cut + 1)
      .split("-")
      .map(Number);
    const part = item.slice(0, cut);
    if (part && Number.isInteger(from) && Number.isInteger(to) && to > from)
      parts.push({ part, from, to });
  }
  return parts.length ? parts : null;
}
export function replayStep(previous, e, ids) {
  const s = { ...previous, seq: e.seq, generation: e.generation };
  const q = ids.get(e.q);
  function missing() {
    return {
      ...s,
      known: false,
      visibility: null,
      focus: null,
      selection: null,
      highlight: null,
    };
  }
  if (e.kind === "gap") return missing();
  if (e.kind === "snapshot") {
    if (!q || !validSnapshot(ids, e.draft)) return missing();
    return {
      ...s,
      known: true,
      q: e.q,
      draft: e.draft,
      selection:
        Number.isInteger(e.from) && Number.isInteger(e.to)
          ? [e.from, e.to]
          : null,
      highlight:
        Number.isInteger(e.from) && Number.isInteger(e.to) && e.to > e.from
          ? [{ part: "answer", from: e.from, to: e.to }]
          : null,
      visibility: e.visibility ?? s.visibility,
      submitted: false,
    };
  }
  if (!s.known) return s;
  const answer = s.draft[e.q];
  function set(value) {
    s.draft = { ...s.draft, [e.q]: value };
    s.q = e.q;
    s.selection = null;
    s.highlight = null;
  }
  switch (e.kind) {
    case "open":
    case "next":
    case "previous":
    case "jump":
    case "start":
    case "resume":
      if (!q) return missing();
      s.q = q.id;
      s.selection = null;
      s.highlight = null;
      s.submitted = false;
      break;
    case "edit": {
      const before = answer ?? "";
      if (
        q?.type !== "written" ||
        !Number.isInteger(e.at) ||
        !Number.isInteger(e.remove) ||
        e.at < 0 ||
        e.remove < 0 ||
        e.at + e.remove > before.length ||
        typeof e.insert !== "string" ||
        (e.before !== undefined && e.before !== before.length) ||
        before.length - e.remove + e.insert.length > 20000
      )
        return missing();
      set(before.slice(0, e.at) + e.insert + before.slice(e.at + e.remove));
      break;
    }
    case "toggle": {
      if (
        !q?.options.some((o) => o.id === e.option) ||
        typeof e.checked !== "boolean"
      )
        return missing();
      const checked = new Set(q.type === "single" ? [] : answer);
      if (e.checked) checked.add(e.option);
      else checked.delete(e.option);
      set(q.options.filter((o) => checked.has(o.id)).map((o) => o.id));
      break;
    }
    case "pair": {
      // Matching or sequence: a row gets a column, or none.
      if (
        (q?.type !== "match" && q?.type !== "order") ||
        typeof e.row !== "string" ||
        (e.col !== null && typeof e.col !== "string")
      )
        return missing();
      const rest = (answer ?? []).filter(
        (x) => x.slice(0, x.indexOf(":")) !== e.row,
      );
      set(e.col === null ? rest : [...rest, e.row + ":" + e.col]);
      break;
    }
    case "clear":
      if (!q) return missing();
      set(q.type === "written" ? "" : q.type === "point" ? null : []);
      break;
    case "point":
      if (q?.type !== "point" || !Number.isFinite(e.x) || !Number.isFinite(e.y))
        return missing();
      set({ x: e.x, y: e.y });
      break;
    case "visibility":
      s.visibility = e.state;
      break;
    case "focus":
    case "blur":
      s.focus = e.kind === "focus";
      break;
    case "selection": {
      if (e.q !== s.q) break;
      // Old journals: textarea range only. New: content parts.
      const parts =
        selectionParts(e.parts) ??
        (Number.isInteger(e.from) && Number.isInteger(e.to)
          ? [{ part: "answer", from: e.from, to: e.to }]
          : null);
      s.highlight = parts;
      const answer = parts?.find((p) => p.part === "answer");
      s.selection = answer ? [answer.from, answer.to] : null;
      break;
    }
    case "submit":
    case "timeout":
    case "received":
      s.submitted = true;
      break;
    case "extension":
      s.submitted = false;
      break;
  }
  return s;
}
function upperBound(list, target, key) {
  let lo = 0,
    hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (list[mid][key] <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
export function indexReplay(items, input) {
  const ids = new Map(items.map((q) => [q.id, q]));
  let state = initialReplay(items);
  const checkpoints = [{ index: 0, time: 0, state }],
    events = [];
  for (const raw of input) {
    const next = replayStep(state, raw, ids);
    const event =
      !next.known &&
      raw.kind !== "gap" &&
      (state.known || (raw.kind === "edit" && typeof raw.insert !== "string"))
        ? { ...raw, kind: "gap", reason: "invalid" }
        : raw;
    events.push(event);
    state = next;
    const last = checkpoints.at(-1);
    if (
      event.kind === "snapshot" ||
      events.length - last.index >= 100 ||
      event.time - last.time >= 60000
    )
      checkpoints.push({ index: events.length, time: event.time, state });
  }
  function seekIndex(index) {
    const point = checkpoints[upperBound(checkpoints, index, "index") - 1];
    let result = point.state;
    for (let i = point.index; i < index; i++)
      result = replayStep(result, events[i], ids);
    return result;
  }
  const countAt = (time) => upperBound(events, time, "time");
  return {
    events,
    checkpoints,
    countAt,
    seekIndex,
    seek: (time) => seekIndex(countAt(time)),
    duration: events.at(-1)?.time ?? 0,
  };
}
export function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const n = sorted.length;
  return n ? (sorted[(n - 1) >> 1] + sorted[n >> 1]) / 2 : null;
}
export function replayMetrics(items, events) {
  const metrics = new Map();
  let prev,
    active,
    known = true,
    visibility = null,
    pattern = 0,
    regular = [],
    quick = 0,
    first;
  const flags = new Set();
  const incomplete = events.some((x) => x.kind === "gap");
  for (const e of events) {
    if (e.kind === "gap") {
      known = false;
      active = null;
      visibility = null;
      regular = [];
      pattern = 0;
      prev = null;
      continue;
    }
    if (!known && e.kind !== "snapshot") continue;
    known = true;
    if (active && prev) {
      const span = e.time - prev.time;
      active.dwell += span;
      if (visibility === "visible") active.visible += span;
      if (visibility === "hidden") active.hidden += span;
    }
    if (
      e.q &&
      items.some((q) => q.id === e.q) &&
      (!active || active.id !== e.q)
    ) {
      if (!metrics.has(e.q))
        metrics.set(e.q, {
          id: e.q,
          dwell: 0,
          visible: 0,
          hidden: 0,
          edits: 0,
          corrections: 0,
          inserted: 0,
          pasted: 0,
          pastes: [],
          intervals: [],
          delay: null,
        });
      active = metrics.get(e.q);
      regular = [];
    }
    first ??= e.time;
    if (e.kind === "visibility") visibility = e.state;
    if (e.kind === "snapshot" && e.visibility) visibility = e.visibility;
    if (e.kind === "clear" && active) active.corrections++;
    if (e.kind === "copy") pattern = 1;
    if (e.kind === "visibility" && e.state === "hidden" && pattern === 1)
      pattern = 2;
    if (e.kind === "visibility" && e.state === "visible" && pattern === 2)
      pattern = 3;
    // Signs that may point to automation. Observations for the teacher only.
    if (e.kind === "press" && e.moved === false) flags.add("still");
    if (["start", "resume"].includes(e.kind) && e.automation === true)
      flags.add("automation");
    if (active && ["edit", "toggle"].includes(e.kind)) {
      if (active.delay === null) {
        const length = items.find((q) => q.id === active.id)?.prompt?.length;
        // Faster than 50 characters per second on a prompt of 80+ characters.
        if (length >= 80 && active.dwell < length * 20 && ++quick >= 3)
          flags.add("quick");
      }
      active.delay ??= active.dwell;
      if (e.kind === "edit") {
        active.edits++;
        if (e.remove > 0) active.corrections++;
        const length = e.insert.length;
        active.inserted += length;
        if (length >= 50) flags.add("bulk");
        if (e.source === "paste") {
          if (pattern === 3) flags.add("sequence");
          pattern = 0;
          active.pasted += length;
          active.pastes.push(length);
        }
        if (regular.length) active.intervals.push(e.time - regular.at(-1));
        regular.push(e.time);
        if (regular.length >= 5) {
          const d = regular.slice(-4).map((t, i) => t - regular.at(i - 5));
          if (Math.min(...d) > 0 && Math.max(...d) - Math.min(...d) <= 50)
            flags.add("regular");
        }
      }
    }
    if (
      e.kind === "submit" &&
      e.time - first < 10000 * items.length &&
      !incomplete
    )
      flags.add("rapid");
    if (["submit", "timeout", "received"].includes(e.kind)) active = null;
    prev = e;
  }
  return {
    flags: [...flags],
    questions: [...metrics.values()].map(({ pastes, intervals, ...m }) => ({
      ...m,
      pasteSize: median(pastes),
      interval: median(intervals),
      share: m.inserted ? (100 * m.pasted) / m.inserted : null,
    })),
  };
}
