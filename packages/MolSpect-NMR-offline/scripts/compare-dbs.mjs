#!/usr/bin/env node
/** compare-dbs.mjs —— 新旧 HOSE 库规模对比
 *  用法: node compare-dbs.mjs <old.json> <new.json>
 */
import { readFileSync } from 'fs';

const [oldPath, newPath] = process.argv.slice(2);
const oldDb = JSON.parse(readFileSync(oldPath, 'utf8'));
const newDb = JSON.parse(readFileSync(newPath, 'utf8'));
console.log('球层 | 旧条目(引用) | 新条目(引用) | 条目增长');
for (let s = 0; s < 5; s++) {
  const o = oldDb[s] ?? {}, nw = newDb[s] ?? {};
  const oRefs = Object.values(o).reduce((a, v) => a + v.ncs, 0);
  const nRefs = Object.values(nw).reduce((a, v) => a + v.ncs, 0);
  const oN = Object.keys(o).length, nN = Object.keys(nw).length;
  console.log(
    `球${s + 1} | ${oN} (${oRefs}) | ${nN} (${nRefs}) | ${((nN / Math.max(oN, 1) - 1) * 100).toFixed(0)}%`,
  );
}
// 新库独有深球码数量（第 4、5 层）
for (const s of [3, 4]) {
  const o = new Set(Object.keys(oldDb[s] ?? {}));
  const only = Object.keys(newDb[s] ?? {}).filter((k) => !o.has(k)).length;
  console.log(`球${s + 1} 新增码: ${only}`);
}
