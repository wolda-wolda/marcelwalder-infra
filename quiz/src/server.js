import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server as SocketIOServer } from 'socket.io';
import QRCode from 'qrcode';
import { QuizStore } from './store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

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
  app.set('trust proxy', true);
  app.use(express.json({ limit: '1mb' }));

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: { origin: false },
    perMessageDeflate: false,
    maxHttpBufferSize: 64 * 1024,
    pingTimeout: 25000,
    pingInterval: 20000
  });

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

  let broadcastTimer = null;
  function broadcastAllImmediate() {
    if (broadcastTimer) {
      clearTimeout(broadcastTimer);
      broadcastTimer = null;
    }
    io.to('beamer').emit('state:beamer', store.getBeamerState());
    io.to('host').emit('state:host', store.getHostState());
    const ctx = store.createPlayerBroadcastContext();
    for (const socket of io.of('/').sockets.values()) {
      if (socket.data.role === 'player') {
        socket.emit('state:player', store.getPlayerStateFromContext(socket.data.playerId || null, ctx));
      }
    }
  }

  function scheduleBroadcast() {
    if (broadcastTimer) return;
    broadcastTimer = setTimeout(() => {
      broadcastTimer = null;
      broadcastAllImmediate();
    }, 200);
  }

  const store = new QuizStore({
    dataDir,
    onChange: () => broadcastAllImmediate()
  });
  await store.init();

  const origDispose = store.dispose.bind(store);
  store.dispose = () => {
    if (broadcastTimer) {
      clearTimeout(broadcastTimer);
      broadcastTimer = null;
    }
    origDispose();
  };

  function requireHostPin(req, res, next) {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (isAuthRateLimited(ip)) {
      return res.status(429).json({ ok: false, error: 'Zu viele Fehlversuche. Bitte kurz warten.' });
    }
    const pin = String(req.get('x-host-pin') || req.query.pin || '');
    if (!verifyPin(pin, hostPin)) {
      recordAuthFailure(ip);
      return res.status(401).json({ ok: false, error: 'Ungültige Moderations-PIN.' });
    }
    clearAuthFailure(ip);
    return next();
  }

  // Static frontend routes
  app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));
  app.get('/beamer', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'beamer.html')));
  app.get('/host', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'host.html')));

  // Public API
  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      players: Object.keys(store.state.players).length,
      slides: store.state.slides.length
    });
  });

  app.get('/api/qr', async (req, res) => {
    try {
      const url = resolveJoinUrl(req, publicUrl);
      const svg = await QRCode.toString(url, {
        type: 'svg',
        margin: 1,
        color: { dark: '#141414', light: '#0000' }
      });
      res.json({ url, svg });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Host Auth & REST Endpoints
  app.post('/api/host/auth', (req, res) => {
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

  app.get('/api/host/state', requireHostPin, (_req, res) => {
    res.json(store.getHostState());
  });

  app.get('/api/host/export.md', requireHostPin, (_req, res) => {
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="sh-asus-vv-auswertung.md"');
    res.send(store.exportMarkdown());
  });

  app.get('/api/host/export.csv', requireHostPin, (_req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="sh-asus-vv-auswertung.csv"');
    res.send(store.exportCsv());
  });

  app.get('/api/host/deck.json', requireHostPin, (_req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="sh-asus-quiz-deck.json"');
    res.send(JSON.stringify(store.state.slides, null, 2));
  });

  app.post('/api/host/deck', requireHostPin, async (req, res) => {
    try {
      const slides = Array.isArray(req.body) ? req.body : req.body?.slides;
      store.saveSlides(slides);
      await store.flush();
      broadcastAllImmediate();
      res.json({ ok: true, slides: store.state.slides });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  // Real-time Socket.IO protocol
  io.on('connection', (socket) => {
    const { role = 'player', playerId = null, pin = '' } = socket.handshake.auth || {};

    if (role === 'host') {
      const ip = socket.handshake.headers['x-forwarded-for']?.split(',')[0]?.trim() || socket.handshake.address || 'unknown';
      if (isAuthRateLimited(ip) || !verifyPin(String(pin), hostPin)) {
        recordAuthFailure(ip);
        socket.emit('auth:error', { message: 'Ungültige Moderations-PIN.' });
        socket.disconnect(true);
        return;
      }
      clearAuthFailure(ip);
      socket.data.role = 'host';
      socket.join('host');
      socket.emit('state:host', store.getHostState());
    } else if (role === 'beamer') {
      socket.data.role = 'beamer';
      socket.join('beamer');
      socket.emit('state:beamer', store.getBeamerState());
    } else {
      socket.data.role = 'player';
      socket.data.playerId = typeof playerId === 'string' && playerId ? playerId : null;
      if (socket.data.playerId) {
        store.setPlayerConnection(socket.data.playerId, true);
      }
      socket.join('players');
      socket.emit('state:player', store.getPlayerState(socket.data.playerId));
      scheduleBroadcast();
    }

    socket.on('player:join', (payload, ack) => {
      try {
        const player = store.joinPlayer({
          playerId: payload?.playerId || socket.data.playerId,
          name: payload?.name,
          branch: payload?.branch
        });
        socket.data.playerId = player.id;
        socket.emit('state:player', store.getPlayerState(socket.data.playerId));
        scheduleBroadcast();
        if (typeof ack === 'function') ack({ ok: true, player });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('player:answer', (payload, ack) => {
      try {
        const answer = store.submitAnswer(socket.data.playerId, payload);
        socket.emit('state:player', store.getPlayerState(socket.data.playerId));
        scheduleBroadcast();
        if (typeof ack === 'function') ack({ ok: true, answer });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('qa:submit', (payload, ack) => {
      try {
        const item = store.submitQa(socket.data.playerId, payload || {});
        socket.emit('state:player', store.getPlayerState(socket.data.playerId));
        scheduleBroadcast();
        if (typeof ack === 'function') ack({ ok: true, item });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('qa:upvote', (payload, ack) => {
      try {
        const item = store.toggleQaUpvote(socket.data.playerId, payload?.qaId);
        socket.emit('state:player', store.getPlayerState(socket.data.playerId));
        scheduleBroadcast();
        if (typeof ack === 'function') ack({ ok: true, item });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    // Host-only events
    const ensureHost = (ack) => {
      if (socket.data.role !== 'host') {
        if (typeof ack === 'function') ack({ ok: false, error: 'Nicht autorisiert.' });
        return false;
      }
      return true;
    };

    socket.on('host:setMode', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        store.setMode(payload?.mode);
        broadcastAllImmediate();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:goToSlide', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        store.goToSlide(payload?.index);
        broadcastAllImmediate();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:setPhase', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        store.setPhase(payload?.phase);
        broadcastAllImmediate();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:extendTimer', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        store.extendTimer(payload?.seconds ?? 10);
        broadcastAllImmediate();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:toggleAnytimeQa', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        store.toggleAnytimeQa(payload?.enabled);
        broadcastAllImmediate();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:saveSlides', async (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        store.saveSlides(payload?.slides);
        await store.flush();
        broadcastAllImmediate();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:resetDefaultSlides', async (_payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        store.resetDefaultSlides();
        await store.flush();
        broadcastAllImmediate();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:resetResponses', async (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        store.resetResponses({
          includePlayers: Boolean(payload?.includePlayers),
          includeQa: Boolean(payload?.includeQa)
        });
        await store.flush();
        broadcastAllImmediate();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('host:moderateQa', (payload, ack) => {
      if (!ensureHost(ack)) return;
      try {
        store.moderateQa(payload || {});
        broadcastAllImmediate();
        if (typeof ack === 'function') ack({ ok: true });
      } catch (err) {
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    socket.on('disconnect', () => {
      if (socket.data.role === 'player' && socket.data.playerId) {
        store.setPlayerConnection(socket.data.playerId, false);
        scheduleBroadcast();
      }
    });
  });

  return { app, httpServer, io, store };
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
    await store.flush();
    httpServer.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
