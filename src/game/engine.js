const db = require('../db');
const wallet = require('../wallet');
const { AppError, newId, randomToken, sha256 } = require('../security');

const BETTING_MS = 6000;
const CRASH_MS = 3500;
const GROWTH = 0.15;
const MAX_CRASH = 50;
const MIN_BET_CENTS = 2000;      // KES 20
const MAX_BET_CENTS = 2000000;   // KES 20,000

const FAKE_NAMES = [
  'James','LuckyAce','Miller_92','ShadowX','Cristiano','DarkHorse',
  'Oliver','NightCrawler','Blaze254','Sophia','Kingpin99','Vortex',
  'Daniel_07','MoneyMoves','GhostRider','Liam','WildCard','Anderson',
  'AceVentura','Zara_22','SilentKiller','Ronaldo7','Maverick','Chris',
  'DiamondHands','TokyoDrift','Jackson_9','MrUnknown','VenomX',
  'Isabella','ThunderBolt','BigMike','ZeroGravity','Khalid_88',
  'LuckyCharm','Alexander','FastLane','NairobiWho','RicoSuave',
  'Emma_01','BlackMamba','WolfPack','Dante','CashKing','FrostByte',
  'MasonBlake','Redemption','Jayden_77','NoMercy','AlCapone',
  'HustleHard','Mia','KingOfHearts','ViperStrike','TonyMontana',
  'Luca_09','BadHabits','GhostMode','MrLegend','Zayn',
  'IceCold','SilverFox','WildBoy','Harper_22','Ruthless',
  'BigShot','ElPatron','Dylan','QueenBee','FastAndFurious',
  'DonVito','AlphaMale','Midnight','Rafael_7','LuckyNumber7',
  'Scarface','Mysterio','AceKing','BrooklynBoy','Nina',
  'TheRealOne','BlackDiamond','StormChaser','MillerX','Amir',
  'KingSlayer','PrettyBoy','NoFilter','JackSparrow','Venom',
  'MaxPower','BadBoy_99','Santiago','MrWorldwide','IronFist',
  'LoneWolf','CashFlow','BellaRose','BulletProof','Zer0Cool',
  'BigBoss','TokyoKing','Ryder_11','SavageSoul','MafiaBoss',
  'LiamCarter','TopG','NightOwl','Hustler_77','PhoenixRising',
  'JohnWick','ElChapo','Maverick_09','LuckyPenny','DarkMatter',
  'KingKong','RogueOne','NoLimits','MrPerfect','WildChild',
  'DemonTime','Sofia','BossMoves','ToxicBoy','TheDon',
  'SpeedyGonzales','ColdBlooded','MoneyTalks','Joker_22','AlphaX',
  'Kingpin','FastMoney','MrNobody','Vandal','LucaVibes',
  'RedDragon','OneAndOnly','BigTuna','ShadowHunter','Ace_404',
  'MadMax','GoldenBoy','NightKing','StreetLegend','Ronaldo',
  'MrCash','LuckyStrike','Wolfgang','BadIntentions','Milo',
  'DarkKnight','RoyalFlush','NoSleep','TheChosenOne','Blitz',
  'SlickRick','BossMan','KillerInstinct','ZeroMercy','Duke',
  'RichieRich','HawkEye','YoungLegend','Outlaw','MrStealYourGirl',
  'Phantom','BigWinner','WildCard_7','Vince','KingOfKings',
  'Fuego','FastFingers','MoneyMagnet','RedBull','BlackAce',
  'TheGeneral','Legendary','Chico','IcePrince','MrSavage',
  'LuckyLuciano','AceHigh','StreetSmart','TurboKing','BadCompany',
  'MrBiggs','NoCap','Wolfie','TheUnknown','RazorSharp',
  'DonCorleone','CashMachine','FireStarter','MrX','Jett_99',
  'KingArthur','Lowkey','Hurricane','RealMadrid','Daredevil',
  'BigEnergy','ElDiablo','SilverBullet','Troublemaker','Niko',
  'GameChanger','WildSpirit','ThePhantom','BossLevel','MidnightRider'
];

let clients = new Set();
let phase = 'BOOT';
let current = null;
let activeBets = new Map();
let fakeBots = [];
let timers = new Set();
let history = [];
let crashTimer = null;
let adminMode = 'auto';
let forcedQueue = [];
let paused = false;

