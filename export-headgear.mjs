#!/usr/bin/env node
// PB 2017 head accessories (masks, berets, hats, helmets) -> glTF, one GLB per 2017 equipment x character family.
// Pure Node ESM; geometry/material code is tools/export-model.mjs (materialFactory / buildPrimitive / addSkeletonNodes).
//
//   node web-poc/tools/export-headgear.mjs            # sold head/face/beret items + default helmets -> public/assets/equip
//   node web-poc/tools/export-headgear.mjs --all      # every 3.123 ITEMID that maps to a 2017 entry (not only sold ones)
//   node web-poc/tools/export-headgear.mjs --list     # mapping only (no write)
//   node web-poc/tools/export-headgear.mjs --charas   # only re-apply the costume rule to index.json charas (no GLB export)
// PB_JOBS=N: entries (one per item / default helmet, all families) built N at a time in worker threads (default min(4, cores)).
//
// Source (PBCross Pack, Equip_*.i3Pack; no fallback client):
//   extracted/pef-cross/br/Equipment.json  Equipment.{Mask,Beret,Event,Head}.<key> = { ResLocalPath, ResPostName,
//   DiffuseTexture?, EmblemTexture? }. The client loads  Pack/Equip_<ResLocalPath with / -> _>.i3Pack  and, per
//   character family, the scene  <Family>_Mask_<ResPostName>.I3S (masks) / <Family>_<ResPostName>.I3S (others); each
//   <Family>_*.I3CHR names its I3S (i3SceneGraphInfo). DiffuseTexture / EmblemTexture replace the scene's diffuse map
//   (country / team masks and berets share one mesh). Families: SWAT_Male, SWAT_Female, REBEL_Male (Red Bulls),
//   REBEL_Female (Tarantula), ViperRed, D-Fox, Leopard, Hide, Bella, Chou.
// Attachment (read from the I3S): every accessory scene has a single root bone "HelmetDummy" (origin of the mesh); it
//   snaps to the character's "HelmetPointDummy" (child of bone "Head", chars/index.json attach). Mesh "Model_Helmet"
//   (berets, Event hats) = the accessory IS the helmet: it replaces the default helmet; masks ("*Defense_Mask*",
//   full-head masks too) are worn under the helmet. Default helmet: HelmetDefault (Head _Type 1, ResPostName Helmet),
//   or the character's own Equip_Helmet_<Chara> variant (Hide_Black, Leopard_Bope, *_GRS, *_Madness, ...).
//   Costume characters get none (charas[id].helmet = null): their Character.PartsList.ResDftPartSkin (public/assets/cross/config/character.json) is a
//   full-body Skin (Equipment.Skin F_S_*, e.g. 1403019 NBgirl, 1403046 P1000) whose mesh carries its own head (afro +
//   bandana, hair, cap). [INFERIDO]: the 2017 Character.pef has no entry for these packs and the client has no
//   Equip_Helmet_<costume> pack; the family HelmetDefault on them pokes through the head (Gangster ViperRed's cap brim
//   out of the afro, Android Tarantula under the Tarantula beanie), and every 3.123 Skin says _Equipment.Headgear 0.
// Server itemId -> PBCross entry: the ids are the server's (system_shop item_name, see serverItemKeys: Facegear/Head/Beret
//   ITEMID + key "A_F_Jason_Latin_Bahamas", "A_H_BF_CowboyHat-CTF+CowboyHat-FR", "A_E_Beret_Black"). The PBCross pef has no
//   ITEMID; the id is only identity, the geometry comes from PBCross. Matched by normalised name to the Cross key / ResLocalPath
//   leaf (class 8 -> Mask, class 27 -> Beret, class 7 -> Mask/Event/Head). Items PBCross does not have match nothing (dropped).
//   [INFERIDO] name match: no id table links the two clients.
//
// Output: public/assets/equip/<key>/<Family>.glb (+ <key>/tex/*.png shared by the families) and equip/index.json
//   { charas: { <chars id>: { family, helmet } }, entries: { <key>: { cat, pef, replacesHelmet, files: {Family: path} } },
//     items: { <itemId>: { key, slot: head|face|beret, name3 } } }.
// GLB layout = weapons: AxisRotate (i3 -> three) > HelmetDummy (origin) > meshes; the runtime strips AxisRotate and
// parents HelmetDummy's content to HelmetPointDummy (src/game/charEquip.ts). Never deletes public/assets folders:
// files are overwritten in place.
import { assetPath, baseClient, clientPath, dbInitPathOpt, oldServerPathOpt, pefDir, rel, webPath } from './lib/paths.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { scanI3R2 } from './i3r2/i3r2.mjs';
import { IDENTITY, readBody, readSkeleton, collectBodyMeshes, plainIndices } from './i3r2/skin.mjs';
import { GLB, checkGLB, stem } from './i3r2/skin-glb.mjs';
import { parsePack, decodeContent } from './i3pack/unpack.mjs';
import { packTextures, materialFactory, buildPrimitive, addSkeletonNodes } from './export-model.mjs';

