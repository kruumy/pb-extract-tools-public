#!/usr/bin/env node
// Part-built characters (Character.pef PartsList, V3.24 avatar system) -> one merged model per character, so the web client
// loads them like any whole-body character: chars/<id>/model.glb (+ arms_1pv.glb, tex/), entries merged into chars/index.json.
//
//   node export-avatar.mjs [--only <regex>] [--dry]
//
// A character is exported when its client's Character.pef gives it a PartsList and no chars/index.json entry already holds
// its ITEMID (export-batch's whole-body packs win). Pieces (Equipment.pef V2_Info, else V1_Info; ResName_Red / _Blue by team):
//   Skin (ResDftPartSkin != 0): one full-body suit pack, <pack>_LOD1 = 3PV, <pack>_LOD0 = 1PV arms. Replaces Upper / Lower / Glove.
//   else Upper (Jacket), Lower (Poket), Glove: <pack>_LOD1 (3PV); Upper + Glove <pack>_LOD0 = 1PV arms
//   face: the Character's ResPostName pack, scene <ResPostName>_X|Y|Z_LOD1 by HeadType (Skin HeadType, else the Head
//     item's HeadType_Red / _Blue; CUT) [INFERIDO]. Teamband meshes are left out (TEAMBAND)
//   Head, Face(gear) and Beret are not merged: export-headgear.mjs writes them, the web client hangs them on the Head bone.
//     A worn one picks the face cut under it (its HeadType), so every face is also written alone in each cut (exportHeads).
//   Belt, Holster: rigid packs whose root dummy (BeltDummy ...) sits on the body's
//     Bone_<Belt|Holster>Attach bone; Holster Common._Transform[_Red|_Blue][<face>] = [x, y, z, scale]
//     on that bone [INFERIDO: layout read as translation + uniform scale]. A Skin's Common._Equipment slot 0 hides that piece
//     [INFERIDO].
// Each skinned piece keeps its own bind pose (one glTF skin per piece over the shared joint nodes), so pieces cut for another
// body shape still deform as in the client. The bone hierarchy, hit boxes, ragdoll bodies (physicsSource) and the attach dummies
// the pieces lack come from the family's base character (chars/index.json swat_female / swat_male and its Cross pack)
// [INFERIDO: the avatar bodies share that skeleton; the piece skeletons are flat, every parent -1].
import { CLIENT, assetPath, clientPath, fail, packFile, rel, sourcePath } from './lib/paths.mjs';
import { pefTables } from './lib/pef.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { mul } from './i3r2/scene.mjs';
import { invert, compose, xformPoint, readSkeleton, collectBodyMeshes, plainIndices } from './i3r2/skin.mjs';
import { GLB, checkGLB } from './i3r2/skin-glb.mjs';
import { AXIS, loadPack, materialFactory, buildPrimitive, addSkeletonNodes, packTextures } from './export-model.mjs';
import { parsePack } from './i3pack/unpack.mjs';

const OUT = assetPath('chars');
const INDEX = path.join(OUT, 'index.json');
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const ONLY = opt('--only') ? new RegExp(opt('--only'), 'i') : null;
const DRY = args.includes('--dry');
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const round = (a, k = 4) => a.map((v) => +v.toFixed(k));
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

// rigid piece root dummy -> body attach bone
const ATTACH = [[/^Belt/i, 'Bone_BeltAttach'], [/^Holster/i, 'Bone_HolsterAttach']];
// Teamband_L / _R: the red / blue team armbands every suit and jacket carries. Left out on the user's request (2026-12-06).
const TEAMBAND = /(^|\/)Teamband/i;
// Face cut (<face>_X|Y|Z_LOD1: X full hair, Y trimmed for a cap, Z cropped for a full helmet or hood) by the HeadType of the suit, else of
// the Head item [INFERIDO from what each covers]: 0|1|2 = X|Y|Z (swimsuit and goggles 0, cap 1, ninja hood and Patrol helmet 2), 3 = the
// suit has its own head (basketball: a second head z-fights the face) -> no face. SantaGuard says 2 but brings P1000's head: bringsFace.
const CUT = ['X', 'Y', 'Z', null];
const SLOTS = [['ResDftPartBelt', 'Belt'], ['ResDftPartHolster', 'Holster']];

