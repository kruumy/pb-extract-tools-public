#!/usr/bin/env node
// Which weapons are COMPLETE in the content clients (lib/paths.mjs contentClients: the base client, plus the mod's client in mod mode), i.e. playable with their
// export only (no 2017/3.123 asset). Pure Node ESM.
//
//   node audit-weapons-cross.mjs                 # -> out/weapons/complete-cross.json
//   node audit-weapons-cross.mjs --list [ids..]  # per weapon: complete | missing parts (no write)
//
// Complete = all of:
//   pef       the weapon.pef block exists in a content client's pef (extracted/pef-<client>/br/Weapon.json, pef-cross.mjs)
//   model     a textured content-client model (weapons/models/index.json entry with the itemId)
//   ai1pv     its own 1PV AI for SWAT_Male and SWAT_Female (chars/<c>/anim1pv/index.json, no [RECRIADO] fallback)
//   ai3pv     its own 3PV AI from a content client's I3CHR (chars/swat_male/anim3pv/index.json aiSource, no fallback)
//   clips     guns (slot 1/2): the model's weapon clips (weapons/anim/index.json models[<model id>])
//   sfx       content-client weapon sounds (weapons/sfx/pb2017.json weapons[<itemId>] with the pef fire clip, Pack/Sound_Weapon_*)
//   icon      a content-client shop/inventory icon (ui/cross/icons/index.json icons[<itemId>].sheet): no placeholder card
// Weapons missing any part are hidden by the web client (src/lobby/state/weaponSupport.ts: shop, inventory, ?play=all);
// the DB and the server keep them. Re-enable one by exporting what it lacks and re-running this tool.
import { assetPath, contentClients } from './lib/paths.mjs';

const CONTENT_CLIENTS = contentClients();
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pefById } from './pef-cross.mjs';

const ASSETS = assetPath();
const OUT = path.join(ASSETS, 'weapons/complete-cross.json');
const json = (p) => JSON.parse(fs.readFileSync(path.join(ASSETS, p), 'utf8'));

export function audit() {
  const pef = pefById();
  const catalog = json('cross/weapons/weapons.json').weapons;
  const models = json('weapons/models/index.json').weapons;
  const anim = json('weapons/anim/index.json');
  const a1 = { SWAT_Male: json('chars/swat_male/anim1pv/index.json'), SWAT_Female: json('chars/swat_female/anim1pv/index.json') };
  const a3 = json('chars/swat_male/anim3pv/index.json');
  const sfx = json('weapons/sfx/pb2017.json').weapons;
  const icons = [json('ui/cross/icons/index.json').icons];
  const modelOf = new Map();
  for (const m of models) for (const id of m.itemIds ?? []) if (!modelOf.has(id)) modelOf.set(id, m);
  // specials: the model index carries the 2017 ITEMIDs (507xxx) where the catalog has 508xxx/528xxx -> match the pef block name
  const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const modelOfKey = new Map();
  for (const m of models) for (const it of m.items ?? []) if (!modelOfKey.has(norm(it.key))) modelOfKey.set(norm(it.key), m);
  // not sold (user, 2026-11-20): pef stand-ins of another weapon (OriginalWeapon / OriginalWeaponID: the thrown MiniAxe, the
  // Kriss S.V second gun) and the _D version of a weapon whose plain block exists. Still complete: the client draws them (a
  // thrown axe, a copy already owned); only the shop and unlock-all leave them out (server src/shared/shop.ts)
  const blocks = new Set([...pef.values()].map((p) => `${p.cls}/${p.key}`));
  const notSold = (p) => {
    const of = p?.e.OriginalWeapon ?? p?.e.OriginalWeaponID;
    if (of !== undefined) return `stand-in of ${of}`;
    return p && /_D$/.test(p.key) && blocks.has(`${p.cls}/${p.key.slice(0, -2)}`) ? `D version of ${p.key.slice(0, -2)}` : null;
  };
  const rows = [];
  for (const w of catalog) {
    // projectiles (GrenadeShell / RPG7Shell / GrenadeArrow shells, the bow's arrow): never held or sold, the launcher resolves
    // them by pb.src (WeaponSystem shellLoad), so they are listed apart instead of as incomplete weapons
    if (/^pef-[^:]+:(GrenadeShell\/|Melee\/Compound_Bow_.*_Arrow$)/.test(w.pb?.src ?? '')) {
      rows.push({ id: w.id, name: w.name, slot: w.slotName, cls: w.className, projectile: true, miss: [] });
      continue;
    }
    const p = pef.get(w.id), m = modelOf.get(w.id) ?? (p && modelOfKey.get(norm(p.key))), miss = [];
    if (!p) miss.push('pef');
    if (!m || !CONTENT_CLIENTS.includes(m.client) || m.textured === false) miss.push(m ? `model (${m.client}${m.textured === false ? ', untextured' : ''})` : 'model');
    for (const [c, ix] of Object.entries(a1)) if (!ix.weapons[w.id] || ix.fallback[w.id]) miss.push(`ai1pv ${c}${ix.fallback[w.id] ? ` (${ix.fallback[w.id]})` : ''}`);
    const k3 = a3.weapons[w.id];
    if (!k3 || a3.fallback[w.id] || !CONTENT_CLIENTS.includes(a3.aiSource?.[k3])) miss.push(`ai3pv${a3.fallback[w.id] ? ` (${a3.fallback[w.id]})` : k3 ? ` (${k3} from ${a3.aiSource?.[k3]})` : ''}`);
    if ((w.slot === 1 || w.slot === 2) && !(m && anim.models[m.id] !== undefined)) miss.push('clips');
    // the entry must carry the named fire clip when the pef names one (a swap-only entry left SCAR-H Std Sil passing)
    if (!sfx[w.id] || (w.pb?.fireSound && !sfx[w.id].fire)) miss.push('sfx' + (w.pb?.fireSound && !sfx[w.id]?.fire ? ` (fire ${w.pb.fireSound} not in a content client)` : ''));
    if (!icons.some((ix) => ix[w.id]?.sheet)) miss.push('icon');
    rows.push({ id: w.id, name: w.name, slot: w.slotName, cls: w.className, ai1pv: a1.SWAT_Male.weapons[w.id] ?? null, ai3pv: k3 ?? null, model: m?.id ?? null, miss, notSold: notSold(p) });
  }
  return rows;
}