const PACKS = clientPath(baseClient('cross'), 'Pack');
const ASSETS = assetPath();
const OUT = path.join(ASSETS, 'equip');
const MAX_TEX = 512;
const JOBS = Number(process.env.PB_JOBS) || Math.min(4, os.availableParallelism());
const rj = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

const NOTE = 'Head accessories of the PB 2017 client per character family. entries[key].files[family] = GLB (AxisRotate > HelmetDummy > meshes), attached at the chara HelmetPointDummy. replacesHelmet = beret / hat / helmet (drawn instead of the default helmet); masks are worn under it. charas[id].helmet = the default helmet entry, null = costume with its own head (none). items = server itemId -> entry ([INFERIDO] 3.123 key <-> 2017 name match). [INFERIDO] parts-built charas of another client (V3.24) take the family of the character their item name starts with (AcidPol = SWAT_Male, KeenEyes = SWAT_Female, RedBulls = REBEL_Male, Tarantula = REBEL_Female) and no default helmet (their parts give the head).';

export const FAMILIES = ['SWAT_Male', 'SWAT_Female', 'REBEL_Male', 'REBEL_Female', 'ViperRed', 'D-Fox', 'Leopard', 'Hide', 'Bella', 'Chou'];

/** chars/index.json entry -> accessory family (+ the pack suffix of a variant, for its own helmet). [INFERIDO] by pack name; a
 * parts-built character (V3.24, no pack) by its item name's character, the one whose head the Equip packs fit
 * (AcidPol = SWAT_Male, KeenEyes = SWAT_Female, RedBulls = REBEL_Male, Tarantula = REBEL_Female, the Cross base charas' names) */
