/**
 * In-process Prometheus metrics registry for Jade Chamber (Next.js App Router).
 * Uses globalThis singleton so route handlers share counters & histograms across requests.
 */

const HISTOGRAM_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

function getStore() {
  if (!globalThis.__gocartMetrics) {
    globalThis.__gocartMetrics = {
      requestsTotal: new Map(), // key: `${method}|${route}|${status}` -> count
      durationHist: new Map(),  // key: `${method}|${route}` -> { buckets: number[], sum: number, count: number }
    };
  }
  return globalThis.__gocartMetrics;
}

/**
 * Record an observed HTTP request's status and duration.
 */
export function recordHttpMetric(method, route, status, durationSeconds) {
  const store = getStore();
  const safeMethod = String(method || 'GET').toUpperCase();
  const safeRoute = String(route || '/unknown');
  const safeStatus = String(status || 200);

  const reqKey = `${safeMethod}|${safeRoute}|${safeStatus}`;
  store.requestsTotal.set(reqKey, (store.requestsTotal.get(reqKey) || 0) + 1);

  const histKey = `${safeMethod}|${safeRoute}`;
  let entry = store.durationHist.get(histKey);
  if (!entry) {
    entry = {
      buckets: new Array(HISTOGRAM_BUCKETS.length).fill(0),
      sum: 0,
      count: 0,
    };
    store.durationHist.set(histKey, entry);
  }

  const dur = Number.isFinite(durationSeconds) && durationSeconds >= 0 ? durationSeconds : 0;
  for (let i = 0; i < HISTOGRAM_BUCKETS.length; i++) {
    if (dur <= HISTOGRAM_BUCKETS[i]) {
      entry.buckets[i] += 1;
    }
  }
  entry.sum += dur;
  entry.count += 1;
}

/**
 * Render all HTTP metrics in Prometheus text exposition format (v0.0.4).
 */
export function renderHttpMetrics() {
  const store = getStore();
  const lines = [
    '# HELP http_requests_total Total number of HTTP requests processed by Jade Chamber',
    '# TYPE http_requests_total counter',
  ];

  for (const [key, value] of store.requestsTotal.entries()) {
    const [method, route, status] = key.split('|');
    lines.push(
      `http_requests_total{service="gocart",method="${method}",route="${route}",status="${status}"} ${value}`
    );
  }

  lines.push('');
  lines.push('# HELP http_request_duration_seconds HTTP request latency histogram in seconds');
  lines.push('# TYPE http_request_duration_seconds histogram');

  for (const [key, entry] of store.durationHist.entries()) {
    const [method, route] = key.split('|');
    for (let i = 0; i < HISTOGRAM_BUCKETS.length; i++) {
      lines.push(
        `http_request_duration_seconds_bucket{service="gocart",method="${method}",route="${route}",le="${HISTOGRAM_BUCKETS[i]}"} ${entry.buckets[i]}`
      );
    }
    lines.push(
      `http_request_duration_seconds_bucket{service="gocart",method="${method}",route="${route}",le="+Inf"} ${entry.count}`
    );
    lines.push(
      `http_request_duration_seconds_sum{service="gocart",method="${method}",route="${route}"} ${entry.sum.toFixed(6)}`
    );
    lines.push(
      `http_request_duration_seconds_count{service="gocart",method="${method}",route="${route}"} ${entry.count}`
    );
  }

  return lines.join('\n');
}
