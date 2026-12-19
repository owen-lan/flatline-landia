const db = require('./db');
const { newId } = require('./security');

function addMessage({ userId, title, body, category = 'system' }) {
  const id = newId('MSG');
  db.prepare(`
    INSERT INTO messages (id, user_id, title, body, category, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?)
  `).run(id, userId, title, body, category, Date.now());
  return id;
}

function listMessages(userId, limit = 100) {
  return db.prepare(`
    SELECT id, title, body, category, is_read, created_at
    FROM messages
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT ?
  `).all(userId, limit);
}

function unreadCount(userId) {
  return db.prepare('SELECT COUNT(*) AS c FROM messages WHERE user_id = ? AND is_read = 0').get(userId).c;
}

function markRead(userId, id) {
  db.prepare('UPDATE messages SET is_read = 1 WHERE id = ? AND user_id = ?').run(id, userId);
}

function markAllRead(userId) {
  db.prepare('UPDATE messages SET is_read = 1 WHERE user_id = ?').run(userId);
}

module.exports = { addMessage, listMessages, unreadCount, markRead, markAllRead };