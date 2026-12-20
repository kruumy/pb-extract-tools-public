# pb-extract-tools

Extracts the models, animations, maps, sounds, textures, UI and data tables of a Point Blank client to open formats (GLB, PNG, DDS, OGG, JSON).
It reads your own copy of the client and never changes it.

A fork of [jgenoss/pb-extract-tools-public](https://github.com/jgenoss/pb-extract-tools-public), made for [point-blank-webport-mvm](https://github.com/kruumy/point-blank-webport-mvm).

## Install

Needs Node.js 22.7 or newer and ffmpeg 6 or newer with libvorbis on `PATH` (or set `FFMPEG` to its path).

```sh
git clone https://github.com/kruumy/pb-extract-tools-public pb-extract-tools
cd pb-extract-tools
npm install
```

## Use

```sh
# export a whole client into an empty folder
node pbx.mjs extract <client dir> <out dir>

# run one step again, into an existing export
node pbx.mjs run <step> <client dir> <out dir>

# get the raw files of a pack
node pbx.mjs unpack <pack.i3Pack ...> --out <dir>
```

What the client doesn't hold (item IDs, weapon stats, titles, map objects) comes from the server data in `server-data/`.
Point Blank Cross takes about 2.5 minutes and 5 GB.

## More

- [Extracting](docs/EXTRACTING.md): every option and step, theater mods from other clients, troubleshooting
- [Axis convention](AXES.md): how i3Engine space maps to three.js

## Legal

This repository has no game assets, executables or decompiled game code. `server-data/` holds original server data (match XMLs and part of a database seed) the export needs. Point Blank, its formats, its assets and that data belong to Zepetto.
Don't redistribute exported assets.
