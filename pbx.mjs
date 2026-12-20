#!/usr/bin/env node
// pbx: extract a Point Blank client into a folder of open formats (GLB, PNG, DDS, OGG, JSON).
//
//   pbx extract <client dir> <out dir> [--server <server root>] [--mod <base assets dir> [--fallback <base client dir>]] [--jobs N]
//       every step of STAGES, in order, into an empty <out>. A step whose input the client lacks is skipped (said so).
//       --server: other server data than server-data/ (same layout). --mod: only the content steps (models, maps, sounds ...), then
//       keep only what <out> adds to or changes in the base assets (lib/mod-json.mjs pruneDir), so <out> is a theater mod of
//       them. --fallback: batch takes a pack the client lacks or holds as a stub from the base client (a warning per pack).
//   pbx run <step> <client dir> <out dir> [--server <dir>] [args...]   one step, into an existing <out> (re-running it)
//   pbx unpack <pack.i3Pack ...> --out <dir> [--raw]                     raw files of i3Packs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { pruneDir } from './lib/mod-json.mjs';
import { MISSING_INPUT, SERVER } from './lib/paths.mjs';
import { ffmpegPath } from './wav-to-ogg.mjs';

const TOOLS = path.dirname(fileURLToPath(import.meta.url));
const die = (msg) => { console.error(`pbx: ${msg}`); process.exit(2); };

// The pipeline. Stages run one after another; the steps of a stage run side by side (--jobs at a time), so a step may read
// what any earlier stage wrote and nothing its own stage writes. A step that finds a client file missing exits with
// MISSING_INPUT (lib/paths.mjs) and counts as skipped: that client has nothing of that kind.
// content: runs under --mod too (the rest writes the base's own data: UI, strings, data/*.json).
const S = (name, file, o = {}) => ({ name, file, args: [], ...o });
const STAGES = [
  [
    S('character', 'export-character.mjs', { content: true }), // headgear reads its config/character.json
    S('ai', 'export-ai.mjs'),
    S('weapons', 'export-weapons.mjs', { content: true }), // the weapon catalog cross/weapons/weapons.json
    S('maps', 'export-maps-2017.mjs', { content: true }),
    S('fxmesh', 'export-fxmesh.mjs', { content: true }),
    S('charsfx', 'export-charsfx2017.mjs'),
    S('announce', 'export-announce2017.mjs'),
    S('c4-sfx', 'export-c4-sfx.mjs'),
    S('radio-voice', 'export-radio-voice.mjs'),
    S('sound-rsc', 'export-sound-rsc.mjs'),
    S('titles', 'export-titles.mjs'),
    S('ui-scenes', 'ui-export/ui-scenes.mjs'),
    S('ui-templates', 'ui-export/ui-templates.mjs'),
    S('ui-strings', 'ui-export/ui-strings.mjs'),
    S('respawn-result', 'ui-export/respawn-result-2017.mjs'),
    S('hyper-rank', 'ui-export/hyper-rank.mjs'),
    S('classic-ui', 'export-classic-ui.mjs'),
    S('cross-ui', 'export-classic-ui.mjs', { args: ['--cross'] }),
    S('epic-brand', 'export-epic-brand.mjs'),
    S('clanmark', 'export-clanmark.mjs'),
    S('cross-bgm', 'export-cross-bgm.mjs'),
    S('cross-showroom', 'export-cross-showroom.mjs'),
    S('cross-hud', 'ui-export/cross-hud.mjs', { content: true }),
    S('cross-loading', 'ui-export/cross-loading.mjs'),
    S('cross-brand', 'ui-export/cross-brand.mjs'),
    S('fonts', 'ui-export/cross-fonts.mjs'),
  ],
  [
    S('family-defaults', 'export-weapons.mjs', { args: ['--family-defaults'] }), // the catalog
    S('batch', 'export-batch.mjs', { args: ['--skins'], content: true }), // the catalog's own-ITEMID weapons; writes chars/ and models/index.json
    S('props', 'export-props.mjs', { args: ['--all'], content: true }), // maps/index.json
    S('surfaces', 'export-surfaces.mjs', { content: true }), // the maps' collision
    S('lighting', 'export-lighting.mjs', { content: true }),
    S('ambient', 'export-ambient2017.mjs'),
    S('map-dds', 'export-map-dds.mjs', { content: true }),
    S('bombsites', 'export-bombsites.mjs', { content: true }),
    S('hud-2017', 'ui-export/hud-2017.mjs'), // maps/index.json
    S('loading', 'ui-export/loading.mjs'),
    S('ui-atlas', 'ui-export/ui-atlas.mjs'), // ui-scenes' scenes
    S('ui-lua', 'ui-export/ui-lua.mjs'), // ui-scenes' index
    S('ui-icons', 'ui-export/ui-icons.mjs'), // ui-templates' v12.json
  ],
  [
    S('c5-bomb', 'export-c5-bomb.mjs', { content: true }), // adds to batch's models/index.json
    S('avatar', 'export-avatar.mjs', { content: true }), // adds to batch's chars/index.json
    S('anim3pv', 'export-anim3pv.mjs', { content: true }), // batch's chars, the catalog
    S('anim1pv', 'export-anim1pv.mjs', { content: true }),
    S('ui-idle', 'export-ui-idle.mjs'), // batch's chars
    S('env-ref', 'export-env-ref.mjs', { content: true }), // lighting.json
    S('hud-countdown', 'ui-export/hud-countdown.mjs'), // hud-2017's index
    S('break-sfx', 'export-break-sfx.mjs'), // props' objects/index.json
    S('match-data', 'match-data.mjs'), // the catalog, maps, props
  ],
  [
    S('headgear', 'export-headgear.mjs', { content: true }), // chars/index.json with avatar's entries
    S('ragdoll', 'export-ragdoll.mjs', { content: true }), // the same
    S('weapon-anim', 'export-weapon-anim.mjs', { content: true }), // models/index.json with c5-bomb's entries
    S('weaponfx', 'export-weaponfx.mjs', { content: true }), // the catalog, props, fxmesh, models
    S('anim3pv-female', 'export-anim3pv.mjs', { args: ['SWAT_Female'], content: true }), // after anim3pv: the same output files [inferred]
    S('fpscam', 'camera/bake-fpscam.mjs'), // anim3pv + anim1pv
  ],
  [
    S('weapons-anim', 'export-weapons.mjs', { args: ['--anim-only'], content: true }), // anim1pv + fpscam: rewrites weapons.json
    S('missions', 'export-missions.mjs'), // ui-strings' item names, headgear's equip index
    S('bloodtex', 'bloodtex/gen.mjs'), // weaponfx's weapons/fx/tex/hd
  ],
  [
    S('sfx', 'export-sfx2017.mjs', { content: true }), // weapons.json as weapons-anim left it, weapon-anim's index
    S('cross-icons', 'export-cross-icons.mjs', { content: true }), // headgear's equip index, weapons.json
  ],
  [
    S('ogg', 'wav-to-ogg.mjs'), // an .ogg twin of every .wav the steps above wrote and did not convert themselves
  ],
];
const STEPS = new Map(STAGES.flat().map((s) => [s.name, s]));

