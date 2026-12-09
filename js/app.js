import { PlateError, getFormat } from "./plate.js";
import { toCsv } from "./csv.js";
import {
  COLUMN_DESCRIPTIONS, COLUMN_GROUPS, DERIVED_WELL_FIELDS, KNOWN_FIELDS, OPTIONAL_FIELDS, REQUIRED_FIELDS,
  applyMapping, missingColumns, missingOptional, suggestMapping, validateMapping,
} from "./schema.js";
import {
  OUTPUT_SUFFIXES, fileStem, groupByPlate, looksAlreadyProcessed, processPlateMap, readPlateMap,
} from "./transform.js";
import {
  boundaryNote, buildReportHtml, escapeHtml, metricsHtml, plateFromRows, stamp, tracerPlate, viewsHtml,
} from "./qc.js";

const $ = (sel) => document.querySelector(sel);
const TRACER = "__tracer__";

const state = {
  pending: null, // { filename, fieldnames, rows }
  mapping: {},
  mappingTargets: [], // recognised columns offered in the mapping panel
  lastMapping: null, // mapping of the last run attempt, so a format change can re-run it
  result: null,
  meta: null,
};

// ------------------------------------------------------------------ tabs

function selectTab(name) {
  for (const tab of document.querySelectorAll('[role="tab"]')) {
    const active = tab.id === `tab-${name}`;
    tab.setAttribute("aria-selected", String(active));
    document.getElementById(tab.getAttribute("aria-controls")).hidden = !active;
  }
  window.scrollTo({ top: 0 });
}

document.querySelectorAll('[role="tab"]').forEach((tab) => {
  tab.addEventListener("click", () => selectTab(tab.id.replace("tab-", "")));
});
document.addEventListener("click", (e) => {
  const link = e.target.closest("[data-goto]");
  if (!link) return;
  e.preventDefault();
  const target = link.dataset.goto;
  if (!$(`#tab-${target}`).disabled) selectTab(target);
});

// ------------------------------------------------------------ utilities

function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.hidden = true), 2200);
}

function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = Object.assign(document.createElement("textarea"), { value: text });
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

function showError(message) {
  const el = $("#upload-error");
  el.textContent = message;
  el.hidden = !message;
}

const selectedFormat = () => getFormat($('input[name="plate-format"]:checked').value);

function resetUpload() {
  state.pending = null;
  state.mapping = {};
  state.lastMapping = null;
  $("#file-info").hidden = true;
  $("#suffix-warning").hidden = true;
  $("#mapping-panel").hidden = true;
  showError("");
  $("#file-input").value = "";
}

// ----------------------------------------------------- required columns tab

function renderColumnsTab() {
  $("#optional-count").textContent = String(OPTIONAL_FIELDS.length);
  $("#columns-text").value = KNOWN_FIELDS.join("\n");
  $("#columns-text").rows = KNOWN_FIELDS.length + 1;

  const groupOf = new Map(COLUMN_GROUPS.flatMap((g) => g.columns.map(([name]) => [name, g])));
  $("#columns-body").innerHTML = KNOWN_FIELDS.map((name, i) => {
    const group = groupOf.get(name);
    return `<tr><td>${i + 1}</td><td><code>${escapeHtml(name)}</code></td><td>${requiredTag(name)}</td>` +
      `<td>${escapeHtml(COLUMN_DESCRIPTIONS[name])}</td>` +
      `<td title="${escapeHtml(group.note)}">${escapeHtml(group.name.replace(/^Optional · /, ""))}</td></tr>`;
  }).join("");
  $("#columns-roles").innerHTML = COLUMN_GROUPS.map(
    (g) => `<li><strong>${escapeHtml(g.name)}</strong> — ${escapeHtml(g.note)}</li>`,
  ).concat("<li><strong>Anything else</strong> — passed through unchanged and travels with its well.</li>").join("");

  const status = (msg) => {
    $("#copy-status").textContent = msg;
    setTimeout(() => ($("#copy-status").textContent = ""), 2500);
  };
  $("#copy-list").addEventListener("click", async () => {
    status((await copyText(KNOWN_FIELDS.join("\n"))) ? "Copied — one header per line." : "Copy failed; select the text and copy manually.");
  });
  $("#copy-row").addEventListener("click", async () => {
    status((await copyText(KNOWN_FIELDS.join(","))) ? "Copied as a comma-separated header row." : "Copy failed; select the text and copy manually.");
  });
  $("#download-template").addEventListener("click", () => {
    download("plate_map_template.csv", toCsv(KNOWN_FIELDS, []), "text/csv");
  });
  $("#columns-text").addEventListener("focus", (e) => e.target.select());
}

