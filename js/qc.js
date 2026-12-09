// Visual QC: source vs destination plate grids, plus a standalone report.

import {
  ROW_LETTERS, allWells, getFormat, rcToWell, reorient, sourceQuadrant, untouchedColsLabel, wellToRc,
} from "./plate.js";
import { MOVED_FIELDS } from "./schema.js";

export const QUADRANT_COLOURS = { Q1: "#4e79a7", Q2: "#f28e2b", Q3: "#59a14f", Q4: "#e15759" };
export const UNTOUCHED_COLOUR = "#bab0ac";
export const EMPTY_COLOUR = "#f2f2f2";

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

const key = (r, c) => `${r},${c}`;
const get = (row, field) => String(row?.[field] ?? "").trim();

// ------------------------------------------------------------------ plates

export function plateFromRows(rows, format) {
  const f = getFormat(format);
  const plate = new Map();
  for (const row of rows) {
    const [r, c] = wellToRc(row.well_id, f);
    plate.set(key(r, c), row);
  }
  return plate;
}

export function tracerPlate(format) {
  const f = getFormat(format);
  const plate = new Map();
  for (const [r, c] of allWells(f)) {
    plate.set(key(r, c), {
      well_id: rcToWell(r, c, f),
      ET_Ratio: r <= f.nRows / 2 ? "1" : "0.1",
      effector: `EFC${11540 + Math.floor((c + 1) / 2)}`,
      target: "TRACER",
    });
  }
  return plate;
}

export function stamp(plate, format) {
  const f = getFormat(format);
  const dest = new Map();
  for (const [k, row] of plate) {
    const [r, c] = k.split(",").map(Number);
    const [dr, dc] = reorient(r, c, f);
    dest.set(key(dr, dc), row);
  }
  return dest;
}

// --------------------------------------------------------------- colourings


