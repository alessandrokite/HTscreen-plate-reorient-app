// Tiers 2 and 3: record integrity and file-level behaviour, plus parity
// with the Python reference implementation (reorient_plate.py).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { toCsv } from "../js/csv.js";
import { PLATE_96, reorient, reorientInverse, rcToWell, wellToRc, PlateError } from "../js/plate.js";
import { KNOWN_FIELDS, ORIENTATION_FIELD } from "../js/schema.js";
import {
  groupByPlate, looksAlreadyProcessed, payloadFields, processPlateMap, readPlateMap, selfCheck, fileStem,
} from "../js/transform.js";

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const SAMPLE = read("../sample/sample_plate_map.csv");
const input = readPlateMap(SAMPLE);
const result = processPlateMap(input.fieldnames, input.rows);

const withoutOrientation = (rows) => toCsv(input.fieldnames, rows);

describe("parity with the Python reference", () => {
  for (const kind of ["A", "B", "AB"]) {
    test(`${kind} output matches reorient_plate.py byte for byte (minus wellset_orientation)`, () => {
      const expected = read(`./fixtures/expected/sample_plate_map_${kind}.csv`);
      assert.equal(withoutOrientation(result[`rows${kind}`]), expected);
    });
  }

  // Optional: the real screen data, when the Python project sits next to this repo.
  const realDir = process.env.PLATE_REAL_DATA_DIR ?? new URL("../../screen20_PL_reOrient/", import.meta.url).pathname;
  const realInput = `${realDir}/PL_screen20_CC.csv`;
  test("real screen data matches the Python A and B outputs", { skip: !fs.existsSync(realInput) && "real data not present" }, () => {
    const real = readPlateMap(fs.readFileSync(realInput, "utf8"));
    const r = processPlateMap(real.fieldnames, real.rows);
    assert.deepEqual(r.check.problems, []);
    for (const kind of ["A", "B"]) {
      const py = fs.readFileSync(`${realDir}/PL_screen20_CC_${kind}.csv`, "utf8");
      assert.equal(toCsv(real.fieldnames, r[`rows${kind}`]), py, kind);
    }
  });
});

describe("wellset_orientation column", () => {
  test("is the last output column, A for A rows and B for B rows", () => {
    assert.equal(result.outFields.at(-1), ORIENTATION_FIELD);
    assert.equal(result.outFields.length, input.fieldnames.length + 1);
    assert.ok(result.rowsA.every((r) => r[ORIENTATION_FIELD] === "A"));
    assert.ok(result.rowsB.every((r) => r[ORIENTATION_FIELD] === "B"));
  });

  test("AB is A and B stacked under a single header, with matching orientation labels", () => {
    const lines = result.csv.AB().trimEnd().split("\n");
    assert.equal(lines.filter((l) => l.startsWith("plate_id,")).length, 1);
    assert.equal(lines.length, 1 + 2 * input.rows.length);
    for (const row of result.rowsAB) {
      assert.ok(row.plate_id.endsWith(`_${row[ORIENTATION_FIELD]}`));
      assert.ok(row.wellset_plate_name.endsWith(`_${row[ORIENTATION_FIELD]}`));
    }
    const key = (r) => JSON.stringify(result.outFields.map((f) => r[f]));
    assert.deepEqual(
      result.rowsAB.map(key).sort(),
      [...result.rowsA, ...result.rowsB].map(key).sort(),
    );
  });

  test("an input that already has the column is not given a second one", () => {
    const text = SAMPLE.split("\n").map((l, i) => (l ? `${l},${i === 0 ? ORIENTATION_FIELD : "x"}` : l)).join("\n");
    const { fieldnames, rows } = readPlateMap(text);
    const r = processPlateMap(fieldnames, rows);
    assert.equal(r.outFields.filter((f) => f === ORIENTATION_FIELD).length, 1);
    assert.ok(r.rowsB.every((row) => row[ORIENTATION_FIELD] === "B"));
  });
});

