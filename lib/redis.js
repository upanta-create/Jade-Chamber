import net from 'net';

/**
 * Distributed Cache Layer (Cache-Aside Pattern)
 * Connects to Redis over TCP (RESP2) when REDIS_URL is configured, with automatic
 * non-blocking fallback to an in-memory LRU cache if Redis is unavailable.
 */

const MAX_CACHE_ENTRIES = 500;
const REDIS_TIMEOUT_MS = 1500;

function getCacheState() {
  if (!globalThis.__gocartCacheState) {
    globalThis.__gocartCacheState = {
      store: new Map(),
      stats: {
        hits: 0,
        misses: 0,
        redisConnected: false,
        engine: 'in-memory-fallback',
      },
    };
  }
  return globalThis.__gocartCacheState;
}

function parseRedisUrl(urlStr) {
  try {
    const parsed = new URL(urlStr);
    return {
      host: parsed.hostname || '127.0.0.1',
      port: Number(parsed.port) || 6379,
      password: parsed.password ? decodeURIComponent(parsed.password) : null,
    };
  } catch {
    return null;
  }
}

function encodeRespCommand(args) {
  let out = `*${args.length}\r\n`;
  for (const arg of args) {
    const str = String(arg);
    out += `$${Buffer.byteLength(str, 'utf8')}\r\n${str}\r\n`;
  }
  return out;
}

function parseRespReply(buffer) {
  const str = buffer.toString('utf8');
  if (!str.length) return { done: false };
  const prefix = str[0];
  const firstCrlf = str.indexOf('\r\n');
  if (firstCrlf === -1) return { done: false };

  if (prefix === '+' || prefix === '-' || prefix === ':') {
    const val = str.slice(1, firstCrlf);
    if (prefix === '-') return { done: true, error: new Error(val) };
    return { done: true, value: prefix === ':' ? Number(val) : val };
  }

  if (prefix === '$') {
    const len = Number(str.slice(1, firstCrlf));
    if (len === -1) return { done: true, value: null };
    const start = firstCrlf + 2;
    const end = start + len;
    if (buffer.length < end + 2) return { done: false };
    return { done: true, value: buffer.subarray(start, end).toString('utf8') };
  }

  if (prefix === '*') {
    // Simple support for SCAN [cursor, [keys...]] or multi-bulk arrays
    const lines = str.split('\r\n');
    if (lines.length < 3) return { done: false };
    const count = Number(lines[0].slice(1));
    if (count === -1) return { done: true, value: null };
    // Verify trailing CRLF exists
    if (!str.endsWith('\r\n')) return { done: false };
    const items = [];
    let i = 1;
    while (i < lines.length - 1) {
      const token = lines[i];
      if (token.startsWith('$')) {
        const len = Number(token.slice(1));
        if (len === -1) {
          items.push(null);
          i += 1;
        } else {
          items.push(lines[i + 1]);
          i += 2;
        }
      } else if (token.startsWith('*')) {
        i += 1;
      } else if (token.startsWith(':')) {
        items.push(Number(token.slice(1)));
        i += 1;
      } else {
        i += 1;
      }
    }
    return { done: true, value: items };
  }

  return { done: false };
}

async function execRedisCommand(args) {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) return { ok: false, reason: 'REDIS_URL not configured' };

  const cfg = parseRedisUrl(redisUrl);
  if (!cfg) return { ok: false, reason: 'Invalid REDIS_URL' };

  return new Promise((resolve) => {
    const socket = net.createConnection({ host: cfg.host, port: cfg.port });
    let chunks = [];
    let settled = false;
    let authed = !cfg.password;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(REDIS_TIMEOUT_MS);

    socket.on('connect', () => {
      if (cfg.password) {
        socket.write(encodeRespCommand(['AUTH', cfg.password]));
      } else {
        socket.write(encodeRespCommand(args));
      }
    });

    socket.on('data', (chunk) => {
      chunks.push(chunk);
      const buf = Buffer.concat(chunks);
      const parsed = parseRespReply(buf);
      if (!parsed.done) return;

      if (!authed) {
        if (parsed.error) return finish({ ok: false, reason: parsed.error.message });
        authed = true;
        chunks = [];
        socket.write(encodeRespCommand(args));
        return;
      }

      if (parsed.error) return finish({ ok: false, reason: parsed.error.message });
      finish({ ok: true, value: parsed.value });
    });

    socket.on('timeout', () => finish({ ok: false, reason: 'Redis timeout' }));
    socket.on('error', (err) => finish({ ok: false, reason: err.message }));
  });
}