function requiredTag(name) {
  return REQUIRED_FIELDS.includes(name)
    ? '<span class="tag req">required</span>'
    : '<span class="tag">optional</span>';
}

// ------------------------------------------------------------------ upload

async function handleFile(file) {
  resetUpload();
  if (!file) return;
  if (!/\.csv$/i.test(file.name) && file.type !== "text/csv") {
    showError(`'${file.name}' is not a .csv file.`);
    return;
  }
  startFlow(file.name, await file.text(), file.size);
}

function startFlow(filename, text, size) {
  resetUpload();
  const info = $("#file-info");
  info.innerHTML = `<strong>${escapeHtml(filename)}</strong> · ${(size / 1024).toFixed(0)} KB`;
  info.hidden = false;

  try {
    const { fieldnames, rows } = readPlateMap(text);
    state.pending = { filename, fieldnames, rows };
    info.innerHTML += ` · ${rows.length.toLocaleString()} rows · ${fieldnames.length} columns`;
  } catch (e) {
    showError(`Could not read the file: ${e.message}`);
    return;
  }

  if (looksAlreadyProcessed(filename)) {
    const stem = fileStem(filename);
    $("#suffix-found").textContent = OUTPUT_SUFFIXES.find((s) => stem.endsWith(s));
    $("#suffix-warning").hidden = false;
    return;
  }
  checkColumns();
}

/**
 * Recognised columns to offer in the mapping panel: missing required ones,
 * missing well-position ones (so the user confirms nothing else needs moving),
 * and missing sort columns that have a likely match.
 */
function mappingTargets(fieldnames, suggestion) {
  const missingRequired = missingColumns(fieldnames);
  const missingOpt = missingOptional(fieldnames);
  return [
    ...missingRequired,
    ...missingOpt.filter((f) => DERIVED_WELL_FIELDS.includes(f) || suggestion[f]),
  ];
}

function checkColumns() {
  $("#suffix-warning").hidden = true;
  const { fieldnames } = state.pending;
  const suggestion = suggestMapping(fieldnames);
  const targets = mappingTargets(fieldnames, suggestion);
  if (targets.length === 0) {
    run({});
  } else {
    showMapping(targets, suggestion);
  }
}

// ----------------------------------------------------------------- mapping

function showMapping(targets, suggestion) {
  const { fieldnames } = state.pending;
  const missingRequired = missingColumns(fieldnames);
  const known = new Set(KNOWN_FIELDS);
  const candidates = fieldnames.filter((h) => !known.has(h));
  state.mappingTargets = targets;
  state.mapping = Object.fromEntries(Object.entries(suggestion).filter(([t]) => targets.includes(t)));
  $("#well-confirm").checked = false;

  $("#mapping-body").innerHTML = targets
    .map((target) => {
      const required = REQUIRED_FIELDS.includes(target);
      const options = [`<option value="">${required ? "— select a column —" : "— none in my file —"}</option>`]
        .concat(candidates.map((h) => `<option value="${escapeHtml(h)}">${escapeHtml(h)}</option>`))
        .join("");
      return `<tr><td><code>${escapeHtml(target)}</code></td><td>${requiredTag(target)}</td>` +
        `<td class="muted">${escapeHtml(COLUMN_DESCRIPTIONS[target] || "")}</td>` +
        `<td><select data-target="${escapeHtml(target)}" data-required="${required}" ` +
        `aria-label="Column for ${escapeHtml(target)}">${options}</select></td></tr>`;
    })
    .join("");

  for (const select of document.querySelectorAll("#mapping-body select")) {
    const target = select.dataset.target;
    if (state.mapping[target]) {
      select.value = state.mapping[target];
      select.classList.add("guess");
    }
    select.addEventListener("change", () => {
      select.classList.remove("guess");
      if (select.value) state.mapping[target] = select.value;
      else delete state.mapping[target];
      refreshMapping();
    });
  }

  if (candidates.length < missingRequired.length) {
    showError(
      `${missingRequired.length} required column(s) are missing but your file has only ${candidates.length} other ` +
        "column(s) to match them to, so the mapping cannot be completed. Check that this is a plate map " +
        "with plate_id and well_id columns (see Input Columns).",
    );
  }
  $("#mapping-panel").hidden = false;
  refreshMapping();
}

