// Generates the synthetic sample plate maps. Deterministic; no real data.
//   sample/sample_plate_map.csv     4 x 384-well plates in the full reference schema
//   sample/sample_plate_map_96.csv  2 x 96-well plates with only a few columns
//   node scripts/make-sample.mjs
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { PLATE_96, ROW_LETTERS, allWells, rcToWellNum, rcToWellPadded, rcToWell } from "../js/plate.js";
import { toCsv } from "../js/csv.js";

const HEADER = [
  "plate_id", "well_id", "row", "column", "isEmpty", "well_num", "well_id_0", "wellset_id", "replicate_id",
  "replicate_number", "wellset_plate_name", "EFC_e6cellsmL", "ET_Ratio", "CLB_e6cellsmL",
  "control_highlum_lowkill", "control_lowlum_highkill", "final_volume", "days_coculture", "effector",
  "effector_rep", "CLB", "target",
];

const plates = [
  { ws: "WS1", day: 1, target: "Raji", clb: "CLB2001", rep: 1 },
  { ws: "WS1", day: 1, target: "Raji", clb: "CLB2001", rep: 2 },
  { ws: "WS2", day: 4, target: "Raji", clb: "CLB2001", rep: 1 },
  { ws: "WS1", day: 1, target: "K562", clb: "CLB2002", rep: 1 },
];

const rows = [];
for (const p of plates) {
  const plateId = `${p.ws.toLowerCase()}_${p.target.toLowerCase()}_d${p.day}_r${p.rep}`;
  for (const [r, c] of allWells()) {
    const control = c > 22;
    // Each effector fills a 2x2 block.
    const block = Math.floor((r - 1) / 2) * 11 + Math.floor((c - 1) / 2);
    rows.push({
      plate_id: plateId,
      well_id: rcToWell(r, c),
      row: ROW_LETTERS[r - 1],
      column: String(c),
      isEmpty: "FALSE",
      well_num: String(rcToWellNum(r, c)),
      well_id_0: rcToWellPadded(r, c),
      wellset_id: `plateid_sample${p.ws}`,
      replicate_id: `replicateid_sample_${p.target}`,
      replicate_number: String(p.rep),
      wellset_plate_name: p.ws,
      EFC_e6cellsmL: control ? "" : "0.55",
      ET_Ratio: control ? "" : r % 2 ? "1" : "0.1",
      CLB_e6cellsmL: "0.5",
      control_highlum_lowkill: control && r <= 8 ? "TRUE" : "FALSE",
      control_lowlum_highkill: control && r > 8 ? "TRUE" : "FALSE",
      final_volume: "0.04",
      days_coculture: String(p.day),
      effector: control ? "" : `EFC${20000 + block}`,
      effector_rep: control ? "" : `pKR${String(block).padStart(4, "0")}_${(c % 2) + 1}`,
      CLB: p.clb,
      target: p.target,
    });
  }
}

const out = fileURLToPath(new URL("../sample/sample_plate_map.csv", import.meta.url));
fs.writeFileSync(out, toCsv(HEADER, rows));
console.log(`wrote ${out}: ${rows.length} rows`);

// 96-well: only plate_id and well_id are required; the rest is payload.
const rows96 = [];
for (const rep of [1, 2]) {
  for (const [r, c] of allWells(PLATE_96)) {
    const control = c === PLATE_96.nCols;
    rows96.push({
      plate_id: `raji96_r${rep}`,
      well_id: rcToWell(r, c, PLATE_96),
      row: ROW_LETTERS[r - 1],
      column: String(c),
      well_id_0: rcToWellPadded(r, c, PLATE_96),
      well_num: String(rcToWellNum(r, c, PLATE_96)),
      effector: control ? "" : `EFC${30000 + (r - 1) * 11 + c}`,
      ET_Ratio: control ? "" : r % 2 ? "1" : "0.1",
      control: control ? (r <= 4 ? "highlum_lowkill" : "lowlum_highkill") : "",
    });
  }
}
const out96 = fileURLToPath(new URL("../sample/sample_plate_map_96.csv", import.meta.url));
fs.writeFileSync(out96, toCsv(Object.keys(rows96[0]), rows96));
console.log(`wrote ${out96}: ${rows96.length} rows`);
