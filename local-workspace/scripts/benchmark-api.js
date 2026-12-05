const { performance } = require("node:perf_hooks");

const baseUrl = (process.env.API_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const concurrency = Number(process.env.CONCURRENCY || 20);
const requests = Number(process.env.REQUESTS || 200);
const path = process.env.API_PATH || "/";

async function once() {
  const start = performance.now();
  const response = await fetch(`${baseUrl}${path}`);
  await response.arrayBuffer();
  return {
    ok: response.ok,
    status: response.status,
    ms: performance.now() - start,
  };
}

async function worker(results) {
  while (results.length < requests) {
    try {
      results.push(await once());
    } catch (error) {
      results.push({ ok: false, status: 0, ms: 0, error: error.message });
    }
  }
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(sorted.length - 1, index))];
}

(async () => {
  const results = [];
  const start = performance.now();
  await Promise.all(Array.from({ length: concurrency }, () => worker(results)));
  const wallMs = performance.now() - start;
  const latencies = results.filter((result) => result.ms > 0).map((result) => result.ms);
  const successes = results.filter((result) => result.ok).length;

  console.log(JSON.stringify({
    target: `${baseUrl}${path}`,
    requests: results.length,
    concurrency,
    wallMs: Number(wallMs.toFixed(2)),
    requestsPerSec: Number((results.length / (wallMs / 1000)).toFixed(2)),
    successRate: Number((successes / results.length).toFixed(4)),
    errorRate: Number(((results.length - successes) / results.length).toFixed(4)),
    latencyMs: {
      avg: Number((latencies.reduce((sum, value) => sum + value, 0) / Math.max(1, latencies.length)).toFixed(2)),
      p50: Number(percentile(latencies, 50).toFixed(2)),
      p95: Number(percentile(latencies, 95).toFixed(2)),
      p99: Number(percentile(latencies, 99).toFixed(2)),
    },
    statuses: results.reduce((acc, result) => {
      acc[result.status] = (acc[result.status] || 0) + 1;
      return acc;
    }, {}),
  }, null, 2));
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
