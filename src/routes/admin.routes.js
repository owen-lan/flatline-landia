const express = require('express');
const db = require('../db');
const config = require('../config');
const wallet = require('../wallet');
const messages = require('../messages');
const engine = require('../game/engine');
const {
  AppError, hashSecret, verifySecret, randomToken,
  sha256, newId, toCents
} = require('../security');
const {
  requireAdmin, requireAdminCsrf, asyncHandler, adminAuthLimiter
} = require('../middleware');

const router = express.Router();

function audit(adminId, action, targetType, targetId, details) {
  db.prepare(`
    INSERT INTO admin_audit (id, admin_id, action, target_type, target_id, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    newId('AUD'), adminId, action,
    targetType || null, targetId || null,
    JSON.stringify(details || {}), Date.now()
  );
}

/* ---------- Auth ---------- */

router.post('/login', adminAuthLimiter, asyncHandler(async (req, res) => {
  const { username, password } = req.body || {};
  const admin = db.prepare('SELECT * FROM admin_users WHERE username = ? COLLATE NOCASE')
    .get(String(username || ''));
  if (!admin) throw new AppError('Invalid credentials', 401);

  const ok = await verifySecret(password, admin.password_hash);
  if (!ok) throw new AppError('Invalid credentials', 401);
  if (admin.status !== 'active') throw new AppError('Admin suspended', 403);

  const token = randomToken(32);
  const tokenHash = sha256(token);
  const csrf = randomToken(24);
  const expiresAt = Date.now() + config.admin.sessionTtlMs;

  db.prepare(`
    INSERT INTO admin_sessions (token_hash, admin_id, csrf_token, ip, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(tokenHash, admin.id, csrf, req.ip || null, Date.now(), expiresAt);

  res.cookie(config.admin.cookieName, token, {
    httpOnly: true, sameSite: 'strict', secure: config.isProd,
    path: '/', maxAge: config.admin.sessionTtlMs
  });

  audit(admin.id, 'login', null, null, { ip: req.ip });

  res.json({
    admin: { id: admin.id, username: admin.username, role: admin.role },
    csrf
  });
}));

router.post('/logout', requireAdmin, requireAdminCsrf, (req, res) => {
  db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(req.adminSessionTokenHash);
  res.clearCookie(config.admin.cookieName, { path: '/' });
  audit(req.admin.id, 'logout', null, null, {});
  res.json({ ok: true });
});

router.get('/me', requireAdmin, (req, res) => {
  res.json({ admin: req.admin, csrf: req.adminSession.csrf_token });
});

/* ---------- All below require admin ---------- */

router.use(requireAdmin, requireAdminCsrf);

router.get('/overview', (req, res) => {
  const users = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  const deposits = db.prepare(`
    SELECT COUNT(*) AS c, COALESCE(SUM(amount_cents),0) AS total
    FROM deposits WHERE status = 'completed'
  `).get();
  const withdrawals = db.prepare(`
    SELECT COUNT(*) AS c, COALESCE(SUM(amount_cents),0) AS total
    FROM withdrawals WHERE status = 'completed'
  `).get();
  const pendingDeposits = db.prepare(`SELECT COUNT(*) AS c FROM deposits WHERE status = 'pending'`).get().c;
  const pendingWithdrawals = db.prepare(`SELECT COUNT(*) AS c FROM withdrawals WHERE status = 'pending'`).get().c;
  const bets = db.prepare(`
    SELECT COUNT(*) AS c, COALESCE(SUM(stake_cents),0) AS total, COALESCE(SUM(payout_cents),0) AS payouts
    FROM bets WHERE status IN ('cashed_out','lost')
  `).get();

  const recentTx = db.prepare(`
    SELECT l.*, u.username
    FROM ledger l
    JOIN users u ON u.id = l.user_id
    ORDER BY l.created_at DESC
    LIMIT 15
  `).all();

  res.json({
    users,
    deposits: { count: deposits.c, totalCents: deposits.total },
    withdrawals: { count: withdrawals.c, totalCents: withdrawals.total },
    pending: { deposits: pendingDeposits, withdrawals: pendingWithdrawals },
    game: {
      bets: bets.c,
      totalStakedCents: bets.total,
      totalPayoutCents: bets.payouts,
      housePL: bets.total - bets.payouts
    },
    recentTx,
    gameState: engine.getAdminState()
  });
});

/* ---------- Users ---------- */

router.get('/users', (req, res) => {
  const q = String(req.query.q || '').trim();
  let rows;
  if (q) {
    const like = `%${q}%`;
    rows = db.prepare(`
      SELECT u.id, u.username, u.phone, u.status, u.created_at,
             b.available_cents, b.locked_cents
      FROM users u
      LEFT JOIN balances b ON b.user_id = u.id
      WHERE u.username LIKE ? OR u.phone LIKE ? OR u.id LIKE ?
      ORDER BY u.created_at DESC LIMIT 50
    `).all(like, like, like);
  } else {
    rows = db.prepare(`
      SELECT u.id, u.username, u.phone, u.status, u.created_at,
             b.available_cents, b.locked_cents
      FROM users u
      LEFT JOIN balances b ON b.user_id = u.id
      ORDER BY u.created_at DESC LIMIT 50
    `).all();
  }
  res.json({ users: rows });
});