function ramp(fraction) {
  const f = Math.min(Math.max(fraction, 0), 1);
  let r, g, b;
  if (f < 0.5) {
    const t = f * 2;
    [r, g, b] = [Math.trunc(60 + 195 * t), Math.trunc(90 + 145 * t), Math.trunc(200 - 130 * t)];
  } else {
    const t = (f - 0.5) * 2;
    [r, g, b] = [255, Math.trunc(235 - 175 * t), Math.trunc(70 - 10 * t)];
  }
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function hue(index, total) {
  if (total <= 1) return "hsl(210, 55%, 72%)";
  return `hsl(${Math.floor((360 * index) / total)}, 55%, 72%)`;
}

const quadrantOf = (row, f) => sourceQuadrant(...wellToRc(row.well_id, f), f);
const quadColour = (f) => (row) => QUADRANT_COLOURS[quadrantOf(row, f)] ?? UNTOUCHED_COLOUR;

const colourings = {
  quadrant: (plate, f) => ({ colour: quadColour(f), label: (row) => quadrantOf(row, f) ?? "--" }),
  provenance: (plate, f) => ({ colour: quadColour(f), label: (row) => row.well_id }),
  sourceRow: (plate, f) => ({
    colour: (row) => hue(wellToRc(row.well_id, f)[0] - 1, f.nRows),
    label: (row) => ROW_LETTERS[wellToRc(row.well_id, f)[0] - 1],
  }),
  sourceCol: (plate, f) => ({
    colour: (row) => {
      const c = wellToRc(row.well_id, f)[1];
      return c > f.stampedCols ? UNTOUCHED_COLOUR : hue(c - 1, f.stampedCols);
    },
    label: (row) => String(wellToRc(row.well_id, f)[1]),
  }),
  categorical: (plate, f, field) => {
    const values = [...new Set([...plate.values()].map((r) => get(r, field)).filter(Boolean))].sort();
    const order = new Map(values.map((v, i) => [v, i]));
    return {
      colour: (row) => (get(row, field) ? hue(order.get(get(row, field)), values.length) : EMPTY_COLOUR),
      label: (row) => (get(row, field) ? get(row, field).slice(-4) : "--"),
    };
  },
  numeric: (plate, f, field) => {
    const values = [...plate.values()]
      .map((r) => get(r, field))
      .filter(Boolean)
      .map(Number)
      .filter((v) => !Number.isNaN(v))
      .sort((a, b) => a - b);
    const [lo, hi] = values.length ? [values[0], values[values.length - 1]] : [0, 1];
    const span = hi - lo || 1;
    return {
      colour: (row) => {
        const raw = get(row, field);
        const v = Number(raw);
        return !raw || Number.isNaN(v) ? EMPTY_COLOUR : ramp((v - lo) / span);
      },
      label: (row) => get(row, field) || "--",
    };
  },
};

// ---------------------------------------------------------------- rendering

const HIDDEN_IN_TOOLTIP = new Set(MOVED_FIELDS);
const TOOLTIP_FIELDS = 8;

function tooltip(r, c, row, f) {
  const here = rcToWell(r, c, f);
  const bits = [`well ${here}`];
  if (row.well_id !== here) bits.push(`from ${row.well_id}`);
  let shown = 0;
  for (const [field, value] of Object.entries(row)) {
    if (shown >= TOOLTIP_FIELDS) break;
    if (HIDDEN_IN_TOOLTIP.has(field)) continue;
    const v = String(value ?? "").trim();
    if (!v) continue;
    bits.push(`${field}=${v}`);
    shown++;
  }
  return bits.join(" | ");
}

export function gridHtml(plate, colour, label, format) {
  const f = getFormat(format);
  const parts = [`<table class="plate plate-${f.size}"><tr><th></th>`];
  for (let c = 1; c <= f.nCols; c++) {
    parts.push(`<th${c === f.stampedCols + 1 ? ' class="gap"' : ""}>${c}</th>`);
  }
  parts.push("</tr>");
  for (let r = 1; r <= f.nRows; r++) {
    parts.push(`<tr${r === f.nRows / 2 + 1 ? ' class="gap"' : ""}><th>${ROW_LETTERS[r - 1]}</th>`);
    for (let c = 1; c <= f.nCols; c++) {
      const row = plate.get(key(r, c));
      const gap = c === f.stampedCols + 1 ? ' class="gap"' : "";
      if (!row) {
        parts.push(`<td${gap} style="background:${EMPTY_COLOUR}"></td>`);
        continue;
      }
      parts.push(
        `<td${gap} style="background:${colour(row)}" title="${escapeHtml(tooltip(r, c, row, f))}">` +
          `${escapeHtml(label(row))}</td>`,
      );
    }
    parts.push("</tr>");
  }
  parts.push("</table>");
  return parts.join("");
}

export function quadrantLegend(format) {
  const f = getFormat(format);
  const cols = untouchedColsLabel(f);
  const items = Object.entries(QUADRANT_COLOURS).map(
    ([n, c]) => `<span><i class="swatch" style="background:${c}"></i>${n}</span>`,
  );
  items.push(`<span><i class="swatch" style="background:${UNTOUCHED_COLOUR}"></i>col${cols.includes("-") ? "s" : ""} ${cols}, untouched</span>`);
  return `<p class="legend">${items.join("")}</p>`;
}

const rowsLabel = (lo, hi) => `${ROW_LETTERS[lo - 1]}-${ROW_LETTERS[hi - 1]}`;
const colsLabel = (lo, hi) => (lo === hi ? `col ${lo}` : `cols ${lo}-${hi}`);
const blockLabel = ([rl, rh, cl, ch]) => `rows ${rowsLabel(rl, rh)} ${colsLabel(cl, ch)}`;

/** Each view: {id, heading(f), note(f), make(plate, f), legend?, field?}. Views with a field only show when present. */
export const QC_VIEWS = [
  {
    id: "quadrant",
    heading: () => "Quadrant of origin",
    note: (f) => {
      const d = f.destinationQuadrants;
      return "Every well is coloured by the source quadrant it belongs to. The destination plate must show four " +
        `solid rectangles: Q1 lands ${blockLabel(d.Q1)}, Q2 ${blockLabel(d.Q2)}, Q3 ${blockLabel(d.Q3)}, Q4 ` +
        `${blockLabel(d.Q4)}. Any ragged edge means the transform is wrong.`;
    },
    make: (plate, f) => colourings.quadrant(plate, f),
    legend: true,
  },
  {
    id: "provenance",
    heading: () => "Provenance - which source well landed here",
    note: (f) => {
      const [a, b, c] = f.spotChecks;
      const q2 = f.spotChecks.find(([s]) => s === `A${f.nCols / 2 + 1}`) ?? c;
      return "Each destination cell is labelled with the well it came from. Check a few by hand: destination " +
        `${a[1]} should read ${a[0]}, ${b[1]} should read ${b[0]}, and ${q2[1]} should read ${q2[0]}. ` +
        `${untouchedColsLabel(f).includes("-") ? "Columns" : "Column"} ${untouchedColsLabel(f).replace("-", " and ")} read as themselves.`;
    },
    make: (plate, f) => colourings.provenance(plate, f),
  },
  {
    id: "sourceRow",
    heading: (f) => `Source row - proves the ${f.rowShift}-row shift`,
    note: (f) => {
      const top = rowsLabel(1, f.nRows / 2);
      const bottom = rowsLabel(f.nRows / 2 + 1, f.nRows);
      const cols = untouchedColsLabel(f);
      return `Coloured by the row each well started in, so the source is ${f.nRows} flat horizontal bands ` +
        `${rowsLabel(1, f.nRows)}. In the destination the top and bottom halves must swap exactly: rows ${top} ` +
        `read ${bottom}, and rows ${bottom} read ${top}. Note the right-hand strip - column${cols.includes("-") ? "s" : ""} ` +
        `${cols} keep their <em>original</em> row letter and so fall out of step with the rest of the plate. ` +
        "That seam is the visual signature of the untouched columns; if it were in step, they would have been " +
        "stamped by mistake.";
    },
    make: (plate, f) => colourings.sourceRow(plate, f),
  },
  {
    id: "sourceCol",
    heading: (f) => `Source column - proves the ${f.colShift}-column shift`,
    note: (f) => {
      const s = f.stampedCols;
      const k = f.colShift;
      return `Coloured by the column each well started in, so the source is ${s} flat vertical stripes. In the ` +
        `destination they rotate ${k} places to the right and wrap within columns 1-${s}: destination column ` +
        `${k + 1} reads 1, column ${s} reads ${s - k}, column 1 reads ${s - k + 1}. ` +
        `Column${untouchedColsLabel(f).includes("-") ? "s" : ""} ${untouchedColsLabel(f)} stay grey and keep their own numbers.`;
    },
    make: (plate, f) => colourings.sourceCol(plate, f),
  },
  {
    id: "effector",
    field: "effector",
    heading: () => "effector - the real payload travelling with the wells",
    note: () =>
      "Unlike the views above this is your actual data. Label is the last four characters of the effector " +
      "ID. The set of colours present must be identical between the two plates - only their positions move.",
    make: (plate, f) => colourings.categorical(plate, f, "effector"),
  },
  {
    id: "etRatio",
    field: "ET_Ratio",
    heading: () => "ET_Ratio - negative control, expect NO change",
    note: (f) =>
      "If ET_Ratio alternates every row and does not vary across columns, it repeats with a period of 2. " +
      `The row shift is ${f.rowShift}, a multiple of 2, so these two plates should look <strong>identical</strong>. ` +
      "That is correct and expected, not a bug - it is precisely why this field cannot be used to verify " +
      "the stamp. Use views 1-4, which are derived from well positions and always discriminate.",
    make: (plate, f) => colourings.numeric(plate, f, "ET_Ratio"),
  },
];

/** Views that apply to this plate (payload views need their column). */
export function viewsFor(plate) {
  const rows = [...plate.values()];
  return QC_VIEWS.filter((v) => !v.field || rows.some((r) => get(r, v.field)));
}

export function viewsHtml(source, dest, format) {
  const f = getFormat(format);
  return viewsFor(source).map((view, i) => {
    const { colour, label } = view.make(source, f);
    return (
      `<section class="qc-view"><h3>${i + 1}. ${escapeHtml(view.heading(f))}</h3>` +
      `<p class="note">${view.note(f)}</p>` +
      `<div class="pair">` +
      `<div class="panel"><h4>Source (well set A)</h4>${gridHtml(source, colour, label, f)}</div>` +
      `<div class="panel"><h4>Destination (well set B)</h4>${gridHtml(dest, colour, label, f)}</div>` +
      `</div>${view.legend ? quadrantLegend(f) : ""}</section>`
    );
  }).join("");
}

/** Self-check + summary metrics as HTML (shared by the QC tab and the report). */
export function metricsHtml(result, meta) {
  const { check } = result;
  const allPassed = check.problems.length === 0;
  const plates = result.plates.length;

  const mappingRows = Object.entries(meta.mapping || {});
  const mapping = mappingRows.length
    ? `<table class="data"><tr><th>Input header</th><th>Used as</th></tr>${mappingRows
        .map(([t, s]) => `<tr><td>${escapeHtml(s)}</td><td><code>${escapeHtml(t)}</code></td></tr>`)
        .join("")}</table>`
    : "<p class=\"muted\">None - all recognised headers matched exactly.</p>";

  const checks = check.checks
    .map(
      (c) =>
        `<tr class="${c.passed ? "pass" : "fail"}"><td>${c.passed ? "✔" : "✘"}</td>` +
        `<td>${escapeHtml(c.name)}</td><td>${escapeHtml(c.detail)}` +
        `${c.failures.length ? `<ul>${c.failures.slice(0, 10).map((f) => `<li>${escapeHtml(f)}</li>`).join("")}</ul>` : ""}` +
        "</td></tr>",
    )
    .join("");

  const spot = check.spot
    .map(
      (s) =>
        `<tr class="${s.passed ? "pass" : "fail"}"><td>${s.src}</td><td>${s.actual}</td>` +
        `<td>${s.expected}</td><td>${s.src === s.expected ? "unchanged" : ""}</td></tr>`,
    )
    .join("");

  const wellsPerPlate = [...countBy(result.sourceRows, "plate_id").values()];
  const fullPlates = wellsPerPlate.filter((n) => n === result.format.size).length;

  return (
    `<div class="status ${allPassed ? "ok" : "bad"}">${
      allPassed ? "All self-checks passed." : `Self-check failed (${check.problems.length} problem(s)). Downloads are disabled.`
    }</div>` +
    `<div class="metric-grid">` +
    metric("Input file", escapeHtml(meta.filename)) +
    metric("Input rows", result.sourceRows.length.toLocaleString()) +
    metric("Plate format", result.format.label) +
    metric("Plates", `${plates} (${fullPlates} with ${result.format.size} wells)`) +
    metric("A rows", result.rowsA.length.toLocaleString()) +
    metric("B rows", result.rowsB.length.toLocaleString()) +
    metric("AB rows", result.rowsAB.length.toLocaleString()) +
    metric("Processed", escapeHtml(meta.processedAt)) +
    `</div>` +
    `<h3>Self-checks</h3><table class="data checks"><tr><th></th><th>Check</th><th>Result</th></tr>${checks}</table>` +
    `<h3>Spot checks (source → destination)</h3>` +
    `<table class="data"><tr><th>Source</th><th>Actual</th><th>Expected</th><th></th></tr>${spot}</table>` +
    `<h3>Column mapping applied</h3>${mapping}`
  );
}

function metric(label, value) {
  return `<div class="metric"><div class="metric-label">${label}</div><div class="metric-value">${value}</div></div>`;
}

function countBy(rows, field) {
  const m = new Map();
  for (const r of rows) m.set(r[field], (m.get(r[field]) || 0) + 1);
  return m;
}

export const REPORT_CSS = `
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 24px 32px; color: #222; }
h1 { font-size: 20px; margin-bottom: 4px; }
h2 { font-size: 17px; margin-top: 32px; border-bottom: 1px solid #ddd; padding-bottom: 6px; }
h3 { font-size: 15px; margin-top: 24px; }
h4 { font-size: 12px; margin: 0 0 8px; text-transform: uppercase; letter-spacing: .06em; color: #666; }
p.note { color: #555; font-size: 13px; margin: 4px 0 16px; max-width: 70em; }
.muted { color: #777; font-size: 13px; }
.pair { display: flex; gap: 32px; flex-wrap: wrap; align-items: flex-start; }
table.plate { border-collapse: collapse; }
table.plate th { font-size: 10px; color: #777; font-weight: 500; padding: 1px 2px; }
table.plate td { width: 26px; height: 18px; border: 1px solid #fff; font-size: 8px; text-align: center;
  color: #1a1a1a; overflow: hidden; white-space: nowrap; max-width: 26px; }
table.plate.plate-96 td { width: 40px; max-width: 40px; height: 26px; font-size: 10px; }
table.plate td.gap, table.plate th.gap { border-left: 2px solid #333; }
table.plate tr.gap td, table.plate tr.gap th { border-top: 2px solid #333; }
.legend { margin: 10px 0 0; font-size: 12px; }
.legend span { display: inline-block; margin-right: 14px; }
.swatch { display: inline-block; width: 11px; height: 11px; margin-right: 4px; vertical-align: -1px; border: 1px solid #999; }
table.data { border-collapse: collapse; font-size: 13px; }
table.data th, table.data td { border: 1px solid #ddd; padding: 4px 10px; text-align: left; vertical-align: top; }
table.data th { background: #f6f6f6; }
table.data ul { margin: 4px 0 0 16px; padding: 0; }
tr.pass td:first-child { color: #1a7f37; }
tr.fail td { color: #b42318; }
.status { padding: 10px 14px; border-radius: 6px; font-weight: 600; margin: 12px 0; }
.status.ok { background: #e7f6ec; color: #1a7f37; border: 1px solid #b7e1c3; }
.status.bad { background: #fdecea; color: #b42318; border: 1px solid #f5c2bd; }
.metric-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 10px; }
.metric { border: 1px solid #e3e3e3; border-radius: 6px; padding: 8px 12px; }
.metric-label { font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: #777; }
.metric-value { font-size: 15px; font-weight: 600; margin-top: 2px; word-break: break-all; }
@media print { .qc-view { break-inside: avoid; } table.plate td { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
`;

export function boundaryNote(format) {
  const f = getFormat(format);
  const cols = untouchedColsLabel(f);
  return `between the stamped region (rows ${rowsLabel(1, f.nRows)}, columns 1-${f.stampedCols}) and the ` +
    `untouched column${cols.includes("-") ? "s" : ""} ${cols}, and between the top and bottom halves.`;
}

/** A self-contained HTML QC report. */
export function buildReportHtml(result, meta, plateLabel, source, dest) {
  const f = result.format;
  const title = `Plate re-orientation QC - ${meta.filename}`;
  return (
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>` +
    `<style>${REPORT_CSS}</style></head><body>` +
    `<h1>Plate re-orientation QC</h1>` +
    `<p class="note">${escapeHtml(meta.filename)} · generated ${escapeHtml(meta.processedAt)} ` +
    `by the Plate Re-Orient web app. Hover any well for its full detail. Heavy rules mark the boundary ` +
    `${boundaryNote(f)}</p>` +
    `<h2>Summary &amp; self-checks</h2>${metricsHtml(result, meta)}` +
    `<h2>Visual QC - ${escapeHtml(plateLabel)}</h2>${viewsHtml(source, dest, f)}` +
    `</body></html>`
  );
}
