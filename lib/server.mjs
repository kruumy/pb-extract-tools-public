// Item names of the server data (lib/paths.mjs SERVER): system_shop.item_name and system_shop_effects.coupon_name of the DB seed (public
// layout: the pg_dump COPY blocks of db/init/001_init.sql; older layout: the tuples of old/runtime/db-init/*.sql), then
// ItemStatistics.xml <Statistic Id Name> for weapons the seed lacks. The first source to name an id keeps it.
import fs from 'node:fs';
import path from 'node:path';
import { dbInitPath, oldServerPath, serverPath } from './paths.mjs';

/** One COPY block of a pg_dump: rows as arrays of tab-separated fields. */
export function copyRows(sql, table) {
  const i = sql.indexOf(`COPY public.${table} (`);
  if (i < 0) return [];
  const start = sql.indexOf('\n', i) + 1;
  return sql.slice(start, sql.indexOf('\n\\.', start)).split('\n').map((l) => l.split('\t'));
}

/** Item ids of the seed's system_shop rows with item_visible set (public layout); an empty set without that seed. */
export function visibleShopIds() {
  const pub = dbInitPath('001_init.sql');
  if (!fs.existsSync(pub)) return new Set();
  return new Set(copyRows(fs.readFileSync(pub, 'utf8'), 'system_shop').filter((r) => r[8] === 't').map((r) => +r[0]));
}

/** MapStructure.xml (the file Server.Match loads, ';comment' text and <!-- --> ignored as XmlDocument does): Map Id ->
 *  { objects: [{ id, life, animation, needSync, anims?, effects? }], bombs: [[x, y, z]] }. Attribute names as the XML loader reads them. */
export function mapStructure() {
  const attrs = (tag) => Object.fromEntries([...tag.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  const xml = fs.readFileSync(serverPath('runtime', 'Data', 'Match', 'MapStructure.xml'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const maps = {};
  for (const m of xml.matchAll(/<Map\b([^>]*)>([\s\S]*?)<\/Map>/g)) {
    const body = m[2];
    const bombs = [...body.matchAll(/<Bomb\b([^>]*)\/>/g)].map((b) => { const a = attrs(b[1]); return [Number(a.X), Number(a.Y), Number(a.Z)]; });
    const objects = [];
    // <Obj .../> or <Obj ...> <Anims><Sync/></Anims> <DestroyEffects><Effect/></DestroyEffects> </Obj>
    for (const o of body.matchAll(/<Obj\b([^>]*?)(\/>|>([\s\S]*?)<\/Obj>)/g)) {
      const a = attrs(o[1]), inner = o[3] ?? '';
      const obj = { id: Number(a.Id), life: Number(a.Life), animation: Number(a.Animation), needSync: a.NeedSync === 'true' };
      const anims = [...inner.matchAll(/<Sync\b([^>]*)\/>/g)].map((s) => {
        const x = attrs(s[1]);
        return { id: Number(x.Id), duration: Number(x.Date), next: Number(x.Next), otherObj: Number(x.OtherOBJ), otherAnim: Number(x.OtherANIM) };
      });
      const effects = [...inner.matchAll(/<Effect\b([^>]*)\/>/g)].map((e) => { const x = attrs(e[1]); return { id: Number(x.Id), life: Number(x.Percent) }; });
      if (anims.length) obj.anims = anims;
      if (effects.length) obj.effects = effects;
      objects.push(obj);
    }
    maps[attrs(m[1]).Id] = { objects, bombs };
  }
  return maps;
}

let names = null;
/** item id -> [name, source] */
export function shopItemNames() {
  if (names) return names;
  names = {};
  const take = (id, name, src) => { if (id && name?.trim() && !names[id]) names[id] = [name.trim(), src]; };
  const pub = dbInitPath('001_init.sql');
  if (fs.existsSync(pub)) {
    const sql = fs.readFileSync(pub, 'utf8');
    for (const [id, name] of copyRows(sql, 'system_shop')) take(id, name, 'system_shop');
    for (const [id, name] of copyRows(sql, 'system_shop_effects')) take(id, name, 'system_shop_effects');
  }
  const old = oldServerPath('runtime', 'db-init');
  if (fs.existsSync(old)) for (const f of fs.readdirSync(old).filter((x) => x.endsWith('.sql')).sort())
    for (const m of fs.readFileSync(path.join(old, f), 'utf8').matchAll(/\((\d{6,7}), '([^']*)'/g)) take(m[1], m[2], 'system_shop');
  for (const m of fs.readFileSync(serverPath('runtime', 'Data', 'Match', 'ItemStatistics.xml'), 'utf8').matchAll(/<Statistic\s+Id="(\d+)"\s+Name="([^"]*)"/g))
    take(m[1], m[2], 'ItemStatistics.xml');
  return names;
}
