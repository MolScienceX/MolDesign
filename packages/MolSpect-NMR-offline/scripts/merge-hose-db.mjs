#!/usr/bin/env node
/**
 * merge-hose-db.mjs —— 合并 build-hose-db.mjs 的分片原始档为最终数据库
 *
 * 用法：node merge-hose-db.mjs <shardDir> <outDir>
 * 输入：shardDir 下所有 c13.shardK.raw.json / h1.shardK.raw.json
 * 输出：outDir/c13.hose.json、outDir/h1.hose.json（查询端直接使用的格式）
 */
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'fs';
import { join } from 'path';

const [, , shardDir, outDir] = process.argv;
if (!shardDir || !outDir) {
  console.error('用法: node merge-hose-db.mjs <shardDir> <outDir>');
  process.exit(1);
}
const MAX_SPHERE = 5;

function finalize(values) {
  const n = values.length;
  if (n === 0) return null;
  let sum = 0, sum2 = 0, min = Infinity, max = -Infinity;
  for (const v of values) {
    sum += v; sum2 += v * v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const mean = sum / n;
  const std = n > 1 ? Math.sqrt(Math.max(0, sum2 / n - mean * mean)) : 0;
  const sorted = [...values].sort((a, b) => a - b);
  const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  return { median, mean, std, min, max, ncs: n };
}

function mergeKind(kind) {
  const merged = Array.from({ length: MAX_SPHERE }, () => new Map());
  const files = readdirSync(shardDir).filter(
    (f) => f.startsWith(`${kind}.shard`) && f.endsWith('.raw.json'),
  );
  for (const f of files) {
    const raw = JSON.parse(readFileSync(join(shardDir, f), 'utf8'));
    for (let s = 0; s < MAX_SPHERE; s++) {
      const table = raw[s] ?? {};
      const into = merged[s];
      for (const [code, arr] of Object.entries(table)) {
        let target = into.get(code);
        if (!target) { target = []; into.set(code, target); }
        for (const v of arr) target.push(v);
      }
    }
  }
  return merged.map((table) => {
    const obj = {};
    for (const [code, values] of table) {
      const f = finalize(values);
      if (f) obj[code] = f;
    }
    return obj;
  });
}

mkdirSync(outDir, { recursive: true });
for (const [kind, out] of [['c13', 'c13.hose.json'], ['h1', 'h1.hose.json']]) {
  const db = mergeKind(kind);
  writeFileSync(join(outDir, out), JSON.stringify(db));
  console.log(`${out}:`, db.map((t, i) => `球${i + 1}:${Object.keys(t).length}`).join(' '));
}
