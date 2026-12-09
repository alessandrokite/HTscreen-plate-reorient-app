// QC rendering smoke tests (pure string output, no DOM needed).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildReportHtml, metricsHtml, plateFromRows, stamp, tracerPlate, viewsHtml, QC_VIEWS } from "../js/qc.js";
import { PLATE_96 } from "../js/plate.js";
import { processPlateMap, readPlateMap } from "../js/transform.js";

const SAMPLE = fs.readFileSync(new URL("../sample/sample_plate_map.csv", import.meta.url), "utf8");
const { fieldnames, rows } = readPlateMap(SAMPLE);
const result = processPlateMap(fieldnames, rows);
const meta = { filename: "<sample>.csv", mapping: { plate_id: "Plate IDs" }, processedAt: "now" };

test("destination provenance: I11 reads A1, I1 reads A13, A23 reads A23", () => {
  const dest = stamp(tracerPlate());
  assert.equal(dest.get("9,11").well_id, "A1");
  assert.equal(dest.get("9,1").well_id, "A13");
  assert.equal(dest.get("1,23").well_id, "A23");
});

test("views render all six sections with 384 wells per grid", () => {
  const source = plateFromRows(rows.filter((r) => r.plate_id === result.plates[0]));
  const html = viewsHtml(source, stamp(source));
  assert.equal((html.match(/<section class="qc-view">/g) || []).length, QC_VIEWS.length);
  assert.equal((html.match(/<td/g) || []).length, QC_VIEWS.length * 2 * 384);
  assert.match(html, /title="well I11 \| from A1/);
});

test("report is standalone, escapes user text and includes metrics and mapping", () => {
  const source = tracerPlate();
  const html = buildReportHtml(result, meta, "tracer", source, stamp(source));
  assert.ok(html.startsWith("<!DOCTYPE html>"));
  assert.ok(!/<script|<link/.test(html));
  assert.ok(html.includes("&lt;sample&gt;.csv"));
  assert.ok(!html.includes("<sample>"));
  assert.match(metricsHtml(result, meta), /All self-checks passed/);
  assert.match(html, /Plate IDs/);
});

test("96-well views render 96 wells per grid with 96-well notes; payload views need their column", () => {
  const source = tracerPlate(PLATE_96);
  const html = viewsHtml(source, stamp(source, PLATE_96), PLATE_96);
  assert.equal((html.match(/<td/g) || []).length, QC_VIEWS.length * 2 * 96);
  assert.match(html, /title="well E6 \| from A1/);
  assert.match(html, /proves the 4-row shift/);
  assert.match(html, /col 12, untouched/);

  const bare = new Map([...source].map(([k, row]) => [k, { well_id: row.well_id }]));
  const bareHtml = viewsHtml(bare, stamp(bare, PLATE_96), PLATE_96);
  assert.equal((bareHtml.match(/<section class="qc-view">/g) || []).length, 4);
});
