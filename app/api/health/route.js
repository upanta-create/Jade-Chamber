import { NextResponse } from 'next/server';
import os from 'os';
import prisma from '@/lib/prisma';
import { pingRedis } from '@/lib/redis';
import { recordHttpMetric } from '@/lib/metrics';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const startTime = performance.now();
  const { searchParams } = new URL(request.url);
  const probeType = searchParams.get('probe') || 'liveness';

  let dbStatus = 'disconnected';
  let dbLatencyMs = null;

  try {
    const dbStart = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    dbLatencyMs = Date.now() - dbStart;
    dbStatus = 'connected';
  } catch {
    dbStatus = 'unreachable';
  }

  const redisProbe = await pingRedis();
  const memory = process.memoryUsage();
  const isDbHealthy = dbStatus === 'connected';
  const httpStatus = probeType === 'readiness' && !isDbHealthy ? 503 : 200;

  const healthData = {
    status: !isDbHealthy ? 'degraded' : redisProbe.status !== 'connected' ? 'healthy_cache_fallback' : 'healthy',
    probe: probeType,
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    version: process.env.NEXT_PUBLIC_APP_VERSION || 'v1.0.0',
    releaseChannel: process.env.NEXT_PUBLIC_RELEASE_CHANNEL || 'stable',
    deployment: {
      podName: process.env.HOSTNAME || os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
      nodeVersion: process.version,
    },
    dependencies: {
      database: {
        provider: 'postgresql',
        status: dbStatus,
        latencyMs: dbLatencyMs,
      },
      cache: {
        provider: 'redis',
        status: redisProbe.status,
        latencyMs: redisProbe.latencyMs,
        mode: redisProbe.status === 'connected' ? 'distributed-redis' : 'in-memory-fallback',
      },
    },
    memory: {
      rssMb: Math.round(memory.rss / (1024 * 1024)),
      heapUsedMb: Math.round(memory.heapUsed / (1024 * 1024)),
      heapTotalMb: Math.round(memory.heapTotal / (1024 * 1024)),
    },
    responseTimeMs: Math.round(performance.now() - startTime),
  };

  recordHttpMetric('GET', '/api/health', httpStatus, (performance.now() - startTime) / 1000);

  return NextResponse.json(healthData, {
    status: httpStatus,
    headers: {
      'Cache-Control': 'no-store, max-age=0',
      'X-App-Version': healthData.version,
      'X-Pod-Name': healthData.deployment.podName,
    },
  });
}