const argv = process.argv.slice(2);
const flag = (k) => { const i = argv.indexOf(k); if (i < 0) return null; const v = argv[i + 1]; if (v === undefined) die(`${k} needs a value`); argv.splice(i, 2); return v; };

// Children still running: Ctrl+C stops them too.
const kids = new Set();
process.on('SIGINT', () => {
  for (const c of kids) if (process.platform === 'win32') spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore' }); else c.kill('SIGTERM');
  process.exit(130);
});

/** Runs one step's script. Lines go to the console prefixed with the step name (or as they are, prefix null).
 *  Resolves to { code, last }: the exit code and the last error line. */
function run(step, env, prefix, warnings = []) {
  let last = '';
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--experimental-transform-types', path.join(TOOLS, step.file), ...step.args],
      { stdio: prefix ? ['ignore', 'pipe', 'pipe'] : 'inherit', env: { ...process.env, ...env } });
    kids.add(child);
    if (prefix) for (const [stream, out] of [[child.stdout, process.stdout], [child.stderr, process.stderr]])
      readline.createInterface({ input: stream }).on('line', (l) => {
        if (out === process.stderr) last = l;
        if (l.startsWith('warning: ')) warnings.push(`${prefix} ${l}`);
        out.write(`${prefix} ${l}\n`);
      });
    child.on('error', (e) => { kids.delete(child); console.error(`${prefix ?? 'pbx:'} ${e.message}`); resolve({ code: 1, last: e.message }); });
    child.on('close', (code) => { kids.delete(child); resolve({ code: code ?? 1, last }); });
  });
}

function folder(p, what) {
  if (!p) die(`${what} folder missing (pbx help)`);
  const abs = path.resolve(p);
  if (!fs.statSync(abs, { throwIfNoEntry: false })?.isDirectory()) die(`${what} not found: ${abs}`);
  return abs;
}

/** --server, else server-data/: a root with the match XMLs (both layouts have server/runtime/Data/Match). */
function serverFolder(p) {
  const abs = folder(p, '--server');
  if (!fs.existsSync(path.join(abs, 'server', 'runtime', 'Data', 'Match'))) die(`${abs} is no server data root: it has no server/runtime/Data/Match`);
  return abs;
}

