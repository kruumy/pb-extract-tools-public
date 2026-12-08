// JSON rules of a theater mod. The web app lays a mod's JSON files over its base ones with merge() (point-blank-webport
// scripts/modMerge.ts, the twin of this file: change both together, same vectors in test/mod-json.test.mjs and
// scripts/test/modMerge.test.ts there). prune() is the inverse pbx uses to make a mod: what the base already has comes out,
// so merge(base, prune(base, full)) gives back `full` and an exported mod holds only what it adds or changes.
import fs from 'node:fs';
import path from 'node:path';

/** fields that name an array element, in order of preference */
const IDS = ['id', 'itemId', 'name', 'key'];

// file names that differ only in case are one file here
const CASELESS = process.platform === 'win32' || process.platform === 'darwin';
const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const canon = (v) => JSON.stringify(v);
// own keys only: "__proto__" is a key JSON.parse keeps, and a plain o[k] / `=` on it reaches the prototype instead
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);
const put = (o, k, v) => { Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true }); };

/** the first of IDS that every element of both arrays has as a string or number, unique within each array; null when there
 *  is none (an array without one is a list: a mod's adds its new members, unless the mod wraps it in REPLACE) */
export function idKey(a, b) {
  const all = [...a, ...b];
  if (!all.length || !all.every(isObj)) return null;
  const unique = (arr, k) => new Set(arr.map((e) => e[k])).size === arr.length;
  return IDS.find((k) => all.every((e) => typeof e[k] === 'string' || typeof e[k] === 'number') && unique(a, k) && unique(b, k)) ?? null;
}

/** a mod's { "$replace": v } puts v in place of the base's value whole: how a mod changes a list rather than adds to it */
export const REPLACE = '$replace';
const isReplace = (v) => isObj(v) && Object.keys(v).length === 1 && Object.hasOwn(v, REPLACE);

/** `mod` over `base` (undefined: none), the mod always winning: objects key by key, arrays of identified entries by identity,
 *  other arrays gain the mod's new members, REPLACE and anything else are the mod's value. The result holds no REPLACE. */
export function merge(base, mod) {
  if (isReplace(mod)) return merge(undefined, mod[REPLACE]);
  if (isObj(mod)) {
    const b = isObj(base) ? base : {};
    const out = { ...b };
    for (const [k, v] of Object.entries(mod)) put(out, k, merge(own(b, k), v));
    return out;
  }
  if (Array.isArray(mod)) {
    const b = Array.isArray(base) ? base : [];
    const k = idKey(b, mod);
    if (!k) {
      const seen = new Set(b.map(canon));
      return [...b, ...mod.filter((e) => !seen.has(canon(e))).map((e) => merge(undefined, e))];
    }
    const out = b.slice();
    const at = new Map(out.map((e, i) => [e[k], i]));
    for (const e of mod) {
      const i = at.get(e[k]);
      if (i === undefined) { at.set(e[k], out.length); out.push(merge(undefined, e)); } else out[i] = merge(out[i], e);
    }
    return out;
  }
  return mod;
}

/** What `full` adds to or changes in `base` (undefined: nothing): a mod wins where it differs, so merge(base, prune(base,
 *  full)) is `full`, except that a key or identified entry `full` lacks stays (a mod adds and changes, it never deletes).
 *  A matched array element keeps its identity field and what differs. Another array keeps its new members when adding them
 *  gives `full`, else it is wrapped in REPLACE (a changed position vector or spawn list). */
