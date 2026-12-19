const config = require('../config');
const db = require('../db');
const wallet = require('../wallet');
const mpesa = require('./mpesa');
const { randomToken } = require('../security');

async function processWithdrawal(w) {
  if (config.mockPayments && config.autoApproveWithdrawals) {
    setTimeout(() => {
      try {
        wallet.settleWithdrawal(w.id, 'MOCKPAY' + randomToken(4).toUpperCase());
      } catch (e) {}
    }, 2200);
    return;
  }

  if (w.method === 'mpesa' && config.mpesa.b2c.securityCredential) {
    try {
      const netKes = Math.round((w.amount_cents - w.fee_cents) / 100);
      const res = await mpesa.b2cPayout({
        phone: w.destination,
        amountKes: netKes,
        remarks: 'FLATLINE withdrawal',
        withdrawalId: w.id
      });

      if (res.ConversationID) {
        db.prepare('UPDATE withdrawals SET provider_ref = ? WHERE id = ?')
          .run(res.ConversationID, w.id);
      }
      // Final settlement comes from the B2C result webhook
    } catch (e) {
      wallet.failWithdrawal(w.id, e.message || 'B2C failed');
    }
    return;
  }

  // Crypto / manual payouts stay pending for operator processing
}

module.exports = { processWithdrawal };