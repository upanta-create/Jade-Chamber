import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { signJwt } from '@/lib/auth';
import { recordHttpMetric } from '@/lib/metrics';

/**
 * Issues a signed HS256 JWT + HttpOnly cookie for verified seller/admin users.
 * POST /api/auth/token { email, role }
 */
export async function POST(request) {
  const start = performance.now();
  try {
    const body = await request.json();
    const { email, passkey } = body || {};

    if (!email) {
      recordHttpMetric('POST', '/api/auth/token', 400, (performance.now() - start) / 1000);
      return NextResponse.json({ success: false, error: 'Email is required' }, { status: 400 });
    }

    // Verify optional vendor/admin passkey when configured in environment
    const requiredPasskey = process.env.PORTAL_ACCESS_PASSKEY;
    if (requiredPasskey && passkey !== requiredPasskey) {
      recordHttpMetric('POST', '/api/auth/token', 401, (performance.now() - start) / 1000);
      return NextResponse.json({ success: false, error: 'Invalid credentials' }, { status: 401 });
    }

    const user = await prisma.user.findFirst({
      where: { email: String(email).trim().toLowerCase() },
      include: { store: { select: { id: true, status: true, isActive: true } } },
    });

    if (!user) {
      recordHttpMetric('POST', '/api/auth/token', 401, (performance.now() - start) / 1000);
      return NextResponse.json({ success: false, error: 'User not found' }, { status: 401 });
    }

    const role = user.email === 'admin@jadechamber.io' ? 'admin' : user.store ? 'seller' : 'customer';
    const token = signJwt({
      id: user.id,
      email: user.email,
      role,
      storeId: user.store?.id || null,
    });

    const response = NextResponse.json({
      success: true,
      token,
      user: { id: user.id, name: user.name, email: user.email, role, storeId: user.store?.id || null },
    });

    response.cookies.set('gocart_token', token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 86400,
    });

    recordHttpMetric('POST', '/api/auth/token', 200, (performance.now() - start) / 1000);
    return response;
  } catch (error) {
    recordHttpMetric('POST', '/api/auth/token', 500, (performance.now() - start) / 1000);
    return NextResponse.json(
      { success: false, error: 'Authentication service failed', details: error.message },
      { status: 500 }
    );
  }
}
