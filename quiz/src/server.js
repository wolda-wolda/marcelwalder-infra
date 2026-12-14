import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server as SocketIOServer } from 'socket.io';
import QRCode from 'qrcode';
import { QuizStore } from './store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');
const ALLOWED_REACTIONS = new Set(['👏', '❤️', '🔥', '👍', '😂']);

function digestPin(pin) {
  return crypto.createHash('sha256').update(String(pin ?? '')).digest();
}

export function verifyPin(candidate, expectedPin) {
  if (typeof candidate !== 'string' || !candidate.length) return false;
  return crypto.timingSafeEqual(digestPin(candidate), digestPin(expectedPin));
}

function getLanIp() {
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    for (const net of entries || []) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return null;
}

export function resolveJoinUrl(req, publicUrlOverride = process.env.PUBLIC_URL) {
  if (publicUrlOverride && publicUrlOverride.trim()) {
    return publicUrlOverride.trim().replace(/\/+$/, '');
  }
  const protoHeader = req.get('x-forwarded-proto');
  const proto = protoHeader ? protoHeader.split(',')[0].trim() : req.protocol || 'http';
  let host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
  if (host.startsWith('localhost') || host.startsWith('127.0.0.1')) {
    const lanIp = getLanIp();
    if (lanIp) {
      const portPart = host.includes(':') ? `:${host.split(':')[1]}` : '';
      host = `${lanIp}${portPart}`;
    }
  }
  return `${proto}://${host}`;
}

