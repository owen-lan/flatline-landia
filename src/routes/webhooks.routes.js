const express = require('express');
const db = require('../db');
const config = require('../config');
const wallet = require('../wallet');
const { verifyNowPaymentsSignature } = require('../payments/crypto');

const router = express.Router();

/* ---------- M-Pesa STK Callback ---------- */

router.post('/mpesa/:secret', (req, res) => {
  if (req.params.secret !== config.mpesa.callbackSecret) return res.status(404).end();

  try {
    const cb = req.body?.Body?.stkCallback;
    if (!cb) return res.json({ ResultCode: 0, ResultDesc: 'Accepted' });

    const checkoutId = cb.CheckoutRequestID;
    const deposit = wallet.findDepositByCheckout(checkoutId);

    if (deposit && deposit.status === 'pending') {
      if (cb.ResultCode === 0) {
        const items = cb.CallbackMetadata?.Item || [];
        const get = (name) => items.find((i) => i.Name === name)?.Value;
        const amount = Number(get('Amount'));
        const receipt = get('MpesaReceiptNumber') || `MPESA${checkoutId}`;

        if (Number.isFinite(amount) && Math.round(amount * 100) === deposit.amount_cents) {
          wallet.confirmDeposit(deposit.id, String(receipt));
        } else {
          wallet.failDeposit(deposit.id, 'Amount mismatch');
        }
      } else {
        wallet.failDeposit(deposit.id, cb.ResultDesc || 'Cancelled');
      }
    }
  } catch (e) {
    console.error('mpesa webhook error', e);
  }

  res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
});

/* ---------- M-Pesa B2C Result ---------- */

router.post('/mpesa/b2c/result/:secret', (req, res) => {
  if (req.params.secret !== config.mpesa.b2c.resultSecret) return res.status(404).end();

  try {
    const result = req.body?.Result;
    if (result) {
      const conv = result.ConversationID;
      const w = db.prepare('SELECT * FROM withdrawals WHERE provider_ref = ? AND method = ?')
        .get(conv, 'mpesa');

      if (w && w.status === 'pending') {
        if (Number(result.ResultCode) === 0) {
          wallet.settleWithdrawal(w.id, result.TransactionID || conv);
        } else {
          wallet.failWithdrawal(w.id, result.ResultDesc || 'B2C failed');
        }
      }
    }
  } catch (e) {
    console.error('b2c webhook error', e);
  }

  res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
});

router.post('/mpesa/b2c/timeout/:secret', (req, res) => {
  if (req.params.secret !== config.mpesa.b2c.resultSecret) return res.status(404).end();
  // Log for reconciliation; do not auto-fail in production
  console.warn('B2C timeout', req.body);
  res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
});

/* ---------- Crypto IPN ---------- */

router.post('/crypto', (req, res) => {
  const sig = req.get('x-nowpayments-sig');
  if (!verifyNowPaymentsSignature(req.body, sig)) {
    return res.status(401).json({ ok: false });
  }

  try {
    const paymentId = String(req.body.payment_id || '');
    const status = req.body.payment_status;
    const deposit = wallet.findDepositByInvoice(paymentId);

    if (deposit && deposit.status === 'pending' && ['confirmed', 'finished'].includes(status)) {
      wallet.confirmDeposit(deposit.id, `NP-${paymentId}`);
    }
  } catch (e) {
    console.error('crypto webhook error', e);
  }

  res.json({ ok: true });
});

module.exports = router;