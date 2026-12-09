// Build the A / B / AB plate maps and self-check them.

import {
  PlateError, ROW_LETTERS, getFormat, reorient, rcToWell, rcToWellNum, rcToWellPadded, wellToRc,
} from "./plate.js";
import { parseCsv, toCsv } from "./csv.js";
import {
  DERIVED_WELL_FIELDS, INTEGER_FIELDS, MOVED_FIELDS, ORIENTATION_FIELD, SUFFIX_FIELDS, missingColumns,
} from "./schema.js";

export const OUTPUT_SUFFIXES = ["_A", "_B", "_AB"];

export function fileStem(filename) {
  const base = String(filename || "plate_map").split(/[\\/]/).pop();
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

/** True when the stem looks like a file this tool already produced. */
export function looksAlreadyProcessed(filename) {
  const stem = fileStem(filename);
  return OUTPUT_SUFFIXES.some((s) => stem.endsWith(s));
}

/** Parse CSV text into {fieldnames, rows}. Column presence is NOT checked here. */
export function readPlateMap(text) {
  const records = parseCsv(text);
  if (records.length === 0) throw new PlateError("the file is empty");
  const fieldnames = records[0];
  if (fieldnames.every((h) => h.trim() === "")) throw new PlateError("the header row is empty");

  const rows = [];
  for (let i = 1; i < records.length; i++) {
    const rec = records[i];
    if (rec.length > fieldnames.length) {
      throw new PlateError(
        `line ${i + 1} has ${rec.length} values but the header has ${fieldnames.length} columns`,
      );
    }
    const row = {};
    fieldnames.forEach((h, j) => {
      row[h] = j < rec.length ? rec[j] : "";
    });
    rows.push(row);
  }
  if (rows.length === 0) throw new PlateError("the file contains no data rows");
  return { fieldnames, rows };
}

const INT_RE = /^\s*[+-]?\d+\s*$/;

const has = (rows, field) => rows.length > 0 && field in rows[0];

/** Check the values the transform depends on. Returns a list of problems (capped). */
export function validateRows(rows, format, limit = 20) {
  const f = getFormat(format);
  const problems = [];
  const add = (msg) => {
    if (problems.length < limit) problems.push(msg);
  };
  const intFields = INTEGER_FIELDS.filter((field) => has(rows, field));
  rows.forEach((row, i) => {
    const line = i + 2;
    try {
      wellToRc(row.well_id, f);
    } catch (e) {
      add(`line ${line}: ${e.message}`);
    }
    for (const field of intFields) {
      if (!INT_RE.test(row[field] ?? "")) add(`line ${line}: ${field} '${row[field]}' is not a whole number`);
    }
  });
  return problems;
}

export function makeVariant(rows, suffix, moveWells, orientation, format) {
  const f = getFormat(format);
  const suffixFields = SUFFIX_FIELDS.filter((field) => has(rows, field));
  const derived = new Set(DERIVED_WELL_FIELDS.filter((field) => has(rows, field)));
  return rows.map((source) => {
    const row = { ...source };
    for (const field of suffixFields) row[field] = `${source[field]}${suffix}`;
    if (moveWells) {
      const [dr, dc] = reorient(...wellToRc(source.well_id, f), f);
      row.well_id = rcToWell(dr, dc, f);
      if (derived.has("row")) row.row = ROW_LETTERS[dr - 1];
      if (derived.has("column")) row.column = String(dc);
      if (derived.has("well_id_0")) row.well_id_0 = rcToWellPadded(dr, dc, f);
      if (derived.has("well_num")) row.well_num = String(rcToWellNum(dr, dc, f));
    }
    if (orientation !== undefined) row[ORIENTATION_FIELD] = orientation;
    return row;
  });
}

const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const toInt = (v) => (v === undefined ? 0 : parseInt(v, 10));

function sortKey(row, f) {
  const [r, c] = wellToRc(row.well_id, f);
  return [
    toInt(row.days_coculture),
    row.wellset_plate_name ?? "",
    row.target ?? "",
    toInt(row.replicate_number),
    row.plate_id,
    r,
    c,
  ];
}

/**
 * Stable sort: day -> wellset_plate_name -> target -> replicate -> plate -> well
 * (row-major). Sort columns absent from the input are skipped.
 */
export function sortRows(rows, format) {
  const f = getFormat(format);
  const keyed = rows.map((row, i) => ({ row, k: sortKey(row, f), i }));
  keyed.sort((x, y) => {
    const a = x.k;
    const b = y.k;
    return (
      a[0] - b[0] || cmpStr(a[1], b[1]) || cmpStr(a[2], b[2]) || a[3] - b[3] ||
      cmpStr(a[4], b[4]) || a[5] - b[5] || a[6] - b[6] || x.i - y.i
    );
  });
  return keyed.map((e) => e.row);
}

export function buildOutputs(rows, format) {
  const f = getFormat(format);
  const rowsA = sortRows(makeVariant(rows, "_A", false, "A", f), f);
  const rowsB = sortRows(makeVariant(rows, "_B", true, "B", f), f);
  const rowsAB = sortRows([...rowsA, ...rowsB], f);
  return { rowsA, rowsB, rowsAB };
}

export function groupByPlate(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.plate_id)) groups.set(row.plate_id, []);
    groups.get(row.plate_id).push(row);
  }
  return groups;
}

