// item-ids.json: the item ids the Cross client does not number itself ([RECRIADO], frozen; see its _doc).
import fs from 'node:fs';
import path from 'node:path';
import { TOOLS } from './paths.mjs';

/** { chara: name -> id, weapons: id -> "Group/Key", equip: id -> "Category/Key", weaponPacks: "Weapon_<pack>" -> ids } */
export const ITEM_IDS = JSON.parse(fs.readFileSync(path.join(TOOLS, 'item-ids.json'), 'utf8'));
