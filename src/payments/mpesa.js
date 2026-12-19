const config = require('../config');

function baseUrl() {
  return config.mpesa.env === 'production'
    ? 'https://api.safaricom.co.ke'
    : 'https://sandbox.safaricom.co.ke';
}

async function getToken() {
  if (!config.mpesa.consumerKey || !config.mpesa.consumerSecret) {
    throw new Error('M-Pesa credentials missing');
  }
  const auth = Buffer.from(`${config.mpesa.consumerKey}:${config.mpesa.consumerSecret}`).toString('base64');
  const r = await fetch(`${baseUrl()}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${auth}` }
  });
  if (!r.ok) throw new Error('M-Pesa auth failed');
  const j = await r.json();
  return j.access_token;
}

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function stkPush({ phone, amountKes, accountRef, description }) {
  const token = await getToken();
  const ts = timestamp();
  const password = Buffer.from(`${config.mpesa.shortcode}${config.mpesa.passkey}${ts}`).toString('base64');

  const body = {
    BusinessShortCode: config.mpesa.shortcode,
    Password: password,
    Timestamp: ts,
    TransactionType: 'CustomerPayBillOnline',
    Amount: amountKes,
    PartyA: phone,
    PartyB: config.mpesa.shortcode,
    PhoneNumber: phone,
    CallBackURL: `${config.publicBaseUrl}/api/webhooks/mpesa/${config.mpesa.callbackSecret}`,
    AccountReference: String(accountRef).slice(0, 12),
    TransactionDesc: description || 'Deposit'
  };

  const r = await fetch(`${baseUrl()}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });

  const j = await r.json();
  if (!r.ok || j.ResponseCode !== '0') {
    throw new Error(j.errorMessage || j.ResponseDescription || 'STK push failed');
  }
  return j;
}

async function b2cPayout({ phone, amountKes, remarks, withdrawalId }) {
  const b = config.mpesa.b2c;
  if (!b.securityCredential || !b.initiatorName) {
    throw new Error('B2C credentials missing');
  }

  const token = await getToken();
  const body = {
    InitiatorName: b.initiatorName,
    SecurityCredential: b.securityCredential,
    CommandID: 'BusinessPayment',
    Amount: amountKes,
    PartyA: b.shortcode,
    PartyB: phone,
    Remarks: String(remarks || 'Withdrawal').slice(0, 100),
    QueueTimeOutURL: `${config.publicBaseUrl}/api/webhooks/mpesa/b2c/timeout/${b.resultSecret}`,
    ResultURL: `${config.publicBaseUrl}/api/webhooks/mpesa/b2c/result/${b.resultSecret}`,
    Occasion: String(withdrawalId).slice(0, 20)
  };

  const r = await fetch(`${baseUrl()}/mpesa/b2c/v1/paymentrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });

  const j = await r.json();
  if (!r.ok || j.ResponseCode !== '0') {
    throw new Error(j.errorMessage || j.ResponseDescription || 'B2C payout failed');
  }
  return j;
}

module.exports = { stkPush, b2cPayout };