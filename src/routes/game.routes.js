const express = require('express');
const engine = require('../game/engine');
const wallet = require('../wallet');
const { toCents, AppError } = require('../security');
const { requireAuth, requireCsrf, asyncHandler } = require('../middleware');

const router = express.Router();

router.get('/stream', (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  if (res.flushHeaders) res.flushHeaders();
  res.write('retry: 2000\n\n');
  res.write(`event: state\ndata: ${JSON.stringify(engine.snapshot())}\n\n`);
  engine.addClient(res);
  req.on('close', () => engine.removeClient(res));
});

router.get('/state', (req, res) => res.json(engine.snapshot()));
router.get('/history', (req, res) => res.json({ history: engine.getHistory() }));

router.post('/bet', requireAuth, requireCsrf, asyncHandler(async (req, res) => {
  const { stake, autoCashout } = req.body || {};
  const stakeCents = toCents(stake);

  if (!Number.isInteger(stakeCents) || stakeCents < 2000) {
    throw new AppError('Minimum bet is KES 20', 400);
  }
  if (stakeCents > 2000000) {
    throw new AppError('Maximum bet is KES 20,000', 400);
  }

  const auto = (autoCashout === null || autoCashout === '' || autoCashout === undefined)
    ? null
    : Number(autoCashout);

  if (auto !== null && (!Number.isFinite(auto) || auto < 1.1 || auto > 50)) {
    throw new AppError('Invalid auto cashout', 400);
  }

  const out = engine.placeBet(req.user, stakeCents, auto);
  res.json({ ...out, balance: wallet.getBalance(req.user.id) });
}));

router.post('/cashout', requireAuth, requireCsrf, asyncHandler(async (req, res) => {
  const out = engine.cashout(req.user.id);
  res.json({ ...out, balance: wallet.getBalance(req.user.id) });
}));

router.get('/my-bet', requireAuth, (req, res) => {
  res.json({ bet: engine.getActiveBet(req.user.id) });
});

router.get('/verify/:uid', (req, res, next) => {
  try {
    res.json(engine.verify(req.params.uid));
  } catch (e) { next(e); }
});

module.exports = router;