// ---- pack loading -----------------------------------------------------------------------------------------------
const packCache = new Map();
function piece(dir, pack, scene) {
  const key = `${dir}|${pack}|${scene}`;
  if (!packCache.has(key)) {
    const f = packFile(dir, pack + '.i3Pack');
    let P = null;
    // teamband / clan-mark maps every piece binds live in Avatar_common
    const common = packFile(dir, 'Avatar_common.i3Pack');
    if (f) try { P = loadPack(path.basename(f, '.i3Pack'), { packDir: dir, i3s: scene, texFallback: common ? [common] : [] }); } catch { P = null; }
    if (P) { const own = P.tex.get; P.tex.get = (p) => own(p) || holderTexture(dir, p); }
    packCache.set(key, P);
  }
  return packCache.get(key);
}
// the arms-only LOD of a whole-body pack (parts named *Arms*, else LOD 0), as export-model.mjs exportChara picks it
function armsSkeleton(P) {
  const l = P.body.lods.find((x) => { const n = collectBodyMeshes(P.d, P.scene, x.root).meshes.map((m) => m.name); return n.length && n.every((s) => /Arms/i.test(s)); }) ?? P.body.lods[0];
  return readSkeleton(P.d, P.scene, P.scene.byId.get(l.skeleton));
}
// a map a piece names but no pack of its own carries (M_S_AE_Navy's F_G_AE_Navy_Diff is in F_S_AE_Navy, M_G_Base_Diff in
// M_S_AB_Hitman): taken from the first pack of the client whose file table holds that file. Index built on the first miss.
const texIndex = new Map(), holderCache = new Map();
const stemOf = (p) => path.basename(String(p).replace(/\\/g, '/')).toLowerCase().replace(/\.[^.]*$/, '');
function holderTexture(dir, p) {
  if (!texIndex.has(dir)) {
    const ix = new Map(), head = Buffer.alloc(1 << 18);
    for (const f of fs.readdirSync(dir).filter((x) => /\.i3Pack$/i.test(x)).sort()) {
      const fd = fs.openSync(path.join(dir, f)), n = fs.readSync(fd, head, 0, head.length, 0);
      fs.closeSync(fd);
      let names = [];
      try { names = parsePack(head.subarray(0, n)).nodes.flatMap((x) => (x.files ?? []).map((e) => e.name)); } catch { continue; } // file table past the read: not indexed
      for (const nm of names) if (/\.i3i$/i.test(nm) && !ix.has(stemOf(nm))) ix.set(stemOf(nm), path.join(dir, f));
    }
    texIndex.set(dir, ix);
  }
  const f = texIndex.get(dir).get(stemOf(p));
  if (!f) return null;
  if (!holderCache.has(f)) holderCache.set(f, packTextures(fs.readFileSync(f), f));
  return holderCache.get(f).get(p);
}
const lodOf = (P) => P.body.lods.map((l) => ({ l, sk: readSkeleton(P.d, P.scene, P.scene.byId.get(l.skeleton)) })).sort((a, b) => b.sk.bones.length - a.sk.bones.length)[0];

// Does the suit's own mesh hold a face, whatever its HeadType says? = the share of the front of the character's face with a suit
// vertex on it (3 mm). Against the Z cut, V3.24's suits with a female head score 0.42 and up (SantaGuard as P1000: 0.48 / 0.64);
// of the suits worn over a face, the highest is Hitman-FR's mask, 0.07.
const FACE_NEAR = 0.003, FACE_SHARE = 0.25;
const suitFaces = new Map();
function skinnedPoints(P) {
  const { l } = lodOf(P), out = [];
  for (const { va, bone } of collectBodyMeshes(P.d, P.scene, l.root).meshes) {
    if (!va.joints || bone >= 0) continue;
    for (let i = 0; i < va.pos.length; i += 3) out.push([va.pos[i], va.pos[i + 1], va.pos[i + 2]]);
  }
  return out;
}
function bringsFace(suitP, faceP) {
  const key = `${suitP.source}|${faceP.source}`;
  if (!suitFaces.has(key)) {
    const cell = (p) => p.map((v) => Math.floor(v / FACE_NEAR)), grid = new Map(); // the suit's vertices by 3 mm cell
    for (const p of skinnedPoints(suitP)) { const k = cell(p).join(); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(p); }
    const step = [-1, 0, 1], around = step.flatMap((x) => step.flatMap((y) => step.map((z) => [x, y, z])));
    const front = skinnedPoints(faceP).filter((p) => p[1] > 0.05); // i3 space: +y = forward
    const near = front.filter((f) => { const c = cell(f); return around.some((d) => grid.get(c.map((v, i) => v + d[i]).join())?.some((s) => Math.hypot(s[0] - f[0], s[1] - f[1], s[2] - f[2]) < FACE_NEAR)); });
    suitFaces.set(key, near.length / front.length > FACE_SHARE);
  }
  return suitFaces.get(key);
}