/** Well-position columns that will be absent from the output. */
function unassignedWellFields() {
  const { fieldnames } = state.pending;
  return missingOptional(fieldnames).filter((f) => DERIVED_WELL_FIELDS.includes(f) && !state.mapping[f]);
}

function refreshMapping() {
  const { fieldnames } = state.pending;
  const counts = new Map();
  for (const v of Object.values(state.mapping)) counts.set(v, (counts.get(v) || 0) + 1);

  for (const select of document.querySelectorAll("#mapping-body select")) {
    const required = select.dataset.required === "true";
    select.classList.toggle("unset", required && !select.value);
    select.classList.toggle("conflict", Boolean(select.value) && counts.get(select.value) > 1);
  }

  const problems = validateMapping(fieldnames, state.mapping);
  const unassigned = problems.filter((p) => p.endsWith("is not assigned")).length;
  const other = problems.filter((p) => !p.endsWith("is not assigned"));
  const errors = $("#mapping-errors");
  errors.hidden = other.length === 0;
  errors.textContent = other.join("\n");

  const wellMissing = unassignedWellFields();
  $("#well-warning").hidden = wellMissing.length === 0;
  $("#well-missing").innerHTML = wellMissing.map((f) => `<code>${escapeHtml(f)}</code>`).join(", ");
  const needsConfirm = wellMissing.length > 0 && !$("#well-confirm").checked;

  $("#mapping-apply").disabled = problems.length > 0 || needsConfirm;
  $("#mapping-apply").textContent = unassigned
    ? `Assign ${unassigned} more column${unassigned > 1 ? "s" : ""} to continue`
    : needsConfirm
      ? "Confirm the well columns to continue"
      : "Apply mapping & process";

  const used = new Set(Object.values(state.mapping));
  const known = new Set(KNOWN_FIELDS);
  const extras = fieldnames.filter((h) => !known.has(h) && !used.has(h));
  $("#mapping-extras").textContent = extras.length ? extras.join(", ") : "None.";
}

// --------------------------------------------------------------------- run

function run(mapping) {
  showError("");
  const { filename } = state.pending;
  const format = selectedFormat();
  state.lastMapping = mapping;
  let result;
  try {
    const mapped = applyMapping(state.pending.fieldnames, state.pending.rows, mapping);
    result = processPlateMap(mapped.fieldnames, mapped.rows, { format });
  } catch (e) {
    let message = e instanceof PlateError ? e.message : `Unexpected error: ${e.message}`;
    if (/out of range for a/.test(message)) {
      message += `\n\nIs this really a ${format.label} plate? Check the plate format above — changing it re-processes the file.`;
    }
    showError(message);
    $("#tab-results").disabled = true;
    $("#tab-qc").disabled = true;
    state.result = null;
    return;
  }

  state.result = result;
  state.meta = {
    filename,
    stem: fileStem(filename),
    mapping,
    processedAt: new Date().toLocaleString(),
  };
  $("#mapping-panel").hidden = true;
  renderResults();
  renderQc();
  $("#tab-results").disabled = false;
  $("#tab-qc").disabled = false;
  selectTab("results");
  toast(result.check.problems.length ? "Processed — self-check FAILED" : "Processed — all self-checks passed");
}

// ----------------------------------------------------------------- results

function renderResults() {
  const { result, meta } = state;
  const ok = result.check.problems.length === 0;
  $("#results-status").innerHTML = ok
    ? `<div class="status ok">✔ ${escapeHtml(meta.filename)} re-oriented. All self-checks passed.</div>`
    : `<div class="status bad">✘ Self-check failed — downloads are disabled. See the QC tab for details.</div>`;

  const groups = groupByPlate(result.sourceRows);
  const m = (label, value) =>
    `<div class="metric"><div class="metric-label">${label}</div><div class="metric-value">${value}</div></div>`;
  $("#results-summary").innerHTML =
    m("Plate format", result.format.label) +
    m("Input rows", result.sourceRows.length.toLocaleString()) +
    m("Plates", groups.size) +
    m("B rows", result.rowsB.length.toLocaleString()) +
    m("AB rows", result.rowsAB.length.toLocaleString()) +
    m("Columns mapped", Object.keys(meta.mapping).length);

  for (const btn of document.querySelectorAll("[data-download]")) {
    const kind = btn.dataset.download;
    btn.textContent = `⬇ ${meta.stem}_${kind}.csv`;
    btn.disabled = !ok;
  }

  $("#results-spot").innerHTML =
    `<table class="data"><tr><th>Source</th><th>Destination</th><th>Expected</th><th></th></tr>${result.check.spot
      .map((s) => `<tr class="${s.passed ? "pass" : "fail"}"><td>${s.src}</td><td>${s.actual}</td>` +
        `<td>${s.expected}</td><td>${s.passed ? "✔" : "✘"}${s.src === s.expected ? " unchanged" : ""}</td></tr>`)
      .join("")}</table>`;
}

