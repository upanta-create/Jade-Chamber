import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { delCache } from '@/lib/redis';
import { recordHttpMetric } from '@/lib/metrics';

export async function GET(request) {
  const start = performance.now();
  const respond = (body, init = {}) => {
    const status = init.status || 200;
    recordHttpMetric('GET', '/api/orders', status, (performance.now() - start) / 1000);
    return NextResponse.json(body, init);
  };

  try {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('userId');
    const storeId = searchParams.get('storeId');

    const where = {};
    if (userId) where.userId = userId;
    if (storeId) where.storeId = storeId;

    const orders = await prisma.order.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        orderItems: {
          include: { product: { select: { id: true, name: true, price: true, images: true } } },
        },
        address: true,
        store: {
          select: { name: true, logo: true },
        },
      },
    });

    return respond({ success: true, source: 'postgres', data: orders });
  } catch (error) {
    console.error('Prisma orders query failed:', error.message);
    return respond(
      { success: false, error: 'Database unavailable while fetching orders', code: 'DB_READ_FAILED' },
      { status: 503 }
    );
  }
}

export async function POST(request) {
  const start = performance.now();
  const respond = (body, init = {}) => {
    const status = init.status || 200;
    recordHttpMetric('POST', '/api/orders', status, (performance.now() - start) / 1000);
    return NextResponse.json(body, init);
  };

  try {
    const body = await request.json();
    const { userId, storeId, addressId, total, paymentMethod, items } = body || {};

    if (!userId || !storeId || !addressId || !total || !Array.isArray(items) || items.length === 0) {
      return respond(
        { success: false, error: 'Missing required order fields (userId, storeId, addressId, total, items)' },
        { status: 400 }
      );
    }

    // Sort items deterministically by productId to prevent lock-order deadlocks under concurrent checkouts
    const sortedItems = [...items].sort((a, b) => String(a.productId).localeCompare(String(b.productId)));

    const newOrder = await prisma.$transaction(async (tx) => {
      for (const item of sortedItems) {
        const qty = Math.max(1, parseInt(item.quantity, 10) || 1);

        // Acquire PostgreSQL row-level exclusive lock (SELECT ... FOR UPDATE) to prevent overselling races
        const lockedRows = await tx.$queryRaw`
          SELECT id, name, stock, "inStock", price
          FROM "Product"
          WHERE id = ${item.productId}
          FOR UPDATE
        `;

        const product = lockedRows?.[0];
        if (!product) {
          const err = new Error(`Product ${item.productId} not found`);
          err.statusCode = 404;
          err.code = 'PRODUCT_NOT_FOUND';
          throw err;
        }

        if (!product.inStock || product.stock < qty) {
          const err = new Error(`Insufficient stock for "${product.name}" (available: ${product.stock})`);
          err.statusCode = 409;
          err.code = 'INSUFFICIENT_STOCK';
          throw err;
        }

        const remainingStock = product.stock - qty;
        await tx.product.update({
          where: { id: product.id },
          data: {
            stock: remainingStock,
            inStock: remainingStock > 0,
          },
        });
      }

      return tx.order.create({
        data: {
          userId,
          storeId,
          addressId,
          total: parseFloat(total),
          paymentMethod: paymentMethod || 'COD',
          status: 'ORDER_PLACED',
          isPaid: paymentMethod === 'STRIPE',
          orderItems: {
            create: sortedItems.map((item) => ({
              productId: item.productId,
              quantity: Math.max(1, parseInt(item.quantity, 10) || 1),
              price: parseFloat(item.price),
            })),
          },
        },
        include: {
          orderItems: true,
        },
      });
    });

    await delCache('gocart:products:*');
    return respond({ success: true, data: newOrder }, { status: 201 });
  } catch (error) {
    if (error.statusCode === 404 || error.statusCode === 409) {
      return respond(
        { success: false, error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }
    console.error('Order creation failed:', error.message);
    const isDbErr = error.code?.startsWith?.('P') || error.name?.includes('Prisma');
    return respond(
      {
        success: false,
        error: isDbErr ? 'Database unavailable — order was not placed' : 'Failed to process order',
        code: isDbErr ? 'DB_WRITE_FAILED' : 'ORDER_CREATE_FAILED',
      },
      { status: isDbErr ? 503 : 500 }
    );
  }
}
