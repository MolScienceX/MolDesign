'use strict'

/**
 * 无 eval 的最短路辅助：替代 `ml-floyd-warshall` + `ml-matrix`。
 *
 * 背景（S03-02）：openchemlib-extended 在加载时会 require `getAllPaths` 与
 * `getConnectivityMatrix`，这两个文件进而 require `ml-matrix@5`；该版本在模块
 * 初始化时用 `eval` 生成运算符方法，在生产 CSP 去掉 `unsafe-eval` 后直接抛
 * EvalError，应用无法启动。
 *
 * MolDesign 的原生功能不使用 `getAllPaths` / `getConnectivityMatrix`，但为保持
 * 扩展方法仍可用，这里用纯 JS 实现等价的最短路（邻接矩阵 → 距离矩阵）。
 */
function allPairsShortestPaths(adjacency) {
  const n = adjacency.length
  const dist = adjacency.map((row) => row.map((value) => (value ? value : Infinity)))
  for (let i = 0; i < n; i += 1) dist[i][i] = 0
  for (let k = 0; k < n; k += 1) {
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < n; j += 1) {
        const through = dist[i][k] + dist[k][j]
        if (through < dist[i][j]) dist[i][j] = through
      }
    }
  }
  return dist.map((row) => row.map((distance) => distance === Infinity ? -1 : distance))
}

module.exports = { allPairsShortestPaths }
