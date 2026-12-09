// Tier 1: the mapping itself, checked against the HTS instrument file.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  DESTINATION_QUADRANTS, N_COLS, N_ROWS, PLATE_96, PlateError, SOURCE_QUADRANTS, STAMPED_COLS, allWells,
  getFormat, rcToWell, rcToWellNum, rcToWellPadded, reorient, reorientInverse, sourceQuadrant, wellToRc,
} from "../js/plate.js";
import { parseCsv } from "../js/csv.js";

const k = ([r, c]) => `${r},${c}`;

describe("HTS oracle", () => {
  const text = fs.readFileSync(new URL("./fixtures/hts_reorient.csv", import.meta.url), "utf8");
  const records = parseCsv(text).filter((r) => !r[0].startsWith("#"));
  const header = records[0];
  const idx = (name) => header.indexOf(name);
  const blocks = { Source: {}, Destination: {} };
  for (const rec of records.slice(1)) {
    const quad = (rec[idx("Quad")] || "").trim();
    const plate = rec[idx("plate_id")];
    if (!quad || !blocks[plate]) continue;
    (blocks[plate][quad] ??= []).push(wellToRc(rec[idx("well_id")]));
  }
  const bounds = (cells) => {
    const rs = cells.map(([r]) => r);
    const cs = cells.map(([, c]) => c);
    return [Math.min(...rs), Math.max(...rs), Math.min(...cs), Math.max(...cs)];
  };

  test("quadrants are solid rectangles", () => {
    for (const quads of Object.values(blocks)) {
      for (const [name, cells] of Object.entries(quads)) {
        const [rl, rh, cl, ch] = bounds(cells);
        assert.equal(cells.length, (rh - rl + 1) * (ch - cl + 1), name);
      }
    }
  });

  test("geometry matches module constants", () => {
    for (const q of ["Q1", "Q2", "Q3", "Q4"]) {
      assert.deepEqual(bounds(blocks.Source[q]), SOURCE_QUADRANTS[q]);
      assert.deepEqual(bounds(blocks.Destination[q]), DESTINATION_QUADRANTS[q]);
    }
  });

  test("reorient matches the oracle on all 384 wells", () => {
    let checked = 0;
    for (const q of ["Q1", "Q2", "Q3", "Q4"]) {
      const [sr, , sc] = bounds(blocks.Source[q]);
      const [dr, , dc] = bounds(blocks.Destination[q]);
      for (const [r, c] of blocks.Source[q]) {
        assert.deepEqual(reorient(r, c), [r + dr - sr, c + dc - sc], `${rcToWell(r, c)} in ${q}`);
        checked++;
      }
    }
    for (let r = 1; r <= N_ROWS; r++) {
      for (const c of [23, 24]) {
        assert.deepEqual(reorient(r, c), [r, c]);
        checked++;
      }
    }
    assert.equal(checked, 384);
  });
});

describe("mapping", () => {
  test("known answers", () => {
    const cases = { A1: "I11", A2: "I12", A12: "I22", A13: "I1", A22: "I10", I1: "A11", P22: "H10", A23: "A23", P24: "P24" };
    for (const [src, dst] of Object.entries(cases)) assert.equal(rcToWell(...reorient(...wellToRc(src))), dst);
  });

  test("is a bijection and the inverse round-trips", () => {
    const dests = new Set(allWells().map((w) => k(reorient(...w))));
    assert.equal(dests.size, 384);
    for (const w of allWells()) assert.deepEqual(reorientInverse(...reorient(...w)), w);
  });

  test("each quadrant lands in its destination block with a constant offset", () => {
    for (const [q, [rl, rh, cl, ch]] of Object.entries(SOURCE_QUADRANTS)) {
      const [drl, drh, dcl, dch] = DESTINATION_QUADRANTS[q];
      const offsets = new Set();
      for (let r = rl; r <= rh; r++) {
        for (let c = cl; c <= ch; c++) {
          const [dr, dc] = reorient(r, c);
          assert.ok(dr >= drl && dr <= drh && dc >= dcl && dc <= dch, `${q} ${rcToWell(r, c)}`);
          offsets.add(`${dr - r},${dc - c}`);
          assert.equal(sourceQuadrant(r, c), q);
        }
      }
      assert.equal(offsets.size, 1, `${q} offset not constant`);
    }
  });

  test("columns 23-24 are untouched and nothing crosses the 22/23 boundary", () => {
    for (const [r, c] of allWells()) {
      const [, dc] = reorient(r, c);
      assert.equal(c > STAMPED_COLS, dc > STAMPED_COLS);
      if (c > STAMPED_COLS) assert.deepEqual(reorient(r, c), [r, c]);
    }
  });

  test("permutation order is exactly 22", () => {
    const gcd = (a, b) => (b ? gcd(b, a % b) : a);
    const lcm = (a, b) => (a * b) / gcd(a, b);
    let order = 1;
    for (const start of allWells()) {
      let w = reorient(...start);
      let len = 1;
      while (k(w) !== k(start)) {
        w = reorient(...w);
        len++;
      }
      order = lcm(order, len);
    }
    assert.equal(order, 22);
  });
});

