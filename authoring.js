function template(b, bank) {
  requireValue(
    Array.isArray(b.pools) && b.pools.length && b.pools.length <= 50,
    "Додайте від 1 до 50 пулів.",
  );
  function strings(items) {
    requireValue(Array.isArray(items));
    const values = items.map((s) => clean(s));
    unique(values);
    return values;
  }
  const pools = b.pools.map((p) => {
    requireValue(
      p &&
        Number.isInteger(p.draw) &&
        p.draw > 0 &&
        ["", "written", "single", "multiple"].includes(p.type),
      "Перевірте тип і кількість питань.",
    );
    return {
      name: clean(p.name),
      draw: p.draw,
      type: p.type,
      dynamic: p.dynamic === true,
      folder: strings(p.folder),
      tags: strings(p.tags),
      include: strings(p.include),
      exclude: strings(p.exclude),
      required: strings(p.required),
      random: p.random === true,
      mixQuestions: p.mixQuestions === true,
      mixOptions: p.mixOptions === true,
      weight: p.weight == null ? null : weight(p.weight),
    };
  });
  requireValue(
    pools.reduce((n, p) => n + p.draw, 0) <= 200,
    "Максимум 200 питань у варіанті.",
  );
  const data = { name: clean(b.name), pools };
  const resolved = solve(() => resolvePools(pools, bank));
  solve(() => assign(resolved));
  return data;
}
function solve(fn) {
  try {
    return fn();
  } catch (e) {
    throw reply({ error: e.message }, 400);
  }
}
function freezeTest(test, bank) {
  const pools = solve(() => resolvePools(test.pools, bank));
  const questions = [...new Set(pools.flatMap((p) => p.candidates))];
  const variants = Array.from({ length: 30 }, () => solve(() => assign(pools)));
  const totals = variants.map((v) => v.reduce((sum, q) => sum + q.weight, 0));
  const warning = pools.some(
    (p) =>
      p.random &&
      p.draw < p.candidates.length &&
      new Set(p.candidates.map((q) => p.weight ?? q.weight)).size > 1,
  );
  return { version: 1, test, questions, variants, totals, warning };
}
async function previewImport(b) {
  requireValue(typeof b.source === "string");
  const bundle = {},
    assets = {};
  const rows = solve(() => parseSource(b.source, bundle));
  requireValue(rows.length, "Додайте питання.");
  if (bundle.assets)
    requireValue(
      Object.keys(bundle.assets).length <= 64,
      "Імпортуйте до 64 зображень за раз.",
    );
  for (const row of rows) {
    if (row.error) continue;
    try {
      const q = row.question;
      requireValue(q && typeof q === "object");
      if (b.folder) q.folder = b.folder;
      if (b.tags) q.tags = b.tags;
      if (b.weight != null) q.weight = b.weight;
      row.question = validate("questions", q);
      for (const id of mediaRefs([row.question])) {
        requireValue(bundle.assets, "Для зображень потрібен JSON версії 2.");
        if (!assets[id]) {
          await decodeImage(id, bundle.assets[id]);
          assets[id] = bundle.assets[id];
        }
      }
    } catch (e) {
      row.error =
        e instanceof Response ? (await e.json()).error : "Перевірте питання.";
      delete row.question;
    }
  }
  return bundle.assets ? { rows, assets } : rows;
}