// ---- merged GLB ----------------------------------------------------------------------------------------------------
// Bind pose of a piece bone (the piece skeletons are flat: every parent -1, so only their inverse binds place the bones).
const bindOf = (sk, i) => invert(sk.invBind[i]);
// family skeleton (whole-body pack, real hierarchy) + the piece bones it lacks (Bone_*Attach ...): each hung on the family bone
// nearest to it in that piece's bind pose [INFERIDO: no client file gives their parent], local = its bind relative to that bone
function baseSkeleton(fam, parts) {
  const bones = fam.bones.map((b) => ({ name: b.name, parent: b.parent, local: b.local, world: b.world }));
  const ix = new Map(bones.map((b, i) => [b.name, i]));
  for (const { sk } of parts) {
    if (!sk.invBind) continue;
    sk.bones.forEach((b, i) => {
      if (ix.has(b.name)) return;
      const w = bindOf(sk, i), at = w.slice(12, 15);
      let best = null;
      sk.bones.forEach((c, k) => {
        if (!ix.has(c.name) || ix.get(c.name) >= fam.bones.length) return;
        const p = bindOf(sk, k), d = Math.hypot(p[12] - at[0], p[13] - at[1], p[14] - at[2]);
        if (!best || d < best.d) best = { d, k, p };
      });
      if (!best) return;
      const parent = ix.get(sk.bones[best.k].name), local = mul(w, invert(best.p));
      bones.push({ name: b.name, parent, local, world: mul(local, bones[parent].world) });
      ix.set(b.name, bones.length - 1);
    });
  }
  return { bones };
}