router.get('/users/:id', (req, res) => {
  const u = db.prepare('SELECT id, username, phone, status, created_at FROM users WHERE id = ?')
    .get(req.params.id);
  if (!u) throw new AppError('User not found', 404);
  res.json({
    user: u,
    balance: wallet.getBalance(u.id),
    transactions: wallet.listTransactions(u.id, 50, 0),
    rewards: db.prepare('SELECT * FROM rewards WHERE user_id = ? ORDER BY created_at DESC').all(u.id)
  });
});

router.post('/users/:id/credit', asyncHandler(async (req, res) => {
  const { amount, reason } = req.body || {};
  const amountCents = toCents(amount);
  if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > 10000000) {
    throw new AppError('Invalid amount (max KES 100,000)', 400);
  }
  const u = db.prepare('SELECT id FROM users WHERE id = ?').get(req.params.id);
  if (!u) throw new AppError('User not found', 404);

  const tx = wallet.credit(req.params.id, amountCents, {
    type: 'admin_credit', method: 'admin',
    idempotencyKey: `admin:credit:${req.admin.id}:${Date.now()}:${Math.random()}`,
    meta: { reason: reason || '', adminId: req.admin.id }
  });

  audit(req.admin.id, 'user_credit', 'user', req.params.id, { amountCents, reason });

  messages.addMessage({
    userId: req.params.id,
    title: 'Account credited',
    body: `Admin credit: KES ${(amountCents / 100).toLocaleString()}. Reason: ${reason || 'Support adjustment'}`,
    category: 'admin'
  });

  res.json({ tx, balance: wallet.getBalance(req.params.id) });
}));

router.post('/users/:id/debit', asyncHandler(async (req, res) => {
  const { amount, reason } = req.body || {};
  const amountCents = toCents(amount);
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new AppError('Invalid amount', 400);
  }

  const tx = wallet.debit(req.params.id, amountCents, {
    type: 'admin_debit', method: 'admin',
    idempotencyKey: `admin:debit:${req.admin.id}:${Date.now()}:${Math.random()}`,
    meta: { reason: reason || '', adminId: req.admin.id }
  });

  audit(req.admin.id, 'user_debit', 'user', req.params.id, { amountCents, reason });

  messages.addMessage({
    userId: req.params.id,
    title: 'Account debited',
    body: `Admin debit: KES ${(amountCents / 100).toLocaleString()}. Reason: ${reason || 'Support adjustment'}`,
    category: 'admin'
  });

  res.json({ tx, balance: wallet.getBalance(req.params.id) });
}));

/* ---------- Deposits ---------- */

router.get('/deposits', (req, res) => {
  const status = req.query.status || 'all';
  const rows = status === 'all'
    ? db.prepare(`
        SELECT d.*, u.username FROM deposits d
        JOIN users u ON u.id = d.user_id
        ORDER BY d.created_at DESC LIMIT 100
      `).all()
    : db.prepare(`
        SELECT d.*, u.username FROM deposits d
        JOIN users u ON u.id = d.user_id
        WHERE d.status = ? ORDER BY d.created_at DESC LIMIT 100
      `).all(status);
  res.json({ deposits: rows });
});

router.post('/deposits/:id/approve', asyncHandler(async (req, res) => {
  const d = db.prepare('SELECT * FROM deposits WHERE id = ?').get(req.params.id);
  if (!d) throw new AppError('Deposit not found', 404);
  if (d.status !== 'pending') throw new AppError('Deposit is not pending', 409);
  const confirmed = wallet.confirmDeposit(d.id, `ADMIN:${req.admin.id}`);
  audit(req.admin.id, 'deposit_approve', 'deposit', d.id, { amountCents: d.amount_cents });
  res.json({ deposit: confirmed });
}));

router.post('/deposits/:id/reject', asyncHandler(async (req, res) => {
  const { reason } = req.body || {};
  const d = db.prepare('SELECT * FROM deposits WHERE id = ?').get(req.params.id);
  if (!d) throw new AppError('Deposit not found', 404);
  if (d.status !== 'pending') throw new AppError('Deposit is not pending', 409);
  const failed = wallet.failDeposit(d.id, reason || 'Rejected by admin');
  audit(req.admin.id, 'deposit_reject', 'deposit', d.id, { reason });
  res.json({ deposit: failed });
}));

/* ---------- Withdrawals ---------- */

