# Copilot instructions

Static, dependency-free browser app (vanilla ES modules, no build step) that applies the HTS quadrant stamp to 384/96-well plate maps (well set A → B), runs QC, and exports `_A`, `_B`, `_AB` CSVs. Everything runs client-side.

## Commands

```bash
npm test                                    # node --test tests/*.test.mjs (Node >=20)
node --test tests/transform.test.mjs        # single test file
node --test --test-name-pattern="regex" tests/plate.test.mjs   # single test by name
npm run serve                               # http://localhost:8000 (must be http://, not file://, for ES modules)
npm run sample                              # regenerate sample/*.csv (synthetic data)
```

No linter. CI (`.github/workflows/pages.yml`) runs tests, then publishes `index.html`, `styles.css`, `js/`, `sample/` to GitHub Pages — a new runtime file/dir must be added to that publish step.

## Architecture

Pure logic modules in `js/` (no DOM, unit-tested under Node) feed a single DOM-driven `js/app.js`:

- `plate.js` — plate geometry. `PLATE_384` / `PLATE_96` format objects (via `makeFormat`) hold dimensions, shifts, untouched columns, quadrants, spot checks. Every function takes a `format` argument; the `N_ROWS`/`ROW_SHIFT`/etc. constants are 384-only back-compat aliases. `PlateError` is the user-facing error type.
- `schema.js` — column definitions (`COLUMN_GROUPS` is the single source of truth: required / well-position / sorting), header normalisation and mapping, and derived lists (`MOVED_FIELDS`, `SUFFIX_FIELDS`, `ORIENTATION_FIELD`, …).
- `csv.js` — hand-rolled CSV parse/serialise (output must stay byte-identical to the Python reference).
- `transform.js` — builds A/B/AB maps from parsed rows and self-checks them; also filename helpers (`fileStem`, `looksAlreadyProcessed`).
- `qc.js` — QC metrics, tracer plate, grid/SVG-ish HTML views, and the standalone HTML report.
- `app.js` — UI wiring: upload, column-mapping panel, tabs, downloads.

Only `plate_id` and `well_id` are required. Columns in `MOVED_FIELDS` are rewritten/suffixed in B; every other column passes through unchanged with its well. Output rows are sorted by day → wellset_plate_name → target → replicate_number → plate_id → well, skipping absent columns, and each output gets a final `wellset_orientation` column.

## Conventions

- Ported from the Python `reorient_plate.py` / `qc_view.py`; output must remain **byte-identical** to the reference. `tests/fixtures/expected/` holds reference outputs for the sample file; if `../screen20_PL_reOrient` exists (or `PLATE_REAL_DATA_DIR` is set) tests also check parity on real screen data, which must never be committed.
- Stamp math: 384-well `row=((r-1+8)%16)+1`, `col=((c-1+10)%22)+1` (cols 23–24 untouched); 96-well is the half-resolution equivalent (`+4`/`%8`, `+5`/`%11`, col 12 untouched). Keep both formats working when changing geometry, QC, or schema descriptions (which mention both).
- Adding or changing recognised columns means updating `COLUMN_GROUPS` in `schema.js` and the column table in `README.md`.
- Keep `js/` modules DOM-free except `app.js` so they stay testable with `node --test`.