function addTimer(fn, ms) {
  const t = setTimeout(() => {
    timers.delete(t);
    try { fn(); } catch (e) { console.error('timer error', e); }
  }, ms);
  timers.add(t);
  return t;
}

function clearTimer(t) {
  if (t) { clearTimeout(t); timers.delete(t); }
}

function clearTimers() {
  for (const t of timers) clearTimeout(t);
  timers.clear();
  crashTimer = null;
}

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    try { res.write(payload); } catch { clients.delete(res); }
  }
}

function publicRound() {
  if (!current) return null;
  const r = { id: current.id, uid: current.uid, seedHash: current.seedHash };
  if (phase === 'BETTING') r.bettingEndsAt = current.bettingEndsAt;
  return r;
}

function currentMultiplier(now = Date.now()) {
  if (phase !== 'RUNNING' || !current) return 1;
  return Math.exp(GROWTH * Math.max(0, (now - current.startedAt) / 1000));
}

/* ---------- Fake bot generation ---------- */

function generateFakeBots(crashPoint) {
  const bots = [];
  const count = 3 + Math.floor(Math.random() * 6);

  for (let i = 0; i < count; i++) {
    const baseName = FAKE_NAMES[Math.floor(Math.random() * FAKE_NAMES.length)];
    const name = baseName + (Math.random() < 0.35 ? '_' + Math.floor(10 + Math.random() * 89) : '');
    const stakeOptions = [20, 50, 100, 150, 200, 300, 500, 1000, 1500, 2000, 5000];
    const stake = stakeOptions[Math.floor(Math.random() * stakeOptions.length)];

    let target;
    if (Math.random() < 0.72 && crashPoint > 1.15) {
      // 72% cash out before crash
      const span = Math.max(0.05, crashPoint - 1.1);
      target = +(1.1 + Math.random() * span).toFixed(2);
      if (target >= crashPoint) target = +(crashPoint - 0.03).toFixed(2);
      if (target < 1.1) target = 1.1;
    } else {
      // 28% ride to crash (they lose)
      target = +(crashPoint + 5).toFixed(2);
    }

    bots.push({
      name,
      stake,
      stakeCents: stake * 100,
      target,
      cashed: false,
      placed: false,
      placeDelay: Math.floor(Math.random() * (BETTING_MS - 600))
    });
  }

  return bots;
}

/* ---------- Round lifecycle ---------- */

