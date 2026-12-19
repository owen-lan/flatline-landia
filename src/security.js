const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);
const SCRYPT_OPTS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

class AppError extends Error {
  constructor(message, status = 400, code = 'BAD_REQUEST') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function hashSecret(secret) {
  const salt = crypto.randomBytes(16);
  const derived = await scrypt(String(secret), salt, 64, SCRYPT_OPTS);
  return `scrypt$16384$8$1$${salt.toString('hex')}$${derived.toString('hex')}`;
}

async function verifySecret(secret, stored) {
  try {
    const parts = String(stored || '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = Buffer.from(parts[4], 'hex');
    const hash = Buffer.from(parts[5], 'hex');
    const derived = await scrypt(String(secret), salt, hash.length, {
      N, r, p, maxmem: 64 * 1024 * 1024
    });
    return crypto.timingSafeEqual(hash, derived);
  } catch {
    return false;
  }
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

function sha256(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex');
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function newId(prefix) {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}${crypto
    .randomBytes(4)
    .toString('hex')
    .toUpperCase()}`;
}

function newUserId() {
  return 'LND-' + crypto.randomBytes(5).toString('hex').toUpperCase();
}

function normalizePhone(input) {
  let s = String(input || '').replace(/\D/g, '');
  if (s.startsWith('0')) s = '254' + s.slice(1);
  else if (s.startsWith('7') || s.startsWith('1')) s = '254' + s;
  else if (s.startsWith('2540')) s = '254' + s.slice(4);

  if (!/^254(7|1)\d{8}$/.test(s)) return null;
  return s;
}

function validateUsername(u) {
  return /^[a-zA-Z0-9_]{3,20}$/.test(String(u || ''));
}

function validatePassword(p) {
  return (
    typeof p === 'string' &&
    p.length >= 8 &&
    p.length <= 128 &&
    /[A-Za-z]/.test(p) &&
    /\d/.test(p)
  );
}

function validatePin(p) {
  return /^\d{4}$/.test(String(p || ''));
}

function toCents(kes) {
  const n = Number(kes);
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 100);
}

function fromCents(c) {
  return (Number(c || 0) / 100).toFixed(2);
}

module.exports = {
  AppError,
  hashSecret,
  verifySecret,
  randomToken,
  sha256,
  safeEqual,
  newId,
  newUserId,
  normalizePhone,
  validateUsername,
  validatePassword,
  validatePin,
  toCents,
  fromCents
};