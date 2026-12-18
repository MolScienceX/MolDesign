import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const reportPath = path.resolve('test-results/playwright-report.json')
const report = JSON.parse(readFileSync(reportPath, 'utf8'))
const counts = { expected: 0, unexpected: 0, flaky: 0, skipped: 0 }

function bucket(test) {
  const results = test.results ?? []
  const last = results.at(-1)
  // Playwright 的 test.status 已经把重试结果归并好：expected / flaky / skipped / unexpected。
  if (test.status === 'expected') return 'expected'
  if (test.status === 'flaky') return 'flaky'
  if (test.status === 'skipped') return 'skipped'
  if (test.status === 'unexpected') return 'unexpected'
  if (!last) return 'skipped'
  if (last.status === 'passed') return 'expected'
  if (last.status === 'skipped') return 'skipped'
  return 'unexpected'
}

function visit(suite) {
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests ?? []) {
      counts[bucket(test)] += 1
    }
  }
  for (const child of suite.suites ?? []) visit(child)
}

report.suites.forEach(visit)
const total = Object.values(counts).reduce((sum, value) => sum + value, 0)
const output = { ...counts, total, source: reportPath }
writeFileSync('test-results/playwright-counts.json', JSON.stringify(output, null, 2))
console.log(JSON.stringify(output))
if (counts.unexpected > 0 || total === 0) process.exitCode = 1
