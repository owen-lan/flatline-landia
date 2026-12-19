const crypto = require('crypto');
const config = require('../config');
const { AppError, randomToken } = require('../security');

const ASSETS = ['USDT_TRC', 'USDT_ERC', 'BTC', 'ETH'];

async function createInvoice({ asset, amountCents, userId, depositId }) {
  if (!ASSETS.includes(asset)) throw new AppError('Unsupported asset', 400);

  const kes = amountCents / 100;

  if (config.mockPayments || !config.crypto.apiKey) {
    const rate = config.crypto.ratesKes[asset];
    const payAmount = kes / rate;
    const address = config.crypto.addresses[asset] || `DEMO-ADDRESS-${asset}`;
    return {
      invoiceId: 'MOCK-INV-' + randomToken(8).toUpperCase(),
      address,
      payAmount: payAmount.toFixed(config.crypto.decimals[asset]),
      payCurrency: asset,
      rate
    };
  }

  const usd = kes / config.crypto.kesPerUsd;
  const payCurrency = config.crypto.nowpaymentsMap[asset];

  const r = await fetch('https://api.nowpayments.io/v1/payment', {
    method: 'POST',
    headers: {
      'x-api-key': config.crypto.apiKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      price_amount: +usd.toFixed(2),
      price_currency: 'usd',
      pay_currency: payCurrency,
      order_id: depositId,
      order_description: `FLATLINE deposit ${depositId}`,
      ipn_callback_url: `${config.publicBaseUrl}/api/webhooks/crypto`
    })
  });

  const j = await r.json();
  if (!r.ok) throw new AppError(j.message || 'Crypto invoice failed', 502);

  return {
    invoiceId: String(j.payment_id),
    address: j.pay_address,
    payAmount: String(j.pay_amount),
    payCurrency: j.pay_currency,
    rate: j.price_rate || null
  };
}

function verifyNowPaymentsSignature(body, sig) {
  if (!sig || !config.crypto.ipnSecret) return false;

  const sorted = Object.keys(body)
    .sort()
    .reduce((acc, k) => { acc[k] = body[k]; return acc; }, {});

  const hmac = crypto
    .createHmac('sha512', config.crypto.ipnSecret)
    .update(JSON.stringify(sorted))
    .digest('hex');

  const a = Buffer.from(hmac);
  const b = Buffer.from(String(sig));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { createInvoice, verifyNowPaymentsSignature, ASSETS };