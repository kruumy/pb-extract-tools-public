// PBCross weapon blocks joined per ITEMID, for the weapon exporters (weaponfx, anim1pv, anim3pv, audit-weapons-cross).
// The Cross Weapon.pef (extracted/pef-cross/br/Weapon.json, written by `pbx re cross-pef`) has no ITEMID. The runtime catalog
// cross/weapons/weapons.json carries it as `id`, and its pb.src names the block: "pef-<client>:<Group>/<Key>" (pef-cross, or
// pef-v324 for a weapon only V3.24 has, see contentWeapons).
import { contentClients, assetPath, baseClient, clientPathOpt, pefDirOf } from './paths.mjs';
import fs from 'node:fs';

const pefs = new Map();
/** extracted/pef-<key>/br/Weapon.json (cross: pef-cross): { WeaponList: { Weapon: { <globals>, <Group>: { <Key>: block } } } } */
export function crossWeaponPef(key = baseClient('cross')) {
  if (!pefs.has(key)) pefs.set(key, JSON.parse(fs.readFileSync(pefDirOf(key, 'br', 'Weapon.json'), 'utf8')));
  return pefs.get(key);
}

/** ITEMID -> { key, group, w (flat), client } for every catalog weapon whose pef block exists. Catalog ids without a block are left out. */
export function crossWeaponBlocks(pef = crossWeaponPef()) {
  const cat = JSON.parse(fs.readFileSync(assetPath(baseClient('cross'), 'weapons', 'weapons.json'), 'utf8')).weapons;
  const byId = new Map();
  for (const x of cat) {
    const m = /^pef-([^:]+):([^/]+)\/(.+)$/.exec(x.pb?.src ?? '');
    const w = m && (m[1] === baseClient('cross') ? pef : crossWeaponPef(m[1])).WeaponList.Weapon[m[2]]?.[m[3]];
    // a V3.24 block flat, in the Cross field names (flatContentBlock)
    if (w && typeof w === 'object' && !byId.has(x.id)) byId.set(x.id, { key: m[3], group: m[2], w: m[1] === baseClient('cross') ? w : flatContentBlock(w), client: m[1] });
  }
  return byId;
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
/** Item id of a Cross block (no ITEMID in the Cross pef): (_UsageType + 1) S, _ClassType CC(C), _Number NNN. */
export const crossItemId = (w) => {
  const S = (w._UsageType ?? 0) + 1, C = w._ClassType, N = w._Number;
  return C < 100 ? S * 100000 + C * 1000 + N : S * 1000000 + C * 1000 + N;
};

/**
 * V3.24 blocks flattened to the Cross field names: V3.24 nests Damage / Accuracy / Crosshair / Movement / Effect / BulletTracer /
 * Extension1 (same leaf names as the flat Cross block). A top-level field wins; Extension*.ITEMID (the extension's own item)
 * and the shop / gatcha views are not weapon values. Extension1.Type lands on Type, which export-weapons reads as the extension.
 */
export function flatContentBlock(w) {
  const r = {};
  for (const [k, v] of Object.entries(w)) if (!isObj(v)) r[k] = v;
  for (const [g, v] of Object.entries(w)) {
    if (!isObj(v) || /^(Shop3DView|Gatcha|Extension2)/.test(g)) continue;
    for (const [k, x] of Object.entries(v)) if (k !== 'ITEMID' && r[k] === undefined && !isObj(x)) r[k] = x;
  }
  return r;
}

// Same item under one id: same entry key (OA93_Dual_Gold = OA93_Gold_Dual: same words), or same look (the skin pack, else
// the model pack: L115A1_Black_PC_Cafe and L115A1_PC_Cafe are both L115A1_PC-Cafe). K-413_GW (K-413) vs Maamoul_Grenade differ.
const words = (s) => String(s).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).sort().join(' ');
const look = (w) => norm(w._ResName_I3S || w._ResName_i3S || w._ResName);
const sameItem = (c, b) => norm(c.key) === norm(b.key) || words(c.key) === words(b.key) || look(c.w) === look(b.w);

