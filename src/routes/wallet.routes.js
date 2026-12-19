const express = require('express');
const db = require('../db');
const config = require('../config');
const wallet = require('../wallet');
const mpesa = require('../payments/mpesa');
const cryptoPay = require('../payments/crypto');
const payouts = require('../payments/payouts');
const {
  toCents, normalizePhone, verifySecret, validatePin,
  randomToken, AppError
} = require('../security');
const {
  requireAuth, requireCsrf, asyncHandler, sensitiveLimiter
} = require('../middleware');

const router = express.Router();
router.use(requireAuth, requireCsrf);

const CRYPTO_ASSETS = ['USDT_TRC', 'USDT_ERC', 'BTC', 'ETH'];

function publicDeposit(d) {
  if (!d) return null;
  let meta = {};
  try { meta = JSON.parse(d.meta || '{}'); } catch {}
  return {
    id: d.id,
    amount_cents: d.amount_cents,
    method: d.method,
    status: d.status,
    provider_ref: d.provider_ref,
    address: d.address,
    meta,
    created_at: d.created_at,
    completed_at: d.completed_at
  };
}

function publicWithdrawal(w) {
  return {
    id: w.id,
    amount_cents: w.amount_cents,
    fee_cents: w.fee_cents,
    method: w.method,
    destination: w.destination,
    status: w.status,
    provider_ref: w.provider_ref,
    created_at: w.created_at,
    processed_at: w.processed_at
  };
}

router.get('/balance', (req, res) => {
  res.json({
    balance: wallet.getBalance(req.user.id),
    currency: 'KES',
    serverTime: Date.now()
  });
});

router.get('/transactions', (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  res.json({ transactions: wallet.listTransactions(req.user.id, limit, offset) });
});

router.get('/deposits', (req, res) => {
  res.json({ deposits: wallet.listDeposits(req.user.id).map(publicDeposit) });
});

router.get('/deposits/:id', (req, res, next) => {
  try {
    const d = wallet.getDepositForUser(req.user.id, req.params.id);
    if (!d) throw new AppError('Deposit not found', 404);
    res.json({ deposit: publicDeposit(d) });
  } catch (e) { next(e); }
});

router.get('/withdrawals', (req, res) => {
  res.json({ withdrawals: wallet.listWithdrawals(req.user.id).map(publicWithdrawal) });
});

router.get('/withdrawals/:id', (req, res, next) => {
  try {
    const w = db.prepare('SELECT * FROM withdrawals WHERE id = ? AND user_id = ?')
      .get(req.params.id, req.user.id);
    if (!w) throw new AppError('Withdrawal not found', 404);
    res.json({ withdrawal: publicWithdrawal(w) });
  } catch (e) { next(e); }
});

/* ---------- M-Pesa Deposit ---------- */

router.post('/deposit/mpesa', sensitiveLimiter, asyncHandler(async (req, res) => {
  const { amount, phone, idempotencyKey } = req.body || {};

  const amountCents = toCents(amount);
  if (!Number.isInteger(amountCents) || amountCents < config.minDepositCents || amountCents > config.maxDepositCents) {
    throw new AppError('Invalid deposit amount', 400);
  }

  const phoneNorm = normalizePhone(phone);
  if (!phoneNorm) throw new AppError('Invalid phone number', 400);

  const deposit = wallet.createDeposit({
    userId: req.user.id,
    amountCents,
    method: 'mpesa',
    idempotencyKey,
    meta: { phone: phoneNorm }
  });

  if (deposit.status !== 'pending') {
    return res.json({ deposit: publicDeposit(deposit), message: 'Deposit already processed' });
  }
  if (deposit.checkout_request_id) {
    return res.json({ deposit: publicDeposit(deposit), message: 'STK push already sent' });
  }

  if (config.mockPayments) {
    const checkoutId = 'MOCK-STK-' + randomToken(6).toUpperCase();
    wallet.setDepositProvider(deposit.id, { checkoutRequestId: checkoutId });

    if (config.autoApproveDeposits) {
      setTimeout(() => {
        try {
          wallet.confirmDeposit(deposit.id, 'MOCK' + randomToken(4).toUpperCase());
        } catch (e) {}
      }, 2600);
    }

    return res.json({
      deposit: publicDeposit(wallet.getDepositForUser(req.user.id, deposit.id)),
      message: 'STK push sent (demo). Enter PIN on your phone.'
    });
  }

  const result = await mpesa.stkPush({
    phone: phoneNorm,
    amountKes: Math.round(amountCents / 100),
    accountRef: req.user.id,
    description: 'FLATLINE deposit'
  });

  wallet.setDepositProvider(deposit.id, { checkoutRequestId: result.CheckoutRequestID });

  res.json({
    deposit: publicDeposit(wallet.getDepositForUser(req.user.id, deposit.id)),
    message: result.CustomerMessage || 'STK push sent'
  });
}));

