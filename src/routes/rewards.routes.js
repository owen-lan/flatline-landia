const express = require('express');
const db = require('../db');
const wallet = require('../wallet');
const messages = require('../messages');
const { AppError, newId } = require('../security');
const { requireAuth, requireCsrf, asyncHandler } = require('../middleware');

const router = express.Router();
router.use(requireAuth, requireCsrf);

router.get('/', (req, res) => {
  const rewards = db.prepare(`
    SELECT id, kind, code, title, amount_cents, status, expires_at, created_at
    FROM rewards
    WHERE user_id = ?
    ORDER BY created_at DESC
  `).all(req.user.id);
  res.json({ rewards });
});

router.post('/:id/claim', asyncHandler(async (req, res) => {
  const id = req.params.id;
  const r = db.prepare('SELECT * FROM rewards WHERE id = ? AND user_id = ?').get(id, req.user.id);
  if (!r) throw new AppError('Reward not found', 404);
  if (r.status !== 'available') throw new AppError('Reward already claimed or expired', 409);

  if (r.expires_at && r.expires_at < Date.now()) {
    db.prepare('UPDATE rewards SET status = ? WHERE id = ?').run('expired', id);
    throw new AppError('Reward expired', 410);
  }

  const info = db.prepare(`
    UPDATE rewards SET status = 'claimed'
    WHERE id = ? AND user_id = ? AND status = 'available'
  `).run(id, req.user.id);

  if (info.changes !== 1) throw new AppError('Reward already claimed', 409);

  wallet.credit(req.user.id, r.amount_cents, {
    type: r.kind,
    method: 'bonus',
    idempotencyKey: `reward:${id}`,
    meta: { rewardId: id, code: r.code }
  });

  messages.addMessage({
    userId: req.user.id,
    title: `${r.kind === 'gift' ? 'Gift' : 'Bonus'} claimed`,
    body: `${r.title} (${r.code}) credited with KES ${(r.amount_cents / 100).toLocaleString()}.`,
    category: 'bonus'
  });

  res.json({
    reward: { ...r, status: 'claimed' },
    balance: wallet.getBalance(req.user.id)
  });
}));

module.exports = router;