# 数据库说明

## 来源（v0.2.0，`nmrshiftdb2-20260315-union`）

| 文件 | 内容 | 构成 |
|---|---|---|
| `h1.hose.json` | ¹H HOSE 码 → 化学位移统计（5 层球；球4×10,913，球5×44,479，共 165k 引用，6.2 MB） | 新库重建 + 旧库并集 |
| `c13.hose.json` | ¹³C HOSE 码 → 化学位移统计（5 层球；球4×112,803，球5×154,439，约 40 万引用，33 MB） | 新库重建 + 旧库并集 |

- **新库**：用 `scripts/build-hose-db.mjs` 从 NMRShiftDB **2026-03-15 全量快照**
  （SourceForge `nmrshiftdb2withsignals.sd`，158 MB，58,188 条记录，
  44,660 条带原子归属谱图）重建；13C 跳过带显式氢的记录（避免索引错位），
  跳过 >120 原子的巨型分子。
- **旧库**：cheminfo-js/spectra 仓库发布的 `nmrshiftdb2-1h.json`（完整版）
  与 `nmrshiftdb2-13c.json`（第 5 层按 ncs≥2 裁剪版）。
- **并集规则**（`scripts/combine-dbs.mjs`）：同一 HOSE 码以新库统计为准，
  旧库独有码原样保留以扩大覆盖。两套键均由 openchemlib-extended 同一
  HOSE 实现生成，兼容性已实测（球4 抽样 5000/5000 一致）。

上游数据：[NMRShiftDB](https://nmrshiftdb.nmr.uni-koeln.de/) 开放数据库；
整理格式参考 [cheminfo-js/spectra](https://github.com/cheminfo-js/spectra)（MIT License）。

## 记录格式

JSON 数组，下标 `s-1` 对应第 `s` 层球（1–5）：

```json
[
  { "<hoseCode>": { "median": 116.7, "mean": 95.9, "std": 0, "min": -45.8, "max": 1213, "ncs": 346031 } },
  ...
]
```

- `median`：该 HOSE 环境类别实验化学位移中位数（ppm）——预测值
- `std` / `min` / `max`：离散度统计（精度分级与 UI 提示用）
- `ncs`：实验样本数

## 更新

- 重新自建：见根目录 README「自行重建数据库」一节（需要下载 SDF 快照，本地运行）。
- 仅拉取 cheminfo 旧表：`node scripts/fetch-data.mjs`。

## 许可与引用

数据源自 nmrshiftdb2（https://nmrshiftdb.nmr.uni-koeln.de/ 与 SourceForge 数据目录），按 **nmrshiftdb2 Database License**（基于 ODbL 并附加 4.5 条款）提供，许可全文见同目录 `NMRShiftDB-DATA-LICENSE.txt`。本目录两个 JSON 是由其实质内容提取重排形成的衍生数据库，按相同许可（4.4 相同方式共享）发布；引用请写明 "Contains information from nmrshiftdb2 (www.nmrshiftdb.org), made available under the nmrshiftdb2 Database License"。依赖本数据实现功能的软件须以 OSI 批准许可发布（4.5 条）——MolDesign 的 Apache-2.0 满足。旧表并集部分同样源自 nmrshiftdb2 数据；整理格式参考 cheminfo-js/spectra（MIT，仅覆盖其转换代码）。