async function extract() {
  const server = flag('--server'), mod = flag('--mod'), fallbackArg = flag('--fallback'), jobsArg = flag('--jobs');
  if (fallbackArg && !mod) die('--fallback needs --mod');
  const [clientArg, outArg, ...extra] = argv.slice(1);
  if (extra.length) die(`unknown arguments: ${extra.join(' ')}`);
  const client = folder(clientArg, 'client');
  if (!outArg) die('out folder missing (pbx help)');
  const out = path.resolve(outArg), inClient = path.relative(client, out);
  if (!path.isAbsolute(inClient) && inClient.split(path.sep)[0] !== '..') die(`${out} is inside the client folder, which is only read: choose another out folder`);
  if (fs.existsSync(out) && fs.readdirSync(out).length) die(`${out} is not empty: extract writes into an empty folder`);
  try { ffmpegPath(); } catch (e) { die(e.message); } // the sound steps need it: fail now, not after the long steps
  const base = mod && folder(mod, '--mod base assets'), fallback = fallbackArg && folder(fallbackArg, '--fallback client');
  // 2: the Cross extract took 145 s at 2 and 187 s at 4 on a 12-core box (the run is bound by writes); each step's own pool gets cores / 2
  const jobs = jobsArg ? Number(jobsArg) : 2;
  if (!Number.isInteger(jobs) || jobs < 1) die('--jobs needs a whole number >= 1');
  fs.mkdirSync(out, { recursive: true });
  // inner pools (batch, maps, ogg ...) split the cores between the steps that run at once
  const env = { PB_CLIENT: client, PB_OUT: out, PB_JOBS: String(Math.max(1, Math.floor(os.availableParallelism() / jobs))), PB_SERVER: serverFolder(server ?? SERVER), ...(fallback && { PB_FALLBACK: fallback }), ...(base && { PB_BASE: base }) };
  console.log(`pbx: ${client} -> ${out}, server ${env.PB_SERVER}${base ? `, mod of ${base}` : ''}${fallback ? `, fallback client ${fallback}` : ''}, ${jobs} steps at a time`);
  const t0 = Date.now(), rows = [], warnings = [];
  for (const [i, stage] of STAGES.entries()) {
    const queue = [];
    for (const step of stage) if (!base || step.content) queue.push(step);
    console.log(`pbx: stage ${i + 1}/${STAGES.length}: ${queue.map((s) => s.name).join(' ') || '(nothing)'}`);
    let next = 0;
    const worker = async () => {
      for (let step; (step = queue[next++]);) {
        const t = Date.now(), { code, last } = await run(step, env, `[${step.name}]`, warnings);
        const result = code === MISSING_INPUT ? `skipped: ${last.replace(/^pbx: /, '')}` : code ? `FAILED (exit ${code})` : 'ok';
        rows.push({ step: step.name, result, seconds: Math.round((Date.now() - t) / 1000) });
      }
    };
    await Promise.all(Array.from({ length: jobs }, worker));
  }
  const failed = rows.filter((r) => r.result.startsWith('FAILED'));
  if (base && failed.length) console.log('pbx: steps failed, so the output is not pruned into a mod');
  else if (base) {
    const c = pruneDir(out, base);
    console.log(`pbx: mod of ${base}: ${c.kept} files kept, ${c.json} JSON files cut to what they add, ${c.same} equal to the base removed`
      + (c.lists.length ? `; lists replaced whole: ${c.lists.join(', ')}` : ''));
  }
  console.log('\nstep                 seconds  result');
  for (const r of rows) console.log(`${r.step.padEnd(20)} ${String(r.seconds ?? '').padStart(7)}  ${r.result}`);
  if (warnings.length) console.log(`\n${warnings.length} warnings (files taken from the fallback client):\n${warnings.join('\n')}`);
  console.log(`\npbx: done in ${Math.round((Date.now() - t0) / 1000)} s, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
}

async function runOne() {
  const server = flag('--server');
  const [, name, clientArg, outArg, ...args] = argv;
  const step = STEPS.get(name) ?? die(`unknown step ${name}: one of ${[...STEPS.keys()].join(' ')}`);
  const env = { PB_CLIENT: folder(clientArg, 'client'), PB_OUT: folder(outArg, 'out'), PB_SERVER: serverFolder(server ?? SERVER) };
  process.exit((await run({ ...step, args: [...step.args, ...args] }, env, null)).code);
}

const lines = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1);
const HELP = lines.slice(0, lines.findIndex((l) => !l.startsWith('//'))).map((l) => l.slice(3)).join('\n');
switch (argv[0]) {
  case 'extract': await extract(); break;
  case 'run': await runOne(); break;
  case 'unpack': process.exit((await run({ file: 'i3pack/unpack.mjs', args: argv.slice(1) }, {}, null)).code);
  case 'help': case undefined: console.log(HELP); break;
  default: die(`unknown command ${argv[0]} (pbx help)`);
}
