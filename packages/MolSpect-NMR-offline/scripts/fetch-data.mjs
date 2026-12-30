#!/usr/bin/env node
/**
 * fetch-data.mjs —— 重新拉取上游 HOSE 数据库
 *
 * 数据源：cheminfo-js/spectra 仓库（MIT），其数据整理自 NMRShiftDB。
 *   1H : nmrshiftdb2-1h.json     （完整版，约 5 MB）
 *   13C: nmrshiftdb2-13c.json    （完整版，约 34 MB；本脚本会按 ncs>=2 裁剪第 5 层）
 *
 * 用法：node scripts/fetch-data.mjs
 */
import { writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const BASE =
  'https://raw.githubusercontent.com/cheminfo-js/spectra/master/packages/nmr-predictor/data';
const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');

async function fetchJson(name) {
  const res = await fetch(`${BASE}/${name}`);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  return res.json();
}

const h1 = await fetchJson('nmrshiftdb2-1h.json');
writeFileSync(join(outDir, 'h1.hose.json'), JSON.stringify(h1));
console.log(`h1.hose.json: ${h1.length} spheres`);

const c13 = await fetchJson('nmrshiftdb2-13c.json');
// 裁剪：第 5 层仅保留 ncs>=2（单样本条目噪声大且占约 40% 体积）
const pruned = c13.slice(0, 4);
const sphere5 = Object.fromEntries(
  Object.entries(c13[4]).filter(([, v]) => v.ncs >= 2),
);
pruned.push(sphere5);
writeFileSync(join(outDir, 'c13.hose.json'), JSON.stringify(pruned));
console.log(`c13.hose.json: sphere5 ${Object.keys(c13[4]).length} -> ${Object.keys(sphere5).length} entries`);