export function familyOf(c) {
  const x = String(c.pack ?? c.name).replace(/^Chara_/, '').replace(/\.i3Pack$/i, '');
  const pick = [
    [/^SWAT_Male/i, 'SWAT_Male'], [/^SWAT_Female/i, 'SWAT_Female'], [/^REBEL_ViperRed|^REBEL_Female\(ViperRed/i, 'ViperRed'],
    [/^REBEL_Male/i, 'REBEL_Male'], [/^REBEL_Female|^REBEL_Soccer/i, 'REBEL_Female'], [/^D-Fox/i, 'D-Fox'], [/^Leopard/i, 'Leopard'],
    [/^Hide/i, 'Hide'], [/^Bella/i, 'Bella'], [/^Chou/i, 'Chou'],
    [/^AcidPol/i, 'SWAT_Male'], [/^KeenEyes/i, 'SWAT_Female'], [/^RedBulls/i, 'REBEL_Male'], [/^Tarantula/i, 'REBEL_Female'], [/^ViperRed/i, 'ViperRed'], [/^D_Fox/i, 'D-Fox'],
  ].find(([re]) => re.test(x));
  return { family: pick?.[1] ?? null, variant: x };
}

/**
 * chars/index.json ids of costume characters (header: own head, no default helmet): one of the entry's item ids is a
 * pef-3.123 Character whose PartsList.ResDftPartSkin is set. `character3` = public/assets/config/character.json.
 */
export function costumeCharas(chars, character3) {
  const skin = new Map();
  for (const v of Object.values(character3?.Character ?? {})) if (v?.ITEMID) skin.set(v.ITEMID, v.PartsList?.ResDftPartSkin ?? 0);
  return new Set(chars.filter((c) => [c.itemId, ...(c.itemIds ?? [])].some((id) => id && skin.get(id))).map((c) => c.id));
}

// ---- pack index: I3S file name (lower) -> packs holding it ----------------------------------------------------------
let PACK_INDEX = null;
function packIndex() {
  if (PACK_INDEX) return PACK_INDEX;
  PACK_INDEX = new Map();
  for (const f of fs.readdirSync(PACKS).filter((n) => /^Equip_.*\.i3Pack$/i.test(n))) {
    let r; try { r = parsePack(fs.readFileSync(path.join(PACKS, f))); } catch { continue; }
    for (const n of r.nodes) for (const e of n.files) if (/\.i3s$/i.test(e.name)) {
      const k = e.name.toLowerCase();
      if (!PACK_INDEX.has(k)) PACK_INDEX.set(k, []);
      PACK_INDEX.get(k).push(f);
    }
  }
  return PACK_INDEX;
}

// ---- scenes of a pack: name (lower) -> { d, scene } --------------------------------------------------------------
const SCENES = new Map();
function packScenes(file) {
  if (SCENES.has(file)) return SCENES.get(file);
  const d = fs.readFileSync(path.join(PACKS, file));
  const out = new Map();
  const add = (name, buf, scene) => { if (!out.has(name.toLowerCase())) out.set(name.toLowerCase(), { d: buf, scene }); };
  let r = null; try { r = parsePack(d); } catch { /* not a pack */ }
  for (const n of r?.nodes ?? []) for (const e of n.files) {
    if (!/\.i3s$/i.test(e.name) || e.offset == null || e.offset + e.size > d.length) continue;
    let buf = d.subarray(e.offset, e.offset + e.size);
    if (e.attr & 0x08000000) buf = decodeContent(Buffer.from(buf), e.attr);
    const scene = buf && scanI3R2(buf).find((b) => b.objects.some((o) => o.cls === 'i3Body'));
    if (scene) add(e.name, buf, scene);
  }
  // OLD leaf nodes (no offsets): every <X>.I3CHR blob names its I3S and the I3S blob follows it
  let pending = null;
  for (const b of scanI3R2(d)) {
    const cls = new Set(b.objects.map((o) => o.cls));
    if (cls.has('i3Chara')) { const s = b.strings?.find((x) => /\.i3s$/i.test(x)); pending = s ? s.split(/[\\/]/).pop() : null; continue; }
    if (cls.has('i3Body') && pending) { add(pending, d, b); pending = null; }
  }
  const tex = packTextures(d, rel(path.join(PACKS, file)));
  SCENES.set(file, { scenes: out, tex, file });
  return SCENES.get(file);
}

// textures: own pack, then Equip_Common, then any Equip pack (lazily, cached)
const TEX_ALL = { built: false, map: new Map() };
function texAnywhere(p) {
  if (!TEX_ALL.built) {
    TEX_ALL.built = true;
    for (const f of fs.readdirSync(PACKS).filter((n) => /^Equip_.*\.i3Pack$/i.test(n))) {
      const t = packScenes(f).tex;
      for (const s of t.stems) if (!TEX_ALL.map.has(s)) TEX_ALL.map.set(s, t.get(s));
    }
  }
  return TEX_ALL.map.get(stem(p)) ?? null;
}

function findScene(names, preferPack) {
  const ix = packIndex();
  for (const nm of names) {
    const packs = ix.get(nm.toLowerCase()) ?? [];
    const order = [...packs.filter((p) => p.toLowerCase() === preferPack.toLowerCase()), ...packs.filter((p) => p.toLowerCase() !== preferPack.toLowerCase())];
    for (const p of order) {
      const ps = packScenes(p);
      const s = ps.scenes.get(nm.toLowerCase());
      if (s) return { ...s, pack: p, tex: ps.tex, name: nm };
    }
  }
  return null;
}

// ---- export one scene -----------------------------------------------------------------------------------------------
function exportScene(hit, { key, family, overrides }) {
  const lod = readBody(hit.d, hit.scene, hit.scene.objects.find((o) => o.cls === 'i3Body')).lods[0];
  const sk = readSkeleton(hit.d, hit.scene, hit.scene.byId.get(lod.skeleton));
  const { meshes } = collectBodyMeshes(hit.d, hit.scene, lod.root);
  const P = { d: hit.d, scene: hit.scene, maxTex: MAX_TEX, source: rel(path.join(PACKS, hit.pack)),
    tex: { get: (p) => overrides.get(stem(p)) ?? hit.tex.get(p) ?? texAnywhere(p) } };
  const outDir = path.join(OUT, key);
  const G = new GLB('pb export-headgear.mjs');
  const J = G.json;
  const mats = materialFactory(G, P, path.join(outDir, 'tex'), 'tex');
  const { nodeOf } = addSkeletonNodes(G, sk.bones, J.scenes[0].nodes);
  let keyed = 0;
  const meshNames = [];
  for (const m of meshes) {
    let idx;
    try { idx = plainIndices(m); } catch { keyed++; continue; }
    const prim = buildPrimitive(G, m, idx, { matrix: m.local === IDENTITY ? null : m.local });
    prim.material = mats.get(m.state);
    delete prim.tris; delete prim.verts;
    const leaf = m.name.split('/').pop();
    meshNames.push(leaf);
    J.meshes.push({ name: leaf, primitives: [prim] });
    const bn = J.nodes[nodeOf[Math.max(0, m.bone)]];
    (bn.children ||= []).push(G.node({ name: leaf, mesh: J.meshes.length - 1 }));
  }
  if (!J.meshes.length) return { error: `no plain geometry (keyed ${keyed})` };
  J.scenes[0].name = `${key}/${family}`;
  J.extras = { source: `${P.source}:${hit.name}`, axes: 'AxisRotate (i3 -> three) > HelmetDummy = origin, snaps to the chara HelmetPointDummy', attach: 'HelmetPointDummy', root: sk.bones[0]?.name };
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `${family}.glb`);
  fs.writeFileSync(file, G.build());
  const check = checkGLB(file);
  if (!check.ok) return { error: `GLB check: ${check.errors.join('; ')}` };
  return { file: `${key}/${family}.glb`, source: P.source + ':' + hit.name, tris: check.tris, textures: check.images, missing: [...mats.missing], meshes: meshNames, root: sk.bones[0]?.name ?? null };
}