function createRound() {
  if (paused) {
    phase = 'PAUSED';
    broadcast('paused', { paused: true, serverNow: Date.now() });
    return;
  }

  clearTimers();
  activeBets.clear();
  fakeBots = [];

  const serverSeed = randomToken(32);
  const seedHash = sha256(serverSeed);
  const u = parseInt(seedHash.slice(0, 8), 16) / 0xFFFFFFFF;
  const seedCrash = u < 0.01
    ? 1.00
    : Math.max(1.00, Math.min(MAX_CRASH, Math.floor((0.99 / (1 - u)) * 100) / 100));

  let crashPoint = seedCrash;
  let forced = 0;
  let forcedBy = null;

  if (forcedQueue.length > 0) {
    const item = forcedQueue.shift();
    crashPoint = item.crashPoint;
    forced = 1;
    forcedBy = item.setBy;
  }

  const uid = newId('RD');
  const now = Date.now();
  const bettingEndsAt = now + BETTING_MS;

  const info = db.prepare(`
    INSERT INTO rounds (round_uid, server_seed, seed_hash, crash_point, started_at, forced, forced_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(uid, serverSeed, seedHash, crashPoint, bettingEndsAt, forced, forcedBy);

  current = {
    id: info.lastInsertRowid,
    uid,
    serverSeed,
    seedHash,
    crashPoint,
    seedCrash,
    forced,
    forcedBy,
    bettingEndsAt,
    startedAt: 0,
    crashAt: 0
  };

  fakeBots = generateFakeBots(crashPoint);

  phase = 'BETTING';
  broadcast('betting', {
    round: publicRound(),
    history,
    serverNow: Date.now()
  });

  fakeBots.forEach((bot) => {
    addTimer(() => {
      if (phase === 'BETTING' || phase === 'RUNNING') {
        bot.placed = true;
        broadcast('fake_bet', {
          name: bot.name,
          stake: bot.stake,
          stakeCents: bot.stakeCents
        });
      }
    }, bot.placeDelay);
  });

  addTimer(startRunning, BETTING_MS);
}

function startRunning() {
  if (phase !== 'BETTING' || !current) return;

  const now = Date.now();
  const crashAt = now + Math.max(350, Math.log(current.crashPoint) / GROWTH * 1000);

  current.startedAt = now;
  current.crashAt = crashAt;
  phase = 'RUNNING';

  db.prepare('UPDATE rounds SET started_at = ? WHERE round_uid = ?').run(now, current.uid);

  broadcast('running', {
    round: publicRound(),
    startedAt: now,
    serverNow: now
  });

  for (const [userId, b] of activeBets) {
    if (b.autoCashout && b.autoCashout > 1.01 && b.autoCashout < current.crashPoint) {
      const delay = Math.max(0, Math.log(b.autoCashout) / GROWTH * 1000);
      b.autoTimer = addTimer(() => {
        try { cashout(userId, true); } catch {}
      }, delay);
    }
  }

  fakeBots.forEach((bot) => {
    if (bot.target < current.crashPoint) {
      const delay = Math.max(0, Math.log(bot.target) / GROWTH * 1000) + Math.random() * 120;
      addTimer(() => {
        if (phase === 'RUNNING' && !bot.cashed) {
          bot.cashed = true;
          const payout = Math.floor(bot.stakeCents * bot.target);
          broadcast('fake_cashout', {
            name: bot.name,
            multiplier: bot.target,
            payoutCents: payout,
            stake: bot.stake
          });
        }
      }, delay);
    }
  });

  scheduleCrash(crashAt);
}

function scheduleCrash(at) {
  clearTimer(crashTimer);
  crashTimer = addTimer(() => {
    crashTimer = null;
    crashRound();
  }, Math.max(0, at - Date.now()));
}

function placeBet(user, stakeCents, autoCashout) {
  if (phase !== 'BETTING' || !current) throw new AppError('Betting is closed', 409, 'BETTING_CLOSED');
  if (activeBets.has(user.id)) throw new AppError('You already placed a bet this round', 409, 'BET_EXISTS');
  if (stakeCents < MIN_BET_CENTS) throw new AppError('Minimum bet is KES 20', 400);
  if (stakeCents > MAX_BET_CENTS) throw new AppError('Maximum bet is KES 20,000', 400);

  const betId = newId('BT');

  wallet.debit(user.id, stakeCents, {
    type: 'bet',
    method: 'internal',
    idempotencyKey: `bet:${current.uid}:${user.id}`,
    meta: { roundUid: current.uid, betId }
  });

  db.prepare(`
    INSERT INTO bets (id, round_id, user_id, stake_cents, auto_cashout, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'active', ?)
  `).run(betId, current.id, user.id, stakeCents, autoCashout, Date.now());

  db.prepare('UPDATE rounds SET total_bet_cents = total_bet_cents + ? WHERE round_uid = ?')
    .run(stakeCents, current.uid);

  activeBets.set(user.id, {
    betId,
    stakeCents,
    autoCashout,
    username: user.username,
    autoTimer: null
  });

  broadcast('bet', { username: user.username, stakeCents, roundUid: current.uid });

  return { betId, stakeCents, autoCashout, roundUid: current.uid };
}

function cashout(userId, isAuto = false) {
  if (phase !== 'RUNNING' || !current) throw new AppError('Round is not running', 409, 'NOT_RUNNING');

  const b = activeBets.get(userId);
  if (!b) throw new AppError('No active bet', 404, 'NO_BET');

  const now = Date.now();
  if (now >= current.crashAt) throw new AppError('Too late — flatlined', 409, 'CRASHED');

  let mult = currentMultiplier(now);
  if (isAuto && b.autoCashout) mult = Math.min(mult, b.autoCashout);
  if (mult < 1.00) mult = 1.00;

  const payoutCents = Math.floor(b.stakeCents * mult);

  wallet.credit(userId, payoutCents, {
    type: 'payout',
    method: 'internal',
    idempotencyKey: `payout:${b.betId}`,
    meta: { roundUid: current.uid, multiplier: +mult.toFixed(4), betId: b.betId }
  });

  db.prepare(`
    UPDATE bets
    SET status = 'cashed_out', cashout_mult = ?, payout_cents = ?, cashed_at = ?
    WHERE id = ?
  `).run(+mult.toFixed(4), payoutCents, now, b.betId);

  db.prepare('UPDATE rounds SET total_payout_cents = total_payout_cents + ? WHERE round_uid = ?')
    .run(payoutCents, current.uid);

  if (b.autoTimer) clearTimer(b.autoTimer);
  activeBets.delete(userId);

  broadcast('cashout', {
    username: b.username,
    multiplier: +mult.toFixed(2),
    payoutCents,
    roundUid: current.uid
  });

  return { multiplier: +mult.toFixed(2), payoutCents, betId: b.betId };
}

function crashRound() {
  if (phase !== 'RUNNING' || !current) return;

  phase = 'CRASHED';
  const now = Date.now();

  for (const [, b] of activeBets) {
    if (b.autoTimer) clearTimer(b.autoTimer);
    db.prepare('UPDATE bets SET status = ? WHERE id = ?').run('lost', b.betId);
  }
  activeBets.clear();

  db.prepare('UPDATE rounds SET ended_at = ? WHERE round_uid = ?').run(now, current.uid);

  history.unshift({
    roundUid: current.uid,
    crashPoint: current.crashPoint,
    endedAt: now,
    forced: !!current.forced
  });
  history = history.slice(0, 20);

  broadcast('crash', {
    roundUid: current.uid,
    crashPoint: current.crashPoint,
    serverSeed: current.serverSeed,
    endedAt: now,
    serverNow: now,
    history,
    forced: !!current.forced
  });

  fakeBots = [];

  if (!paused) {
    addTimer(createRound, CRASH_MS);
  }
}

/* ---------- Public reads ---------- */

function getActiveBet(userId) {
  const b = activeBets.get(userId);
  if (!b || !current) return null;
  return {
    betId: b.betId,
    stakeCents: b.stakeCents,
    autoCashout: b.autoCashout,
    roundUid: current.uid
  };
}

function snapshot() {
  const base = {
    phase,
    serverNow: Date.now(),
    history,
    multiplier: phase === 'RUNNING'
      ? currentMultiplier()
      : (phase === 'CRASHED' && current ? current.crashPoint : 1)
  };

  if (!current) return base;

  if (phase === 'BETTING') {
    return { ...base, round: publicRound(), bettingEndsAt: current.bettingEndsAt };
  }
  if (phase === 'RUNNING') {
    return { ...base, round: publicRound(), startedAt: current.startedAt };
  }
  return {
    ...base,
    round: { ...publicRound(), crashPoint: current.crashPoint, serverSeed: current.serverSeed },
    crashPoint: current.crashPoint,
    serverSeed: current.serverSeed,
    endedAt: current.crashAt
  };
}

function verify(roundUid) {
  const r = db.prepare(`
    SELECT round_uid, server_seed, seed_hash, crash_point, forced, forced_by, ended_at
    FROM rounds WHERE round_uid = ?
  `).get(roundUid);
  if (!r) throw new AppError('Round not found', 404);

  const u = parseInt(r.seed_hash.slice(0, 8), 16) / 0xFFFFFFFF;
  const seedCrash = u < 0.01
    ? 1.00
    : Math.max(1.00, Math.min(MAX_CRASH, Math.floor((0.99 / (1 - u)) * 100) / 100));

  return {
    roundUid: r.round_uid,
    seedHash: r.seed_hash,
    serverSeed: r.ended_at ? r.server_seed : null,
    crashPoint: r.ended_at ? r.crash_point : null,
    seedCrashPoint: seedCrash,
    verified: sha256(r.server_seed) === r.seed_hash,
    provablyFair: !r.forced,
    forced: !!r.forced,
    forcedBy: r.forced_by || null,
    ended: !!r.ended_at,
    formula: 'u = parseInt(sha256(serverSeed).slice(0,8),16)/0xFFFFFFFF; crash = u<0.01 ? 1.00 : floor((0.99/(1-u))*100)/100'
  };
}

/* ---------- ADMIN — these are the missing exports ---------- */

function getAdminState() {
  return {
    phase,
    paused,
    adminMode,
    serverNow: Date.now(),
    round: current ? {
      id: current.id,
      uid: current.uid,
      seedHash: current.seedHash,
      crashPoint: (phase === 'CRASHED' || current.forced) ? current.crashPoint : null,
      forced: !!current.forced,
      forcedBy: current.forcedBy
    } : null,
    multiplier: phase === 'RUNNING'
      ? currentMultiplier()
      : (phase === 'CRASHED' && current ? current.crashPoint : 1),
    forcedQueue: forcedQueue.map((q) => ({
      crashPoint: q.crashPoint, setBy: q.setBy, queuedAt: q.queuedAt
    })),
    history: history.slice(0, 15),
    activePlayers: activeBets.size,
    fakeBotsCount: fakeBots.length
  };
}

function setAdminMode(mode) {
  adminMode = mode === 'manual' ? 'manual' : 'auto';
  broadcast('admin:mode', { mode: adminMode });
  return { ok: true, mode: adminMode };
}

function queueForcedCrash(crashPoint, setBy) {
  if (!Number.isFinite(crashPoint) || crashPoint < 1.01 || crashPoint > 500) {
    return { ok: false, reason: 'invalid_crash_point' };
  }
  forcedQueue.push({ crashPoint, setBy, queuedAt: Date.now() });
  broadcast('admin:queue', {
    forcedQueue: forcedQueue.map((q) => ({ crashPoint: q.crashPoint, setBy: q.setBy }))
  });
  return { ok: true, queued: true, crashPoint, queueLength: forcedQueue.length };
}

function clearQueue() {
  forcedQueue = [];
  broadcast('admin:queue', { forcedQueue: [] });
  return { ok: true };
}

function forceCrashNow(setBy) {
  if (phase !== 'RUNNING' || !current) return { ok: false, reason: 'not_running' };
  const now = Date.now();
  const mult = Math.max(1.00, currentMultiplier(now));
  current.crashPoint = mult;
  current.crashAt = now;
  current.forced = 1;
  current.forcedBy = setBy;
  db.prepare('UPDATE rounds SET crash_point = ?, forced = 1, forced_by = ? WHERE round_uid = ?')
    .run(mult, setBy, current.uid);
  clearTimer(crashTimer);
  crashTimer = null;
  crashRound();
  return { ok: true, crashPoint: mult, forcedNow: true };
}

function forceCrashAt(crashPoint, setBy) {
  if (!Number.isFinite(crashPoint) || crashPoint < 1.01 || crashPoint > 500) {
    return { ok: false, reason: 'invalid_crash_point' };
  }

  if (phase === 'RUNNING' && current) {
    const now = Date.now();
    const mult = currentMultiplier(now);
    if (mult >= crashPoint) return forceCrashNow(setBy);

    current.crashPoint = crashPoint;
    current.crashAt = current.startedAt + (Math.log(crashPoint) / GROWTH) * 1000;
    current.forced = 1;
    current.forcedBy = setBy;
    db.prepare('UPDATE rounds SET crash_point = ?, forced = 1, forced_by = ? WHERE round_uid = ?')
      .run(crashPoint, setBy, current.uid);
    scheduleCrash(current.crashAt);
    broadcast('admin:force', {
      roundUid: current.uid, crashPoint, forcedBy: setBy
    });
    return { ok: true, crashPoint, scheduled: true };
  }

  if (phase === 'BETTING') return queueForcedCrash(crashPoint, setBy);

  return { ok: false, reason: 'cannot_force_now' };
}

function pause() {
  paused = true;
  broadcast('admin:paused', { paused: true });
  return { ok: true, paused: true };
}

function resume() {
  paused = false;
  broadcast('admin:paused', { paused: false });
  if (phase === 'CRASHED' || phase === 'PAUSED') {
    addTimer(createRound, CRASH_MS);
  }
  return { ok: true, paused: false };
}

function addClient(res) { clients.add(res); }
function removeClient(res) { clients.delete(res); }
function getHistory() { return history; }

function init() {
  history = db.prepare(`
    SELECT round_uid, crash_point, ended_at
    FROM rounds
    WHERE ended_at IS NOT NULL
    ORDER BY ended_at DESC
    LIMIT 20
  `).all().map((r) => ({
    roundUid: r.round_uid,
    crashPoint: r.crash_point,
    endedAt: r.ended_at
  }));

  createRound();
}

module.exports = {
  init, snapshot, placeBet, cashout, getActiveBet, verify,
  getHistory, addClient, removeClient,
  getAdminState, setAdminMode, queueForcedCrash, clearQueue,
  forceCrashNow, forceCrashAt, pause, resume,
  MIN_BET_CENTS, MAX_BET_CENTS
};