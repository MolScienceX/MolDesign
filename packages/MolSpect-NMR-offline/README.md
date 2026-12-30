# MolSpect-NMR-offline

MolDesign 的本地核磁预测插件。通过 OpenChemLib 解析结构、合并化学等价原子，再按 HOSE 环境逐层匹配本地数据。预测值仅供参考，请结合实测谱图确认。

- [预测引擎](src/index.ts) · [计算入口](predict.worker.ts) · [结果页](view/page.tsx)
- [谱库来源和处理方法](nmr-data/README.md) · [谱库许可](nmr-data/NMRShiftDB-DATA-LICENSE.txt) · [模块许可](../../build/NMR-MIT.txt)

在仓库根目录运行 `npm run test:nmr` 可测试本地预测。宿主构建时会生成随附包，运行时无需联网。
