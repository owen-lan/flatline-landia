const express = require('express');
const db = require('../db');
const config = require('../config');
const {
  hashSecret, verifySecret, randomToken, sha256, newUserId, newId,
  normalizePhone, validateUsername, validatePassword, validatePin, AppError
} = require('../security');
const messages = require('../messages');
const wallet = require('../wallet');
const { requireAuth, requireCsrf, asyncHandler, authLimiter } = require('../middleware');

const router = express.Router();

function publicUser(u) {
  return { id: u.id, username: u.username, phone: u.phone, created_at: u.created_at };
}

function createSession(userId, req, res) {
  const token = randomToken(32);
  const tokenHash = sha256(token);
  const csrf = randomToken(24);
  const expiresAt = Date.now() + config.sessionTtlMs;

  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, csrf_token, ip, user_agent, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    tokenHash, userId, csrf,
    req.ip || null, req.get('user-agent') || null,
    Date.now(), expiresAt
  );

  res.cookie(config.cookieName, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.isProd,
    path: '/',
    maxAge: config.sessionTtlMs
  });

  return csrf;
}

router.post('/signup', authLimiter, asyncHandler(async (req, res) => {
  const { username, phone, password, pin } = req.body || {};

  if (!validateUsername(username)) {
    throw new AppError('Username must be 3-20 letters, numbers or underscore', 400);
  }
  const phoneNorm = normalizePhone(phone);
  if (!phoneNorm) throw new AppError('Enter a valid Kenyan phone number', 400);
  if (!validatePassword(password)) {
    throw new AppError('Password must be 8+ chars with letters and numbers', 400);
  }
  if (!validatePin(pin)) throw new AppError('PIN must be exactly 4 digits', 400);

  const exists = db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE OR phone = ?')
    .get(username, phoneNorm);
  if (exists) throw new AppError('Username or phone already registered', 409, 'USER_EXISTS');

  const password_hash = await hashSecret(password);
  const pin_hash = await hashSecret(pin);
  const id = newUserId();
  const createdAt = Date.now();

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO users (id, username, phone, password_hash, pin_hash, status, created_at)
      VALUES (?, ?, ?, ?, ?, 'active', ?)
    `).run(id, username, phoneNorm, password_hash, pin_hash, createdAt);

    wallet.ensureBalance(id);

    db.prepare(`
      INSERT INTO rewards (id, user_id, kind, code, title, amount_cents, status, expires_at, created_at)
      VALUES (?, ?, 'bonus', 'WELCOME', 'Welcome Bonus', ?, 'available', ?, ?)
    `).run(
      newId('RW'), id, config.welcomeBonusCents,
      Date.now() + 7 * 24 * 60 * 60 * 1000, Date.now()
    );

    messages.addMessage({
      userId: id,
      title: 'Welcome to FLATLINE',
      body: `Account created. Your user ID is ${id}. Claim your welcome bonus in the Bonuses tab.`,
      category: 'system'
    });
  });
  tx();

  const csrf = createSession(id, req, res);
  res.json({
    user: publicUser({ id, username, phone: phoneNorm, created_at: createdAt }),
    csrf,
    balance: wallet.getBalance(id)
  });
}));

router.post('/login', authLimiter, asyncHandler(async (req, res) => {
  const { identifier, password } = req.body || {};
  const phoneNorm = normalizePhone(identifier);
  const user = db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE OR phone = ?')
    .get(String(identifier || ''), phoneNorm || '');

  if (!user) throw new AppError('Invalid credentials', 401);
  const ok = await verifySecret(password, user.password_hash);
  if (!ok) throw new AppError('Invalid credentials', 401);
  if (user.status !== 'active') throw new AppError('Account suspended', 403);

  const csrf = createSession(user.id, req, res);
  res.json({ user: publicUser(user), csrf, balance: wallet.getBalance(user.id) });
}));

router.get('/me', requireAuth, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({
    user: publicUser(u),
    csrf: req.session.csrf_token,
    balance: wallet.getBalance(u.id)
  });
});

router.post('/logout', requireAuth, requireCsrf, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionTokenHash);
  res.clearCookie(config.cookieName, { path: '/' });
  res.json({ ok: true });
});
/* ---------- Profile ---------- */

router.get('/profile', requireAuth, (req, res) => {
  const u = db.prepare('SELECT id, username, phone, created_at FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: u });
});

router.post('/profile', requireAuth, requireCsrf, asyncHandler(async (req, res) => {
  const { username, phone } = req.body || {};
  const updates = {};

  if (username !== undefined && username !== null && String(username).trim() !== '') {
    const u = String(username).trim();
    if (!validateUsername(u)) throw new AppError('Username must be 3-20 letters, numbers or underscore', 400);
    const exists = db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE AND id != ?')
      .get(u, req.user.id);
    if (exists) throw new AppError('Username already taken', 409);
    updates.username = u;
  }

  if (phone !== undefined && phone !== null && String(phone).trim() !== '') {
    const p = normalizePhone(phone);
    if (!p) throw new AppError('Invalid phone number', 400);
    const exists = db.prepare('SELECT id FROM users WHERE phone = ? AND id != ?').get(p, req.user.id);
    if (exists) throw new AppError('Phone already registered', 409);
    updates.phone = p;
  }

  if (Object.keys(updates).length === 0) throw new AppError('Nothing to update', 400);

  const fields = Object.keys(updates).map((k) => `${k} = ?`).join(', ');
  const values = [...Object.values(updates), req.user.id];
  db.prepare(`UPDATE users SET ${fields} WHERE id = ?`).run(...values);

  const out = db.prepare('SELECT id, username, phone, created_at FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: out });
}));

router.post('/change-password', requireAuth, requireCsrf, asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!validatePassword(newPassword)) {
    throw new AppError('New password must be 8+ chars with letters and numbers', 400);
  }
  const u = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  const ok = await verifySecret(currentPassword, u.password_hash);
  if (!ok) throw new AppError('Current password is incorrect', 401, 'WRONG_PASSWORD');

  const newHash = await hashSecret(newPassword);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, req.user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?')
    .run(req.user.id, req.sessionTokenHash);

  messages.addMessage({
    userId: req.user.id,
    title: 'Password changed',
    body: 'Your password was changed. All other sessions were logged out.',
    category: 'security'
  });

  res.json({ ok: true });
}));

router.post('/change-pin', requireAuth, requireCsrf, asyncHandler(async (req, res) => {
  const { currentPin, newPin } = req.body || {};
  if (!validatePin(newPin)) throw new AppError('New PIN must be 4 digits', 400);
  const u = db.prepare('SELECT pin_hash FROM users WHERE id = ?').get(req.user.id);
  const ok = await verifySecret(currentPin, u.pin_hash);
  if (!ok) throw new AppError('Current PIN is incorrect', 401, 'WRONG_PIN');

  const newHash = await hashSecret(newPin);
  db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(newHash, req.user.id);

  messages.addMessage({
    userId: req.user.id,
    title: 'Transaction PIN changed',
    body: 'Your transaction PIN was changed. If this was not you, contact support immediately.',
    category: 'security'
  });

  res.json({ ok: true });
}));
module.exports = router;