function getMemoryCache(key) {
  const { store } = getCacheState();
  const entry = store.get(key);
  if (entry) {
    if (entry.expiry > Date.now()) {
      return entry.data;
    }
    store.delete(key);
  }
  return null;
}

function setMemoryCache(key, data, ttlSeconds = 300) {
  const { store } = getCacheState();
  if (store.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = store.keys().next().value;
    if (oldestKey) store.delete(oldestKey);
  }
  store.set(key, {
    data,
    expiry: Date.now() + ttlSeconds * 1000,
  });
}

function delMemoryCache(patternOrKey) {
  const { store } = getCacheState();
  if (patternOrKey.includes('*')) {
    const prefix = patternOrKey.replace('*', '');
    for (const key of store.keys()) {
      if (key.startsWith(prefix)) {
        store.delete(key);
      }
    }
  } else {
    store.delete(patternOrKey);
  }
}

export async function pingRedis() {
  const start = Date.now();
  const res = await execRedisCommand(['PING']);
  const state = getCacheState();
  if (res.ok && res.value === 'PONG') {
    state.stats.redisConnected = true;
    state.stats.engine = 'redis-tcp';
    return { status: 'connected', latencyMs: Date.now() - start };
  }
  state.stats.redisConnected = false;
  state.stats.engine = 'in-memory-fallback';
  return { status: process.env.REDIS_URL ? 'unreachable' : 'unconfigured', latencyMs: null, reason: res.reason };
}

export async function getCache(key) {
  const state = getCacheState();
  const res = await execRedisCommand(['GET', key]);
  if (res.ok) {
    state.stats.redisConnected = true;
    state.stats.engine = 'redis-tcp';
    if (res.value) {
      try {
        state.stats.hits++;
        return JSON.parse(res.value);
      } catch {
        // corrupted JSON fallback
      }
    }
    state.stats.misses++;
    return null;
  }

  state.stats.redisConnected = false;
  state.stats.engine = 'in-memory-fallback';
  const mem = getMemoryCache(key);
  if (mem !== null) {
    state.stats.hits++;
    return mem;
  }
  state.stats.misses++;
  return null;
}

export async function setCache(key, data, ttlSeconds = 300) {
  const state = getCacheState();
  setMemoryCache(key, data, ttlSeconds);

  const res = await execRedisCommand(['SETEX', key, String(ttlSeconds), JSON.stringify(data)]);
  if (res.ok) {
    state.stats.redisConnected = true;
    state.stats.engine = 'redis-tcp';
  } else {
    state.stats.redisConnected = false;
    state.stats.engine = 'in-memory-fallback';
  }
}

export async function delCache(patternOrKey) {
  delMemoryCache(patternOrKey);

  if (patternOrKey.includes('*')) {
    const scanRes = await execRedisCommand(['SCAN', '0', 'MATCH', patternOrKey, 'COUNT', '200']);
    if (scanRes.ok && Array.isArray(scanRes.value)) {
      const keys = scanRes.value.slice(1).filter(Boolean);
      if (keys.length > 0) {
        await execRedisCommand(['DEL', ...keys]);
      }
    }
  } else {
    await execRedisCommand(['DEL', patternOrKey]);
  }
}

export function getCacheStats() {
  const state = getCacheState();
  return {
    ...state.stats,
    totalKeys: state.store.size,
  };
}
