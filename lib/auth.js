import crypto from 'crypto';

/**
 * Zero-dependency HS256 JWT + API Key authentication utility for Jade Chamber API routes.
 */

const getSecret = () => {
  const secret = process.env.JWT_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret && process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET or NEXTAUTH_SECRET must be set in production');
  }
  return secret || 'jade_chamber_dev_only_secret_change_in_prod';
};

const base64UrlEncode = (input) =>
  Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

const base64UrlDecode = (input) => {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
};

export function signJwt(payload, expiresInSeconds = 86400) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = base64UrlEncode(
    JSON.stringify({
      ...payload,
      iat: now,
      exp: now + expiresInSeconds,
    })
  );
  const signingInput = `${header}.${body}`;
  const signature = crypto
    .createHmac('sha256', getSecret())
    .update(signingInput)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  return `${signingInput}.${signature}`;
}

export function verifyJwt(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, signatureB64] = parts;
  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = crypto
    .createHmac('sha256', getSecret())
    .update(signingInput)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  const sigBuf = Buffer.from(signatureB64);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecode(payloadB64));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

/**
 * Extracts and verifies caller identity from Authorization: Bearer, x-api-key, or gocart_token cookie.
 */
export function authenticateRequest(request, allowedRoles = ['admin', 'seller']) {
  const apiKey = request.headers.get('x-api-key');
  const configuredApiKey = process.env.ADMIN_API_KEY;
  if (apiKey && configuredApiKey) {
    const provided = Buffer.from(apiKey);
    const expected = Buffer.from(configuredApiKey);
    if (provided.length === expected.length && crypto.timingSafeEqual(provided, expected)) {
      return { authenticated: true, user: { id: 'api-key-admin', role: 'admin' } };
    }
    return { authenticated: false, status: 401, error: 'Invalid API key' };
  }

  const authHeader = request.headers.get('authorization');
  let token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!token) {
    const cookieHeader = request.headers.get('cookie') || '';
    const match = cookieHeader.match(/(?:^|;\s*)gocart_token=([^;]+)/);
    if (match) {
      token = decodeURIComponent(match[1]);
    }
  }

  if (!token) {
    return {
      authenticated: false,
      status: 401,
      error: 'Authentication required. Provide Bearer token or valid session cookie.',
    };
  }

  const payload = verifyJwt(token);
  if (!payload) {
    return {
      authenticated: false,
      status: 401,
      error: 'Invalid or expired authentication token.',
    };
  }

  if (allowedRoles.length > 0 && !allowedRoles.includes(payload.role)) {
    return {
      authenticated: false,
      status: 403,
      error: `Insufficient permissions. Required role: ${allowedRoles.join(' or ')}.`,
    };
  }

  return { authenticated: true, user: payload };
}