// ---- server itemId -> 2017 entry ------------------------------------------------------------------------------------
const n3 = (k) => k.replace(/^A_[FHE]_/, '').replace(/^[A-Z]{2}_/, '').split('+')[0].replace(/-(CTF|FR)$/, '').replace(/^Jason_/, '').replace(/^Beret_/, '');
const nn = (s) => String(s).toLowerCase().replace(/^mask_/, '').replace(/_mask$/, '').replace(/^beret/, '').replace(/mask$/, '').replace(/[^a-z0-9]/g, '');
const SLOT = { 7: 'head', 8: 'face', 27: 'beret' };
const CATS = { 7: ['Event', 'Head', 'Mask'], 8: ['Mask'], 27: ['Beret'] };

// Server item key per id: the system_shop rows of the server DB seed (--server: old/runtime/db-init/*.sql, or the pg_dump
// COPY block of db/init/001_init.sql in the public layout; item_name = the equipment key "A_F_Jason_Latin_Trinidad" where the seed kept it), then itemNames.json (the same table's snapshot,
// keys or display names). Keys first: a display name ("Skull Mask") can match another Cross entry than the key.
function serverItemKeys() {
  const pairs = [];
  const dir = oldServerPathOpt('runtime', 'db-init');
  if (dir && fs.existsSync(dir)) for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort())
    for (const m of fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/\((\d{6,7}), '(A_[FHE]_[^']+)'/g)) pairs.push([+m[1], m[2]]);
  const pub = dbInitPathOpt('001_init.sql');
  if (pub && fs.existsSync(pub)) for (const m of fs.readFileSync(pub, 'utf8').matchAll(/^(\d{6,7})\t(A_[FHE]_[^\t]+)\t/gm)) pairs.push([+m[1], m[2]]);
  for (const [id, [n]] of Object.entries(rj(webPath('src/lobby/state/data/itemNames.json')).names)) pairs.push([+id, n]);
  return pairs;
}