/* ---------- Crypto Deposit ---------- */

router.post('/deposit/crypto', sensitiveLimiter, asyncHandler(async (req, res) => {
  const { asset, amount, idempotencyKey } = req.body || {};

  if (!CRYPTO_ASSETS.includes(asset)) throw new AppError('Unsupported crypto asset', 400);

  const amountCents = toCents(amount);
  if (!Number.isInteger(amountCents) || amountCents < config.minDepositCents) {
    throw new AppError('Minimum deposit is KES 50', 400);
  }
  if (amountCents > config.maxDepositCents) {
    throw new AppError('Maximum deposit is KES 250,000', 400);
  }

  let deposit = wallet.createDeposit({
    userId: req.user.id,
    amountCents,
    method: 'crypto',
    idempotencyKey,
    meta: { asset }
  });

  if (deposit.status !== 'pending') {
    return res.json({ deposit: publicDeposit(deposit) });
  }
  if (deposit.invoice_id) {
    return res.json({ deposit: publicDeposit(deposit) });
  }

  const inv = await cryptoPay.createInvoice({
    asset,
    amountCents,
    userId: req.user.id,
    depositId: deposit.id
  });

  wallet.setDepositProvider(deposit.id, {
    invoiceId: inv.invoiceId,
    address: inv.address,
    meta: {
      asset,
      payAmount: inv.payAmount,
      payCurrency: inv.payCurrency,
      rate: inv.rate
    }
  });

  if (config.mockPayments && config.autoApproveDeposits) {
    setTimeout(() => {
      try {
        wallet.confirmDeposit(deposit.id, 'MOCKCRYPTO' + randomToken(4).toUpperCase());
      } catch (e) {}
    }, 3000);
  }
  res.json({
    deposit: publicDeposit(wallet.getDepositForUser(req.user.id, deposit.id))
  });
}));

/* ---------- Withdrawal ---------- */

router.post('/withdraw', sensitiveLimiter, asyncHandler(async (req, res) => {
  const { amount, method, destination, pin, idempotencyKey } = req.body || {};

  const amountCents = toCents(amount);
  if (!Number.isInteger(amountCents) || amountCents < config.minWithdrawCents) {
    throw new AppError('Minimum withdrawal is KES 1,000', 400);
  }
  if (amountCents > config.maxWithdrawCents) {
    throw new AppError('Maximum withdrawal is KES 250,000', 400);
  }
  
  if (!['mpesa', 'crypto'].includes(method)) throw new AppError('Invalid withdrawal method', 400);
  if (!validatePin(pin)) throw new AppError('PIN must be 4 digits', 400);

  const user = db.prepare('SELECT pin_hash FROM users WHERE id = ?').get(req.user.id);
  const pinOk = await verifySecret(pin, user.pin_hash);
  if (!pinOk) throw new AppError('Invalid PIN', 401, 'INVALID_PIN');

  let dest = String(destination || '').trim();
  if (method === 'mpesa') {
    dest = normalizePhone(dest);
    if (!dest) throw new AppError('Invalid M-Pesa number', 400);
  } else {
    if (dest.length < 20) throw new AppError('Invalid crypto address', 400);
  }

  const w = wallet.createWithdrawal({
    userId: req.user.id,
    amountCents,
    feeCents: config.withdrawalFeeCents,
    method,
    destination: dest,
    idempotencyKey
  });

  if (w.status === 'pending') payouts.processWithdrawal(w);

  res.json({
    withdrawal: publicWithdrawal(w),
    balance: wallet.getBalance(req.user.id)
  });
}));

module.exports = router;