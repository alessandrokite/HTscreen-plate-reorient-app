// CSV handling and column mapping.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseCsv, toCsv } from "../js/csv.js";
import {
  KNOWN_FIELDS, REQUIRED_FIELDS, applyMapping, missingColumns, normalizeHeader, suggestMapping, validateMapping,
} from "../js/schema.js";
import { processPlateMap, readPlateMap } from "../js/transform.js";

const SAMPLE = fs.readFileSync(new URL("../sample/sample_plate_map.csv", import.meta.url), "utf8");

describe("csv", () => {
  test("handles quotes, embedded commas/newlines, CRLF, BOM and blank lines", () => {
    const text = '\ufeffa,b,c\r\n1,"x, y","say ""hi"""\r\n\r\n2,"multi\nline",\n';
    assert.deepEqual(parseCsv(text), [
      ["a", "b", "c"],
      ["1", "x, y", 'say "hi"'],
      ["2", "multi\nline", ""],
    ]);
  });

  test("writer quotes minimally and round-trips", () => {
    const rows = [{ a: "plain", b: "x,y", c: 'q"q' }];
    const out = toCsv(["a", "b", "c"], rows);
    assert.equal(out, 'a,b,c\nplain,"x,y","q""q"\n');
    assert.deepEqual(parseCsv(out)[1], ["plain", "x,y", 'q"q']);
  });
});

describe("column mapping", () => {
  test("normalisation ignores case, separators and a trailing plural", () => {
    assert.equal(normalizeHeader("plate ids"), normalizeHeader("plate_id"));
    assert.equal(normalizeHeader("Well-ID"), normalizeHeader("well_id"));
    assert.equal(normalizeHeader("ET Ratio"), normalizeHeader("ET_Ratio"));
  });

  test("only plate_id and well_id are required", () => {
    assert.deepEqual(REQUIRED_FIELDS, ["plate_id", "well_id"]);
    assert.deepEqual(missingColumns(["well_id", "plate_id", "anything"]), []);
  });

  test("suggests matches for renamed required and optional headers", () => {
    const fields = KNOWN_FIELDS.map((f) =>
      ({ plate_id: "plate ids", well_id: "Well ID", days_coculture: "Days Co-culture", well_num: "Well Num" })[f] ?? f,
    );
    fields.push("notes", "ET_Ratio");
    assert.deepEqual(suggestMapping(fields), {
      plate_id: "plate ids",
      well_id: "Well ID",
      days_coculture: "Days Co-culture",
      well_num: "Well Num",
    });
  });

  test("suggests bare 'Plate' / 'Well' headers for plate_id / well_id", () => {
    assert.deepEqual(suggestMapping(["Plate", "Well", "Wells", "note"]), { plate_id: "Plate", well_id: "Well" });
  });

  test("does not suggest unrelated headers or reuse one header twice", () => {
    const fields = KNOWN_FIELDS.filter((f) => f !== "target" && f !== "row").concat(["notes", "comment"]);
    assert.deepEqual(suggestMapping(fields), {});
  });

  test("validation flags unassigned, duplicate and unknown choices; optional columns may be left out", () => {
    const fields = ["p", "w", "r", "target"];
    assert.equal(validateMapping(fields, {}).length, 2);
    assert.match(validateMapping(fields, { plate_id: "p", well_id: "p" }).join(), /assigned to both/);
    assert.match(validateMapping(fields, { plate_id: "p", well_id: "nope" }).join(), /not a column/);
    assert.match(validateMapping(fields, { plate_id: "p", well_id: "target" }).join(), /already a recognised/);
    assert.match(validateMapping(fields, { plate_id: "p", well_id: "w", target: "r" }).join(), /already in the input/);
    assert.match(validateMapping(fields, { plate_id: "p", well_id: "w", effector: "r" }).join(), /not a recognised/);
    assert.match(validateMapping(fields, { plate_id: "p", well_id: "w", row: "w" }).join(), /assigned to both/);
    assert.deepEqual(validateMapping(fields, { plate_id: "p", well_id: "w" }), []);
    assert.deepEqual(validateMapping(fields, { plate_id: "p", well_id: "w", row: "r" }), []);
  });

  test("renamed input produces output identical to the canonical input", () => {
    const original = readPlateMap(SAMPLE);
    const renamed = SAMPLE.replace(/^plate_id,well_id,/, "Plate IDs,Well,");
    const parsed = readPlateMap(renamed);
    assert.deepEqual(missingColumns(parsed.fieldnames), ["plate_id", "well_id"]);

    const mapping = { plate_id: "Plate IDs", well_id: "Well" };
    const mapped = applyMapping(parsed.fieldnames, parsed.rows, mapping);
    assert.deepEqual(mapped.fieldnames, original.fieldnames);

    const a = processPlateMap(original.fieldnames, original.rows);
    const b = processPlateMap(mapped.fieldnames, mapped.rows);
    assert.equal(b.csv.AB(), a.csv.AB());
  });

  test("extra columns pass through in their original position", () => {
    const withExtra = SAMPLE.split("\n")
      .map((line, i) => (line ? (i === 0 ? `note,${line}` : `n${i},${line}`) : line))
      .join("\n");
    const { fieldnames, rows } = readPlateMap(withExtra);
    const result = processPlateMap(fieldnames, rows);
    assert.equal(result.outFields[0], "note");
    assert.equal(result.outFields.at(-1), "wellset_orientation");
    assert.ok(result.rowsB.every((r) => /^n\d+$/.test(r.note)));
  });

  test("applyMapping refuses an incomplete mapping", () => {
    const fields = KNOWN_FIELDS.filter((f) => f !== "plate_id").concat(["p"]);
    assert.throws(() => applyMapping(fields, [], {}), /invalid column mapping/);
  });
});