// skinned: [{ P }] (bone names = the family's, own bind pose); rigid: [{ P, bone: base bone name, T: matrix | null }];
// dummies: [{ name, bone, local }] (bone = base bone name); fam: the family's whole-body skeleton
function writeMerged(name, { skinned, rigid = [], dummies = [] }, fam, { outDir, glbName }) {
  const parts = skinned.map((s) => ({ ...s, ...lodOf(s.P) }));
  const base = baseSkeleton(fam, parts);
  const boneIx = new Map(base.bones.map((b, i) => [b.name, i]));
  const G = new GLB('pb export-avatar.mjs');
  const J = G.json;
  J.skins = [];
  const mats = materialFactory(G, parts[0].P, path.join(outDir, 'tex'), 'tex');
  const { nodeOf } = addSkeletonNodes(G, base.bones, J.scenes[0].nodes);
  const baseThree = base.bones.map((b) => mul(b.world, AXIS));
  const stats = { tris: 0, keyed: 0, missingBones: new Set() };
  const meshNode = (pname, prims, joints, ibm) => {
    J.skins.push({ name: pname, joints, skeleton: nodeOf[0], inverseBindMatrices: G.accessor(ibm, 'MAT4') });
    J.meshes.push({ name: pname, primitives: prims });
    J.scenes[0].nodes.push(G.node({ name: pname + '_mesh', mesh: J.meshes.length - 1, skin: J.skins.length - 1 }));
  };
  for (const { P, l, sk } of parts) {
    // this piece's joints = its own bones (bound in its own bind pose), mapped by name onto the shared nodes
    const own = sk.bones.map((b) => boneIx.get(b.name));
    sk.bones.forEach((b, i) => { if (own[i] === undefined) stats.missingBones.add(b.name); });
    const joints = own.map((ix) => nodeOf[ix ?? 0]);
    const ibm = new Float32Array(sk.bones.length * 16);
    // the pieces are bound in their own pose (their i3Skeleton inverse binds), not the skeleton's rest pose as whole-body packs are
    const unAxis = invert(AXIS);
    sk.bones.forEach((b, i) => ibm.set(sk.invBind ? mul(unAxis, sk.invBind[i]) : invert(mul(b.world, AXIS)), i * 16));
    const prims = [];
    for (const m of collectBodyMeshes(P.d, P.scene, l.root).meshes) {
      if (TEAMBAND.test(m.name ?? '')) continue;
      let idx;
      try { idx = plainIndices(m); } catch { stats.keyed++; continue; }
      const va = m.va, useSkin = va.joints && m.bone < 0;
      const ranges = m.palettes ? m.palettes.map((b) => ({ idx: idx.subarray(b.first, b.first + b.tris * 3), pal: b.pal })) : [{ idx, pal: null }];
      for (const r of ranges) {
        const jw = useSkin ? (s) => {
          const j = [0, 0, 0, 0], w = [0, 0, 0, 0];
          for (let k = 0; k < 4; k++) { const wk = va.weights[s * 4 + k]; if (wk > 0) { j[k] = r.pal ? r.pal[va.joints[s * 4 + k]] : va.joints[s * 4 + k]; w[k] = wk; } }
          const sum = w[0] + w[1] + w[2] + w[3] || 1;
          return { j, w: w.map((v) => v / sum) };
        } : () => ({ j: [Math.max(0, m.bone), 0, 0, 0], w: [1, 0, 0, 0] });
        const matrix = useSkin ? AXIS : mul(m.local, mul(sk.bones[Math.max(0, m.bone)].world, AXIS));
        const prim = buildPrimitive(G, m, r.idx, { matrix, joints: jw });
        prim.material = mats.get(m.state, P);
        stats.tris += prim.tris; delete prim.tris; delete prim.verts;
        prims.push(prim);
      }
    }
    if (prims.length) meshNode(P.body.name || path.basename(P.source), prims, joints, ibm);
  }
  for (const { P, bone, T } of rigid) {
    const a = boneIx.get(bone);
    if (a === undefined) { stats.missingBones.add(bone); continue; }
    const { l, sk } = lodOf(P);
    // bone k relative to the piece's root dummy (= the attach bone), in the piece's bind pose
    const rel = (k) => (sk.invBind ? mul(bindOf(sk, k), sk.invBind[0]) : mul(sk.bones[k].world, invert(sk.bones[0].world)));
    const prims = [];
    for (const m of collectBodyMeshes(P.d, P.scene, l.root).meshes) {
      let idx;
      try { idx = plainIndices(m); } catch { stats.keyed++; continue; }
      let local = mul(m.local, rel(Math.max(0, m.bone)));
      if (T) local = mul(local, T);
      const prim = buildPrimitive(G, m, idx, { matrix: mul(local, baseThree[a]), joints: () => ({ j: [0, 0, 0, 0], w: [1, 0, 0, 0] }) });
      prim.material = mats.get(m.state, P);
      stats.tris += prim.tris; delete prim.tris; delete prim.verts;
      prims.push(prim);
    }
    // rigid: one joint (the attach bone), bind = that bone's base pose
    if (prims.length) meshNode(path.basename(P.source, '.i3Pack'), prims, [nodeOf[a]], Float32Array.from(invert(baseThree[a])));
  }
  const attach = {};
  for (const d of dummies) {
    const bi = boneIx.get(d.bone);
    if (bi === undefined || attach[d.name]) continue;
    (J.nodes[nodeOf[bi]].children ||= []).push(G.node({ name: d.name, matrix: Array.from(d.local) }));
    attach[d.name] = { bone: d.bone, pos: round(xformPoint(mul(d.local, baseThree[bi]), 0, 0, 0)) };
  }
  J.scenes[0].name = name;
  J.extras = { source: 'merged avatar parts', axes: 'three.js space: Y-up, metres; root node AxisRotate = i3 (x,y,z)->(-x,z,y)', attach };
  if (!stats.tris) throw new Error(`${name}/${glbName}: no plain geometry`);
  const file = path.join(outDir, glbName);
  fs.writeFileSync(file, G.build());
  const check = checkGLB(file);
  if (!check.ok) throw new Error(`${name}/${glbName}: GLB check failed ${check.errors.join('; ')}`);
  return { check, attach, bones: base.bones.length, missingBones: [...stats.missingBones], keyed: stats.keyed, missing: [...mats.missing] };
}

// dummies of a pack's body children, by base bone name
function packDummies(P) {
  const { sk } = lodOf(P);
  return P.body.children.flatMap((c) => collectBodyMeshes(P.d, P.scene, c).dummies).filter((d) => sk.bones[d.bone]).map((d) => ({ name: d.name, bone: sk.bones[d.bone].name, local: d.local }));
}

/** equip/heads/<face>_<cut>.glb: the face of every PartsList character in each cut, skinned on the family skeleton, for the web
 * client to put in place of the character's own when a head item asks for another cut. export-headgear.mjs lists them. */