document.querySelectorAll("[data-download]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const { result, meta } = state;
    if (!result || result.check.problems.length) return;
    const kind = btn.dataset.download;
    download(`${meta.stem}_${kind}.csv`, result.csv[kind](), "text/csv;charset=utf-8");
  });
});

// ---------------------------------------------------------------------- QC

function currentPlates() {
  const value = $("#plate-select").value;
  const { format } = state.result;
  if (value === TRACER) {
    const source = tracerPlate(format);
    return { label: "Tracer plate (synthetic - payload is each well's own ID)", source, dest: stamp(source, format) };
  }
  const rows = state.result.sourceRows.filter((r) => r.plate_id === value);
  const source = plateFromRows(rows, format);
  return { label: `plate ${value} → ${value}_B`, source, dest: stamp(source, format) };
}

function renderQc() {
  const { result, meta } = state;
  $("#qc-metrics").innerHTML = metricsHtml(result, meta);
  $("#qc-boundary-note").textContent = `Heavy rules mark the boundary ${boundaryNote(result.format)}`;

  const select = $("#plate-select");
  select.innerHTML =
    result.plates.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join("") +
    `<option value="${TRACER}">Tracer plate (synthetic)</option>`;
  renderQcViews();
}

function renderQcViews() {
  try {
    const { source, dest } = currentPlates();
    $("#qc-views").innerHTML = viewsHtml(source, dest, state.result.format);
  } catch (e) {
    $("#qc-views").innerHTML = `<div class="alert error">Could not render this plate: ${escapeHtml(e.message)}</div>`;
  }
}

$("#plate-select").addEventListener("change", renderQcViews);

$("#download-qc").addEventListener("click", () => {
  const { result, meta } = state;
  if (!result) return;
  const { label, source, dest } = currentPlates();
  download(`${meta.stem}_QC_report.html`, buildReportHtml(result, meta, label, source, dest), "text/html;charset=utf-8");
});
$("#print-qc").addEventListener("click", () => window.print());

// ------------------------------------------------------------ wire inputs

const dropzone = $("#dropzone");
$("#file-input").addEventListener("change", (e) => handleFile(e.target.files[0]));
dropzone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    $("#file-input").click();
  }
});
["dragenter", "dragover"].forEach((type) =>
  dropzone.addEventListener(type, (e) => {
    e.preventDefault();
    dropzone.classList.add("dragover");
  }),
);
["dragleave", "drop"].forEach((type) =>
  dropzone.addEventListener(type, (e) => {
    e.preventDefault();
    dropzone.classList.remove("dragover");
  }),
);
dropzone.addEventListener("drop", (e) => {
  const files = e.dataTransfer?.files;
  if (files?.length > 1) toast("Only the first file is used.");
  handleFile(files?.[0]);
});
// Stop the browser opening a file dropped outside the zone.
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());

$("#suffix-continue").addEventListener("click", checkColumns);
$("#suffix-cancel").addEventListener("click", () => {
  resetUpload();
  $("#file-input").click();
});
$("#mapping-apply").addEventListener("click", () => run({ ...state.mapping }));
$("#well-confirm").addEventListener("change", refreshMapping);
document.querySelectorAll('input[name="plate-format"]').forEach((radio) => {
  radio.addEventListener("change", () => {
    // Re-process the current file under the new format if it has already been run.
    if (state.pending && state.lastMapping) run(state.lastMapping);
  });
});
$("#mapping-cancel").addEventListener("click", () => {
  resetUpload();
  $("#file-input").click();
});

$("#load-sample").addEventListener("click", async () => {
  try {
    const name = selectedFormat().size === 96 ? "sample_plate_map_96.csv" : "sample_plate_map.csv";
    const response = await fetch(`sample/${name}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    startFlow(name, text, text.length);
  } catch (e) {
    showError(`Could not load the sample file: ${e.message}`);
  }
});

renderColumnsTab();
