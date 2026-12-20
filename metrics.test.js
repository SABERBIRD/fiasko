import test from "node:test";
import assert from "node:assert/strict";
import { assessment, profileCutoff, csv, freshness } from "./metrics.js";
test("provisional scores, bounds and editable scale", () => {
  const result = {
    counts: { pending: 1 },
    assessed: 0,
    possible: 10,
    earned: 0,
  };
  assert.deepEqual(assessment(result), { percent: null, suggestion: null });
  result.assessed = 4;
  result.earned = 2;
  assert.deepEqual(assessment(result), { percent: 50, suggestion: null });
  result.counts.pending = 0;
  result.assessed = 10;
  assert.equal(assessment({ ...result, earned: 0 }).suggestion, 1);
  assert.equal(assessment({ ...result, earned: 10 }).suggestion, 12);
  assert.equal(assessment(result, 100).suggestion, 20);
});
test("quoted CSV protects spreadsheet formulas and preserves newlines", () => {
  assert.equal(
    csv([["=1", " @x", "+1", "-1", 'т,"а"\nб']]),
    '\uFEFF"\'=1","\' @x","\'+1","\'-1","т,""а""\nб"\r\n',
  );
});
test("six calendar months clamp to leap day, independent freshness thresholds", () => {
  assert.equal(profileCutoff(Date.UTC(2024, 7, 31)), Date.UTC(2024, 1, 29));
  assert.notEqual(freshness(60000), freshness(60001));
  assert.notEqual(freshness(120000), freshness(120001));
});