function exportHeads(C) {
  const outDir = assetPath('equip', 'heads');
  const faces = Object.entries(C).filter(([cname, c]) => c?.PartsList && c.ITEMID && (!ONLY || ONLY.test(cname))).map(([, c]) => c.ResPostName);
  for (const face of new Set(faces)) {
    for (const cut of CUT.filter(Boolean)) {
      const P = piece(src.dir, face, `${face}_${cut}_LOD1`), id = `${face}_${cut}`.toLowerCase();
      if (!P) { console.log(`head ${id}: no scene`); continue; }
      fs.mkdirSync(outDir, { recursive: true });
      try {
        const { check, missing } = writeMerged(id, { skinned: [{ P }] }, lodOf(familyPack(familyOfFace(face))).sk, { outDir, glbName: `${id}.glb` });
        console.log(`head ${id}: ${check.tris} tris${missing.length ? `, missing tex ${missing}` : ''}`);
      } catch (e) {
        fs.rmSync(path.join(outDir, `${id}.glb`), { force: true }); // export-headgear.mjs lists every file there
        console.log(`head ${id}: FAILED ${e.message}`);
      }
    }
  }
}

// ---- characters ----------------------------------------------------------------------------------------------------
const index = json(INDEX);
// whole-body characters (export-batch) win; this tool's own entries are rebuilt
const owned = new Set(index.chars.filter((e) => !e.assembled).flatMap((e) => e.itemIds ?? [e.itemId]).filter(Boolean));
const famEntry = Object.fromEntries(['swat_female', 'swat_male'].map((id) => [id, index.chars.find((e) => e.id === id)]));
const famPack = {};
// the pack batch took the family from: the --fallback client's when this client only has a stub
const familyPack = (family) => famPack[family] ??= loadPack(famEntry[family].pack.replace(/\.i3Pack$/i, ''), { packDir: path.dirname(sourcePath(famEntry[family].source) ?? fail(`no client folder for ${famEntry[family].source}`)) });
const familyOfFace = (face) => (/^F_/.test(face) ? 'swat_female' : 'swat_male');
const entries = [], skipped = [];
const src = { key: path.basename(CLIENT), dir: clientPath('Pack') };
const cf = pefTables().get('Character'), ef = pefTables().get('Equipment');
if (cf && ef) {
  const C = cf.Character ?? {}, E = ef.Equipment ?? ef;
  const equip = new Map();
  for (const [group, o] of Object.entries(E)) for (const [k, v] of Object.entries(o ?? {})) if (v?.ITEMID) equip.set(v.ITEMID, { group, key: k, v });
  for (const [cname, c] of Object.entries(C)) {
    if (!c?.PartsList || !c.ITEMID || owned.has(c.ITEMID) || (ONLY && !ONLY.test(cname))) continue;
    const team = String(c.ITEMID).startsWith('601') ? 'red' : 'blue', T = team === 'red' ? 'Red' : 'Blue';
    const part = (field) => equip.get(c.PartsList[field]);
    const info = (p) => p.v.V2_Info ?? p.v.V1_Info ?? {};
    const res = (p) => info(p)[`ResName_${T}`] ?? info(p).ResPostName ?? null;
    const face = c.ResPostName, family = familyOfFace(face);
    const skin = part('ResDftPartSkin');
    const head = part('ResDftPartHead');
    let cut = CUT[(skin ? skin.v.HeadType : head?.v[`HeadType_${T}`] ?? head?.v.HeadType) ?? 0];
    const want = []; // [pack, 3pv scene, arms scene | null]
    if (skin) want.push([res(skin), `${res(skin)}_LOD1`, `${res(skin)}_LOD0`]);
    else for (const [f, arms] of [['ResDftPartJacket', true], ['ResDftPartPoket', false], ['ResDftPartGlove', true]]) { const p = part(f); if (p) want.push([res(p), `${res(p)}_LOD1`, arms ? `${res(p)}_LOD0` : null]); }
    const suitP = cut && skin && piece(src.dir, res(skin), `${res(skin)}_LOD1`), faceP = suitP && piece(src.dir, face, `${face}_Z_LOD1`); // Z whatever the cut worn: hair would thin the share
    if (faceP && bringsFace(suitP, faceP)) cut = null;
    if (cut) want.push([face, `${face}_${cut}_LOD1`, null]);
    const hide = skin?.v.Common?._Equipment ?? {};
    const rigidWant = SLOTS.map(([f, slot]) => [part(f), slot]).filter(([p, slot]) => p && res(p) && !(skin && hide[slot] === 0));
    const id = slug(cname);
    const sk3 = want.map(([pack, s]) => ({ pack, s, P: piece(src.dir, pack, s) }));
    const lost = sk3.filter((x) => !x.P).map((x) => `${x.pack}:${x.s}`);
    if (lost.length || !sk3.length) { skipped.push({ name: cname, why: `missing ${lost.join(', ')}` }); console.log(`avatar ${cname}: SKIP missing ${lost.join(', ')}`); continue; }
    if (DRY) { console.log(`avatar ${cname} (${src.key}) item=${c.ITEMID} ${team} face=${face}/${cut} pieces=${want.map((w) => w[0]).join('+')} rigid=${rigidWant.map(([p]) => res(p)).join('+')}`); continue; }
    const base = familyPack(family);
    const rigid = [];
    for (const [p] of rigidWant) {
      const P = piece(src.dir, res(p), null);
      if (!P) { console.log(`  ${cname}: no pack ${res(p)}, piece left out`); continue; }
      const root = lodOf(P).sk.bones[0].name, bone = ATTACH.find(([re]) => re.test(root))?.[1];
      if (!bone) { console.log(`  ${cname}: ${res(p)} root ${root} has no attach bone, piece left out`); continue; }
      const tr = p.v.Common?.[`_Transform_${T}`]?.[face] ?? p.v.Common?._Transform?.[face];
      rigid.push({ P, bone, T: tr ? compose(tr.slice(0, 3), [0, 0, 0, 1], [tr[3], tr[3], tr[3]]) : null });
    }
    const outDir = path.join(OUT, id);
    fs.mkdirSync(outDir, { recursive: true });
    const dummies = [...sk3.flatMap((x) => packDummies(x.P)), ...packDummies(base)];
    try {
      const fam = lodOf(base).sk;
      const main = writeMerged(id, { skinned: sk3.map((x) => ({ P: x.P })), rigid, dummies }, fam, { outDir, glbName: 'model.glb' });
      const armsP = want.filter((w) => w[2]).map(([pack, , s]) => piece(src.dir, pack, s)).filter(Boolean);
      // 1PV arms on the family's arms skeleton (its 1PV LOD, export-model.mjs exportChara): the 1PV clips leave some bones
      // unkeyed, and those keep the rest pose of the skeleton the arms are built on. The same attach dummies, by bone name
      // (the 1PV weapon hangs on WeaponPointDummyRight, as in export-model.mjs exportChara)
      const arms = armsP.length ? writeMerged(id, { skinned: armsP.map((P) => ({ P })), dummies }, armsSkeleton(base), { outDir, glbName: 'arms_1pv.glb' }) : null;
      const fe = famEntry[family];
      entries.push({ name: id, source: `${src.key}: ${want.map((w) => w[0]).join(' + ')}`, team, id, client: src.key, sourceVersion: src.key, assembled: true,
        itemId: c.ITEMID, itemName: cname, hp: c.HP ?? null, itemIds: [c.ITEMID], family: fe.family, clipsFrom: fe.id,
        parts: { face: cut ? `${face}_${cut}` : null, skinned: want.map((w) => w[0]), rigid: rigid.map((r) => path.basename(r.P.source, '.i3Pack')) },
        model: `${id}/model.glb`, bones: main.bones, tris: main.check.tris, textures: main.check.images, bounds: main.check.bounds, clips: [],
        physicsSource: fe.source, hitboxes: fe.hitboxes, attach: { ...fe.attach, ...main.attach }, missingTextures: main.missing, keyedGeometriesSkipped: main.keyed,
        ...(main.missingBones.length && { missingBones: main.missingBones }),
        ...(arms && { arms1pv: { model: `${id}/arms_1pv.glb`, bones: arms.bones, tris: arms.check.tris, clips: [] } }) });
      console.log(`avatar ${cname} -> ${id}: ${main.check.tris} tris, ${main.check.images} tex, ${rigid.length} rigid${main.missingBones.length ? `, bones not in body: ${main.missingBones}` : ''}${main.missing.length ? `, missing tex ${main.missing}` : ''}`);
    } catch (e) { skipped.push({ name: cname, why: e.message }); console.log(`avatar ${cname}: FAILED ${e.message}`); }
  }
}
if (!DRY && entries.length) {
  const byId = new Map(index.chars.map((e) => [e.id, e]));
  for (const e of entries) byId.set(e.id, e);
  index.chars = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  index.generated = new Date().toISOString();
  fs.writeFileSync(INDEX, JSON.stringify(index, null, 1));
}
if (cf && ef && !DRY) exportHeads(cf.Character ?? {});
console.log(`avatars: ${entries.length} exported, ${skipped.length} skipped -> ${rel(INDEX)}`);
