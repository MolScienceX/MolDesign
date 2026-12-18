/**
 * smoke.test.mjs —— 冒烟测试（node test/smoke.test.mjs）
 *
 * 验证：
 *  1. 8 个常见分子的 1H/13C 预测值落在合理区间
 *  2. 等价原子正确分组（苯 6H 一个信号）
 *  3. 活泼氢被标记且强制 tier 3
 *  4. 精度三级体系输出合法
 *  5. 谱线生成点数与归一化正确
 */
import { strict as assert } from 'assert';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { createRequire } = await import('module');
const require2 = createRequire(import.meta.url);
const { LocalHoseProvider, generateSpectrum } = require2(join(root, 'dist-test/index.js'));

const h1 = JSON.parse(readFileSync(join(root, '../../public/nmr-data/h1.hose.json'), 'utf8'));
const c13 = JSON.parse(readFileSync(join(root, '../../public/nmr-data/c13.hose.json'), 'utf8'));
const provider = new LocalHoseProvider({ h1, c13 });

const CASES = [
  // [smiles, 名称, 13C 预期区间(任一信号命中即可), 1H 预期区间]
  ['CCO', '乙醇', [[15, 20], [55, 62]], [[0.5, 2.0], [3.0, 4.5]]],
  ['c1ccccc1', '苯', [[125, 132]], [[6.5, 8.0]]],
  ['Cc1ccccc1', '甲苯', [[18, 24], [125, 140]], [[1.8, 2.8]]],
  ['CC(C)=O', '丙酮', [[25, 35], [200, 215]], [[1.5, 2.8]]],
  ['CC(=O)O', '乙酸', [[15, 25], [170, 180]], [[1.5, 2.8]]],
  ['c1ccccc1O', '苯酚', [[110, 160]], [[6.0, 8.0]]],
  ['C1CCCCC1', '环己烷', [[25, 30]], [[1.0, 2.0]]],
  ['CC(=O)Oc1ccccc1C(=O)O', '阿司匹林', [[165, 175]], [[6.5, 8.5]]],
];

let failures = 0;
for (const [smiles, name, cRanges, hRanges] of CASES) {
  const pc = await provider.predict({ structure: smiles, nucleus: '13C' });
  const ph = await provider.predict({ structure: smiles, nucleus: '1H' });

  console.log(`\n== ${name} ${smiles}`);
  console.log('  13C:', pc.signals.map(s => `δ${s.delta?.toFixed(1) ?? '—'}(t${s.tier},球${s.sphere},n=${s.stat?.ncs ?? 0})`).join(' '));
  console.log('  1H :', ph.signals.map(s => `δ${s.delta?.toFixed(2) ?? '—'}(t${s.tier},球${s.sphere},n=${s.stat?.ncs ?? 0})${s.labile ? '活泼' : ''}`).join(' '));

  for (const [lo, hi] of cRanges) {
    const ok = pc.signals.some(s => s.delta !== null && s.delta >= lo && s.delta <= hi);
    if (!ok) { console.log(`  ✗ 13C 期望区间 [${lo},${hi}] 无信号命中`); failures++; }
  }
  for (const [lo, hi] of hRanges) {
    const ok = ph.signals.some(s => s.delta !== null && s.delta >= lo && s.delta <= hi);
    if (!ok) { console.log(`  ✗ 1H [${lo},${hi}] 无信号命中`); failures++; }
  }
  for (const s of [...pc.signals, ...ph.signals]) {
    assert.ok([1, 2, 3].includes(s.tier), 'tier 必须是 1/2/3');
    if (s.labile) assert.equal(s.tier, 3, '活泼氢必须为 tier 3');
  }
}

// 苯：6 个等价氢应合并为一个信号
const benzene = await provider.predict({ structure: 'c1ccccc1', nucleus: '1H' });
assert.equal(benzene.signals.length, 1, '苯的 6 个氢应为 1 个信号');
assert.equal(benzene.signals[0].integral, 6, '苯氢积分应为 6');

// 应用经 Indigo 导出的芳香 MOL 使用键类型 4；规范化后不得重复加氢。
const molLines = benzene.displayMolfile.split(/\r?\n/);
const aromaticMol = [
  ...molLines.slice(0, 3),
  '  6  6  0  0  0  0  0  0  0  0999 V2000',
  ...molLines.slice(4, 10),
  ...molLines.slice(16, 22).map(line => `${line.slice(0, 6)}  4${line.slice(9)}`),
  'M  END',
].join('\n');
const aromaticPrediction = await provider.predict({ structure: aromaticMol, nucleus: '1H' });
assert.equal(aromaticPrediction.displayMolfile.split(/\r?\n/)[3].trim().split(/\s+/)[0], '12', '芳香 MOL 应为 6C+6H，不得重复加氢');
assert.equal(aromaticPrediction.signals.length, 1);
assert.equal(aromaticPrediction.signals[0].integral, 6);

// 乙醇：OH 应标记为活泼
const ethanol = await provider.predict({ structure: 'CCO', nucleus: '1H' });
const oh = ethanol.signals.find(s => s.labile);
assert.ok(oh, '乙醇应检出 1 个活泼氢');
assert.equal(oh.tier, 3);

// 谱线生成
const spec = generateSpectrum(ethanol.signals, { points: 1024 });
assert.equal(spec.x.length, 1024);
assert.ok(Math.abs(Math.max(...spec.y) - 1) < 1e-9, '谱线应归一化到 1');
assert.ok(spec.x[0] > spec.x[spec.x.length - 1], '横轴应左大右小');

console.log(failures === 0 ? '\n✔ 全部冒烟测试通过' : `\n✗ ${failures} 个区间断言失败`);
process.exit(failures === 0 ? 0 : 1);