describe("record integrity", () => {
  test("well columns agree with each other", () => {
    for (const row of [...result.rowsA, ...result.rowsB]) {
      const [r, c] = wellToRc(row.well_id);
      assert.equal(row.row, "ABCDEFGHIJKLMNOP"[r - 1]);
      assert.equal(row.column, String(c));
      assert.equal(row.well_id_0, `${row.row}${String(c).padStart(2, "0")}`);
      assert.equal(row.well_num, String((r - 1) * 24 + c));
    }
  });

  test("every B row sits on the well the transform says, with payload and ids intact", () => {
    const src = new Map(input.rows.map((r) => [`${r.plate_id}|${r.well_id}`, r]));
    for (const row of result.rowsB) {
      const [sr, sc] = reorientInverse(...wellToRc(row.well_id));
      const original = src.get(`${row.plate_id.slice(0, -2)}|${rcToWell(sr, sc)}`);
      assert.ok(original, row.well_id);
      for (const f of payloadFields(input.rows)) assert.equal(row[f], original[f], f);
      assert.equal(row.wellset_plate_name, `${original.wellset_plate_name}_B`);
    }
  });

  test("A keeps the original wells; suffixes strip back to the input", () => {
    const src = new Set(input.rows.map((r) => `${r.plate_id}|${r.well_id}|${r.wellset_plate_name}`));
    for (const row of result.rowsA) {
      assert.ok(src.has(`${row.plate_id.slice(0, -2)}|${row.well_id}|${row.wellset_plate_name.slice(0, -2)}`));
    }
  });

  test("destination wells are unique per plate and controls stay put", () => {
    for (const [, rows] of groupByPlate(result.rowsB)) {
      assert.equal(new Set(rows.map((r) => r.well_id)).size, rows.length);
    }
    const ctrlSrc = input.rows.filter((r) => Number(r.column) > 22).length;
    const ctrlB = result.rowsB.filter((r) => r.control_highlum_lowkill === "TRUE" || r.control_lowlum_highkill === "TRUE");
    assert.equal(ctrlB.length, ctrlSrc);
    assert.ok(ctrlB.every((r) => Number(r.column) > 22));
  });
});

