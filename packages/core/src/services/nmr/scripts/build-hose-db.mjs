#!/usr/bin/env node
/**
 * build-hose-db.mjs —— 从带归属的 SDF 构建 HOSE 查表数据库（分片 worker 版）
 *
 * 用法：
 *   node build-hose-db.mjs <input.sd> <outDir> [--shard K --shards N] [--limit M]
 *
 * 多分片并行示例（8 进程）：
 *   for i in 0..7: node build-hose-db.mjs in.sd out --shard i --shards 8
 *   node merge-hose-db.mjs out out-final   # 合并分片
 *
 * 输入：nmrshiftdb2withsignals.sd（或同格式 SDF）。
 *   归属字段格式：
 *     > <Spectrum 13C 0>  →  "shift;0.0Q;atomIndex|..."（0-based molfile 原子序号）
 *     > <Spectrum 1H 3>   →  "shift;0.0;heavyAtomIndex|..."（氢所连重原子序号）
 * 输出（worker 原始档，供 merge 合并）：
 *   <outDir>/c13.shardK.raw.json / h1.shardK.raw.json
 *   结构：5 层球数组，每层 { hoseCode: [shift, ...] }
 *
 * 关键约束：HOSE 码生成必须与查询端（src/hoseEngine.ts）使用同一实现
 * （openchemlib-extended），否则键串不兼容。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import OCLE from 'openchemlib-extended';

const { Molecule, Util } = OCLE;
const MAX_SPHERE = 5;
const MAX_ATOMS = 120; // 巨型分子跳过：对称性计算极慢且对小分子预测无贡献

const [, , inputPath, outDir, ...rest] = process.argv;
function optNum(name, dflt) {
  const i = rest.indexOf(name);
  return i >= 0 ? parseInt(rest[i + 1], 10) : dflt;
}
const SHARD = optNum('--shard', 0);
const SHARDS = optNum('--shards', 1);
const SKIP = optNum('--skip', 0);
const LIMIT = optNum('--limit', Infinity);
if (!inputPath || !outDir) {
  console.error('用法: node build-hose-db.mjs <input.sd> <outDir> [--shard K --shards N] [--skip N] [--limit M]');
  process.exit(1);
}

// 跨分子缓存：oclID → HOSE 码数组（相同环境编码必然产生相同 HOSE 码；
// NMRShiftDB 中大量同系物/重复骨架，命中率可观）。超过上限直接清空重建。
const hoseCache = new Map();
const HOSE_CACHE_MAX = 500_000;
function hoseOf(oclID) {
  let h = hoseCache.get(oclID);
  if (!h) {
    if (hoseCache.size >= HOSE_CACHE_MAX) hoseCache.clear();
    h = Util.getHoseCodesFromDiastereotopicID(oclID, { maxSphereSize: MAX_SPHERE, type: 0 });
    hoseCache.set(oclID, h);
  }
  return h;
}

function newDb() { return Array.from({ length: MAX_SPHERE }, () => new Map()); }
function addToDb(db, hose, shift) {
  for (let s = 1; s <= Math.min(hose.length, MAX_SPHERE); s++) {
    const table = db[s - 1];
    const code = hose[s - 1];
    let arr = table.get(code);
    if (!arr) { arr = []; table.set(code, arr); }
    arr.push(shift);
  }
}
function dumpRaw(db) {
  return db.map((table) => {
    const obj = {};
    for (const [code, arr] of table) obj[code] = arr;
    return obj;
  });
}

function parseRecord(rec) {
  // nmrshiftdb2 导出混用 CRLF/LF 且记录开头可能有多余空行，
  // 会让 OCLE 定长 molfile 解析错位（counts 行必须恰好是第 4 行）→ 重建规范头
  const lines = rec.replace(/\r/g, '').split('\n');
  let first = 0;
  while (first < lines.length && lines[first].trim() === '') first++;
  const tagStart = lines.findIndex((l, i) => i >= first && l.startsWith('>'));
  if (tagStart < 0) return null;
  const headerLines = lines.slice(first, tagStart);
  const countsIdx = headerLines.findIndex((l) => /V2000|V3000/.test(l));
  if (countsIdx < 0) return null;
  const head3 = headerLines.slice(0, countsIdx);
  while (head3.length < 3) head3.unshift('');
  const molfile = [...head3.slice(-3), ...headerLines.slice(countsIdx)].join('\n');
  const fields = {};
  let tag = null, buf = [];
  for (let i = tagStart; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(/^>\s*<([^>]+)>/);
    if (m) {
      if (tag !== null) fields[tag] = buf.join('\n').trim();
      tag = m[1]; buf = [];
    } else if (line.trim() === '') {
      if (tag !== null) { fields[tag] = buf.join('\n').trim(); tag = null; buf = []; }
    } else if (tag !== null) {
      buf.push(line);
    }
  }
  if (tag !== null) fields[tag] = buf.join('\n').trim();
  return { molfile, fields };
}

function parseSpectrum(content) {
  const out = [];
  for (const entry of content.split('|')) {
    if (!entry.trim()) continue;
    const parts = entry.split(';');
    const shift = parseFloat(parts[0]);
    const atomIdx = parseInt(parts[parts.length - 1], 10);
    if (Number.isFinite(shift) && Number.isInteger(atomIdx)) out.push({ shift, atomIdx });
  }
  return out;
}

const sdfText = readFileSync(inputPath, 'utf8');
const records = sdfText.split('$$$$');
console.error(`[shard ${SHARD}/${SHARDS}] 记录数: ${records.length}`);

const dbH = newDb();
const dbC = newDb();
let usedH = 0, usedC = 0, failed = 0, processed = 0, mine = 0, skippedBig = 0;
const t0 = Date.now();

for (const rec of records) {
  if (mine >= LIMIT) break;
  if (!rec.includes('Spectrum 13C') && !rec.includes('Spectrum 1H')) continue;
  const idx = processed++;
  if (idx < SKIP) continue;
  if ((idx - SKIP) % SHARDS !== SHARD) continue;
  mine++;
  try {
    const parsed = parseRecord(rec);
    if (!parsed) { failed++; continue; }
    const { molfile, fields } = parsed;

    const spec13C = Object.keys(fields)
      .filter((k) => /^Spectrum 13C/.test(k))
      .flatMap((k) => parseSpectrum(fields[k]));
    const spec1H = Object.keys(fields)
      .filter((k) => /^Spectrum 1H/.test(k))
      .flatMap((k) => parseSpectrum(fields[k]));
    if (spec13C.length === 0 && spec1H.length === 0) continue;

    const mol = Molecule.fromMolfile(molfile);
    if (mol.getAllAtoms() === 0 || mol.getAllAtoms() > MAX_ATOMS) {
      if (mol.getAllAtoms() > MAX_ATOMS) skippedBig++;
      continue;
    }

    // ----- 13C（无氢分子上分组，与查询端 removeExplicitHydrogens 后一致） -----
    if (spec13C.length > 0) {
      let hasExplicitH = false;
      for (let i = 0; i < mol.getAllAtoms(); i++) {
        if (mol.getAtomLabel(i) === 'H') { hasExplicitH = true; break; }
      }
      if (!hasExplicitH) {
        const diaIDs = mol.getGroupedDiastereotopicAtomIDs();
        const codeByAtom = new Map();
        for (const d of diaIDs) {
          if (d.atomLabel !== 'C') continue;
          const hose = hoseOf(d.oclID);
          for (const a of d.atoms) codeByAtom.set(a, hose);
        }
        let ok = 0;
        for (const { shift, atomIdx } of spec13C) {
          const hose = codeByAtom.get(atomIdx);
          if (hose) { addToDb(dbC, hose, shift); ok++; }
        }
        if (ok > 0) usedC++;
      }
    }

    // ----- 1H（显式加氢后分组；归属按重原子映射到其上各氢的 HOSE 组） -----
    if (spec1H.length > 0) {
      mol.addImplicitHydrogens();
      mol.ensureHelperArrays(Molecule.cHelperNeighbours);
      const diaIDs = mol.getGroupedDiastereotopicAtomIDs();
      const groupByAtom = new Map();
      for (const d of diaIDs) {
        if (d.atomLabel !== 'H') continue;
        const hose = hoseOf(d.oclID);
        for (const a of d.atoms) groupByAtom.set(a, hose);
      }
      // 每个重原子 → 其氢的 HOSE 码（按最深球码去重，避免等价氢重复计数）
      const hoseListByHeavy = new Map();
      for (let i = 0; i < mol.getAllAtoms(); i++) {
        if (mol.getAtomLabel(i) !== 'H') continue;
        const heavy = mol.getConnAtom(i, 0);
        const hose = groupByAtom.get(i);
        if (!hose) continue;
        if (!hoseListByHeavy.has(heavy)) hoseListByHeavy.set(heavy, new Map());
        hoseListByHeavy.get(heavy).set(hose[hose.length - 1], hose);
      }
      let ok = 0;
      for (const { shift, atomIdx } of spec1H) {
        const hoseMap = hoseListByHeavy.get(atomIdx);
        if (!hoseMap) continue;
        for (const hose of hoseMap.values()) { addToDb(dbH, hose, shift); ok++; }
      }
      if (ok > 0) usedH++;
    }
  } catch {
    failed++;
  }
  if (mine % 2000 === 0) {
    console.error(`[shard ${SHARD}] 已处理 ${mine} 条（13C×${usedC}，1H×${usedH}，失败 ${failed}），耗时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  }
}

mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}/c13.shard${SHARD}.raw.json`, JSON.stringify(dumpRaw(dbC)));
writeFileSync(`${outDir}/h1.shard${SHARD}.raw.json`, JSON.stringify(dumpRaw(dbH)));
console.error(`[shard ${SHARD}] 完成：13C×${usedC}，1H×${usedH}，失败 ${failed}，跳过大分子 ${skippedBig}，总耗时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);
