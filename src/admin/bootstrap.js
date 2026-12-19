const db = require('../db');
const config = require('../config');
const { hashSecret, newId } = require('../security');

async function bootstrapAdmin() {
  const existing = db.prepare('SELECT COUNT(*) AS c FROM admin_users').get().c;
  if (existing > 0) return;

  if (!config.admin.password || config.admin.password.length < 12) {
    console.warn('[ADMIN] ADMIN_PASSWORD not set or < 12 chars — admin not bootstrapped.');
    return;
  }

  const hash = await hashSecret(config.admin.password);
  db.prepare(`
    INSERT INTO admin_users (id, username, password_hash, role, status, created_at)
    VALUES (?, ?, ?, 'superadmin', 'active', ?)
  `).run(newId('ADM'), config.admin.username, hash, Date.now());

  console.log(`[ADMIN] Bootstrapped '${config.admin.username}'.`);
}

module.exports = { bootstrapAdmin };