#!/usr/bin/env node
/** combine-dbs.mjs —— 新旧 HOSE 库取并集（同码时新库优先）
 *  用法: node combine-dbs.mjs <old.json> <new.json> <out.json>
 *  说明：旧库为 cheminfo 发布的 nmrshiftdb2 静态表；新库为本次从
 *  NMRShiftDB 2026-03-15 快照重建。两套键均由 openchemlib-extended
 *  同一 HOSE 实现生成，已验证兼容（球4 抽样 5000/5000 命中）。
 *  重叠码采用新库统计（更新、引用更多）；旧库独有码原样保留以扩大覆盖。
 */
import { readFileSync, writeFileSync } from 'fs';

const [oldPath, newPath, outPath] = process.argv.slice(2);
const oldDb = JSON.parse(readFileSync(oldPath, 'utf8'));
const newDb = JSON.parse(readFileSync(newPath, 'utf8'));
const merged = [];
for (let s = 0; s < 5; s++) {
  const o = oldDb[s] ?? {}, nw = newDb[s] ?? {};
  const table = { ...o, ...nw };
  merged.push(table);
  const refs = Object.values(table).reduce((a, v) => a + v.ncs, 0);
  console.log(`球${s + 1}: ${Object.keys(table).length} 条目, ${refs} 引用`);
}
writeFileSync(outPath, JSON.stringify(merged));