/** Every input column the stamp must not alter. */
export function payloadFields(rows) {
  if (!rows.length) return [];
  const moved = new Set([...MOVED_FIELDS, ORIENTATION_FIELD]);
  return Object.keys(rows[0]).filter((field) => !moved.has(field));
}

function payloadCounter(rows, fields) {
  const counts = new Map();
  for (const row of rows) {
    const key = JSON.stringify(fields.map((f) => row[f]));
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

function sameCounter(a, b) {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

/**
 * Invariant checks. Returns {problems, checks, spot} where checks is a list of
 * {name, passed, detail} suitable for display.
 */
export function selfCheck(sourceRows, rowsA, rowsB, rowsAB, format) {
  const f = getFormat(format);
  const problems = [];
  const checks = [];
  const record = (name, failures, detail) => {
    checks.push({ name, passed: failures.length === 0, detail, failures });
    problems.push(...failures);
  };

  const spot = [];
  const spotFail = [];
  for (const [src, expected] of f.spotChecks) {
    const actual = rcToWell(...reorient(...wellToRc(src, f), f), f);
    spot.push({ src, expected, actual, passed: actual === expected });
    if (actual !== expected) spotFail.push(`spot check ${src} -> ${actual}, expected ${expected}`);
  }
  record("Spot checks against known answers", spotFail, `${spot.length - spotFail.length}/${spot.length} correct (${f.label})`);

  const n = sourceRows.length;
  const countFail = [];
  if (rowsA.length !== n) countFail.push(`A has ${rowsA.length} rows, expected ${n}`);
  if (rowsB.length !== n) countFail.push(`B has ${rowsB.length} rows, expected ${n}`);
  if (rowsAB.length !== 2 * n) countFail.push(`AB has ${rowsAB.length} rows, expected ${2 * n}`);
  record("Row counts", countFail, `input ${n} · A ${rowsA.length} · B ${rowsB.length} · AB ${rowsAB.length}`);

  const bijFail = [];
  const groupsB = groupByPlate(rowsB);
  for (const [plateId, plateRows] of groupsB) {
    const seen = new Map();
    for (const r of plateRows) seen.set(r.well_id, (seen.get(r.well_id) || 0) + 1);
    const dups = [...seen].filter(([, c]) => c > 1).map(([w]) => w).sort().slice(0, 5);
    if (dups.length) bijFail.push(`plate ${plateId}: duplicate destination wells ${dups.join(", ")}`);
  }
  record("Unique destination wells per plate", bijFail, `${groupsB.size} B plates checked`);

  const fields = payloadFields(sourceRows);
  const payFail = [];
  const groupsSrc = groupByPlate(sourceRows);
  for (const [plateId, plateRows] of groupsSrc) {
    const counterpart = groupsB.get(`${plateId}_B`);
    if (!counterpart) {
      payFail.push(`plate ${plateId}: no _B counterpart`);
      continue;
    }
    if (!sameCounter(payloadCounter(plateRows, fields), payloadCounter(counterpart, fields))) {
      payFail.push(`plate ${plateId}: payload altered by the stamp`);
    }
  }
  record(
    "Payload conserved per plate",
    payFail,
    `${groupsSrc.size} plates checked · ${fields.length} payload column${fields.length === 1 ? "" : "s"}`,
  );

  return { problems, checks, spot };
}

/**
 * Full pipeline on already-mapped data. Throws PlateError on bad input.
 * Returns everything the UI and QC need.
 */
export function processPlateMap(fieldnames, rows, { format = 384 } = {}) {
  const f = getFormat(format);
  const missing = missingColumns(fieldnames);
  if (missing.length) throw new PlateError(`missing required columns: ${missing.join(", ")}`);

  const rowProblems = validateRows(rows, f);
  if (rowProblems.length) {
    throw new PlateError(`invalid values in the input (${f.label} plate):\n  ${rowProblems.join("\n  ")}`);
  }

  const { rowsA, rowsB, rowsAB } = buildOutputs(rows, f);
  const check = selfCheck(rows, rowsA, rowsB, rowsAB, f);
  const outFields = fieldnames.includes(ORIENTATION_FIELD)
    ? [...fieldnames]
    : [...fieldnames, ORIENTATION_FIELD];

  return {
    format: f,
    fieldnames,
    outFields,
    sourceRows: rows,
    rowsA,
    rowsB,
    rowsAB,
    check,
    plates: [...groupByPlate(rows).keys()],
    csv: {
      A: () => toCsv(outFields, rowsA),
      B: () => toCsv(outFields, rowsB),
      AB: () => toCsv(outFields, rowsAB),
    },
  };
}