// [INFERIDO] looser keys for names the exact key misses: word order and spelling differ between the server and the Cross pef
// ("WC2014_Argentina" / "Mask_WC_Argentina2014", "Mask Alien - Blue Eye" / "AlienBlueEyes", "Red Bulls Egg" / "Egg_Redbulls_Mask").
// `tok` = the sorted words (camelCase and digits split, plural s dropped, mask / jason / hat / helmet / headgear dropped);
// `chr` = the sorted letters of those words. Taken only when one Cross entry of the category has that key; a `chr` match also
// needs a word in common or the same words up to letter order ("Kopassus" / "Kopasuss"), not just the same letters overall.
const words = (s) => String(s).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([a-zA-Z])(\d)|(\d)([a-zA-Z])/g, '$1$3 $2$4').toLowerCase()
  .split(/[^a-z0-9]+/).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w)).map((w) => (w === 'worldcup' ? 'wc' : w))
  .filter((w) => !['mask', 'jason', 'hat', 'helmet', 'headgear'].includes(w));
const LOOSE = { tok: (s) => words(s).sort().join(' '), chr: (s) => words(s).join('').split('').sort().join('') };
const letters = (w) => w.split('').sort().join('');
const near = (a, b) => { const wa = words(a), wb = words(b); return wa.some((w) => wb.includes(w)) || wa.map(letters).sort().join() === wb.map(letters).sort().join(); };
// server names misspelled in the seed (system_shop item_name)
const TYPO = { 'Coboy Hat': 'Cowboy Hat' };

export function mapItems(e17) {
  const idx = {}, loose = {};
  for (const [cat, o] of Object.entries(e17)) {
    const m = (idx[cat] = new Map());
    const l = (loose[cat] = { tok: new Map(), chr: new Map() });
    for (const [k, v] of Object.entries(o)) for (const n of [k, (v.ResLocalPath || '').split('/').pop()]) {
      const x = nn(n); if (x && !m.has(x)) m.set(x, k);
      for (const [t, f] of Object.entries(LOOSE)) { const y = f(n); if (y) (l[t].get(y) || l[t].set(y, new Set()).get(y)).add(k); }
    }
  }
  const items = {};
  for (const [id, k3] of serverItemKeys()) {
    const cls = Math.floor(id / 100000);
    if (!SLOT[cls] || items[id]) continue;
    const want = nn(n3(k3));
    for (const cat of CATS[cls]) {
      const k17 = idx[cat]?.get(want);
      if (k17) { items[id] = { cat, k17, slot: SLOT[cls], name3: k3 }; break; }
    }
  }
  for (const t of Object.keys(LOOSE)) for (const [id, k3] of serverItemKeys()) {
    const cls = Math.floor(id / 100000);
    if (!SLOT[cls] || items[id]) continue;
    const name = n3(TYPO[k3] ?? k3), want = LOOSE[t](name);
    for (const cat of CATS[cls]) {
      const ks = want && loose[cat]?.[t].get(want), k = ks?.size === 1 ? [...ks][0] : null;
      if (k && (t !== 'chr' || [k, (e17[cat][k].ResLocalPath || '').split('/').pop()].some((n) => near(name, n)))) { items[id] = { cat, k17: k, slot: SLOT[cls], name3: k3, match: t }; break; }
    }
  }
  return items;
}

function soldIds() {
  try {
    const out = execFileSync('docker', ['exec', 'pb-postgres-local', 'psql', '-U', 'postgres', '-d', 'pb', '-At', '-c',
      'select item_id from system_shop where item_visible and item_id/100000 in (7,8,27)'], { encoding: 'utf8' });
    const ids = new Set(out.split(/\r?\n/).filter(Boolean).map(Number));
    if (ids.size) return { ids, source: 'system_shop (item_visible)' };
  } catch { /* no DB */ }
  const names = rj(webPath('src/lobby/state/data/itemNames.json')).names;
  return { ids: new Set(Object.keys(names).map(Number).filter((i) => SLOT[Math.floor(i / 100000)])), source: 'itemNames.json (no DB)' };
}

