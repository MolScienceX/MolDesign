#!/usr/bin/env node
/** tier-report.mjs —— 用一组测试分子跑 tier 分布，对比新旧数据库 */
import { readFileSync } from 'fs';
import { LocalHoseProvider } from '../dist-test/index.js';

const SMILES = [
  'CCO', 'c1ccccc1', 'Cc1ccccc1', 'CC(C)=O', 'CC(=O)O', 'c1ccccc1O', 'C1CCCCC1',
  'CC(=O)Oc1ccccc1C(=O)O', 'c1ccncc1', 'CCOC(=O)c1ccccc1', 'OCc1ccccc1',
  'c1ccc2ccccc2c1', 'CC(C)C', 'CCCC', 'c1ccc(Cl)cc1', 'OC(=O)c1ccccc1O',
  'Cn1cnc2c1c(=O)n(C)c(=O)n2C', 'CC(C)CC(N)C(=O)O', 'O=C(O)Cc1ccccc1',
  'c1ccc(-c2ccc(-c3ccccc3)cc2)cc1',
];

for (const dbDir of process.argv.slice(2)) {
  const h1 = JSON.parse(readFileSync(`${dbDir}/h1.hose.json`, 'utf8'));
  const c13 = JSON.parse(readFileSync(`${dbDir}/c13.hose.json`, 'utf8'));
  const p = new LocalHoseProvider({ h1, c13 });
  const dist = { '1H': [0, 0, 0, 0], '13C': [0, 0, 0, 0] };
  for (const smi of SMILES) {
    for (const nucleus of ['1H', '13C']) {
      let r;
      try {
        r = await p.predict({ structure: smi, nucleus });
      } catch (e) {
        console.error(`  [跳过] ${smi} ${nucleus}: ${e.message}`);
        continue;
      }
      for (const s of r.signals) dist[nucleus][s.tier - 1]++;
      const noHit = r.signals.filter((s) => s.delta === null).length;
      dist[nucleus][3] += noHit;
    }
  }
  console.log(`${dbDir}:  1H 绿${dist['1H'][0]} 黄${dist['1H'][1]} 红${dist['1H'][2]} 无命中${dist['1H'][3]} | 13C 绿${dist['13C'][0]} 黄${dist['13C'][1]} 红${dist['13C'][2]} 无命中${dist['13C'][3]}`);
}
