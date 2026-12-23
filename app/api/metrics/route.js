import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getCacheStats, pingRedis } from '@/lib/redis';
import { renderHttpMetrics } from '@/lib/metrics';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const [counts, redisProbe] = await Promise.all([
      Promise.all([
        prisma.product.count(),
        prisma.store.count(),
        prisma.order.count(),
      ])
        .then(([productCount, storeCount, orderCount]) => ({
          dbUp: 1,
          productCount,
          storeCount,
          orderCount,
        }))
        .catch(() => ({
          dbUp: 0,
          productCount: 0,
          storeCount: 0,
          orderCount: 0,
        })),
      pingRedis(),
    ]);

    const cacheStats = getCacheStats();
    const memoryUsage = process.memoryUsage();
    const httpMetrics = renderHttpMetrics();

    const metrics = [
      httpMetrics,
      '',
      '# HELP gocart_redis_cache_hits_total Total Redis cache hits (Cache-Aside pattern)',
      '# TYPE gocart_redis_cache_hits_total counter',
      `gocart_redis_cache_hits_total ${cacheStats.hits}`,
      '',
      '# HELP gocart_redis_cache_misses_total Total Redis cache misses requiring DB fetch',
      '# TYPE gocart_redis_cache_misses_total counter',
      `gocart_redis_cache_misses_total ${cacheStats.misses}`,
      '',
      '# HELP gocart_db_up PostgreSQL connectivity status (1 = up, 0 = down)',
      '# TYPE gocart_db_up gauge',
      `gocart_db_up ${counts.dbUp}`,
      '',
      '# HELP gocart_redis_up Redis connectivity status (1 = connected, 0 = fallback)',
      '# TYPE gocart_redis_up gauge',
      `gocart_redis_up ${redisProbe.status === 'connected' ? 1 : 0}`,
      '',
      '# HELP gocart_active_products_total Count of listed products in database',
      '# TYPE gocart_active_products_total gauge',
      `gocart_active_products_total ${counts.productCount}`,
      '',
      '# HELP gocart_active_vendors_total Count of verified multi-vendor storefronts',
      '# TYPE gocart_active_vendors_total gauge',
      `gocart_active_vendors_total ${counts.storeCount}`,
      '',
      '# HELP gocart_orders_processed_total Total orders recorded in PostgreSQL',
      '# TYPE gocart_orders_processed_total gauge',
      `gocart_orders_processed_total ${counts.orderCount}`,
      '',
      '# HELP nodejs_heap_used_bytes Process memory heap size in bytes',
      '# TYPE nodejs_heap_used_bytes gauge',
      `nodejs_heap_used_bytes ${memoryUsage.heapUsed}`,
    ].join('\n');

    return new NextResponse(metrics, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
    });
  } catch (error) {
    return new NextResponse('# Error generating metrics', { status: 500 });
  }
}