function write(all) {
  const rows = all.filter((r) => !r.projectile);
  const counts = {};
  for (const r of rows) {
    const c = (counts[`${r.slot}/${r.cls}`] ??= { complete: 0, incomplete: 0 });
    c[r.miss.length ? 'incomplete' : 'complete']++;
  }
  const out = {
    generated: new Date().toISOString(), tool: 'tools/audit-weapons-cross.mjs',
    note: 'complete = content-client (' + CONTENT_CLIENTS.join(', ') + ') pef block + textured model + own 1PV AI (SWAT_Male/Female) + own 3PV AI + weapon clips (guns) + sounds + icon. Any itemId NOT in `complete` (incl. DB items outside weapons.json) is hidden by src/lobby/state/weaponSupport.ts.',
    counts,
    complete: rows.filter((r) => !r.miss.length).map((r) => r.id).sort((a, b) => a - b),
    incomplete: Object.fromEntries(rows.filter((r) => r.miss.length).map((r) => [r.id, `${r.name}: ${r.miss.join('; ')}`])),
    projectiles: Object.fromEntries(all.filter((r) => r.projectile).map((r) => [r.id, r.name])),
    notSold: Object.fromEntries(rows.filter((r) => r.notSold).map((r) => [r.id, `${r.name}: ${r.notSold}`])),
  };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  const tot = rows.length, ok = out.complete.length;
  console.log(`${ok}/${tot} weapons complete in the content clients -> ${path.relative(process.cwd(), OUT)}`);
  for (const [k, c] of Object.entries(counts).sort()) console.log(`  ${k.padEnd(28)} complete ${String(c.complete).padStart(4)}  incomplete ${String(c.incomplete).padStart(4)}`);
}

function list(ids) {
  const rows = audit(), pef = pefById();
  const want = ids.length ? ids.map(Number) : rows.map((r) => r.id);
  for (const id of want) {
    const r = rows.find((x) => x.id === id);
    if (!r) { const p = pef.get(id); console.log(`${id}\t${p?.key ?? '?'}\tINCOMPLETE: not in weapons.json${p ? `; pef-cross ${p ? 'yes' : 'no'}; LinkedToCharaAI ${p.linked}` : ''}`); continue; }
    console.log(`${r.id}\t${r.name}\t${r.projectile ? 'projectile' : r.miss.length ? `INCOMPLETE: ${r.miss.join('; ')}` : 'complete'}\t1pv=${r.ai1pv}\t3pv=${r.ai3pv}\tmodel=${r.model}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  if (a[0] === '--list') list(a.slice(1));
  else write(audit());
}