export function prune(base, full) {
  if (base === undefined) return full;
  if (canon(base) === canon(full)) return undefined;
  if (isObj(base) && isObj(full)) {
    const out = {};
    for (const [k, v] of Object.entries(full)) {
      const p = prune(own(base, k), v);
      if (p !== undefined) put(out, k, p);
    }
    return Object.keys(out).length ? out : undefined;
  }
  if (!Array.isArray(full)) return full;
  const b = Array.isArray(base) ? base : [];
  const k = idKey(b, full);
  if (k) {
    const have = new Map(b.map((e) => [e[k], e]));
    const out = [];
    for (const e of full) {
      const was = have.get(e[k]);
      if (was === undefined) { out.push(e); continue; }
      const p = prune(was, e);
      if (p !== undefined) out.push({ [k]: e[k], ...p });
    }
    return out.length ? out : undefined;
  }
  const seen = new Set(b.map(canon)), adds = full.filter((e) => !seen.has(canon(e)));
  return adds.length && canon(merge(base, adds)) === canon(full) ? adds : { [REPLACE]: full };
}

/**
 * Write a mod's assets into `outRoot` from the full export in `fullRoot`, against the base assets in `baseRoot`: a file the
 * base lacks is copied; a file the base has with other bytes is copied and replaces the base's; one with the same bytes is
 * left out; a JSON file the base has keeps only what it adds or changes (prune). `manifest` lists what the run wrote: a file
 * the previous run wrote and this one did not is removed, any other file of `outRoot` (a person's own) is kept. `fullRoot`
 * is not touched, so a rerun prunes the same input. Returns counts.
 */
export function pruneTree(fullRoot, baseRoot, outRoot, manifest) {
  const counts = { added: 0, replaced: 0, json: 0, same: 0, stale: 0, lists: [] }; // lists: JSON files with REPLACE, and how many
  const wrote = []; // paths under outRoot, with "/"
  const write = (r, data) => {
    const to = path.join(outRoot, r), st = fs.statSync(to, { throwIfNoEntry: false });
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (typeof data === 'string') { if (!st || fs.readFileSync(to, 'utf8') !== data) fs.writeFileSync(to, data); }
    else {
      // a copy keeps its source's mtime, so an unchanged file is not copied again on the next run
      const src = fs.statSync(data.from);
      if (!st || st.size !== src.size || st.mtimeMs !== src.mtimeMs) { fs.copyFileSync(data.from, to); fs.utimesSync(to, src.atime, src.mtime); }
    }
    wrote.push(r.split(path.sep).join('/'));
  };
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(fullRoot, rel), { withFileTypes: true })) {
      const r = path.join(rel, e.name), file = path.join(fullRoot, r), base = path.join(baseRoot, r);
      if (e.isDirectory()) { walk(r); continue; }
      if (!e.isFile()) continue;
      if (!fs.statSync(base, { throwIfNoEntry: false })?.isFile()) { write(r, { from: file }); counts.added++; continue; } // none, or a folder
      if (/\.json$/i.test(e.name)) {
        const p = prune(JSON.parse(fs.readFileSync(base, 'utf8')), JSON.parse(fs.readFileSync(file, 'utf8')));
        if (p === undefined) counts.same++;
        else {
          const s = JSON.stringify(p), n = s.split(`"${REPLACE}":`).length - 1;
          write(r, s); counts.json++;
          if (n) counts.lists.push(`${r} (${n})`);
        }
      } else if (fs.statSync(file).size === fs.statSync(base).size && fs.readFileSync(file).equals(fs.readFileSync(base))) counts.same++;
      else { write(r, { from: file }); counts.replaced++; }
    }
  };
  walk('');
  // a file the previous run wrote (the manifest) and this one did not goes, with the folders it leaves empty; a file the
  // exporter never wrote (one a person added to the mod) stays
  const key = (r) => (CASELESS ? r.toLowerCase() : r);
  const now = new Set(wrote.map(key));
  const before = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, 'utf8')) : [];
  for (const r of before) {
    if (now.has(key(r))) continue;
    let f = path.join(outRoot, r);
    if (!fs.statSync(f, { throwIfNoEntry: false })?.isFile()) continue;
    fs.rmSync(f); counts.stale++;
    while ((f = path.dirname(f)) !== path.resolve(outRoot) && f.startsWith(path.resolve(outRoot)) && !fs.readdirSync(f).length) fs.rmdirSync(f);
  }
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, JSON.stringify(wrote));
  return counts;
}
