import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { productDummyData } from '@/assets/assets';
import { getCache, setCache, delCache } from '@/lib/redis';
import { recordHttpMetric } from '@/lib/metrics';
import { authenticateRequest } from '@/lib/auth';

export async function GET(request) {
  const start = performance.now();
  const respond = (body, init = {}) => {
    const status = init.status || 200;
    recordHttpMetric('GET', '/api/products', status, (performance.now() - start) / 1000);
    return NextResponse.json(body, init);
  };

  try {
    const { searchParams } = new URL(request.url);
    const category = searchParams.get('category');
    const query = searchParams.get('q');
    const limitParam = searchParams.get('limit');
    const limit = limitParam ? parseInt(limitParam, 10) : undefined;
    const strict = searchParams.get('strict') === 'true';

    const cacheKey = `gocart:products:${category || 'all'}:${query || 'none'}:${limit || 'all'}`;

    // 1. Check Distributed Redis Cache-Aside layer
    const cached = await getCache(cacheKey);
    if (cached) {
      return respond(
        { success: true, source: 'redis-cache', data: cached },
        {
          headers: {
            'X-Cache': 'HIT',
            'X-Cache-Provider': 'Redis-Cache-Aside',
          },
        }
      );
    }

    // 2. Query PostgreSQL via Prisma
    try {
      const whereClause = {};
      if (category && category !== 'All') {
        whereClause.category = category;
      }
      if (query) {
        whereClause.OR = [
          { name: { contains: query, mode: 'insensitive' } },
          { description: { contains: query, mode: 'insensitive' } },
        ];
      }

      const products = await prisma.product.findMany({
        where: whereClause,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          store: {
            select: { id: true, name: true, logo: true },
          },
        },
      });

      await setCache(cacheKey, products, 300);
      return respond(
        { success: true, source: 'postgres', data: products },
        {
          headers: {
            'X-Cache': 'MISS',
            'X-Cache-Provider': 'PostgreSQL',
          },
        }
      );
    } catch (dbError) {
      console.error('Prisma DB query failed:', dbError.message);
      if (strict) {
        return respond(
          { success: false, error: 'Database unavailable', code: 'DB_READ_FAILED' },
          { status: 503 }
        );
      }
    }

    // 3. Explicit degraded-mode fallback for storefront resilience
    let fallback = [...productDummyData];
    if (category && category !== 'All') {
      fallback = fallback.filter((p) => p.category?.toLowerCase() === category.toLowerCase());
    }
    if (query) {
      fallback = fallback.filter((p) => p.name?.toLowerCase().includes(query.toLowerCase()));
    }
    if (limit) {
      fallback = fallback.slice(0, limit);
    }

    return respond(
      { success: true, degraded: true, source: 'static-fallback', data: fallback },
      {
        headers: {
          'X-Cache': 'MISS-FALLBACK',
          'X-Data-Source': 'Static-Fallback',
        },
      }
    );
  } catch (error) {
    return respond(
      { success: false, error: 'Internal Server Error', details: error.message },
      { status: 500 }
    );
  }
}

export async function POST(request) {
  const start = performance.now();
  const respond = (body, init = {}) => {
    const status = init.status || 200;
    recordHttpMetric('POST', '/api/products', status, (performance.now() - start) / 1000);
    return NextResponse.json(body, init);
  };

  try {
    const auth = authenticateRequest(request, ['admin', 'seller']);
    if (!auth.authenticated) {
      return respond({ success: false, error: auth.error }, { status: auth.status });
    }

    const body = await request.json();
    const { name, description, mrp, price, images, category, inStock, stock } = body || {};
    let storeId = auth.user?.storeId || body?.storeId;

    if (!name || price === undefined || price === null || Number.isNaN(Number(price))) {
      return respond(
        { success: false, error: 'Missing or invalid required fields (name, numeric price)' },
        { status: 400 }
      );
    }

    if (!storeId) {
      const firstStore = await prisma.store.findFirst({ select: { id: true } });
      if (!firstStore) {
        return respond(
          { success: false, error: 'No active vendor store found to assign product' },
          { status: 400 }
        );
      }
      storeId = firstStore.id;
    }

    const product = await prisma.product.create({
      data: {
        name: String(name).trim(),
        description: description ? String(description).trim() : '',
        mrp: Number(mrp) || Number(price),
        price: Number(price),
        images:
          Array.isArray(images) && images.length > 0
            ? images
            : ['https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=800'],
        category: category || 'Electronics',
        inStock: inStock !== undefined ? Boolean(inStock) : true,
        stock: stock !== undefined ? Math.max(0, parseInt(stock, 10) || 0) : 50,
        storeId,
      },
    });

    await delCache('gocart:products:*');
    return respond({ success: true, data: product }, { status: 201 });
  } catch (error) {
    console.error('Product creation failed:', error.message);
    const isDbErr = error.code?.startsWith?.('P') || error.name?.includes('Prisma');
    return respond(
      {
        success: false,
        error: isDbErr ? 'Database unavailable — product was not saved' : 'Failed to create product',
        code: isDbErr ? 'DB_WRITE_FAILED' : 'CREATE_FAILED',
      },
      { status: isDbErr ? 503 : 500 }
    );
  }
}

