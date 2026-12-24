import { supabase } from '../config/supabase.js';

/**
 * Short-lived in-memory cache for verified admin tokens.
 * Avoids 2 Supabase network calls (auth.getUser + DB role query) on every
 * single admin API request. Cache TTL is 60s — short enough to pick up
 * role changes quickly, long enough to dramatically reduce auth overhead.
 */
const tokenCache = new Map(); // token → { userId, role, expiresAt }
const TOKEN_CACHE_TTL = 60_000; // 60 seconds

// Clean up expired entries every 5 minutes to prevent unbounded memory growth
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of tokenCache) {
    if (now > v.expiresAt) tokenCache.delete(k);
  }
}, 5 * 60_000);

/**
 * Authentication middleware to verify Supabase JWT access tokens
 * and enforce strict administrative role checks.
 */
export async function requireAdmin(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized: Missing or malformed authorization token',
      });
    }

    const token = authHeader.split(' ')[1];

    // Fast path: check the in-memory cache first (avoids 2 Supabase round-trips)
    const cached = tokenCache.get(token);
    if (cached && Date.now() < cached.expiresAt) {
      if (cached.role !== 'admin') {
        return res.status(403).json({
          success: false,
          error: 'Forbidden: Administrative privileges are required',
        });
      }
      req.user = { id: cached.userId };
      return next();
    }

    // Slow path: verify with Supabase Auth
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized: Invalid access token or expired session',
      });
    }

    // Fetch the user profile from database to confirm their administrative privileges
    const { data: profile, error: profileError } = await supabase
      .from('users')
      .select('role')
      .eq('id', user.id)
      .single();

    if (profileError || !profile || profile.role !== 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: Administrative privileges are required',
      });
    }

    // Cache the verified result so subsequent requests skip the Supabase round-trips
    tokenCache.set(token, {
      userId: user.id,
      role: profile.role,
      expiresAt: Date.now() + TOKEN_CACHE_TTL,
    });

    // Attach user information to request object for downstream logging/tracking
    req.user = user;
    next();
  } catch (err) {
    console.error('❌ requireAdmin verification failed:', err);
    return res.status(500).json({
      success: false,
      error: 'Internal Authorization Verification Error',
    });
  }
}
