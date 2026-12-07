// Chara/<Name> folders of the content clients (lib/paths.mjs packSources: every content client, or the one `--client` names),
// for the animation exporters. The later client wins on a key both have: V3.24's AI trees and clips replace Cross's on shared
// weapons and states (user's choice, 2026-12-06), and its new AI sets (MCX, STG44, MX4 ...) are added.
import { clientPathOpt, packSources } from './paths.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { readCharAI2017 } from '../i3r2/charai-i3r2.mjs';

/** [{ key, dir }] of the clients that have Chara/<name>/<name>.I3CHR, winner first. */
export function charaDirs(name) {
  return packSources().map(({ key }) => ({ key, dir: clientPathOpt(key, 'Chara', name) }))
    .filter((s) => s.dir && fs.existsSync(path.join(s.dir, `${name}.I3CHR`))).reverse();
}

/**
 * readCharAI2017 of every client's I3CHR, merged per view: upper AIs and lower states of the winner replace the others'.
 * aiSource[view][AI] = the client key its tree came from.
 */
export function mergedCharAI(name) {
  const dirs = charaDirs(name);
  if (!dirs.length) throw new Error(`no Chara/${name}/${name}.I3CHR in any content client`);
  const out = {}, aiSource = {};
  for (const { key, dir } of [...dirs].reverse()) { // loser first, so the winner's keys land last
    const t = readCharAI2017(path.join(dir, `${name}.I3CHR`));
    for (const [view, v] of Object.entries(t)) {
      const o = (out[view] ??= { lower: {}, upper: {} });
      const src = (aiSource[view] ??= {});
      for (const [k, u] of Object.entries(v.upper)) { o.upper[k] = u; src[k] = key; }
      for (const [s, S] of Object.entries(v.lower)) o.lower[s] = { ...o.lower[s], ...S };
    }
  }
  return { ...out, aiSource };
}