export async function PUT(request) {
  const start = performance.now();
  const respond = (body, init = {}) => {
    const status = init.status || 200;
    recordHttpMetric('PUT', '/api/products', status, (performance.now() - start) / 1000);
    return NextResponse.json(body, init);
  };

  try {
    const auth = authenticateRequest(request, ['admin', 'seller']);
    if (!auth.authenticated) {
      return respond({ success: false, error: auth.error }, { status: auth.status });
    }

    const body = await request.json();
    const { id, name, description, mrp, price, images, category, inStock, stock } = body || {};

    if (!id) {
      return respond({ success: false, error: 'Product id is required for update' }, { status: 400 });
    }

    const existing = await prisma.product.findUnique({ where: { id }, select: { id: true, storeId: true } });
    if (!existing) {
      return respond({ success: false, error: 'Product not found' }, { status: 404 });
    }

    if (auth.user.role === 'seller' && auth.user.storeId && existing.storeId !== auth.user.storeId) {
      return respond({ success: false, error: 'Forbidden: cannot modify another store product' }, { status: 403 });
    }

    const updateData = {};
    if (name !== undefined) updateData.name = String(name).trim();
    if (description !== undefined) updateData.description = String(description).trim();
    if (mrp !== undefined) updateData.mrp = Number(mrp);
    if (price !== undefined) updateData.price = Number(price);
    if (images !== undefined) updateData.images = Array.isArray(images) ? images : [images];
    if (category !== undefined) updateData.category = category;
    if (inStock !== undefined) updateData.inStock = Boolean(inStock);
    if (stock !== undefined) updateData.stock = Math.max(0, parseInt(stock, 10) || 0);

    const updated = await prisma.product.update({
      where: { id },
      data: updateData,
    });

    await delCache('gocart:products:*');
    return respond({ success: true, data: updated });
  } catch (error) {
    console.error('Product update failed:', error.message);
    const isDbErr = error.code?.startsWith?.('P') || error.name?.includes('Prisma');
    return respond(
      {
        success: false,
        error: isDbErr ? 'Database unavailable — update failed' : 'Failed to update product',
        code: isDbErr ? 'DB_WRITE_FAILED' : 'UPDATE_FAILED',
      },
      { status: isDbErr ? 503 : 500 }
    );
  }
}

export async function DELETE(request) {
  const start = performance.now();
  const respond = (body, init = {}) => {
    const status = init.status || 200;
    recordHttpMetric('DELETE', '/api/products', status, (performance.now() - start) / 1000);
    return NextResponse.json(body, init);
  };

  try {
    const auth = authenticateRequest(request, ['admin', 'seller']);
    if (!auth.authenticated) {
      return respond({ success: false, error: auth.error }, { status: auth.status });
    }

    const { searchParams } = new URL(request.url);
    let id = searchParams.get('id');

    if (!id) {
      try {
        const body = await request.json();
        id = body?.id;
      } catch {
        // no body
      }
    }

    if (!id) {
      return respond({ success: false, error: 'Product id is required for deletion' }, { status: 400 });
    }

    const existing = await prisma.product.findUnique({ where: { id }, select: { id: true, storeId: true } });
    if (!existing) {
      return respond({ success: false, error: 'Product not found' }, { status: 404 });
    }

    if (auth.user.role === 'seller' && auth.user.storeId && existing.storeId !== auth.user.storeId) {
      return respond({ success: false, error: 'Forbidden: cannot delete another store product' }, { status: 403 });
    }

    await prisma.$transaction([
      prisma.orderItem.deleteMany({ where: { productId: id } }),
      prisma.rating.deleteMany({ where: { productId: id } }),
      prisma.product.delete({ where: { id } }),
    ]);

    await delCache('gocart:products:*');
    return respond({ success: true, message: `Product ${id} deleted successfully` });
  } catch (error) {
    console.error('Product deletion failed:', error.message);
    const isDbErr = error.code?.startsWith?.('P') || error.name?.includes('Prisma');
    return respond(
      {
        success: false,
        error: isDbErr ? 'Database unavailable — delete failed' : 'Failed to delete product',
        code: isDbErr ? 'DB_WRITE_FAILED' : 'DELETE_FAILED',
      },
      { status: isDbErr ? 503 : 500 }
    );
  }
}