router.get('/withdrawals', (req, res) => {
  const status = req.query.status || 'all';
  const rows = status === 'all'
    ? db.prepare(`
        SELECT w.*, u.username FROM withdrawals w
        JOIN users u ON u.id = w.user_id
        ORDER BY w.created_at DESC LIMIT 100
      `).all()
    : db.prepare(`
        SELECT w.*, u.username FROM withdrawals w
        JOIN users u ON u.id = w.user_id
        WHERE w.status = ? ORDER BY w.created_at DESC LIMIT 100
      `).all(status);
  res.json({ withdrawals: rows });
});

router.post('/withdrawals/:id/approve', asyncHandler(async (req, res) => {
  const w = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(req.params.id);
  if (!w) throw new AppError('Withdrawal not found', 404);
  if (w.status !== 'pending') throw new AppError('Withdrawal is not pending', 409);
  const settled = wallet.settleWithdrawal(w.id, `ADMIN:${req.admin.id}`);
  audit(req.admin.id, 'withdrawal_approve', 'withdrawal', w.id, { amountCents: w.amount_cents });
  res.json({ withdrawal: settled });
}));

router.post('/withdrawals/:id/reject', asyncHandler(async (req, res) => {
  const { reason } = req.body || {};
  const w = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(req.params.id);
  if (!w) throw new AppError('Withdrawal not found', 404);
  if (w.status !== 'pending') throw new AppError('Withdrawal is not pending', 409);
  const failed = wallet.failWithdrawal(w.id, reason || 'Rejected by admin');
  audit(req.admin.id, 'withdrawal_reject', 'withdrawal', w.id, { reason });
  res.json({ withdrawal: failed });
}));

/* ---------- Game control ---------- */

router.get('/game/state', (req, res) => res.json(engine.getAdminState()));

router.post('/game/mode', (req, res) => {
  const { mode } = req.body || {};
  if (!['auto', 'manual'].includes(mode)) throw new AppError('Invalid mode', 400);
  const out = engine.setAdminMode(mode);
  audit(req.admin.id, 'game_mode', null, null, { mode });
  res.json(out);
});

router.post('/game/queue-crash', (req, res) => {
  const { crashPoint } = req.body || {};
  const out = engine.queueForcedCrash(Number(crashPoint), `admin:${req.admin.username}`);
  if (!out.ok) throw new AppError(out.reason, 400);
  audit(req.admin.id, 'game_queue_crash', null, null, { crashPoint });
  res.json(out);
});

router.post('/game/clear-queue', (req, res) => {
  engine.clearQueue();
  audit(req.admin.id, 'game_clear_queue', null, null, {});
  res.json({ ok: true });
});

router.post('/game/force-crash-now', (req, res) => {
  const out = engine.forceCrashNow(`admin:${req.admin.username}`);
  if (!out.ok) throw new AppError(out.reason, 400);
  audit(req.admin.id, 'game_force_crash_now', null, null, { crashPoint: out.crashPoint });
  res.json(out);
});

router.post('/game/force-crash-at', (req, res) => {
  const { crashPoint } = req.body || {};
  const out = engine.forceCrashAt(Number(crashPoint), `admin:${req.admin.username}`);
  if (!out.ok) throw new AppError(out.reason, 400);
  audit(req.admin.id, 'game_force_crash_at', null, null, { crashPoint, result: out });
  res.json(out);
});

router.post('/game/pause', (req, res) => {
  engine.pause();
  audit(req.admin.id, 'game_pause', null, null, {});
  res.json({ ok: true, paused: true });
});

router.post('/game/resume', (req, res) => {
  engine.resume();
  audit(req.admin.id, 'game_resume', null, null, {});
  res.json({ ok: true, paused: false });
});

/* ---------- Broadcast ---------- */

router.post('/broadcast', (req, res) => {
  const { title, body, userId } = req.body || {};
  if (!title || !body) throw new AppError('Title and body required', 400);

  if (userId) {
    const u = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!u) throw new AppError('User not found', 404);
    messages.addMessage({ userId, title: String(title).slice(0, 100), body: String(body).slice(0, 500), category: 'admin' });
    audit(req.admin.id, 'broadcast_user', 'user', userId, { title });
    res.json({ ok: true, sent: 1 });
  } else {
    const users = db.prepare('SELECT id FROM users WHERE status = ?').all('active');
    for (const u of users) {
      messages.addMessage({ userId: u.id, title: String(title).slice(0, 100), body: String(body).slice(0, 500), category: 'admin' });
    }
    audit(req.admin.id, 'broadcast_all', null, null, { title, count: users.length });
    res.json({ ok: true, sent: users.length });
  }
});

/* ---------- Audit ---------- */

router.get('/audit', (req, res) => {
  const rows = db.prepare(`
    SELECT a.*, au.username AS admin_username
    FROM admin_audit a
    LEFT JOIN admin_users au ON au.id = a.admin_id
    ORDER BY a.created_at DESC LIMIT 200
  `).all();
  res.json({ audit: rows });
});

module.exports = router;