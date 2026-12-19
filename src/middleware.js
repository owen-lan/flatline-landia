const rateLimit = require('express-rate-limit');
const db = require('./db');
const config = require('./config');
const { sha256, safeEqual, AppError } = require('./security');

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

/* ============================================================
   PLAYER AUTH
   ============================================================ */

function requireAuth(req, res, next) {
  const token = req.cookies?.[config.cookieName];
  if (!token) return next(new AppError('Authentication required', 401, 'UNAUTHENTICATED'));

  const tokenHash = sha256(token);
  const row = db.prepare(`
    SELECT s.*, u.username, u.phone, u.status, u.created_at AS user_created_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(tokenHash);

  if (!row) return next(new AppError('Invalid session', 401, 'UNAUTHENTICATED'));

  if (row.expires_at < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return next(new AppError('Session expired', 401, 'UNAUTHENTICATED'));
  }

  if (row.status !== 'active') {
    return next(new AppError('Account suspended', 403, 'ACCOUNT_SUSPENDED'));
  }

  req.user = {
    id: row.user_id,
    username: row.username,
    phone: row.phone,
    created_at: row.user_created_at
  };
  req.session = row;
  req.sessionTokenHash = tokenHash;
  next();
}

function requireCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const token = req.get('x-csrf-token') || '';
  const expected = req.session?.csrf_token || '';
  if (!token || !expected || !safeEqual(token, expected)) {
    return next(new AppError('Invalid CSRF token', 403, 'CSRF_INVALID'));
  }
  next();
}

/* ============================================================
   ADMIN AUTH
   ============================================================ */

function requireAdmin(req, res, next) {
  const token = req.cookies?.[config.admin.cookieName];
  if (!token) return next(new AppError('Admin auth required', 401, 'ADMIN_UNAUTH'));

  const tokenHash = sha256(token);
  const row = db.prepare(`
    SELECT s.*, a.username, a.role, a.status
    FROM admin_sessions s
    JOIN admin_users a ON a.id = s.admin_id
    WHERE s.token_hash = ?
  `).get(tokenHash);

  if (!row) return next(new AppError('Invalid admin session', 401, 'ADMIN_UNAUTH'));

  if (row.expires_at < Date.now()) {
    db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(tokenHash);
    return next(new AppError('Admin session expired', 401, 'ADMIN_UNAUTH'));
  }

  if (row.status !== 'active') {
    return next(new AppError('Admin suspended', 403, 'ADMIN_SUSPENDED'));
  }

  req.admin = { id: row.admin_id, username: row.username, role: row.role };
  req.adminSession = row;
  req.adminSessionTokenHash = tokenHash;
  next();
}

function requireAdminCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const token = req.get('x-csrf-token') || '';
  const expected = req.adminSession?.csrf_token || '';
  if (!token || !expected || !safeEqual(token, expected)) {
    return next(new AppError('Invalid admin CSRF', 403, 'CSRF_INVALID'));
  }
  next();
}

/* ============================================================
   RATE LIMITERS
   ============================================================ */

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 180,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests', code: 'RATE_LIMITED' }
});

const authLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many auth attempts', code: 'RATE_LIMITED' }
});

const sensitiveLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || req.ip,
  message: { error: 'Too many requests', code: 'RATE_LIMITED' }
});

const adminAuthLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many admin auth attempts', code: 'RATE_LIMITED' }
});

/* ============================================================
   ERROR HANDLER
   ============================================================ */

function errorHandler(err, req, res, next) {
  const status = Number(err.status) || 500;
  const code = err.code || 'INTERNAL';
  if (status >= 500) console.error(err);
  res.status(status).json({
    error: status >= 500 ? 'Internal server error' : err.message,
    code
  });
}

/* ============================================================
   EXPORTS — single, complete object
   ============================================================ */

module.exports = {
  asyncHandler,
  requireAuth,
  requireCsrf,
  requireAdmin,
  requireAdminCsrf,
  apiLimiter,
  authLimiter,
  sensitiveLimiter,
  adminAuthLimiter,
  errorHandler
};