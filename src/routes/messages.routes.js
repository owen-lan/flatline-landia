const express = require('express');
const messages = require('../messages');
const { requireAuth, requireCsrf } = require('../middleware');

const router = express.Router();
router.use(requireAuth, requireCsrf);

router.get('/', (req, res) => {
  res.json({
    messages: messages.listMessages(req.user.id),
    unread: messages.unreadCount(req.user.id)
  });
});

router.post('/:id/read', (req, res) => {
  messages.markRead(req.user.id, req.params.id);
  res.json({ ok: true, unread: messages.unreadCount(req.user.id) });
});

router.post('/read-all', (req, res) => {
  messages.markAllRead(req.user.id);
  res.json({ ok: true, unread: 0 });
});

module.exports = router;