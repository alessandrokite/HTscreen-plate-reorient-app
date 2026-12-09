// Input columns: what is required, what is recognised, header matching and mapping.
//
// Only plate_id and well_id are needed for the transform. The recognised
// optional columns are rewritten / suffixed / used for sorting when present.
// Every other column passes through unchanged and travels with its well.

export const COLUMN_GROUPS = [
  {
    name: "Required",
    required: true,
    note: "The transform needs these. plate_id is suffixed _A / _B; well_id is re-oriented in B.",
    columns: [
      ["plate_id", "Plate identifier, e.g. ws1_raji_d1_r1. Groups wells into plates."],
      ["well_id", "Well identifier, e.g. A1 ... P24 (384-well) or A1 ... H12 (96-well)."],
    ],
  },
  {
    name: "Optional · well position",
    required: false,
    note: "Derived from well_id. If present, rewritten in the B output to match the new well.",
    columns: [
      ["row", "Row letter, A ... P (384) or A ... H (96)."],
      ["column", "Column number, 1 ... 24 (384) or 1 ... 12 (96)."],
      ["well_id_0", "Zero-padded well identifier, e.g. A01."],
      ["well_num", "Row-major well index, 1 ... 384 or 1 ... 96."],
    ],
  },
  {
    name: "Optional · sorting",
    required: false,
    note: "If present, used to sort the outputs. wellset_plate_name is also suffixed _A / _B.",
    columns: [
      ["days_coculture", "Days of co-culture (whole number)."],
      ["wellset_plate_name", "Well-set name, e.g. WS1."],
      ["target", "Target cell line."],
      ["replicate_number", "Replicate number (whole number)."],
    ],
  },
];

const names = (group) => group.columns.map(([n]) => n);

export const REQUIRED_FIELDS = names(COLUMN_GROUPS[0]);
export const DERIVED_WELL_FIELDS = names(COLUMN_GROUPS[1]);
export const SORT_FIELDS = names(COLUMN_GROUPS[2]);
export const INTEGER_FIELDS = ["days_coculture", "replicate_number"];
export const OPTIONAL_FIELDS = [...DERIVED_WELL_FIELDS, ...SORT_FIELDS];
export const KNOWN_FIELDS = [...REQUIRED_FIELDS, ...OPTIONAL_FIELDS];
export const SUFFIX_FIELDS = ["plate_id", "wellset_plate_name"];
/** Columns the transform rewrites; everything else is payload. */
export const MOVED_FIELDS = ["well_id", ...DERIVED_WELL_FIELDS, ...SUFFIX_FIELDS];

export const ORIENTATION_FIELD = "wellset_orientation";

export const COLUMN_DESCRIPTIONS = Object.fromEntries(
  COLUMN_GROUPS.flatMap((g) => g.columns),
);

/** Lower-case, drop everything but letters/digits, and a trailing plural "s". */
export function normalizeHeader(header) {
  const flat = String(header).toLowerCase().replace(/[^a-z0-9]/g, "");
  return flat.length > 1 && flat.endsWith("s") ? flat.slice(0, -1) : flat;
}

function editDistance(a, b) {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** Columns from `fields` absent from the header (exact, case-sensitive match). */
export function missingColumns(fieldnames, fields = REQUIRED_FIELDS) {
  const have = new Set(fieldnames);
  return fields.filter((name) => !have.has(name));
}

/** Recognised optional columns absent from the header. */
export function missingOptional(fieldnames) {
  return missingColumns(fieldnames, OPTIONAL_FIELDS);
}

/**
 * Best-guess mapping {recognised -> input header} for each missing required
 * or optional column. Candidates are input headers that are not already an
 * exact recognised name. Normalised-equal matches win; otherwise a close edit
 * distance is accepted. Each input header is suggested at most once, and
 * required columns get first pick.
 */
export function suggestMapping(fieldnames) {
  const missing = missingColumns(fieldnames, KNOWN_FIELDS);
  const known = new Set(KNOWN_FIELDS);
  const free = fieldnames.filter((h) => !known.has(h));
  const used = new Set();
  const mapping = {};

  for (const target of missing) {
    const t = normalizeHeader(target);
    // "Plate" / "Well" are common names for plate_id / well_id.
    const bare = t.endsWith("id") && t.length > 4 ? t.slice(0, -2) : null;
    const exact = free.find((h) => !used.has(h) && normalizeHeader(h) === t) ??
      (bare ? free.find((h) => !used.has(h) && normalizeHeader(h) === bare) : undefined);
    if (exact !== undefined) {
      mapping[target] = exact;
      used.add(exact);
    }
  }
  for (const target of missing) {
    if (mapping[target]) continue;
    const t = normalizeHeader(target);
    let best = null;
    let bestScore = Infinity;
    for (const h of free) {
      if (used.has(h)) continue;
      const score = editDistance(normalizeHeader(h), t);
      if (score < bestScore) {
        best = h;
        bestScore = score;
      }
    }
    if (best !== null && bestScore <= Math.max(1, Math.floor(t.length / 4))) {
      mapping[target] = best;
      used.add(best);
    }
  }
  return mapping;
}

/**
 * Validate a user mapping. Returns a list of problems (empty when usable).
 * Every missing required column must be assigned; optional ones may be left
 * out. Each assignment must be a distinct existing, unrecognised header.
 */
export function validateMapping(fieldnames, mapping) {
  const problems = [];
  const seen = new Map();
  const missing = new Set(missingColumns(fieldnames, KNOWN_FIELDS));
  for (const target of missingColumns(fieldnames)) {
    if (!mapping[target]) problems.push(`'${target}' is not assigned`);
  }
  for (const [target, source] of Object.entries(mapping)) {
    if (!source) continue;
    if (!KNOWN_FIELDS.includes(target)) {
      problems.push(`'${target}' is not a recognised column`);
      continue;
    }
    if (!missing.has(target)) {
      problems.push(`'${target}' is already in the input file`);
      continue;
    }
    if (!fieldnames.includes(source)) {
      problems.push(`'${source}' is not a column in the input file`);
      continue;
    }
    if (KNOWN_FIELDS.includes(source)) {
      problems.push(`'${source}' is already a recognised column and cannot also be '${target}'`);
      continue;
    }
    if (seen.has(source)) {
      problems.push(`'${source}' is assigned to both '${seen.get(source)}' and '${target}'`);
      continue;
    }
    seen.set(source, target);
  }
  return problems;
}

/**
 * Rename mapped headers to their canonical names in place (column order kept).
 * Returns new fieldnames and new row objects.
 */
export function applyMapping(fieldnames, rows, mapping) {
  const problems = validateMapping(fieldnames, mapping);
  if (problems.length) throw new Error(`invalid column mapping: ${problems.join("; ")}`);

  const rename = new Map(
    Object.entries(mapping).filter(([, source]) => source).map(([target, source]) => [source, target]),
  );
  if (rename.size === 0) return { fieldnames: [...fieldnames], rows };

  const newFields = fieldnames.map((h) => rename.get(h) ?? h);
  const newRows = rows.map((row) => {
    const out = {};
    fieldnames.forEach((h, i) => {
      out[newFields[i]] = row[h];
    });
    return out;
  });
  return { fieldnames: newFields, rows: newRows };
}
