import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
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

    const newOrder = await prisma.order.create({
      data: {
        userId,
        storeId,
        addressId,
        total: parseFloat(total),
        paymentMethod: paymentMethod || 'COD',
        status: 'ORDER_PLACED',
        isPaid: paymentMethod === 'STRIPE',
        orderItems: {
          create: items.map((item) => ({
            productId: item.productId,
            quantity: item.quantity || 1,
            price: parseFloat(item.price),
          })),
        },
      },
      include: {
        orderItems: true,
      },
    });

    return respond({ success: true, data: newOrder }, { status: 201 });
  } catch (error) {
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
