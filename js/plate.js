// Plate geometry and the HTS quadrant stamp, for 384- and 96-well plates.
//
// 384-well (16 x 24):
//   Source block              ->  Destination block          Shift
//   Q1: rows A-H, cols 1-12   ->  rows I-P, cols 11-22       row +8, col +10
//   Q2: rows A-H, cols 13-22  ->  rows I-P, cols 1-10        row +8, col -12
//   Q3: rows I-P, cols 1-12   ->  rows A-H, cols 11-22       row -8, col +10
//   Q4: rows I-P, cols 13-22  ->  rows A-H, cols 1-10        row -8, col -12
// All four collapse to one modular shift on the 16x22 stamped region.
// Columns 23 and 24 are never touched.
//
// 96-well (8 x 12) is the same stamp at half resolution: 96-well A1 covers
// 384-well A1, A2, B1 and B2. So rows shift +4 mod 8, columns +5 mod 11, and
// column 12 (= 384 columns 23-24) is never touched.

export const ROW_LETTERS = "ABCDEFGHIJKLMNOP";

export class PlateError extends Error {
  constructor(message) {
    super(message);
    this.name = "PlateError";
  }
}

const mod = (n, m) => ((n % m) + m) % m;

function makeFormat({ nRows, nCols, stampedCols, rowShift, colShift, spotChecks }) {
  const half = nRows / 2;
  const split = nCols / 2;
  return Object.freeze({
    size: nRows * nCols,
    label: `${nRows * nCols}-well`,
    nRows,
    nCols,
    stampedCols,
    rowShift,
    colShift,
    rowLetters: ROW_LETTERS.slice(0, nRows),
    // name -> [rowLo, rowHi, colLo, colHi], 1-based inclusive
    sourceQuadrants: Object.freeze({
      Q1: [1, half, 1, split],
      Q2: [1, half, split + 1, stampedCols],
      Q3: [half + 1, nRows, 1, split],
      Q4: [half + 1, nRows, split + 1, stampedCols],
    }),
    destinationQuadrants: Object.freeze({
      Q1: [half + 1, nRows, colShift + 1, stampedCols],
      Q2: [half + 1, nRows, 1, colShift],
      Q3: [1, half, colShift + 1, stampedCols],
      Q4: [1, half, 1, colShift],
    }),
    spotChecks,
  });
}

export const PLATE_384 = makeFormat({
  nRows: 16,
  nCols: 24,
  stampedCols: 22,
  rowShift: 8,
  colShift: 10,
  spotChecks: [
    ["A1", "I11"], ["A2", "I12"], ["A12", "I22"], ["A13", "I1"], ["A22", "I10"],
    ["I1", "A11"], ["P22", "H10"], ["A23", "A23"], ["P24", "P24"],
  ],
});

export const PLATE_96 = makeFormat({
  nRows: 8,
  nCols: 12,
  stampedCols: 11,
  rowShift: 4,
  colShift: 5,
  spotChecks: [
    ["A1", "E6"], ["A2", "E7"], ["A6", "E11"], ["A7", "E1"], ["A11", "E5"],
    ["E1", "A6"], ["H11", "D5"], ["A12", "A12"], ["H12", "H12"],
  ],
});

export const FORMATS = { 384: PLATE_384, 96: PLATE_96 };

/** Accepts a format object, 96 / 384, or "96" / "384". */
export function getFormat(format = PLATE_384) {
  if (typeof format === "object" && format !== null) return format;
  const f = FORMATS[String(format)];
  if (!f) throw new PlateError(`unsupported plate format '${format}' (use 96 or 384)`);
  return f;
}

// 384-well constants, kept for callers that only deal with 384-well plates.
export const N_ROWS = PLATE_384.nRows;
export const N_COLS = PLATE_384.nCols;
export const STAMPED_COLS = PLATE_384.stampedCols;
export const ROW_SHIFT = PLATE_384.rowShift;
export const COL_SHIFT = PLATE_384.colShift;
export const SOURCE_QUADRANTS = PLATE_384.sourceQuadrants;
export const DESTINATION_QUADRANTS = PLATE_384.destinationQuadrants;
export const SPOT_CHECKS = PLATE_384.spotChecks;

function checkRc(row, col, f) {
  if (!Number.isInteger(row) || row < 1 || row > f.nRows) {
    throw new PlateError(`row ${row} out of range for a ${f.label} plate`);
  }
  if (!Number.isInteger(col) || col < 1 || col > f.nCols) {
    throw new PlateError(`column ${col} out of range for a ${f.label} plate`);
  }
}

/** "A1" / "P24" -> [row, col], 1-based. */
export function wellToRc(wellId, format) {
  const f = getFormat(format);
  const text = String(wellId ?? "").trim();
  if (!text) throw new PlateError("empty well identifier");
  const letter = text[0].toUpperCase();
  const row = ROW_LETTERS.indexOf(letter) + 1;
  if (row === 0) throw new PlateError(`bad row letter in well identifier '${wellId}'`);
  if (row > f.nRows) {
    throw new PlateError(`row '${letter}' in well identifier '${wellId}' is out of range for a ${f.label} plate (A-${f.rowLetters.at(-1)})`);
  }
  const digits = text.slice(1);
  if (!/^[0-9]+$/.test(digits)) {
    throw new PlateError(`bad column number in well identifier '${wellId}'`);
  }
  const col = parseInt(digits, 10);
  if (col < 1 || col > f.nCols) {
    throw new PlateError(`column in well identifier '${wellId}' is out of range for a ${f.label} plate (1-${f.nCols})`);
  }
  return [row, col];
}

export function rcToWell(row, col, format) {
  checkRc(row, col, getFormat(format));
  return `${ROW_LETTERS[row - 1]}${col}`;
}

export function rcToWellPadded(row, col, format) {
  checkRc(row, col, getFormat(format));
  return `${ROW_LETTERS[row - 1]}${String(col).padStart(2, "0")}`;
}

/** Row-major well index, 1 ... plate size. */
export function rcToWellNum(row, col, format) {
  const f = getFormat(format);
  checkRc(row, col, f);
  return (row - 1) * f.nCols + col;
}

export function reorient(row, col, format) {
  const f = getFormat(format);
  checkRc(row, col, f);
  if (col > f.stampedCols) return [row, col];
  return [mod(row - 1 + f.rowShift, f.nRows) + 1, mod(col - 1 + f.colShift, f.stampedCols) + 1];
}

export function reorientInverse(row, col, format) {
  const f = getFormat(format);
  checkRc(row, col, f);
  if (col > f.stampedCols) return [row, col];
  return [mod(row - 1 - f.rowShift, f.nRows) + 1, mod(col - 1 - f.colShift, f.stampedCols) + 1];
}

/** Source quadrant name for a well, or null for the untouched columns. */
export function sourceQuadrant(row, col, format) {
  const f = getFormat(format);
  for (const [name, [rLo, rHi, cLo, cHi]] of Object.entries(f.sourceQuadrants)) {
    if (row >= rLo && row <= rHi && col >= cLo && col <= cHi) return name;
  }
  return null;
}

export function allWells(format) {
  const f = getFormat(format);
  const wells = [];
  for (let r = 1; r <= f.nRows; r++) for (let c = 1; c <= f.nCols; c++) wells.push([r, c]);
  return wells;
}

/** Human-readable column range of the untouched columns, e.g. "23-24" or "12". */
export function untouchedColsLabel(format) {
  const f = getFormat(format);
  const lo = f.stampedCols + 1;
  return lo === f.nCols ? String(lo) : `${lo}-${f.nCols}`;
}
