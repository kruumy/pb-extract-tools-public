// Where things live, for every step: the client folder it reads, the folder it writes, and the server data root.
// pbx extract sets them (PB_CLIENT, PB_OUT, PB_SERVER); a step run by hand takes the same env.
// A missing file fails on read with one line (see the handler below), not a stack trace; a missing client file exits with
// MISSING_INPUT, which pbx extract reports as the step skipped (the client does not have what the step exports).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TOOLS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const UNSET_CLIENT = '(PB_CLIENT not set)';
const UNSET_OUT = '(PB_OUT not set)';
const abs = (p) => (p ? path.resolve(p) : null);
export const CLIENT = abs(process.env.PB_CLIENT);
export const OUT = abs(process.env.PB_OUT);
/** Server data root: --server, else the copy in server-data/ (the original server's match XMLs and a cut of its DB seed). */
export const SERVER = abs(process.env.PB_SERVER) ?? path.join(TOOLS, 'server-data');
/** pbx extract --mod --fallback: the base client, read by batch only for a pack the client lacks or holds as a stub (said
 *  with a warning line). Null otherwise. */
export const FALLBACK = abs(process.env.PB_FALLBACK);
/** pbx extract --mod: the base assets the output becomes a mod of */
export const BASE = abs(process.env.PB_BASE);

/** File or folder of the client. Not checked: a missing one fails on read. */
export const clientPath = (...sub) => path.join(CLIENT ?? UNSET_CLIENT, ...sub);
/** Same, null when missing: for optional sources a step can do without. */
export function clientPathOpt(...sub) {
  const p = clientPath(...sub);
  return CLIENT && fs.existsSync(p) ? p : null;
}

const packNames = new Map(); // folder -> lower-case file name -> real name
/** Real path of `file` in the folder `dir` (a Pack folder), case ignored (clients spell the same pack differently), or null. */
export function packFile(dir, file) {
  if (!packNames.has(dir)) packNames.set(dir, new Map((fs.existsSync(dir) ? fs.readdirSync(dir) : []).map((f) => [f.toLowerCase(), f])));
  const f = packNames.get(dir).get(file.toLowerCase());
  return f ? path.join(dir, f) : null;
}

/** The client's Pack files whose name matches `re`: lower-case name -> full path. */
export function packFilesOf(re) {
  const dir = clientPath('Pack');
  return new Map(fs.readdirSync(dir).filter((f) => re.test(f)).map((f) => [f.toLowerCase(), path.join(dir, f)]));
}

export const assetPath = (...sub) => path.join(OUT ?? UNSET_OUT, ...sub);
/** Game data the web app fetches as JSON: <out>/data/<name>. */
export function dataPath(name) {
  const p = assetPath('data', name);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  return p;
}

// Server data. Public layout: <server>/server/runtime/... and <server>/db/init/001_init.sql; the older private one also has old/.
export const serverPath = (...sub) => path.join(SERVER, 'server', ...sub);
export const oldServerPath = (...sub) => path.join(SERVER, 'old', ...sub);
export const dbInitPath = (...sub) => path.join(SERVER, 'db', 'init', ...sub);

/** Provenance string: path relative to the client's parent folder ('PBCross/Pack/x.i3Pack'), else the output, else the tools root. */
export function rel(p) {
  for (const base of [CLIENT && path.dirname(CLIENT), OUT, TOOLS]) {
    if (!base) continue;
    const r = path.relative(base, p);
    if (r && !r.startsWith('..') && !path.isAbsolute(r)) return r.split(path.sep).join('/');
  }
  return p;
}

/** Inverse of rel for a file of the client or the --fallback client ('PBCross/Pack/x.i3Pack'), or null when it is in neither. */
export function sourcePath(src) {
  const s = src.replace(/\\/g, '/').replace(/^Clients\//, '');
  for (const root of [CLIENT, FALLBACK]) {
    if (!root || !s.startsWith(path.basename(root) + '/')) continue;
    const p = path.join(root, s.slice(path.basename(root).length + 1));
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export const MISSING_INPUT = 3;
export function fail(msg, code = 2) { console.error(`pbx: ${msg}`); process.exit(code); }

function missingMessage(p) {
  if (p.includes(UNSET_CLIENT)) return 'no client: run through pbx extract <client> <out>, or set PB_CLIENT';
  if (p.includes(UNSET_OUT)) return 'no output folder: run through pbx extract <client> <out>, or set PB_OUT';
  const full = path.resolve(p);
  if (CLIENT && full.startsWith(CLIENT + path.sep)) return `client has no "${full.slice(CLIENT.length + 1)}" (expected at "${full}")`;
  return `not found: "${full}"`;
}

process.on('uncaughtException', (err) => {
  if (err.code === 'ENOENT' && err.path) {
    const full = path.resolve(err.path);
    fail(missingMessage(err.path), CLIENT && full.startsWith(CLIENT + path.sep) ? MISSING_INPUT : 2);
  }
  console.error(err);
  process.exit(1);
});
