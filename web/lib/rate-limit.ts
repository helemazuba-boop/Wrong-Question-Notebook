import { NextRequest, NextResponse } from 'next/server';
import { RATE_LIMIT_CONSTANTS, ENV_VARS } from './constants';
import { getSupabaseCookieProjectRef } from './supabase-config';

/**
 * Rate limiting configuration interface
 */
interface RateLimitConfig {
  windowMs: number; // Time window in milliseconds
  maxRequests: number; // Maximum requests per window
  namespace?: string; // Isolate counters owned by different endpoint classes
  keyGenerator?: (req: NextRequest) => string; // Custom key generator
  skipSuccessfulRequests?: boolean; // Don't count successful requests
  skipFailedRequests?: boolean; // Don't count failed requests
}

interface RateLimitEntry {
  count: number;
  resetTime: number;
}

/**
 * In-memory store for rate limiting
 *
 * PRODUCTION NOTE: This implementation uses an in-memory Map which has limitations:
 * - Not shared across multiple server instances/workers
 * - Lost on server restart
 * - Memory usage grows with unique request sources
 *
 * For production environments with multiple server instances, consider:
 * - Redis with node-rate-limiter-flexible
 * - Upstash Redis for serverless environments
 * - Vercel KV or similar edge-compatible solutions
 * - Rate limiting at the infrastructure level (Cloudflare, AWS WAF, etc.)
 */
const rateLimitStore = new Map<string, RateLimitEntry>();

/**
 * Periodically clean up expired rate limit entries to prevent memory leaks
 * Runs every 5 minutes in the background
 */
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitStore.entries()) {
    if (now > entry.resetTime) {
      rateLimitStore.delete(key);
    }
  }
}, RATE_LIMIT_CONSTANTS.CLEANUP_INTERVAL);

/**
 * Creates a rate limiter middleware with custom configuration
 *
 * @param config - Rate limiting configuration
 * @returns Middleware function that returns null to continue or NextResponse to block
 *
 * @example
 * ```ts
 * const limiter = createRateLimit({
 *   windowMs: 60000, // 1 minute
 *   maxRequests: 10, // 10 requests per minute
 *   keyGenerator: (req) => req.headers.get('x-user-id') || 'anonymous'
 * });
 * ```
 */
export interface RateLimitResult {
  ok: boolean;
  retryAfter: number;
  maxRequests: number;
  resetTime: number;
  count: number;
}

/**
 * Consume one slot from a named rate limit bucket for an explicit key.
 *
 * Unlike createRateLimit, callers that authenticate first (ESP32 device
 * routes) can key the bucket on the authenticated identity instead of
 * something derivable from the raw request.
 */
export function consumeRateLimit(
  namespace: string,
  requesterKey: string,
  config: Pick<RateLimitConfig, 'windowMs' | 'maxRequests'>
): RateLimitResult {
  // A bare IP/user key lets unrelated limiters poison each other. This was
  // especially harmful during device claim: frequent ESP32 poll requests
  // could consume the browser approval endpoint's much smaller auth bucket.
  const key = `rate_limit:${namespace}:${requesterKey}`;
  const now = Date.now();

  let entry = rateLimitStore.get(key);
  if (!entry || now > entry.resetTime) {
    entry = {
      count: 0,
      resetTime: now + config.windowMs,
    };
    rateLimitStore.set(key, entry);
  }

  entry.count++;

  const retryAfter = Math.ceil((entry.resetTime - now) / 1000);
  return {
    ok: entry.count <= config.maxRequests,
    retryAfter,
    maxRequests: config.maxRequests,
    resetTime: entry.resetTime,
    count: entry.count,
  };
}

export function createRateLimit(config: RateLimitConfig) {
  return (req: NextRequest): NextResponse | null => {
    const requesterKey = config.keyGenerator
      ? config.keyGenerator(req)
      : getDefaultKey(req);
    const namespace =
      config.namespace ?? `window-${config.windowMs}-max-${config.maxRequests}`;
    const result = consumeRateLimit(namespace, requesterKey, config);

    if (!result.ok) {
      return new NextResponse(
        JSON.stringify({
          error: 'Too Many Requests',
          message: `Rate limit exceeded. Try again in ${result.retryAfter} seconds.`,
          retryAfter: result.retryAfter,
        }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': result.retryAfter.toString(),
            'X-RateLimit-Limit': config.maxRequests.toString(),
            'X-RateLimit-Remaining': '0',
            'X-RateLimit-Reset': result.resetTime.toString(),
          },
        }
      );
    }

    // Add rate limit headers
    const response = NextResponse.next();
    response.headers.set('X-RateLimit-Limit', config.maxRequests.toString());
    response.headers.set(
      'X-RateLimit-Remaining',
      Math.max(0, config.maxRequests - result.count).toString()
    );
    response.headers.set('X-RateLimit-Reset', result.resetTime.toString());

    return null; // Allow request to proceed
  };
}

