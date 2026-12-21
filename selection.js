function shuffle(items, random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
export function eligible(p, q) {
  if (p.exclude.includes(q.id)) return false;
  if (p.include.includes(q.id)) return true;
  return (
    p.dynamic &&
    (!p.type || q.type === p.type) &&
    p.folder.every(
      (name, i) => name.toLowerCase() === q.folder[i]?.toLowerCase(),
    ) &&
    p.tags.every((tag) =>
      q.tags.some((t) => t.toLowerCase() === tag.toLowerCase()),
    )
  );
}
export function resolvePools(pools, bank) {
  const reserved = new Set();
  const bankIds = new Set(bank.map((q) => q.id));
  return pools.map((p) => {
    const candidates = bank.filter((q) => eligible(p, q));
    const ids = candidates.map((q) => q.id);
    if (p.include.some((id) => !bankIds.has(id)))
      throw Error(p.name + " — оновіть недоступні питання.");
    for (const id of p.required) {
      if (!ids.includes(id) || reserved.has(id))
        throw Error(p.name + " — недоступне або повторне обов’язкове питання.");
      reserved.add(id);
    }
    if (p.required.length > p.draw || ids.length < p.draw)
      throw Error(
        p.name +
          " — доступно " +
          ids.length +
          ", обов’язкових " +
          p.required.length +
          ", потрібно " +
          p.draw +
          ".",
      );
    return { ...p, candidates };
  });
}
export function assign(pools, random = Math.random) {
  const reserved = new Set(pools.flatMap((p) => p.required));
  const owners = new Map();
  const lists = pools.map((p) => {
    const choices = p.candidates.filter((q) => !reserved.has(q.id));
    return p.random ? shuffle(choices, random) : choices;
  });
  // Reassign an earlier slot along an augmenting path if a later pool needs it.
  function match(slot, seen) {
    const free = lists[slot.pool].find((q) => !owners.has(q.id));
    if (free) {
      owners.set(free.id, slot);
      return true;
    }
    for (const q of lists[slot.pool]) {
      if (seen.has(q.id)) continue;
      seen.add(q.id);
      const previous = owners.get(q.id);
      if (!previous || match(previous, seen)) {
        owners.set(q.id, slot);
        return true;
      }
    }
    return false;
  }
  for (const [pool, p] of pools.entries()) {
    for (let i = p.required.length; i < p.draw; i++) {
      const seen = new Set();
      if (!match({ pool }, seen)) {
        const conflict = new Set([
          pool,
          ...Array.from(seen, (id) => owners.get(id).pool),
        ]);
        throw Error(
          "Бракує унікальних питань: " +
            Array.from(
              conflict,
              (i) => pools[i].name + " (" + pools[i].draw + ")",
            ).join(", ") +
            ". Додайте щонайменше " +
            (p.draw - i) +
            " або зменште кількість.",
        );
      }
    }
  }
  return pools.flatMap((p, pool) => {
    const picked = p.candidates.filter(
      (q) => p.required.includes(q.id) || owners.get(q.id)?.pool === pool,
    );
    return (p.mixQuestions ? shuffle(picked, random) : picked).map((q) => ({
      pool,
      id: q.id,
      weight: p.weight ?? q.weight,
      // Sequence and matching items are always mixed: in the teacher's
      // order they would give the answer away.
      options: (p.mixOptions || q.type === "order" || q.type === "match"
        ? shuffle(q.options, random)
        : q.options
      ).map((o) => o.id),
    }));
  });
}