let content = null;
/**
 * Weapons of the content clients after Cross (lib/paths.mjs contentClients: the mod's client in mod mode) that Cross does not have, and the anim-set
 * choices they make for shared items. crossIds = the ids the Cross catalog holds (server ItemStatistics rows joined to a Cross
 * block, not crossItemId: the server renumbered part of them): export-weapons passes the join it is writing, every later step
 * reads it back from cross/weapons/weapons.json, with the new ids it gave (serverIds: server item ids a new id must avoid).
 * Per V3.24 block with an ITEMID:
 * - the id is not a Cross item: added under its own id;
 * - the id is the same Cross item (sameItem): Cross keeps it; a different LinkedToCharaAI is taken
 *   from V3.24 (user's choice, 2026-12-06: V3.24 animation sets win on shared items) -> linked;
 * - the id is a different Cross item (103068 AK_FC_Flame vs AK_FC_RED): [RECRIADO] a new id in the same slot and
 *   class, the first number from 900 up (then from 1) free in both clients and the server, in ITEMID order (user's choice:
 *   Cross keeps the id).
 * Returns { items: [{ itemId, origId, client, group, key, w }], linked: Map<Cross id, LinkedToCharaAI> }.
 */
export function contentWeapons(crossIds, serverIds = []) {
  if (content) return content;
  const assigned = new Map(); // "<client>:<group>/<key>" -> id export-weapons gave it
  if (!crossIds) {
    crossIds = new Map();
    for (const [id, b] of crossWeaponBlocks())
      if (b.client === baseClient('cross')) crossIds.set(id, { key: b.key, w: b.w }); else assigned.set(`${b.client}:${b.group}/${b.key}`, id);
  }
  // new ids also stay off every Cross pef number (crossItemId), used or not by the catalog
  const taken = new Set([...crossIds.keys(), ...serverIds]);
  for (const G of Object.values(crossWeaponPef().WeaponList.Weapon)) if (isObj(G)) for (const w of Object.values(G))
    if (isObj(w) && w._ClassType !== undefined && w._Number !== undefined) taken.add(crossItemId(w));
  const items = [], linked = new Map(), clash = [];
  for (const client of contentClients().filter((c) => c !== baseClient('cross') && clientPathOpt(c) && fs.existsSync(pefDirOf(c, 'br', 'Weapon.json')))) {
    const W = crossWeaponPef(client).WeaponList.Weapon;
    const blocks = [];
    for (const [group, G] of Object.entries(W)) if (isObj(G)) for (const [key, w] of Object.entries(G))
      if (isObj(w) && w._ResName && Number.isInteger(w.ITEMID) && w.ITEMID > 0) blocks.push({ client, group, key, w, origId: w.ITEMID });
    for (const b of blocks) taken.add(b.origId);
    for (const b of blocks.sort((x, y) => x.origId - y.origId)) {
      const c = crossIds.get(b.origId);
      if (!c) { if (!items.some((x) => x.itemId === b.origId)) items.push({ itemId: b.origId, ...b }); continue; }
      if (!sameItem(c, b)) { clash.push(b); continue; }
      const l = b.w.LinkedToCharaAI;
      if (l && norm(l) !== norm(c.w.LinkedToCharaAI ?? '')) linked.set(b.origId, l);
    }
  }
  for (const b of clash) {
    const was = assigned.get(`${b.client}:${b.group}/${b.key}`);
    if (was !== undefined) { items.push({ itemId: was, ...b }); continue; }
    const big = b.origId >= 1_000_000, base = b.origId - (b.origId % 1000);
    const n = Array.from({ length: 1000 }, (_, k) => (900 + k) % 1000).find((k) => k && !taken.has(base + k)), id = base + n;
    if (n === undefined) throw new Error(`no free id for ${b.client} ${b.group}/${b.key} (${b.origId}, ${big ? 7 : 6} digits)`);
    taken.add(id);
    items.push({ itemId: id, ...b });
  }
  content = { items, linked };
  return content;
}