describe("file behaviour", () => {
  test("outputs are sorted by day, wellset, target, replicate, well", () => {
    for (const rows of [result.rowsA, result.rowsB, result.rowsAB]) {
      const keys = rows.map((r) => {
        const [wr, wc] = wellToRc(r.well_id);
        return [Number(r.days_coculture), r.wellset_plate_name, r.target, Number(r.replicate_number), wr, wc];
      });
      for (let i = 1; i < keys.length; i++) {
        const a = keys[i - 1];
        const b = keys[i];
        const cmp = a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) ||
          (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0) || a[3] - b[3] || a[4] - b[4] || a[5] - b[5];
        assert.ok(cmp <= 0, `row ${i} out of order`);
      }
    }
  });

  test("output is deterministic and independent of input row order", () => {
    const shuffled = [...input.rows];
    let seed = 42;
    for (let i = shuffled.length - 1; i > 0; i--) {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      const j = seed % (i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const again = processPlateMap(input.fieldnames, input.rows);
    const reordered = processPlateMap(input.fieldnames, shuffled);
    for (const kind of ["A", "B", "AB"]) {
      assert.equal(again.csv[kind](), result.csv[kind]());
      assert.equal(reordered.csv[kind](), result.csv[kind]());
    }
  });

  test("the input rows are not mutated", () => {
    const fresh = readPlateMap(SAMPLE);
    assert.deepEqual(input.rows, fresh.rows);
  });

  test("outputs use LF line endings", () => {
    assert.ok(!result.csv.AB().includes("\r"));
  });

  test("suffix guard recognises already-produced files", () => {
    for (const name of ["x_A.csv", "x_B.csv", "x_AB.csv", "C:\\data\\x_AB.csv"]) assert.ok(looksAlreadyProcessed(name), name);
    for (const name of ["x.csv", "ws1_raji_d1_r1.csv", "x_ABC.csv", "x_a.csv"]) assert.ok(!looksAlreadyProcessed(name), name);
    assert.equal(fileStem("dir/my.plate.csv"), "my.plate");
  });

  test("rejects missing columns, bad wells and non-integer sort fields", () => {
    const dropped = input.fieldnames.filter((f) => f !== "well_id");
    assert.throws(() => processPlateMap(dropped, input.rows), /missing required columns: well_id/);

    const badWell = input.rows.map((r, i) => (i === 5 ? { ...r, well_id: "Z9" } : r));
    assert.throws(() => processPlateMap(input.fieldnames, badWell), (e) => e instanceof PlateError && /line 7/.test(e.message));

    const badDay = input.rows.map((r, i) => (i === 0 ? { ...r, days_coculture: "1.5" } : r));
    assert.throws(() => processPlateMap(input.fieldnames, badDay), /days_coculture/);
  });

  test("rejects empty files and over-long lines", () => {
    assert.throws(() => readPlateMap(""), /empty/);
    assert.throws(() => readPlateMap(KNOWN_FIELDS.join(",") + "\n"), /no data rows/);
    assert.throws(() => readPlateMap("a,b\n1,2,3\n"), /line 2 has 3 values/);
  });

  test("self-check catches a tampered payload and duplicate wells", () => {
    const rowsB = result.rowsB.map((r, i) => (i === 0 ? { ...r, effector: "TAMPERED" } : r));
    const bad = selfCheck(input.rows, result.rowsA, rowsB, result.rowsAB);
    assert.match(bad.problems.join(), /payload altered/);

    const dup = result.rowsB.map((r, i) => (i === 1 ? { ...r, well_id: result.rowsB[0].well_id } : r));
    assert.match(selfCheck(input.rows, result.rowsA, dup, result.rowsAB).problems.join(), /duplicate destination/);

    assert.deepEqual(result.check.problems, []);
    assert.equal(result.check.checks.length, 4);
  });

  test("known answer on real rows: source A1 lands on I11", () => {
    const first = input.rows.find((r) => r.well_id === "A1");
    const landed = result.rowsB.find((r) => r.plate_id === `${first.plate_id}_B` && r.well_id === "I11");
    assert.equal(landed.effector, first.effector);
    assert.deepEqual(reorient(1, 1), [9, 11]);
  });
});

describe("minimal and 96-well inputs", () => {
  const MINIMAL = "plate_id,well_id,note\np2,A1,x\np1,A13,y\np1,A1,z\np1,A23,w\n";

  test("plate_id + well_id alone is enough; other columns pass through untouched", () => {
    const { fieldnames, rows } = readPlateMap(MINIMAL);
    const r = processPlateMap(fieldnames, rows);
    assert.deepEqual(r.check.problems, []);
    assert.deepEqual(r.outFields, ["plate_id", "well_id", "note", ORIENTATION_FIELD]);
    assert.equal(
      r.csv.B(),
      "plate_id,well_id,note,wellset_orientation\np1_B,A23,w,B\np1_B,I1,y,B\np1_B,I11,z,B\np2_B,I11,x,B\n",
    );
    assert.ok(r.rowsB.every((row) => !("row" in row) && !("wellset_plate_name" in row)));
  });

  test("optional integer columns are only validated when present", () => {
    const { fieldnames, rows } = readPlateMap("plate_id,well_id,replicate_number\np,A1,one\n");
    assert.throws(() => processPlateMap(fieldnames, rows), /replicate_number 'one' is not a whole number/);
  });

  test("96-well plates use the 96-well stamp and rewrite the derived columns", () => {
    const sample = readPlateMap(read("../sample/sample_plate_map_96.csv"));
    const r = processPlateMap(sample.fieldnames, sample.rows, { format: 96 });
    assert.equal(r.format, PLATE_96);
    assert.deepEqual(r.check.problems, []);
    assert.equal(r.rowsB.length, 192);
    const src = new Map(sample.rows.map((row) => [`${row.plate_id}|${row.well_id}`, row]));
    for (const row of r.rowsB) {
      const [dr, dc] = wellToRc(row.well_id, PLATE_96);
      const original = src.get(`${row.plate_id.slice(0, -2)}|${rcToWell(...reorientInverse(dr, dc, PLATE_96), PLATE_96)}`);
      assert.equal(row.effector, original.effector);
      assert.equal(row.column, String(dc));
      assert.equal(row.well_num, String((dr - 1) * 12 + dc));
    }
    const a1 = r.rowsB.find((row) => row.plate_id === "raji96_r1_B" && row.well_id === "E6");
    assert.equal(a1.effector, sample.rows.find((row) => row.plate_id === "raji96_r1" && row.well_id === "A1").effector);
  });

  test("384-well wells are rejected when the 96-well format is chosen", () => {
    assert.throws(
      () => processPlateMap(input.fieldnames, input.rows, { format: 96 }),
      (e) => e instanceof PlateError && /96-well/.test(e.message),
    );
  });
});