export async function createAppServer({
  dataDir = process.env.DATA_DIR || path.resolve(__dirname, '../data'),
  hostPin = process.env.HOST_PIN || '1955',
  publicUrl = process.env.PUBLIC_URL || ''
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: { origin: false },
    perMessageDeflate: false,
    maxHttpBufferSize: 64 * 1024,
    pingTimeout: 25000,
    pingInterval: 20000
  });

  // Live CPU, Memory & Event-Loop Delay Telemetry
  const elHistogram = monitorEventLoopDelay({ resolution: 20 });
  elHistogram.enable();
  let lastCpuUsage = process.cpuUsage();
  let lastCpuHr = process.hrtime.bigint();
  let cpuPercent = 0;
  const cpuTimer = setInterval(() => {
    const nowHr = process.hrtime.bigint();
    const diff = process.cpuUsage(lastCpuUsage);
    lastCpuUsage = process.cpuUsage();
    const elapsedUs = Number(nowHr - lastCpuHr) / 1000;
    lastCpuHr = nowHr;
    if (elapsedUs > 0) {
      cpuPercent = Number((((diff.user + diff.system) / elapsedUs) * 100).toFixed(1));
    }
  }, 2000);
  cpuTimer.unref?.();

  // Simple in-memory rate limit on failed host PIN attempts
  const authFailures = new Map();
  const AUTH_WINDOW_MS = 5 * 60 * 1000;
  const AUTH_MAX_FAILS = 15;
  function isAuthRateLimited(ip) {
    const entry = authFailures.get(ip);
    if (!entry) return false;
    if (Date.now() - entry.firstAt > AUTH_WINDOW_MS) {
      authFailures.delete(ip);
      return false;
    }
    return entry.count >= AUTH_MAX_FAILS;
  }
  function recordAuthFailure(ip) {
    const now = Date.now();
    if (authFailures.size > 5000) {
      for (const [k, v] of authFailures.entries()) {
        if (now - v.firstAt > AUTH_WINDOW_MS) authFailures.delete(k);
      }
      if (authFailures.size > 5000) authFailures.clear();
    }
    const entry = authFailures.get(ip);
    if (!entry || now - entry.firstAt > AUTH_WINDOW_MS) {
      authFailures.set(ip, { count: 1, firstAt: now });
    } else {
      entry.count += 1;
    }
  }
  function clearAuthFailure(ip) {
    authFailures.delete(ip);
  }

  const roomPlayers = (quizId) => `quiz:${quizId}:players`;
  const roomBeamer = (quizId) => `quiz:${quizId}:beamer`;
  const roomHost = (quizId) => `quiz:${quizId}:host`;

  const broadcastTimers = new Map();

  const store = new QuizStore({
    dataDir,
    onChange: (quizId) => broadcastQuizImmediate(quizId)
  });
  await store.init();

  function getSystemMetrics() {
    const mem = process.memoryUsage();
    let activePlayers = 0;
    let activeBeamers = 0;
    let activeHosts = 0;
    for (const s of io.of('/').sockets.values()) {
      if (s.data.role === 'player') activePlayers += 1;
      else if (s.data.role === 'beamer') activeBeamers += 1;
      else if (s.data.role === 'host') activeHosts += 1;
    }
    return {
      cpuPercent,
      rssMb: Math.round(mem.rss / (1024 * 1024)),
      heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
      memLimitMb: Number.parseInt(process.env.MEM_LIMIT_MB || '384', 10),
      eventLoopP95Ms: Number((elHistogram.percentile(95) / 1e6).toFixed(2)),
      uptimeSec: Math.round(process.uptime()),
      activeSockets: {
        total: io.of('/').sockets.size,
        players: activePlayers,
        beamers: activeBeamers,
        hosts: activeHosts
      },
      dbSizeKb: Math.round(store.getDbSizeBytes() / 1024)
    };
  }

  function broadcastQuizImmediate(quizId) {
    const quiz = store.getQuiz(quizId);
    if (!quiz) return;
    const prev = broadcastTimers.get(quiz.id);
    if (prev) {
      clearTimeout(prev);
      broadcastTimers.delete(quiz.id);
    }

    io.to(roomBeamer(quiz.id)).emit('state:beamer', store.getBeamerState(quiz.id));
    const sysMetrics = getSystemMetrics();
    io.to(roomHost(quiz.id)).emit('state:host', store.getHostState(quiz.id, sysMetrics));

    const ctx = store.createPlayerBroadcastContext(quiz.id);
    for (const socket of io.of('/').sockets.values()) {
      if (socket.data.role === 'player' && socket.data.quizId === quiz.id) {
        socket.emit('state:player', store.getPlayerStateFromContext(socket.data.playerId || null, ctx, quiz));
      }
    }
  }

  function broadcastAllHostsQuizzes() {
    const metrics = getSystemMetrics();
    for (const socket of io.of('/').sockets.values()) {
      if (socket.data.role === 'host') {
        const q = store.getQuiz(socket.data.quizId) || store.getLiveQuiz();
        if (q) {
          socket.data.quizId = q.id;
          socket.emit('state:host', store.getHostState(q.id, metrics));
        }
      }
    }
  }

  function syncFollowLiveSockets(newLiveQuizId) {
    for (const socket of io.of('/').sockets.values()) {
      if ((socket.data.role === 'player' || socket.data.role === 'beamer') && socket.data.followLive) {
        const oldQuizId = socket.data.quizId;
        if (oldQuizId && oldQuizId !== newLiveQuizId) {
          socket.leave(socket.data.role === 'beamer' ? roomBeamer(oldQuizId) : roomPlayers(oldQuizId));
          socket.data.quizId = newLiveQuizId;
          socket.join(socket.data.role === 'beamer' ? roomBeamer(newLiveQuizId) : roomPlayers(newLiveQuizId));
        }
      }
    }
    broadcastQuizImmediate(newLiveQuizId);
  }

  function scheduleBroadcast(quizId) {
    if (!quizId || broadcastTimers.has(quizId)) return;
    const t = setTimeout(() => {
      broadcastTimers.delete(quizId);
      broadcastQuizImmediate(quizId);
    }, 200);
    broadcastTimers.set(quizId, t);
  }

  const origDispose = store.dispose.bind(store);
  store.dispose = () => {
    clearInterval(cpuTimer);
    elHistogram.disable();
    for (const t of broadcastTimers.values()) clearTimeout(t);
    broadcastTimers.clear();
    origDispose();
  };

  function requireHostPin(req, res, next) {
    res.setHeader('Cache-Control', 'no-store');
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (isAuthRateLimited(ip)) {
      return res.status(429).json({ ok: false, error: 'Zu viele Fehlversuche. Bitte kurz warten.' });
    }
    const pin = String(req.get('x-host-pin') || '');
    if (!verifyPin(pin, hostPin)) {
      recordAuthFailure(ip);
      return res.status(401).json({ ok: false, error: 'Ungültige Moderations-PIN.' });
    }
    clearAuthFailure(ip);
    return next();
  }

  function resolveQuizForReq(req) {
    const quizId = req.query.quizId ? String(req.query.quizId) : null;
    if (quizId) return store.getQuiz(quizId) || store.getLiveQuiz();
    const slug = req.query.q ? String(req.query.q) : null;
    return slug ? store.resolveQuizBySlug(slug) : store.getLiveQuiz();
  }

  // Static frontend routes
  app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));
  app.get('/beamer', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'beamer.html')));
  app.get('/host', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'host.html')));

  // Public API
  app.get('/health', (_req, res) => {
    const live = store.getLiveQuiz();
    res.json({
      ok: true,
      players: live ? Object.keys(live.players).length : 0,
      slides: live ? live.slides.length : 0,
      quizzes: store.quizzes.size
    });
  });

  app.get('/api/qr', async (req, res) => {
    try {
      const base = resolveJoinUrl(req, publicUrl);
      const quiz = resolveQuizForReq(req);
      const url = quiz && !quiz.isLive ? `${base}/?q=${encodeURIComponent(quiz.slug)}` : base;
      const svg = await QRCode.toString(url, {
        type: 'svg',
        margin: 1,
        color: { dark: '#141414', light: '#0000' }
      });
      res.json({ url, svg, quizSlug: quiz?.slug || null, quizTitle: quiz?.title || '' });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/room/:code', (req, res) => {
    const cleanCode = String(req.params.code || '').replace(/\s+/g, '');
    const quiz = /^\d{6}$/.test(cleanCode) ? store.resolveQuizByCodeOrSlug(cleanCode) : null;
    if (!quiz) {
      return res.status(404).json({ ok: false, error: 'Kein Quiz mit diesem Code gefunden.' });
    }
    return res.json({
      ok: true,
      quizId: quiz.id,
      slug: quiz.slug,
      title: quiz.title,
      joinCode: quiz.joinCode,
      isLive: quiz.isLive
    });
  });

  // Host Auth & REST Endpoints
  app.post('/api/host/auth', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (isAuthRateLimited(ip)) {
      return res.status(429).json({ ok: false, error: 'Zu viele Fehlversuche. Bitte kurz warten.' });
    }
    const pin = String(req.body?.pin || '');
    if (!verifyPin(pin, hostPin)) {
      recordAuthFailure(ip);
      return res.status(401).json({ ok: false, error: 'PIN stimmt nicht.' });
    }
    clearAuthFailure(ip);
    return res.json({ ok: true });
  });

  app.get('/api/host/state', requireHostPin, (req, res) => {
    const quiz = resolveQuizForReq(req);
    res.json(store.getHostState(quiz.id, getSystemMetrics()));
  });

  app.get('/api/host/metrics', requireHostPin, (_req, res) => {
    res.json(getSystemMetrics());
  });

  app.get('/api/host/export.md', requireHostPin, (req, res) => {
    const quiz = resolveQuizForReq(req);
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${quiz.slug}-auswertung.md"`);
    res.send(store.exportMarkdown(quiz.id));
  });

  app.get('/api/host/export.csv', requireHostPin, (req, res) => {
    const quiz = resolveQuizForReq(req);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${quiz.slug}-auswertung.csv"`);
    res.send(store.exportCsv(quiz.id));
  });

  app.get('/api/host/deck.json', requireHostPin, (req, res) => {
    const quiz = resolveQuizForReq(req);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${quiz.slug}-deck.json"`);
    res.send(JSON.stringify(quiz.slides, null, 2));
  });

  app.post('/api/host/deck', requireHostPin, (req, res) => {
    try {
      const quiz = resolveQuizForReq(req);
      const slides = Array.isArray(req.body) ? req.body : req.body?.slides;
      store.saveSlides(quiz.id, slides);
      broadcastQuizImmediate(quiz.id);
      res.json({ ok: true, slides: quiz.slides });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  // Real-time Socket.IO protocol
  io.on('connection', (socket) => {
    const { role = 'player', playerId = null, pin = '', quizSlug = '', quizId = '' } = socket.handshake.auth || {};

    if (role === 'host') {
      const forwardedFor = socket.handshake.headers['x-forwarded-for']
        ? String(socket.handshake.headers['x-forwarded-for']).split(',').pop().trim()
        : null;
      const ip = String(socket.handshake.headers['x-real-ip'] || forwardedFor || socket.handshake.address || 'unknown');
      if (isAuthRateLimited(ip) || !verifyPin(String(pin), hostPin)) {
        recordAuthFailure(ip);
        socket.emit('auth:error', { message: 'Ungültige Moderations-PIN.' });
        socket.disconnect(true);
        return;
      }
      clearAuthFailure(ip);
      const targetQuiz = quizId ? (store.getQuiz(quizId) || store.getLiveQuiz()) : store.getLiveQuiz();
      socket.data.role = 'host';
      socket.data.quizId = targetQuiz.id;
      socket.join('hosts');
      socket.join(roomHost(targetQuiz.id));
      socket.emit('state:host', store.getHostState(targetQuiz.id, getSystemMetrics()));
    } else if (role === 'beamer') {
      const followLive = !quizSlug;
      const targetQuiz = followLive ? store.getLiveQuiz() : store.resolveQuizBySlug(quizSlug);
      socket.data.role = 'beamer';
      socket.data.followLive = followLive;
      socket.data.quizId = targetQuiz.id;
      socket.join(roomBeamer(targetQuiz.id));
      socket.emit('state:beamer', store.getBeamerState(targetQuiz.id));
    } else {
      const followLive = !quizSlug;
      const targetQuiz = followLive ? store.getLiveQuiz() : store.resolveQuizBySlug(quizSlug);
      socket.data.role = 'player';
      socket.data.followLive = followLive;
      socket.data.quizId = targetQuiz.id;
      const candidateId = typeof playerId === 'string' && playerId ? playerId : null;
      const existingPlayer = candidateId ? store.getQuiz(targetQuiz.id)?.players[candidateId] : null;
      socket.data.playerId = existingPlayer ? candidateId : null;
      socket.data.lastReactionAt = 0;
      socket.data.joinFailTimes = [];
      socket.data.qaSubmitTimes = [];
      if (socket.data.playerId) {
        store.setPlayerConnection(targetQuiz.id, socket.data.playerId, true);
      }
      socket.join(roomPlayers(targetQuiz.id));
      socket.emit('state:player', store.getPlayerState(targetQuiz.id, socket.data.playerId));
      scheduleBroadcast(targetQuiz.id);
    }

    socket.on('player:join', (payload, ack) => {
      try {
        const now = Date.now();
        socket.data.joinFailTimes = (socket.data.joinFailTimes || []).filter((t) => now - t < 60_000);
        if (socket.data.joinFailTimes.length >= 10) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Zu viele falsche Raum-Codes. Bitte kurz warten.' });
          return;
        }
        const rawCode = String(payload?.joinCode || '').replace(/\s+/g, '');
        if (/^\d{6}$/.test(rawCode)) {
          const matchedQuiz = store.resolveQuizByCodeOrSlug(rawCode);
          if (matchedQuiz && matchedQuiz.joinCode === rawCode && matchedQuiz.id !== socket.data.quizId) {
            socket.leave(roomPlayers(socket.data.quizId));
            socket.data.quizId = matchedQuiz.id;
            socket.data.followLive = Boolean(matchedQuiz.isLive);
            socket.join(roomPlayers(matchedQuiz.id));
          }
        }
        const qId = socket.data.quizId;
        const player = store.joinPlayer(qId, {
          playerId: payload?.playerId || socket.data.playerId,
          name: payload?.name,
          branch: payload?.branch,
          joinCode: rawCode
        });
        socket.data.joinFailTimes = [];
        socket.data.playerId = player.id;
        socket.emit('state:player', store.getPlayerState(qId, socket.data.playerId));
        scheduleBroadcast(qId);
        if (typeof ack === 'function') {
          const joinedQuiz = store.requireQuiz(qId);
          ack({ ok: true, player, quizSlug: joinedQuiz.slug, isLive: Boolean(joinedQuiz.isLive) });
        }
      } catch (err) {
        socket.data.joinFailTimes = socket.data.joinFailTimes || [];
        socket.data.joinFailTimes.push(Date.now());
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('player:answer', (payload, ack) => {
      try {
        const qId = socket.data.quizId;
        const answer = store.submitAnswer(qId, socket.data.playerId, payload);
        socket.emit('state:player', store.getPlayerState(qId, socket.data.playerId));
        scheduleBroadcast(qId);
        if (typeof ack === 'function') ack({ ok: true, answer });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('player:reaction', (payload, ack) => {
      const qId = socket.data.quizId;
      const quiz = store.getQuiz(qId);
      const player = socket.data.playerId ? quiz?.players[socket.data.playerId] : null;
      const emoji = String(payload?.emoji || '');
      if (!player || !quiz?.reactionsEnabled || quiz.quizLocked || !ALLOWED_REACTIONS.has(emoji)) {
        if (typeof ack === 'function') ack({ ok: false });
        return;
      }
      const now = Date.now();
      if (now - (socket.data.lastReactionAt || 0) < 500) {
        if (typeof ack === 'function') ack({ ok: false });
        return;
      }
      socket.data.lastReactionAt = now;
      io.to(roomBeamer(qId)).to(roomPlayers(qId)).to(roomHost(qId)).emit('quiz:reaction', {
        emoji,
        at: now,
        from: player.name || null
      });
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('qa:submit', (payload, ack) => {
      try {
        const now = Date.now();
        socket.data.qaSubmitTimes = (socket.data.qaSubmitTimes || []).filter((t) => now - t < 30_000);
        if (socket.data.qaSubmitTimes.length >= 5) {
          if (typeof ack === 'function') ack({ ok: false, error: 'Zu viele Beiträge in kurzer Zeit. Bitte kurz warten.' });
          return;
        }
        const qId = socket.data.quizId;
        const item = store.submitQa(qId, socket.data.playerId, payload || {});
        socket.data.qaSubmitTimes.push(now);
        socket.emit('state:player', store.getPlayerState(qId, socket.data.playerId));
        scheduleBroadcast(qId);
        if (typeof ack === 'function') ack({ ok: true, item });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('qa:upvote', (payload, ack) => {
      try {
        const qId = socket.data.quizId;
        const item = store.toggleQaUpvote(qId, socket.data.playerId, payload?.qaId);
        socket.emit('state:player', store.getPlayerState(qId, socket.data.playerId));
        scheduleBroadcast(qId);
        if (typeof ack === 'function') ack({ ok: true, item });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    // Host-only helpers & events
    const ensureHost = (ack) => {
      if (socket.data.role !== 'host') {
        if (typeof ack === 'function') ack({ ok: false, error: 'Nicht autorisiert.' });
        return false;
      }
      return true;
    };

    const resolveHostTargetQuizId = (payload) => payload?.quizId || socket.data.quizId;

    const notifyPlayerSessionReset = (quizIdTarget, targetPlayerId, reason) => {
      for (const s of io.of('/').sockets.values()) {
        if (s.data.role === 'player' && s.data.quizId === quizIdTarget) {
          if (!targetPlayerId || s.data.playerId === targetPlayerId) {
            s.data.playerId = null;
            s.emit('player:resetSession', { reason });
          }
        }
      }
    };

    socket.on('host:selectQuiz', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const quiz = store.requireQuiz(payload?.quizId);
        if (socket.data.quizId) socket.leave(roomHost(socket.data.quizId));
        socket.data.quizId = quiz.id;
        socket.join(roomHost(quiz.id));
        socket.emit('state:host', store.getHostState(quiz.id, getSystemMetrics()));
        if (typeof ack === 'function') ack({ ok: true, quizId: quiz.id });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:createQuiz', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const created = store.createQuiz({
          title: payload?.title,
          template: payload?.template || 'blank'
        });
        if (socket.data.quizId) socket.leave(roomHost(socket.data.quizId));
        socket.data.quizId = created.id;
        socket.join(roomHost(created.id));
        broadcastAllHostsQuizzes();
        if (typeof ack === 'function') ack({ ok: true, quizId: created.id, slug: created.slug });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:duplicateQuiz', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const dup = store.duplicateQuiz(resolveHostTargetQuizId(payload));
        if (socket.data.quizId) socket.leave(roomHost(socket.data.quizId));
        socket.data.quizId = dup.id;
        socket.join(roomHost(dup.id));
        broadcastAllHostsQuizzes();
        if (typeof ack === 'function') ack({ ok: true, quizId: dup.id, slug: dup.slug });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:renameQuiz', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        store.renameQuiz(qId, payload?.title);
        broadcastQuizImmediate(qId);
        broadcastAllHostsQuizzes();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:setLiveQuiz', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const target = store.setLiveQuiz(resolveHostTargetQuizId(payload));
        syncFollowLiveSockets(target.id);
        broadcastAllHostsQuizzes();
        if (typeof ack === 'function') ack({ ok: true, quizId: target.id });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:deleteQuiz', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        store.deleteQuiz(qId);
        const live = store.getLiveQuiz();
        syncFollowLiveSockets(live.id);
        broadcastAllHostsQuizzes();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:setMode', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        store.setMode(qId, payload?.mode);
        broadcastQuizImmediate(qId);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:goToSlide', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        store.goToSlide(qId, payload?.index);
        broadcastQuizImmediate(qId);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:setPhase', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        store.setPhase(qId, payload?.phase);
        broadcastQuizImmediate(qId);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:extendTimer', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        store.extendTimer(qId, payload?.seconds ?? 10);
        broadcastQuizImmediate(qId);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:toggleOption', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        store.toggleOption(qId, payload?.option, payload?.value);
        broadcastQuizImmediate(qId);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:toggleAnytimeQa', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        store.toggleAnytimeQa(qId, payload?.enabled);
        broadcastQuizImmediate(qId);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:resetCurrentSlide', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        store.resetCurrentSlide(qId);
        broadcastQuizImmediate(qId);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:kickPlayer', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        store.kickPlayer(qId, payload?.playerId);
        notifyPlayerSessionReset(qId, payload?.playerId, 'Du wurdest von der Moderation aus dem Quiz entfernt.');
        broadcastQuizImmediate(qId);
        broadcastAllHostsQuizzes();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:clearAllPlayers', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        store.clearAllPlayers(qId);
        notifyPlayerSessionReset(qId, null, 'Alle Teilnehmenden wurden von der Moderation zurückgesetzt.');
        broadcastQuizImmediate(qId);
        broadcastAllHostsQuizzes();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:startQuiz', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        store.startQuiz(qId);
        broadcastQuizImmediate(qId);
        broadcastAllHostsQuizzes();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:restartQuiz', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        const keepPlayers = payload?.keepPlayers !== false;
        store.restartQuiz(qId, {
          keepPlayers,
          clearQa: Boolean(payload?.clearQa)
        });
        if (!keepPlayers) {
          notifyPlayerSessionReset(qId, null, 'Das Quiz wurde komplett neu gestartet.');
        }
        broadcastQuizImmediate(qId);
        broadcastAllHostsQuizzes();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:regenerateCode', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        store.regenerateJoinCode(qId);
        broadcastQuizImmediate(qId);
        broadcastAllHostsQuizzes();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:saveSlides', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        store.saveSlides(qId, payload?.slides);
        broadcastQuizImmediate(qId);
        broadcastAllHostsQuizzes();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:resetDefaultSlides', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        store.resetDefaultSlides(qId);
        broadcastQuizImmediate(qId);
        broadcastAllHostsQuizzes();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:resetResponses', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        const includePlayers = Boolean(payload?.includePlayers);
        store.resetResponses(qId, {
          includePlayers,
          includeQa: Boolean(payload?.includeQa)
        });
        if (includePlayers) {
          notifyPlayerSessionReset(qId, null, 'Die Session wurde von der Moderation zurückgesetzt.');
        }
        broadcastQuizImmediate(qId);
        broadcastAllHostsQuizzes();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:moderateQa', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        const qId = resolveHostTargetQuizId(payload);
        store.moderateQa(qId, payload || {});
        broadcastQuizImmediate(qId);
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('disconnect', () => {
      if (socket.data.role === 'player' && socket.data.playerId && socket.data.quizId) {
        store.setPlayerConnection(socket.data.quizId, socket.data.playerId, false);
        scheduleBroadcast(socket.data.quizId);
      }
    });
  });

  return { app, httpServer, io, store, getSystemMetrics };
}

// Run directly when executed via `node src/server.js`
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number.parseInt(process.env.PORT || '3000', 10);
  const { httpServer, store } = await createAppServer();
  httpServer.listen(port, '0.0.0.0', () => {
    const lanIp = getLanIp();
    console.log('');
    console.log('=======================================================');
    console.log('  sh.asus Vollversammlung – Live Quiz & Q&A gestartet');
    console.log('=======================================================');
    console.log(`  Teilnehmer-Link (Lokal): http://localhost:${port}`);
    if (lanIp) {
      console.log(`  Teilnehmer-Link (WLAN):  http://${lanIp}:${port}`);
    }
    console.log(`  Beamer-Ansicht:          http://localhost:${port}/beamer`);
    console.log(`  Host-Steuerung:          http://localhost:${port}/host`);
    if (process.env.NODE_ENV !== 'production') {
      console.log(`  Moderations-PIN:         ${process.env.HOST_PIN || '1955'}`);
    }
    console.log('=======================================================');
    console.log('');
  });

  const shutdown = async () => {
    store.dispose();
    httpServer.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