/**
 * Generates a rate limit key based on client IP.
 * Falls back to 'unknown' if IP cannot be determined.
 */
function getIpKey(req: NextRequest): string {
  const forwarded = req.headers.get('x-forwarded-for');
  const ip = forwarded ? forwarded.split(',')[0] : 'unknown';
  return `rate_limit:ip:${ip}`;
}

/**
 * Derives the auth-cookie project ref exactly as supabase-js does. This works
 * for both hosted URLs and the self-hosted data.helema.cn endpoint.
 */
function getProjectRef(): string | null {
  const url = process.env[ENV_VARS.SUPABASE_URL];
  if (!url) return null;
  return getSupabaseCookieProjectRef(url);
}

/**
 * Generates a rate limit key based on the authenticated user's ID,
 * extracted from the Supabase JWT cookie. Falls back to IP-based key
 * if no valid auth cookie is found.
 */
export function getUserKey(req: NextRequest): string {
  try {
    const ref = getProjectRef();
    if (!ref) return getIpKey(req);

    const cookieName = `sb-${ref}-auth-token`;
    let token = req.cookies.get(cookieName)?.value;

    // Supabase may chunk large cookies: sb-{ref}-auth-token.0, .1, etc.
    if (!token) {
      const chunks: string[] = [];
      for (let i = 0; ; i++) {
        const chunk = req.cookies.get(`${cookieName}.${i}`)?.value;
        if (!chunk) break;
        chunks.push(chunk);
      }
      if (chunks.length > 0) token = chunks.join('');
    }

    if (!token) return getIpKey(req);

    // Decode JWT payload (base64url) to extract `sub` (user ID).
    // No verification needed -- auth is checked later in requireUser().
    // A forged `sub` only isolates the attacker's own rate limit bucket.
    const payload = token.split('.')[1];
    if (!payload) return getIpKey(req);

    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (decoded.sub) return `rate_limit:user:${decoded.sub}`;
  } catch {
    // Fall through to IP-based key
  }
  return getIpKey(req);
}

/** @deprecated Use getIpKey or getUserKey instead */
function getDefaultKey(req: NextRequest): string {
  return getIpKey(req);
}

/** @internal Test-only helper to reset rate limit state between tests */
export function _resetRateLimitStore() {
  rateLimitStore.clear();
}

type KeyGenerator = (req: NextRequest) => string;

/**
 * Pre-configured rate limiters for common use cases.
 * Each accepts an optional keyGenerator to control how requesters are identified
 * (defaults to IP-based if not provided).
 *
 * - API: General API endpoints (100 req/15min)
 * - File Upload: Upload operations (20 req/hour)
 * - Auth: Authentication attempts (5 req/15min, always IP-based)
 * - Problem Creation: Creating problems (50 req/hour)
 */
/**
 * The browser E2E matrix signs every spec in as one shared account, so the
 * whole serial run consumes a single per-user API bucket and later specs fail
 * with 429. The CI harness raises the ceiling through
 * WQN_E2E_RATE_LIMIT_API_MAX on the isolated Supabase test origin.
 */
function apiRateLimitMaxRequests(): number {
  const override = Number(process.env.WQN_E2E_RATE_LIMIT_API_MAX);
  return process.env.NEXT_PUBLIC_SUPABASE_URL ===
    'https://supabase.e2e.test:8444' &&
    Number.isInteger(override) &&
    override > 0
    ? override
    : RATE_LIMIT_CONSTANTS.CONFIGURATIONS.api.maxRequests;
}

export const createApiRateLimit = (keyGenerator?: KeyGenerator) =>
  createRateLimit({
    ...RATE_LIMIT_CONSTANTS.CONFIGURATIONS.api,
    maxRequests: apiRateLimitMaxRequests(),
    namespace: 'api',
    keyGenerator,
  });
export const createFileUploadRateLimit = (keyGenerator?: KeyGenerator) =>
  createRateLimit({
    ...RATE_LIMIT_CONSTANTS.CONFIGURATIONS.fileUpload,
    namespace: 'file-upload',
    keyGenerator,
  });
export const createAuthRateLimit = () =>
  createRateLimit({
    ...RATE_LIMIT_CONSTANTS.CONFIGURATIONS.auth,
    namespace: 'auth',
  });
export const createProblemCreationRateLimit = (keyGenerator?: KeyGenerator) =>
  createRateLimit({
    ...RATE_LIMIT_CONSTANTS.CONFIGURATIONS.problemCreation,
    namespace: 'problem-creation',
    keyGenerator,
  });
export const createEsp32PollRateLimit = (keyGenerator?: KeyGenerator) =>
  createRateLimit({
    ...RATE_LIMIT_CONSTANTS.CONFIGURATIONS.esp32Poll,
    namespace: 'esp32-poll',
    keyGenerator,
  });