const sceneNames = (cat, post, fam) => (cat === 'Mask' ? [`${fam}_Mask_${post}.I3S`, `${fam}_${post}.I3S`] : [`${fam}_${post}.I3S`, `${post}_${fam}_Beret.I3S`]);

// ---- one entry (an item or a default helmet): its GLB per family, in its own out dir ----------------------------------
// Entries do not share files, so each one builds in a worker thread (own pack caches); main() keeps the entry order.
function buildEntry({ key, cat, k17, famList, names, v }) {
  const post = v.ResPostName;
  const prefer = `Equip_${String(v.ResLocalPath).replace(/[\\/]/g, '_')}.i3Pack`;
  const e = { cat, pef: k17, pack: prefer, replacesHelmet: cat !== 'Mask', files: {}, missing: {} };
  for (const fam of famList) {
    const hit = findScene(names ?? sceneNames(cat, post, fam), prefer);
    if (!hit) { e.missing[fam] = 'no I3S in a readable pack'; continue; }
    const overrides = new Map();
    const ov = (p) => (p ? texAnywhere(p) ?? hit.tex.get(p) : null);
    const diff = ov(v.DiffuseTexture), emb = ov(v.EmblemTexture);
    if (diff || emb) {
      // replace the diffuse map of the scene's materials: emblem meshes get EmblemTexture, the rest DiffuseTexture
      const lod = readBody(hit.d, hit.scene, hit.scene.objects.find((o) => o.cls === 'i3Body')).lods[0];
      for (const m of collectBodyMeshes(hit.d, hit.scene, lod.root).meshes) {
        const ao = m.state.i3TextureBindAttr;
        if (!ao) continue;
        const ref = hit.d.readUInt32LE(ao.off), t = hit.scene.byId.get(ref) || hit.scene.byId.get(ref & 0xffff);
        const p = t?.extPath;
        if (!p) continue;
        const repl = /emblem/i.test(m.name) ? emb : diff;
        if (repl && !overrides.has(stem(p))) overrides.set(stem(p), repl);
      }
    }
    const r = exportScene(hit, { key, family: fam, overrides });
    if (r.error) { e.missing[fam] = r.error; continue; }
    e.files[fam] = r.file;
    e.source ??= r.source;
    e.meshes ??= r.meshes;
    e.root ??= r.root;
    if (r.missing.length) e.missingTextures = [...new Set([...(e.missingTextures ?? []), ...r.missing])];
    if (r.meshes.some((n) => /^Model_Helmet$/i.test(n))) e.replacesHelmet = true;
  }
  return e;
}

// plan: [{ key, cat, k17, famList, names, v }] -> entries in plan order. JOBS workers, one entry at a time each.
function buildEntries(plan) {
  const out = new Array(plan.length);
  let next = 0, done = 0;
  return new Promise((resolve, reject) => {
    if (!plan.length) return resolve(out);
    const feed = (w) => { if (next < plan.length) w.postMessage({ i: next, task: plan[next++] }); else w.terminate(); };
    for (let k = 0; k < Math.min(JOBS, plan.length); k++) {
      const w = new Worker(new URL(import.meta.url), { argv: process.argv.slice(2) });
      w.on('message', ({ i, e }) => { out[i] = e; if (++done === plan.length) resolve(out); feed(w); });
      w.on('error', reject);
      feed(w);
    }
  });
}

