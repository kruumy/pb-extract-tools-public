# Extracting

```sh
node pbx.mjs extract <client dir> <out dir> [--server <root>] [--mod <base assets> [--fallback <base client>]] [--jobs N]
```

| Argument | What it is |
|---|---|
| `<client dir>` | the client folder, the one that holds `Pack/`, `Chara/`, `Gui/`... Only read |
| `<out dir>` | where the export goes. Must be empty or not exist yet |
| `--server <root>` | other server data than [`server-data/`](../server-data) (the default), in the same layout: `server/runtime/Data/Match/*.xml`, `db/init/001_init.sql`, and `old/` for the older private layout |
| `--mod <base assets>` | export a [theater mod](#theater-mods) of an existing export |
| `--fallback <base client>` | with `--mod`: take the model packs this client lacks from the base client |
| `--jobs N` | steps to run at once (default 2) |

A step whose input the client doesn't have is skipped, and the run goes on. The run ends with a table of each step's time and result, and exits 1 if a step failed.

## Steps

`STAGES` in [`pbx.mjs`](../pbx.mjs) is the full list, in order. Stages run one after the other, and the steps of a stage run side by side.

| Output | Format | Steps |
|---|---|---|
| characters, weapons, headgear | GLB, PNG and DDS textures, `index.json` | `batch`, `avatar`, `c5-bomb`, `headgear` |
| animations | GLB clip libraries, JSON indexes | `anim3pv`, `anim3pv-female`, `anim1pv`, `ui-idle`, `weapon-anim` |
| maps | `visual.glb`, `sky/sky.glb`, `collision.glb`, JSON (surfaces, lighting, props, ambient), `env_ref.dds` | `maps`, `surfaces`, `lighting`, `props`, `ambient`, `map-dds`, `env-ref` |
| effects | weapon effects, blood sprites, death ragdolls | `weaponfx`, `fxmesh`, `bloodtex`, `ragdoll` |
| sounds | `.wav` with an `.ogg` twin | `sfx`, `charsfx`, `announce`, `c4-sfx`, `break-sfx`, `radio-voice`, `cross-bgm`, `ogg` |
| UI | PNG atlases, JSON (scenes, templates, strings, icons, HUD, fonts) | `ui-*`, `cross-*`, `classic-ui`, `hud-*`, `loading`, `respawn-result`, `hyper-rank`, `clanmark`, `epic-brand`, `fonts` |
| weapon catalog, character config, bomb sites | `cross/weapons/weapons.json`, `cross/config/character.json`, `cross/maps/bombsites.json` | `weapons`, `weapons-anim`, `character`, `bombsites` |
| data tables | `data/*.json` | `titles`, `missions`, `family-defaults`, `fpscam`, `ai`, `sound-rsc`, `match-data` |

The `cross/` folder names are the layout the web port reads, whichever client you export.

## Theater mods

The web port's theater loads other clients as mods over Point Blank Cross. `--mod` makes one:

1. Only the content steps run: models, animations, maps, weapon sounds, icons. The UI, strings and `data/` tables stay the base's.
2. Every file equal to the base's is deleted.
3. Every JSON file is cut to the values it adds or changes. Any other file that differs stays whole.

From the web port's folder, with Cross already extracted:

```sh
node ../pb-extract-tools/pbx.mjs extract "Clients/PB V3.24" mvm/mods/pb324/assets --mod public/assets --fallback Clients/PBCross
```

Some clients hold character packs as empty stubs (V3.24's `Chara_SWAT_Female`). Without `--fallback` the `batch` step fails on them and nothing is pruned. Each pack taken from the base client prints a `warning:` line.

A weapon whose item ID is already taken gets the first free number from 900 up in its class.

## Troubleshooting

| Message | What to do |
|---|---|
| `<out> is not empty` | move or delete the old export, or use another folder |
| `skipped: client has no "..."` | nothing: that client doesn't ship the step's input. If every step says it, the client folder is wrong |
| `FAILED (exit N)` | read the lines starting with `[step]` above the table, then run the step alone with `pbx run` |
| PFN1 packs are skipped | nothing: some 2017 packs use a format this tool can't decode |
| ffmpeg not found or too old | install ffmpeg 6 or newer so `ffmpeg -version` works in a new terminal, or point `FFMPEG` at it |
