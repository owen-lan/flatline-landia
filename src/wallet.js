const db = require('./db');
const config = require('./config');
const messages = require('./messages');
const { AppError, newId } = require('./security');

const now = () => Date.now();

function ensureBalance(userId) {
  db.prepare(`
    INSERT OR IGNORE INTO balances (user_id, available_cents, locked_cents, updated_at)
    VALUES (?, 0, 0, ?)
  `).run(userId, now());
}

function getBalance(userId) {
  ensureBalance(userId);
  const b = db.prepare('SELECT available_cents, locked_cents, updated_at FROM balances WHERE user_id = ?').get(userId);
  return { ...b, total_cents: b.available_cents + b.locked_cents };
}

function findLedgerByKey(userId, key) {
  if (!key) return null;
  return db.prepare('SELECT * FROM ledger WHERE user_id = ? AND idempotency_key = ?').get(userId, key);
}

function insertLedger({ id, userId, type, direction, amountCents, status, method, providerRef, idempotencyKey, meta }) {
  db.prepare(`
    INSERT INTO ledger
      (id, user_id, type, direction, amount_cents, status, method, provider_ref, idempotency_key, meta, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, userId, type, direction, amountCents, status,
    method || null, providerRef || null, idempotencyKey || null,
    JSON.stringify(meta || {}), now()
  );
  return db.prepare('SELECT * FROM ledger WHERE id = ?').get(id);
}

function applyCredit(userId, amountCents, opts = {}) {
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new AppError('Invalid amount', 400);
  }
  const existing = findLedgerByKey(userId, opts.idempotencyKey);
  if (existing) return existing;

  ensureBalance(userId);
  const b = db.prepare('SELECT available_cents FROM balances WHERE user_id = ?').get(userId);
  db.prepare('UPDATE balances SET available_cents = ?, updated_at = ? WHERE user_id = ?')
    .run(b.available_cents + amountCents, now(), userId);

  return insertLedger({
    id: newId('TX'),
    userId,
    type: opts.type || 'deposit',
    direction: 'credit',
    amountCents,
    status: 'completed',
    method: opts.method || 'internal',
    providerRef: opts.providerRef,
    idempotencyKey: opts.idempotencyKey,
    meta: opts.meta
  });
}

const credit = db.transaction(applyCredit);

function applyDebit(userId, amountCents, opts = {}) {
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new AppError('Invalid amount', 400);
  }
  const existing = findLedgerByKey(userId, opts.idempotencyKey);
  if (existing) return existing;

  ensureBalance(userId);
  const b = db.prepare('SELECT available_cents FROM balances WHERE user_id = ?').get(userId);
  if (b.available_cents < amountCents) {
    throw new AppError('Insufficient balance', 400, 'INSUFFICIENT_FUNDS');
  }
  db.prepare('UPDATE balances SET available_cents = ?, updated_at = ? WHERE user_id = ?')
    .run(b.available_cents - amountCents, now(), userId);

  return insertLedger({
    id: newId('TX'),
    userId,
    type: opts.type || 'debit',
    direction: 'debit',
    amountCents,
    status: 'completed',
    method: opts.method || 'internal',
    providerRef: opts.providerRef,
    idempotencyKey: opts.idempotencyKey,
    meta: opts.meta
  });
}

const debit = db.transaction(applyDebit);

/* ---------- Deposits ---------- */

function createDeposit({ userId, amountCents, method, idempotencyKey, meta }) {
  const tx = db.transaction(() => {
    if (idempotencyKey) {
      const ex = db.prepare('SELECT * FROM deposits WHERE user_id = ? AND idempotency_key = ?')
        .get(userId, idempotencyKey);
      if (ex) return ex;
    }
    const id = newId('DP');
    db.prepare(`
      INSERT INTO deposits
        (id, user_id, amount_cents, method, status, idempotency_key, meta, created_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)
    `).run(id, userId, amountCents, method, idempotencyKey || null, JSON.stringify(meta || {}), now());
    return db.prepare('SELECT * FROM deposits WHERE id = ?').get(id);
  });
  return tx();
}

function setDepositProvider(id, { checkoutRequestId, invoiceId, address, providerRef, meta }) {
  const d = db.prepare('SELECT * FROM deposits WHERE id = ?').get(id);
  if (!d) return;
  let oldMeta = {};
  try { oldMeta = JSON.parse(d.meta || '{}'); } catch {}
  const newMeta = { ...oldMeta, ...(meta || {}) };
  db.prepare(`
    UPDATE deposits
    SET checkout_request_id = ?, invoice_id = ?, address = ?,
        provider_ref = COALESCE(?, provider_ref), meta = ?
    WHERE id = ?
  `).run(
    checkoutRequestId || d.checkout_request_id,
    invoiceId || d.invoice_id,
    address || d.address,
    providerRef || null,
    JSON.stringify(newMeta),
    id
  );
}

function confirmDeposit(depositId, providerRef) {
  const tx = db.transaction(() => {
    const d = db.prepare('SELECT * FROM deposits WHERE id = ?').get(depositId);
    if (!d) throw new AppError('Deposit not found', 404);
    if (d.status === 'completed') return d;
    if (d.status !== 'pending') throw new AppError('Deposit not pending', 409);

    db.prepare('UPDATE deposits SET status = ?, provider_ref = ?, completed_at = ? WHERE id = ?')
      .run('completed', providerRef || null, now(), depositId);

    applyCredit(d.user_id, d.amount_cents, {
      type: 'deposit',
      method: d.method,
      providerRef,
      idempotencyKey: `dep:${d.id}`,
      meta: { depositId: d.id }
    });

    messages.addMessage({
      userId: d.user_id,
      title: 'Deposit confirmed',
      body: `Your ${d.method.toUpperCase()} deposit of KES ${(d.amount_cents / 100).toLocaleString()} was confirmed. Ref: ${providerRef || d.id}`,
      category: 'transaction'
    });

    return db.prepare('SELECT * FROM deposits WHERE id = ?').get(depositId);
  });
  return tx();
}

function failDeposit(depositId, reason) {
  const tx = db.transaction(() => {
    const d = db.prepare('SELECT * FROM deposits WHERE id = ?').get(depositId);
    if (!d || d.status !== 'pending') return d;
    let oldMeta = {};
    try { oldMeta = JSON.parse(d.meta || '{}'); } catch {}
    db.prepare('UPDATE deposits SET status = ?, meta = ? WHERE id = ?')
      .run('failed', JSON.stringify({ ...oldMeta, reason }), depositId);

    messages.addMessage({
      userId: d.user_id,
      title: 'Deposit failed',
      body: `Your deposit of KES ${(d.amount_cents / 100).toLocaleString()} failed: ${reason || 'Payment not completed'}`,
      category: 'transaction'
    });
    return db.prepare('SELECT * FROM deposits WHERE id = ?').get(depositId);
  });
  return tx();
}

function getDepositForUser(userId, id) {
  return db.prepare('SELECT * FROM deposits WHERE id = ? AND user_id = ?').get(id, userId);
}

function findDepositByCheckout(checkoutId) {
  return db.prepare('SELECT * FROM deposits WHERE checkout_request_id = ?').get(checkoutId);
}

function findDepositByInvoice(invoiceId) {
  return db.prepare('SELECT * FROM deposits WHERE invoice_id = ?').get(String(invoiceId));
}

/* ---------- Withdrawals ---------- */

function createWithdrawal({ userId, amountCents, feeCents, method, destination, idempotencyKey }) {
  const tx = db.transaction(() => {
    if (idempotencyKey) {
      const ex = db.prepare('SELECT * FROM withdrawals WHERE user_id = ? AND idempotency_key = ?')
        .get(userId, idempotencyKey);
      if (ex) return ex;
    }

    if (amountCents <= feeCents) throw new AppError('Amount must be greater than fee', 400);

    ensureBalance(userId);
    const b = db.prepare('SELECT available_cents FROM balances WHERE user_id = ?').get(userId);
    if (b.available_cents < amountCents) {
      throw new AppError('Insufficient balance', 400, 'INSUFFICIENT_FUNDS');
    }

    db.prepare(`
      UPDATE balances
      SET available_cents = ?, locked_cents = locked_cents + ?, updated_at = ?
      WHERE user_id = ?
    `).run(b.available_cents - amountCents, amountCents, now(), userId);

    const id = newId('WD');
    db.prepare(`
      INSERT INTO withdrawals
        (id, user_id, amount_cents, fee_cents, method, destination, status, idempotency_key, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `).run(id, userId, amountCents, feeCents, method, destination, idempotencyKey || null, now());

    insertLedger({
      id: newId('TX'),
      userId,
      type: 'withdrawal',
      direction: 'debit',
      amountCents,
      status: 'pending',
      method,
      providerRef: id,
      idempotencyKey: `wd:${id}`,
      meta: { withdrawalId: id, feeCents }
    });

    messages.addMessage({
      userId,
      title: 'Withdrawal requested',
      body: `Withdrawal of KES ${(amountCents / 100).toLocaleString()} via ${method.toUpperCase()} is pending. ID: ${id}`,
      category: 'transaction'
    });

    return db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id);
  });
  return tx();
}

function settleWithdrawal(id, providerRef) {
  const tx = db.transaction(() => {
    const w = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id);
    if (!w || w.status !== 'pending') return w;

    db.prepare('UPDATE balances SET locked_cents = MAX(0, locked_cents - ?), updated_at = ? WHERE user_id = ?')
      .run(w.amount_cents, now(), w.user_id);

    db.prepare('UPDATE withdrawals SET status = ?, provider_ref = ?, processed_at = ? WHERE id = ?')
      .run('completed', providerRef || null, now(), id);

    db.prepare('UPDATE ledger SET status = ?, provider_ref = ? WHERE user_id = ? AND idempotency_key = ?')
      .run('completed', providerRef || null, w.user_id, `wd:${id}`);

    messages.addMessage({
      userId: w.user_id,
      title: 'Withdrawal completed',
      body: `KES ${(w.amount_cents / 100).toLocaleString()} sent via ${w.method.toUpperCase()} to ${w.destination}. Ref: ${providerRef || id}`,
      category: 'transaction'
    });

    return db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id);
  });
  return tx();
}

function failWithdrawal(id, reason) {
  const tx = db.transaction(() => {
    const w = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id);
    if (!w || w.status !== 'pending') return w;

    db.prepare(`
      UPDATE balances
      SET locked_cents = MAX(0, locked_cents - ?),
          available_cents = available_cents + ?,
          updated_at = ?
      WHERE user_id = ?
    `).run(w.amount_cents, w.amount_cents, now(), w.user_id);

    db.prepare('UPDATE withdrawals SET status = ?, processed_at = ? WHERE id = ?')
      .run('rejected', now(), id);

    db.prepare('UPDATE ledger SET status = ? WHERE user_id = ? AND idempotency_key = ?')
      .run('reversed', w.user_id, `wd:${id}`);

    messages.addMessage({
      userId: w.user_id,
      title: 'Withdrawal failed',
      body: `Your withdrawal of KES ${(w.amount_cents / 100).toLocaleString()} failed and funds were returned. Reason: ${reason || 'Payout failed'}`,
      category: 'transaction'
    });

    return db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id);
  });
  return tx();
}

function listTransactions(userId, limit = 50, offset = 0) {
  return db.prepare(`
    SELECT id, type, direction, amount_cents, status, method, provider_ref, meta, created_at
    FROM ledger
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT ? OFFSET ?
  `).all(userId, limit, offset);
}

function listWithdrawals(userId, limit = 50) {
  return db.prepare(`
    SELECT id, amount_cents, fee_cents, method, destination, status, provider_ref, created_at, processed_at
    FROM withdrawals
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT ?
  `).all(userId, limit);
}

function listDeposits(userId, limit = 50) {
  return db.prepare(`
    SELECT id, amount_cents, method, status, provider_ref, address, meta, created_at, completed_at
    FROM deposits
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT ?
  `).all(userId, limit);
}

module.exports = {
  ensureBalance,
  getBalance,
  credit,
  debit,
  createDeposit,
  setDepositProvider,
  confirmDeposit,
  failDeposit,
  getDepositForUser,
  findDepositByCheckout,
  findDepositByInvoice,
  createWithdrawal,
  settleWithdrawal,
  failWithdrawal,
  listTransactions,
  listWithdrawals,
  listDeposits
};