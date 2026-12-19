require('dotenv').config();

const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const path = require('path');

const config = require('./src/config');
const { apiLimiter, errorHandler } = require('./src/middleware');
const authRoutes = require('./src/routes/auth.routes');
const walletRoutes = require('./src/routes/wallet.routes');
const messagesRoutes = require('./src/routes/messages.routes');
const rewardsRoutes = require('./src/routes/rewards.routes');
const gameRoutes = require('./src/routes/game.routes');
const webhooksRoutes = require('./src/routes/webhooks.routes');
const engine = require('./src/game/engine');
const adminRoutes = require('./src/routes/admin.routes');
const { bootstrapAdmin } = require('./src/admin/bootstrap');
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
      fontSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"],
      formAction: ["'self'"]
    }
  },
  crossOriginEmbedderPolicy: false
}));

app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// Webhooks before rate limiter / static
app.use('/api/webhooks', webhooksRoutes);

app.use('/api', apiLimiter);

app.use('/api/auth', authRoutes);
app.use('/api/wallet', walletRoutes);
app.use('/api/messages', messagesRoutes);
app.use('/api/rewards', rewardsRoutes);
app.use('/api/game', gameRoutes);
app.use('/api/admin', adminRoutes);

app.get('/api/config', (req, res) => {
  res.json({
    brand: config.brand,
    currency: 'KES',
    minDepositKes: config.minDepositCents / 100,
    maxDepositKes: config.maxDepositCents / 100,
    minWithdrawKes: config.minWithdrawCents / 100,
    maxWithdrawKes: config.maxWithdrawCents / 100,
    withdrawalFeeKes: config.withdrawalFeeCents / 100,
    limits: {
      minBetKes: config.minBetCents / 100,
      maxBetKes: config.maxBetCents / 100,
      minDepositKes: config.minDepositCents / 100,
      maxDepositKes: config.maxDepositCents / 100,
      minWithdrawKes: config.minWithdrawCents / 100,
      maxWithdrawKes: config.maxWithdrawCents / 100
    },
    deposit: {
      mpesaNumber: config.mpesa.depositNumber,
      crypto: {
        assets: ['USDT_TRC', 'USDT_ERC', 'BTC', 'ETH'],
        addresses: config.crypto.addresses,
        ratesKes: config.crypto.ratesKes,
        decimals: config.crypto.decimals
      }
    },
    mockPayments: config.mockPayments
  });
});

app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api')) return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use(errorHandler);

bootstrapAdmin().then(() => {
  engine.init();

  const server = app.listen(config.port, () => {
    console.log(`FLATLINE powered by ${config.brand.poweredBy} running on ${config.publicBaseUrl}`);
    console.log(`Admin panel: ${config.publicBaseUrl}/admin`);
  });

  // Graceful shutdown — Render sends SIGTERM on deploy/restart
  const shutdown = (signal) => {
    console.log(`Received ${signal}, shutting down...`);
    server.close(() => {
      try {
        const db = require('./src/db');
        db.close();
        console.log('DB closed cleanly');
      } catch (e) {
        console.error('DB close error:', e.message);
      }
      process.exit(0);
    });
    // Force exit if hang
    setTimeout(() => process.exit(1), 8000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
});