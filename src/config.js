require('dotenv').config();
const path = require('path');

const isProd = process.env.NODE_ENV === 'production';
const bool = (v) => String(v).toLowerCase() === 'true';

const config = {
  isProd,
  port: Number(process.env.PORT || 3000),
  publicBaseUrl: process.env.PUBLIC_BASE_URL || 'http://localhost:3000',
  dbPath: process.env.DB_PATH || path.join(__dirname, '..', 'data', 'flatline.db'),

  sessionTtlMs: 7 * 24 * 60 * 60 * 1000,
  cookieName: 'fl_session',

  brand: {
    name: 'FLATLINE',
    poweredBy: process.env.BRAND_POWERED_BY || 'Landia'
  },
  admin: {
    username: process.env.ADMIN_USERNAME || 'admin',
    password: process.env.ADMIN_PASSWORD || 'ChangeMeNow123!@#',
    cookieName: 'fl_admin_session',
    sessionTtlMs: 12 * 60 * 60 * 1000
  },
  mockPayments: bool(process.env.MOCK_PAYMENTS ?? 'true'),
  autoApproveWithdrawals: bool(process.env.AUTO_APPROVE_WITHDRAWALS ?? 'true'),
  autoApproveDeposits: bool(process.env.AUTO_APPROVE_DEPOSITS ?? 'true'),

  welcomeBonusCents: Number(process.env.WELCOME_BONUS_CENTS || 10000),

  minDepositCents: 5000,        // KES 50
  maxDepositCents: 25000000,    // KES 250,000
  minWithdrawCents: 100000,     // KES 1,000
  maxWithdrawCents: 25000000,   // KES 250,000
  minBetCents: 2000,            // KES 20
  maxBetCents: 2000000,         // KES 20,000
  withdrawalFeeCents: Number(process.env.WITHDRAWAL_FEE_CENTS || 0),

  mpesa: {
    env: process.env.MPESA_ENV || 'sandbox',
    consumerKey: process.env.MPESA_CONSUMER_KEY || '',
    consumerSecret: process.env.MPESA_CONSUMER_SECRET || '',
    shortcode: process.env.MPESA_SHORTCODE || '',
    passkey: process.env.MPESA_PASSKEY || '',
    callbackSecret: process.env.MPESA_CALLBACK_SECRET || 'change-me-mpesa-webhook',
    depositNumber: process.env.DEPOSIT_MPESA_NUMBER || '000000',
    b2c: {
      initiatorName: process.env.MPESA_B2C_INITIATOR || '',
      securityCredential: process.env.MPESA_B2C_SECURITY_CREDENTIAL || '',
      shortcode: process.env.MPESA_B2C_SHORTCODE || process.env.MPESA_SHORTCODE || '',
      resultSecret: process.env.MPESA_B2C_RESULT_SECRET || 'change-me-b2c-webhook'
    }
  },

  crypto: {
    provider: process.env.CRYPTO_PROVIDER || 'nowpayments',
    apiKey: process.env.NOWPAYMENTS_API_KEY || '',
    ipnSecret: process.env.NOWPAYMENTS_IPN_SECRET || 'change-me-crypto-webhook',
    kesPerUsd: Number(process.env.KES_PER_USD || 130),
    addresses: {
      USDT_TRC: process.env.DEPOSIT_USDT_TRC20 || 'TDEMO-ADDRESS',
      USDT_ERC: process.env.DEPOSIT_USDT_ERC20 || '0xDEMO-ADDRESS',
      BTC: process.env.DEPOSIT_BTC || 'bc1qdemo',
      ETH: process.env.DEPOSIT_ETH || '0xDEMO-ETH'
    },
    ratesKes: {
      USDT_TRC: Number(process.env.RATE_USDT_KES || 130),
      USDT_ERC: Number(process.env.RATE_USDT_KES || 130),
      BTC: Number(process.env.RATE_BTC_KES || 8500000),
      ETH: Number(process.env.RATE_ETH_KES || 265000)
    },
    decimals: {
      USDT_TRC: 2,
      USDT_ERC: 2,
      BTC: 6,
      ETH: 5
    },
    nowpaymentsMap: {
      USDT_TRC: 'usdttrc20',
      USDT_ERC: 'usdterc20',
      BTC: 'btc',
      ETH: 'eth'
    }
  }
};

module.exports = config;