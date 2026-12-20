# pb-extract-tools

`pbx extract <client> <out>` exports a Point Blank client folder to open formats for `point-blank-webport`. Commands, steps, mods and troubleshooting: `docs/EXTRACTING.md`. Axis convention: `AXES.md`.

## Layout

- `pbx.mjs`: the CLI. `STAGES` is the pipeline: stages run in order, the steps of a stage side by side.
- `export-*.mjs`, `match-data.mjs`, `ui-export/`, `camera/`, `bloodtex/`, `wav-to-ogg.mjs`: the steps.
- `server-data/`: the server data the steps read (default `--server`): the match XMLs and the `001_init.sql` blocks the steps parse.
- `lib/paths.mjs`: every client, output and server path. `lib/pef.mjs`: the client's PEF tables. `lib/server.mjs`: server data. `lib/png.mjs`: the PNG encoder / decoder.
- `i3pack/`, `i3r2/`, `iia2/`, `i3gui/`, `pef/`: readers for the i3Engine formats. `re/`: reverse-engineering scripts.

## Rules

- **One client per run.** A step reads only `PB_CLIENT`, never the web app's source. Exception: `batch` with `--mod --fallback` takes missing model packs from `PB_FALLBACK`, with a `warning:` line for each.
- **Prefer client data.** Read the server data (`server-data/` or `--server`) only for what the client doesn't hold.
- **Steps read only what earlier stages wrote.** If a step starts reading another step's output, move it to a later stage.
- **Set the `STAGES` flag.** `content: true` when a step also runs under `--mod`.
- **Missing client file = skipped.** Let the read fail: `lib/paths.mjs` turns it into a one-line `MISSING_INPUT` skip. No `existsSync` guards that hide a broken export.
- **No caches, state, reports or log files.** Output goes to the console. Data for the web app is JSON in `<out>/data/`, never source code.
- **No hardcoded paths** in code or output: no machine paths, `../..` or client folder names. Use `lib/paths.mjs`.
- **Server data layouts:** support the public one (`server/runtime`, `db/init/001_init.sql`), and the older private one when `old/` exists.
- `lib/mod-json.mjs` has a twin, `scripts/modMerge.ts` in the web app. Change both together, with the same test vectors (`node --test test/mod-json.test.mjs`).
- Comment markers: `[INFERIDO]` = inferred, not confirmed in the client. `[RECRIADO]` = made by hand, with no original source.

## Safety

- Ask before running a full `extract` (about 5 GB of writes) or writing into the web app's `public/assets`. To test a step, use `pbx run` into a scratch folder.
- Never write into a client folder.
- Output folders can be links to other drives: resolve the real path before deleting anything.
- Never commit game files, `out/` or a client copy. `server-data/` is the one exception: keep it to what the steps read (a new table read means adding its COPY block).
