// Character max HP -> data/matchData.json { charaHp: item id -> HP } (the web app's src/gameplay/charaHp.ts): the HP of every
// Character.pef block with an item id, from the character step's cross/config/character.json (ITEMID: the block's own, else
// item-ids.json chara), then batch's chars/index.json for the item ids of a pack with no block of their own (AcidPol = SWAT_Male).
// An id the table lacks plays with 100.
import { assetPath, dataPath } from './lib/paths.mjs';
import { readFileSync, writeFileSync } from "node:fs";

const { Character } = JSON.parse(readFileSync(assetPath('cross', 'config', 'character.json'), "utf8"));
const { chars } = JSON.parse(readFileSync(assetPath('chars', 'index.json'), "utf8"));
const charaHp = {};
for (const c of Object.values(Character)) if (c.ITEMID && c.HP) charaHp[c.ITEMID] = c.HP;
for (const c of chars) if (c.hp) for (const id of c.itemIds ?? []) if (id) charaHp[id] ??= c.hp;
writeFileSync(dataPath("matchData.json"), JSON.stringify({ charaHp }));
console.log(`matchData.json: ${Object.keys(charaHp).length} charas`);
