#!/usr/bin/env node
// Character table: the client's Character.pef -> config/character.json (+ sources.json): every value of a character block, plus a
// Movement group that repeats the movement keys (the layout charaStats.ts reads: Movement.FrontMoveSpeed). ITEMID is not in any
// Cross pef (Character, Goods and Equipment have no 60xxxx id); it comes from the server table the match server loads
// (server/runtime/Data/Match/CharaHealth.xml, `;Name` comment = the Character.pef key, case ignored).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pef } from './lib/pef.mjs';
import { assetPath, serverPath } from './lib/paths.mjs';

const CONFIG_OUT = assetPath('cross', 'config');
const CHARA_HEALTH = serverPath('runtime', 'Data', 'Match', 'CharaHealth.xml');

// Keys of the Movement group (the pef-3.123 Character.<name>.Movement layout the web reads); the Cross block has them flat.
const MOVE_KEYS = ['AccelRateFrontVsBack', 'AccelerationTime', 'BackMoveSpeed', 'ClunchJumpCheckTime', 'ClunchJumpHeight', 'DiagonalMoveSpeed',
  'FrontMoveSpeed', 'JumpDelay', 'JumpHeight', 'JumpPenaltyRate', 'JumpPenaltyTime', 'JumpTime', 'SideMoveSpeed', 'WalkBackMove',
  'WalkDiagonalMove', 'WalkFrontMove', 'WalkSideMove'];

/** CharaHealth.xml -> lower-case name -> item id. */
export function charaItemIds(xml) {
  const ids = new Map();
  for (const m of xml.matchAll(/<Chara Id="(\d+)"[^>]*\/>\s*;([^\s<]+)/g)) ids.set(m[2].toLowerCase(), +m[1]);
  return ids;
}

/** Character table from the pef. Character blocks only (an object with _ResPath); scalar globals stay out. */
export function buildCharaTable(cross, ids) {
  const Character = {};
  const withItemId = [];
  for (const [name, src] of Object.entries(cross.Character ?? {})) {
    if (!src || typeof src !== 'object' || !src._ResPath) continue;
    const ITEMID = ids.get(name.toLowerCase());
    if (ITEMID) withItemId.push(name);
    const Movement = Object.fromEntries(MOVE_KEYS.filter(k => src[k] !== undefined).map(k => [k, src[k]]));
    Character[name] = { ...(ITEMID ? { ITEMID } : {}), ...structuredClone(src), Movement };
  }
  return { Character, withItemId };
}

function main() {
  const cross = pef('Character');
  const ids = charaItemIds(fs.readFileSync(CHARA_HEALTH, 'utf8'));
  const { Character, withItemId } = buildCharaTable(cross, ids);
  fs.mkdirSync(CONFIG_OUT, { recursive: true });
  fs.writeFileSync(path.join(CONFIG_OUT, 'character.json'), JSON.stringify({ Mode: cross.Mode, Character }));
  fs.writeFileSync(path.join(CONFIG_OUT, 'sources.json'), JSON.stringify({
    order: ['Character.pef (Script.i3Pack): every value', 'ITEMID: identity only, server runtime/Data/Match/CharaHealth.xml by name'],
    character: { cross: Object.keys(Character).length, withItemId: withItemId.length, names: Object.keys(Character) },
  }, null, 1));
  console.log(`character.json: ${Object.keys(Character).length} characters, ${withItemId.length} with ITEMID`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