describe("well helpers", () => {
  test("round trip, padded and numbered forms", () => {
    for (const [r, c] of allWells()) assert.deepEqual(wellToRc(rcToWell(r, c)), [r, c]);
    assert.equal(rcToWellPadded(1, 1), "A01");
    assert.equal(rcToWellPadded(16, 24), "P24");
    assert.equal(rcToWellNum(1, 1), 1);
    assert.equal(rcToWellNum(16, N_COLS), 384);
    assert.deepEqual(wellToRc(" b07 "), [2, 7]);
  });

  test("rejects bad input", () => {
    for (const bad of ["", "Q1", "A0", "A25", "A", "AA1", "A1.5"]) {
      assert.throws(() => wellToRc(bad), PlateError, bad);
    }
    assert.throws(() => reorient(0, 1), PlateError);
    assert.throws(() => reorient(1, 25), PlateError);
  });
});

describe("96-well", () => {
  const f = PLATE_96;

  test("known answers", () => {
    for (const [src, dst] of f.spotChecks) assert.equal(rcToWell(...reorient(...wellToRc(src, f), f), f), dst, src);
  });

  test("is the 384-well stamp at half resolution: each 96 well's 2x2 384 block lands on its destination", () => {
    for (const [r, c] of allWells(f)) {
      const [dr, dc] = reorient(r, c, f);
      for (const [a, b] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
        const [r384, c384] = reorient(2 * r - 1 + a, 2 * c - 1 + b);
        assert.deepEqual([Math.ceil(r384 / 2), Math.ceil(c384 / 2)], [dr, dc], rcToWell(r, c, f));
      }
    }
  });

  test("is a bijection, the inverse round-trips and column 12 is untouched", () => {
    assert.equal(new Set(allWells(f).map((w) => k(reorient(...w, f)))).size, 96);
    for (const w of allWells(f)) assert.deepEqual(reorientInverse(...reorient(...w, f), f), w);
    for (let r = 1; r <= 8; r++) assert.deepEqual(reorient(r, 12, f), [r, 12]);
  });

  test("each quadrant lands in its destination block with a constant offset", () => {
    for (const [q, [rl, rh, cl, ch]] of Object.entries(f.sourceQuadrants)) {
      const [drl, drh, dcl, dch] = f.destinationQuadrants[q];
      const offsets = new Set();
      for (let r = rl; r <= rh; r++) {
        for (let c = cl; c <= ch; c++) {
          const [dr, dc] = reorient(r, c, f);
          assert.ok(dr >= drl && dr <= drh && dc >= dcl && dc <= dch, `${q} ${rcToWell(r, c, f)}`);
          offsets.add(`${dr - r},${dc - c}`);
        }
      }
      assert.equal(offsets.size, 1, `${q} offset not constant`);
    }
  });

  test("well helpers use 96-well geometry and reject 384-only wells", () => {
    assert.equal(rcToWellNum(8, 12, f), 96);
    assert.equal(rcToWellPadded(8, 12, f), "H12");
    for (const bad of ["I1", "P24", "A13"]) assert.throws(() => wellToRc(bad, f), /out of range for a 96-well plate/, bad);
    assert.equal(getFormat("96"), f);
    assert.throws(() => getFormat(48), PlateError);
  });
});
