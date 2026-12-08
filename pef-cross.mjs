// PBCross weapon.pef joined per ITEMID, for the anim exporters and tools/audit-weapons-cross.mjs.
//
// The ITEMID of each block comes from cross/weapons/weapons.json (lib/cross-weapons.mjs); extracted/pef-cross/br/Weapon.json
// holds the values; a weapon only V3.24 has comes from extracted/pef-v324/br/Weapon.json (pb.src pef-v324:). The 2017 / 3.123
// pefs are not read any more.
import { contentWeapons, crossWeaponBlocks } from './lib/cross-weapons.mjs';

let cache = null;
/** Map ITEMID -> { key, cls (pef group), e (pef block), linked (LinkedToCharaAI), links (every candidate, preferred first), zoomType (_ZoomType) } */
export function pefById() {
  if (cache) return cache;
  cache = new Map();
  const { linked } = contentWeapons(); // V3.24's animation set on shared items (lib/cross-weapons.mjs contentWeapons)
  for (const [id, { key, group, w }] of crossWeaponBlocks()) {
    // links: V3.24's set first, then the block's own; the exporters take the first that names a tree (V3.24 links 202051, the
    // single DesertEagle G E-Sports, to DesertEagle-Dual, which no single-gun tree is named)
    const links = [...new Set([linked.get(id), w.LinkedToCharaAI].filter(Boolean))];
    cache.set(id, { key, cls: group, e: w, linked: links[0] ?? null, links, zoomType: w._ZoomType });
  }
  return cache;
}
