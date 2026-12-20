// The client's weapon blocks joined per ITEMID, for the weapon exporters (weaponfx, anim1pv, anim3pv).
// A Cross Weapon.pef has no ITEMID: the runtime catalog cross/weapons/weapons.json carries it as `id`, and its pb.src names
// the block: "pef:<Group>/<Key>". A client whose blocks carry their own ITEMID (V3.24) adds those, see contentWeapons.
import { assetPath } from './paths.mjs';
import { pef } from './pef.mjs';
import fs from 'node:fs';

/** The client's Weapon.pef: { WeaponList: { Weapon: { <globals>, <Group>: { <Key>: block } } } } */
export const crossWeaponPef = () => pef('Weapon');

/** ITEMID -> { key, group, w (flat), ownId } for every catalog weapon whose pef block exists. Catalog ids without a block are left out. */
export function crossWeaponBlocks() {
  const cat = JSON.parse(fs.readFileSync(assetPath('cross', 'weapons', 'weapons.json'), 'utf8')).weapons;
  const W = crossWeaponPef().WeaponList.Weapon, byId = new Map();
  for (const x of cat) {
    const m = /^pef:([^/]+)\/(.+)$/.exec(x.pb?.src ?? '');
    const w = m && W[m[1]]?.[m[2]];
    if (w && typeof w === 'object' && !byId.has(x.id)) byId.set(x.id, { key: m[2], group: m[1], w: flatContentBlock(w), ownId: !!x.ownId });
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
 * A block flattened to the Cross field names (a Cross block, already flat, comes back as is): V3.24 nests Damage / Accuracy / Crosshair / Movement / Effect / BulletTracer /
 * Extension1 (same leaf names as the flat Cross block). A top-level field wins; Extension*.ITEMID (the extension's own item)
 * and the shop / gatcha views are not weapon values. Extension1.Type lands on Type, which export-weapons reads as the extension.
 */
export function flatContentBlock(w) {
  if (!Object.values(w).some(isObj)) return w;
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
 * Weapons the client's own pef gives an ITEMID (V3.24; a Cross block has none) that the catalog join did not take, and the
 * anim-set choices they make for joined items. crossIds = the ids the catalog holds (Cross blocks and item-ids.json): export-weapons
 * passes the catalog it is writing, every later step reads it back from cross/weapons/weapons.json, with the new ids it gave.
 * Per block with an ITEMID:
 * - the id is not a catalog item: added under its own id;
 * - the id is the same catalog item (sameItem): the catalog keeps it; a different LinkedToCharaAI is taken -> linked;
 * - the id is a different catalog item (103068 AK_FC_Flame vs AK_FC_RED): [RECRIADO] a new id in the same slot and
 *   class, the first number from 900 up (then from 1) free in the pef and the catalog, in ITEMID order.
 * Returns { items: [{ itemId, origId, group, key, w }], linked: Map<catalog id, LinkedToCharaAI> }.
 */
export function contentWeapons(crossIds) {
  if (content) return content;
  const assigned = new Map(); // "<group>/<key>" -> id export-weapons gave it
  if (!crossIds) {
    crossIds = new Map();
    for (const [id, b] of crossWeaponBlocks()) if (b.ownId) assigned.set(`${b.group}/${b.key}`, id); else crossIds.set(id, { key: b.key, w: b.w });
  }
  // new ids also stay off every pef number (crossItemId), used or not by the catalog
  const taken = new Set(crossIds.keys());
  const W = crossWeaponPef().WeaponList.Weapon;
  for (const G of Object.values(W)) if (isObj(G)) for (const w of Object.values(G))
    if (isObj(w) && w._ClassType !== undefined && w._Number !== undefined) taken.add(crossItemId(w));
  const items = [], linked = new Map(), clash = [], blocks = [];
  for (const [group, G] of Object.entries(W)) if (isObj(G)) for (const [key, w] of Object.entries(G))
    if (isObj(w) && w._ResName && Number.isInteger(w.ITEMID) && w.ITEMID > 0) blocks.push({ group, key, w, origId: w.ITEMID });
  for (const b of blocks) taken.add(b.origId);
  for (const b of blocks.sort((x, y) => x.origId - y.origId)) {
    const c = crossIds.get(b.origId);
    if (!c) { if (!items.some((x) => x.itemId === b.origId)) items.push({ itemId: b.origId, ...b }); continue; }
    if (!sameItem(c, b)) { clash.push(b); continue; }
    const l = b.w.LinkedToCharaAI;
    if (l && norm(l) !== norm(c.w.LinkedToCharaAI ?? '')) linked.set(b.origId, l);
  }
  for (const b of clash) {
    const was = assigned.get(`${b.group}/${b.key}`);
    if (was !== undefined) { items.push({ itemId: was, ...b }); continue; }
    const big = b.origId >= 1_000_000, base = b.origId - (b.origId % 1000);
    const n = Array.from({ length: 1000 }, (_, k) => (900 + k) % 1000).find((k) => k && !taken.has(base + k)), id = base + n;
    if (n === undefined) throw new Error(`no free id for ${b.group}/${b.key} (${b.origId}, ${big ? 7 : 6} digits)`);
    taken.add(id);
    items.push({ itemId: id, ...b });
  }
  content = { items, linked };
  return content;
}
