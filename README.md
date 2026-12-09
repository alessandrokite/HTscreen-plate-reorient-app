# Plate Re-Orient

A static web app that applies the **HTS quadrant stamp** to a 384- or 96-well plate map
(well set **A** → well set **B**), runs QC, and exports the re-oriented plate maps.
It runs entirely in the browser, so your data never leaves your machine.

Ported from `reorient_plate.py` / `qc_view.py`. The JavaScript output is
byte-identical to the Python reference, and the test suite checks this.

## Using the app

1. **Upload**: pick the **plate format** (384-well or 96-well), then drag and drop or browse for a plate map
   `.csv`, or click *Load a sample plate map* (loads a sample for the selected format). Changing the format
   re-processes the current file.
   - If the file name already ends in `_A`, `_B` or `_AB`, you are warned and can choose *Process anyway*.
   - If `plate_id` or `well_id` is missing, a **column-matching** panel appears. Pick which of your columns
     supplies each one; best guesses are pre-selected. Outputs always use the recognised names.
   - If any of the optional well-position columns (`row`, `column`, `well_id_0`, `well_num`) is missing, the
     same panel lets you map them, and asks you to **confirm that no other column identifies the well**.
     Anything not mapped is copied unchanged, so it would be wrong in well set B.
2. **Input Columns**: only `plate_id` and `well_id` are required. The tab lists them plus 8 optional recognised
   columns, with descriptions:
   | Column(s) | Required | When present |
   |---|---|---|
   | `plate_id` | yes | Groups wells into plates; suffixed `_A` / `_B` |
   | `well_id` | yes | Re-oriented in B |
   | `row`, `column`, `well_id_0`, `well_num` | no | Rewritten in B to match the new well |
   | `days_coculture`, `wellset_plate_name`, `target`, `replicate_number` | no | Used for sorting; `wellset_plate_name` is also suffixed |

   Every other column passes through unchanged with its well. *Copy list* gives one header per line (pastes
   down a column in Excel). *Copy as header row* gives them comma-separated, and *Download template .csv* saves
   an empty file with just the header.
3. **Results**: summary, spot checks and downloads:
   | File | Contents |
   |---|---|
   | `<stem>_B.csv` | Re-oriented wells, identifiers suffixed `_B` |
   | `<stem>_AB.csv` | A and B stacked under one header |
   | `<stem>_A.csv` | Original wells, identifiers suffixed `_A` |

   Every output adds a final column, `wellset_orientation`, set to `A` or `B`.
4. **QC**: self-check metrics and source-vs-destination views for any plate, plus a synthetic tracer plate.
   The four position views always appear; the `effector` and `ET_Ratio` views appear when those columns exist.
   The payload check confirms every pass-through column is conserved per plate.
   *Download QC report (.html)* saves a standalone report; *Print / Save as PDF* is also available.

## The transform

384-well (16 × 24):
```
destination row = ((row − 1 + 8)  mod 16) + 1
destination col = ((col − 1 + 10) mod 22) + 1     columns 23–24 unchanged
A1 → I11,  A13 → I1,  A23 → A23
```
96-well (8 × 12) is the same stamp at half resolution: 96-well A1 is 384-well A1, A2, B1 and B2.
```
destination row = ((row − 1 + 4) mod 8)  + 1
destination col = ((col − 1 + 5) mod 11) + 1      column 12 unchanged
A1 → E6,  A7 → E1,  A12 → A12
```
The stamp rewrites `well_id` (and `row`, `column`, `well_id_0`, `well_num` when present) in the B output.
`plate_id` and `wellset_plate_name` (when present) get `_A` / `_B` suffixes. Everything else passes through
untouched. Rows are sorted by day → wellset_plate_name → target → replicate_number → plate_id → well; sort
columns that are absent are skipped.

## Development

No build step and no dependencies.

```bash
npm run serve        # http://localhost:8000 (ES modules need http://, not file://)
npm test             # node --test (Node 20+)
npm run sample       # regenerate sample/sample_plate_map.csv (384) and sample_plate_map_96.csv (synthetic data)
```

`tests/fixtures/expected/` holds the Python reference outputs for the sample file. If the Python project sits
at `../screen20_PL_reOrient` (or `PLATE_REAL_DATA_DIR` is set), the suite also checks parity on the real
screen data. That data is never committed.

## Deploying to GitHub Pages

1. Create a GitHub repo and push this folder to `main`.
2. In the repo, go to **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. `.github/workflows/pages.yml` runs the tests, then publishes `index.html`, `styles.css`, `js/` and `sample/`.