async function main() {
  const args = process.argv.slice(2);
  const chars = rj(path.join(ASSETS, 'chars/index.json')).chars;
  const costumes = costumeCharas(chars, rj(path.join(ASSETS, baseClient('cross'), 'config/character.json')));
  // [INFERIDO] another client's character (V3.24 parts) keeps the head its parts give it: no default helmet, as a costume
  // (the helmets come from Cross Equip packs: a chara of another client is own-head whatever client is the base)
  const ownHead = (c) => costumes.has(c.id) || (c.client ?? 'cross') !== 'cross';
  if (args.includes('--charas')) {
    const file = path.join(OUT, 'index.json'), index = rj(file);
    for (const id of costumes) if (index.charas[id]) index.charas[id].helmet = null;
    // charas exported after the headgear: an own-head one needs no GLB of its own, only its family
    const added = chars.filter((c) => !index.charas[c.id] && ownHead(c) && familyOf(c).family);
    for (const c of added) index.charas[c.id] = { family: familyOf(c).family, helmet: null };
    index.note = NOTE;
    fs.writeFileSync(file, JSON.stringify(index, null, 1));
    console.log(`costume charas (no default helmet): ${[...costumes].join(', ')}; ${added.length} charas added -> ${rel(file)}`);
    return;
  }
  const e17 = rj(pefDir('br', 'Equipment.json')).Equipment;
  const mapped = mapItems(e17);
  const sold = soldIds();
  const want = Object.entries(mapped).filter(([id]) => args.includes('--all') || sold.ids.has(Number(id)));
  if (args.includes('--list')) { for (const [id, m] of want) console.log(`${id}\t${m.slot}\t${m.name3}\t-> ${m.cat}:${m.k17}`); console.log(`${want.length} mapped (${sold.source})`); return; }

  // The plan keeps the serial order: entries created in this order (key order of entries, lines of log), a key once.
  const plan = [], planned = new Set();
  const addEntry = (key, cat, k17, famList, names = null) => {
    if (planned.has(key)) return;
    planned.add(key);
    plan.push({ key, cat, k17, famList, names, v: e17[cat][k17] });
  };

  // default helmets: the family helmet (HelmetDefault) + the variant's own helmet when the client has one
  addEntry('helmet_default', 'Head', 'HelmetDefault', FAMILIES);
  const rows = [];
  for (const c of chars) {
    const { family, variant } = familyOf(c);
    if (!family) continue;
    const suffix = variant.replace(/^(SWAT_Male|SWAT_Female|REBEL_Male|REBEL_Female|REBEL_ViperRed|REBEL|D-Fox|Leopard|Hide|Bella|Chou)_?/i, '').replace(/[()]/g, '').replace(/_+$/, '');
    const helmet = ownHead(c) ? null : 'helmet_default';
    let helmetKey = null;
    if (suffix && helmet) {
      const names = [`${variant.replace(/^REBEL_/, '')}_Helmet.I3S`, `${family}_${suffix}_Helmet.I3S`, `${family}_Helmet_${suffix}.I3S`];
      if (findScene(names, 'Equip_Helmet.i3Pack')) {
        helmetKey = `helmet_${c.id}`;
        addEntry(helmetKey, 'Head', 'HelmetDefault', [family], names);
      }
    }
    rows.push({ id: c.id, family, helmet, helmetKey });
  }
  const itemRows = [];
  for (const [id, m] of want) {
    const key = m.k17.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    addEntry(key, m.cat, m.k17, FAMILIES);
    itemRows.push({ id, key, m });
  }

  const built = await buildEntries(plan);
  const entries = {};
  const log = [];
  plan.forEach((t, i) => {
    const e = (entries[t.key] = built[i]);
    log.push(`${t.key}: ${Object.keys(e.files).length}/${t.famList.length} families${Object.keys(e.missing).length ? ` (missing ${Object.keys(e.missing).join(',')})` : ''}`);
  });
  // a costume keeps no default helmet; a helmet variant counts only when its own GLB exists for the family
  const charas = {};
  for (const r of rows) charas[r.id] = { family: r.family, helmet: r.helmetKey && entries[r.helmetKey].files[r.family] ? r.helmetKey : r.helmet };
  const items = {};
  for (const { id, key, m } of itemRows) if (Object.keys(entries[key].files).length) items[id] = { key, slot: m.slot, name3: m.name3 };
  const index = {
    generated: new Date().toISOString(), tool: 'web-poc/tools/export-headgear.mjs', sold: sold.source,
    note: NOTE,
    attach: 'HelmetPointDummy', charas, entries, items,
  };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 1));
  for (const l of log) console.log(l);
  const nf = Object.values(entries).reduce((a, e) => a + Object.keys(e.files).length, 0);
  console.log(`${Object.keys(items).length}/${want.length} items exported (${sold.source}), ${Object.keys(entries).length} entries, ${nf} GLBs -> ${rel(OUT)}`);
}

if (!isMainThread) parentPort.on('message', ({ i, task }) => parentPort.postMessage({ i, e: buildEntry(task) }));
if (isMainThread && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
