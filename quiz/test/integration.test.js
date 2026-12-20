import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { io as ioClient } from 'socket.io-client';
import { createAppServer } from '../src/server.js';

const { version: expectedVersion } = JSON.parse(
  await fs.readFile(new URL('../package.json', import.meta.url), 'utf8')
);

function emitAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${event}`)), 5000);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

function waitForEvent(socket, event, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timeout waiting for event ${event}`));
    }, 5000);
    const handler = (data) => {
      if (predicate(data)) {
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(data);
      }
    };
    socket.on(event, handler);
  });
}

test('SQLite WAL persistence, multi-quiz rooms, Mentimeter slide types, controls & exports', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sh-asus-test-'));
  t.after(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  // Boot #1
  let srv1 = await createAppServer({
    dataDir: tmpDir,
    hostPin: '2026',
    publicUrl: 'https://quiz.sh.example'
  });
  await new Promise((resolve) => srv1.httpServer.listen(0, '127.0.0.1', resolve));
  let port = srv1.httpServer.address().port;
  let baseUrl = `http://127.0.0.1:${port}`;

  // 1. Health, QR, Auth, Metrics
  const healthRes = await fetch(`${baseUrl}/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.version, undefined);
  assert.equal(health.appVersion, undefined);
  assert.equal(health.players, undefined);
  assert.equal(health.slides, undefined);
  assert.equal(health.quizzes, undefined);
  assert.equal(health.activeSessions, undefined);

  const hostInitRes = await fetch(`${baseUrl}/api/host/state`, { headers: { 'x-host-pin': '2026' } });
  assert.equal(hostInitRes.status, 200);
  const hostInit = await hostInitRes.json();
  assert.equal(hostInit.slides.length, 8);
  assert.equal(hostInit.quizzes.length, 1);
  assert.equal(hostInit.autoLeaderboard, true);
  assert.equal(hostInit.systemMetrics.appVersion, expectedVersion);

  const qrRes = await fetch(`${baseUrl}/api/qr`);
  assert.equal(qrRes.headers.get('x-powered-by'), null);
  const qr = await qrRes.json();
  assert.equal(qr.url, 'https://quiz.sh.example');
  assert.equal(qr.joinCode, undefined);
  assert.match(qr.svg, /<svg[^>]+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(qr.svg, /<path/);

  const slugRoomRes = await fetch(`${baseUrl}/api/room/live-quiz`);
  assert.equal(slugRoomRes.status, 404);

  const queryPinRes = await fetch(`${baseUrl}/api/host/state?pin=2026`);
  assert.equal(queryPinRes.status, 401);

  const badAuth = await fetch(`${baseUrl}/api/host/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: 'wrong' })
  });
  assert.equal(badAuth.status, 401);

  const metricsRes = await fetch(`${baseUrl}/api/host/metrics`, { headers: { 'x-host-pin': '2026' } });
  assert.equal(metricsRes.status, 200);
  assert.equal(metricsRes.headers.get('cache-control'), 'no-store');
  const metrics = await metricsRes.json();
  assert.equal(typeof metrics.rssMb, 'number');
  assert.equal(typeof metrics.dbSizeKb, 'number');
  assert.equal(metrics.appVersion, expectedVersion);
  assert.equal(metrics.nodeVersion, process.version);

  // Legal & Privacy footer trigger present on player & host pages
  for (const pagePath of ['/', '/host']) {
    const pageRes = await fetch(`${baseUrl}${pagePath}`);
    assert.equal(pageRes.status, 200);
    const html = await pageRes.text();
    assert.match(html, /id="open-legal-btn"/);
    assert.match(html, /Impressum &amp; Datenschutz/);
  }

  // 2. Connect host, bare beamer (locked), protected beamer (standby), and players
  const host = ioClient(baseUrl, { auth: { role: 'host', pin: '2026' }, transports: ['websocket'] });
  const bareBeamer = ioClient(baseUrl, { auth: { role: 'beamer' }, transports: ['websocket'] });
  const p1 = ioClient(baseUrl, { auth: { role: 'player', playerId: 'p1-id' }, transports: ['websocket'] });
  const p2 = ioClient(baseUrl, { auth: { role: 'player', playerId: 'p2-id' }, transports: ['websocket'] });

  const [hostState1, bareLock, p1InitState] = await Promise.all([
    waitForEvent(host, 'state:host'),
    waitForEvent(bareBeamer, 'beamer:locked'),
    waitForEvent(p1, 'state:player'),
    waitForEvent(p2, 'state:player')
  ]);
  const liveCode = hostState1.joinCode;
  assert.match(liveCode, /^\d{6}$/);
  assert.equal(hostState1.isLive, false);
  assert.equal(bareLock.error, '');
  assert.equal(p1InitState.hasActiveSession, false);
  assert.equal(p1InitState.joinCode, undefined);

  // Standby protections: inactive room lookup returns 404, join fails before host starts, and /beamer/<slug>/<code> stays in standby
  const inactiveRoomRes = await fetch(`${baseUrl}/api/room/${liveCode}`);
  assert.equal(inactiveRoomRes.status, 404);
  const preStartJoin = await emitAck(p1, 'player:join', { playerId: 'p1-id', name: 'Anna', joinCode: liveCode });
  assert.equal(preStartJoin.ok, false);

  const beamer = ioClient(baseUrl, { auth: { role: 'beamer', quizSlug: hostState1.quizSlug, code: liveCode }, transports: ['websocket'] });
  const beamerStandbyState = await waitForEvent(beamer, 'state:beamer');
  assert.equal(beamerStandbyState.standby, true);
  assert.equal(beamerStandbyState.joinCode, undefined);

  const protectedBeamerPage = await fetch(`${baseUrl}/beamer/${hostState1.quizSlug}/${liveCode}`);
  assert.equal(protectedBeamerPage.status, 200);

  // Bare beamer cannot unlock with wrong PIN; unlocks with valid code
  const badBeamerAuth = await emitAck(bareBeamer, 'beamer:auth', { code: '000000' });
  assert.equal(badBeamerAuth.ok, false);
  bareBeamer.disconnect();

  // Host starts session -> standby player & protected beamer receive live state automatically
  const standbyP1ActiveWait = waitForEvent(p1, 'state:player', (s) => s.hasActiveSession === true);
  const beamerLiveWait = waitForEvent(beamer, 'state:beamer', (s) => s.standby === false && s.isLive === true);
  assert.equal((await emitAck(host, 'host:startSession', {})).ok, true);
  await Promise.all([standbyP1ActiveWait, beamerLiveWait]);

  // Room code is mandatory & unjoined sockets cannot submit Q&A or reactions
  const missingCodeJoin = await emitAck(p1, 'player:join', { playerId: 'p1-id', name: 'Anna' });
  assert.equal(missingCodeJoin.ok, false);
  const wrongCodeJoin = await emitAck(p1, 'player:join', { playerId: 'p1-id', name: 'Anna', joinCode: '000000' });
  assert.equal(wrongCodeJoin.ok, false);
  assert.equal((await emitAck(p1, 'qa:submit', { text: 'Unjoined QA?', anonymous: true })).ok, false);
  assert.equal((await emitAck(p1, 'player:reaction', { emoji: '🔥' })).ok, false);

  assert.equal((await emitAck(p1, 'player:join', { playerId: 'p1-id', name: 'Anna', joinCode: liveCode })).ok, true);
  assert.equal((await emitAck(p2, 'player:join', { playerId: 'p2-id', name: 'Lukas', joinCode: liveCode })).ok, true);

  // 3. Quiz slide + anti-cheat + reveal
  const quizWait = waitForEvent(p1, 'state:player', (s) => s.mode === 'slide' && s.slide?.type === 'quiz');
  await emitAck(host, 'host:goToSlide', { index: 2 });
  const beforeReveal = await quizWait;
  assert.equal(beforeReveal.slide.correctIndex, undefined);

  await emitAck(p1, 'player:answer', { choiceIndex: 0 });
  await emitAck(p2, 'player:answer', { choiceIndex: 1 });
  const revealWait = waitForEvent(p1, 'state:player', (s) => s.slidePhase === 'revealed' && s.slide?.id === 'slide-3-quiz');
  await emitAck(host, 'host:setPhase', { phase: 'revealed' });
  const revealed = await revealWait;
  assert.ok(revealed.myPlayer.score >= 500);

  // 4. Mentimeter Scale slide (index 5)
  await emitAck(host, 'host:goToSlide', { index: 5 });
  const scaleAck = await emitAck(p1, 'player:answer', { ratings: [5, 4, 5, 4] });
  assert.equal(scaleAck.ok, true);
  const p1ScaleState = await waitForEvent(p1, 'state:player', (s) => s.slide?.type === 'scale' && s.aggregate?.statements?.[0]?.count === 1);
  assert.equal(p1ScaleState.aggregate.statements[0].avg, 5);

  // 5. Mentimeter Open Cards slide (index 6)
  await emitAck(host, 'host:goToSlide', { index: 6 });
  const openAck = await emitAck(p1, 'player:answer', { text: 'Mehr Workshops bitte!' });
  assert.equal(openAck.ok, true);

  // 6. Toggle options, Reaction across all views (beamer, host, sender, other player), Q&A, Lock Quiz, Lock Registrations, Kick player
  await emitAck(host, 'host:toggleOption', { option: 'showQrOverlay', value: true });
  await emitAck(host, 'host:toggleOption', { option: 'hideResults', value: true });
  await emitAck(host, 'host:toggleOption', { option: 'autoLeaderboard', value: false });

  const reactionBeamerWait = waitForEvent(beamer, 'quiz:reaction', (r) => r.emoji === '🔥');
  const reactionHostWait = waitForEvent(host, 'quiz:reaction', (r) => r.emoji === '🔥');
  const reactionP1Wait = waitForEvent(p1, 'quiz:reaction', (r) => r.emoji === '🔥');
  const reactionP2Wait = waitForEvent(p2, 'quiz:reaction', (r) => r.emoji === '🔥');
  const reactRes = await emitAck(p1, 'player:reaction', { emoji: '🔥' });
  assert.equal(reactRes.ok, true);
  await Promise.all([reactionBeamerWait, reactionHostWait, reactionP1Wait, reactionP2Wait]);

  // Quiz lock blocks reactions, answers, Q&A until unlocked
  await emitAck(host, 'host:toggleOption', { option: 'quizLocked', value: true });
  const lockedQa = await emitAck(p1, 'qa:submit', { text: 'Locked test?', anonymous: true });
  assert.equal(lockedQa.ok, false);
  const lockedReact = await emitAck(p1, 'player:reaction', { emoji: '👏' });
  assert.equal(lockedReact.ok, false);
  await emitAck(host, 'host:toggleOption', { option: 'quizLocked', value: false });

  const qaSub = await emitAck(p1, 'qa:submit', { text: 'Wann ist das Sommerfest?', anonymous: true });
  assert.equal(qaSub.ok, true);
  await emitAck(p2, 'qa:upvote', { qaId: qaSub.item.id });

  const p2ResetWait = waitForEvent(p2, 'player:resetSession');
  await emitAck(host, 'host:kickPlayer', { playerId: 'p2-id' });
  await p2ResetWait;
  const afterKick = await (await fetch(`${baseUrl}/api/host/state`, { headers: { 'x-host-pin': '2026' } })).json();
  assert.equal(afterKick.playerCount, 1);

  // Join lock prevents new registrations while keeping existing player
  await emitAck(host, 'host:toggleOption', { option: 'joinLocked', value: true });
  const p3 = ioClient(baseUrl, { auth: { role: 'player' }, transports: ['websocket'] });
  await waitForEvent(p3, 'state:player');
  const blockedJoin = await emitAck(p3, 'player:join', { playerId: 'p3-id', name: 'Blocked' });
  assert.equal(blockedJoin.ok, false);
  p3.disconnect();
  await emitAck(host, 'host:toggleOption', { option: 'joinLocked', value: false });

  // Room code lookup & regeneration, startQuiz, restartQuiz (keepPlayers), clearAllPlayers
  const hostStateNow = await (await fetch(`${baseUrl}/api/host/state`, { headers: { 'x-host-pin': '2026' } })).json();
  assert.match(hostStateNow.joinCode, /^\d{6}$/);
  const roomLookup = await (await fetch(`${baseUrl}/api/room/${hostStateNow.joinCode}`)).json();
  assert.equal(roomLookup.ok, true);
  assert.equal(roomLookup.title, hostStateNow.quizTitle);
  assert.equal(roomLookup.quizId, undefined);
  assert.equal(roomLookup.slug, undefined);

  const regen = await emitAck(host, 'host:regenerateCode', {});
  assert.equal(regen.ok, true);
  const stateAfterRegen = await (await fetch(`${baseUrl}/api/host/state`, { headers: { 'x-host-pin': '2026' } })).json();
  assert.match(stateAfterRegen.joinCode, /^\d{6}$/);
  assert.notEqual(stateAfterRegen.joinCode, hostStateNow.joinCode);

  const started = await emitAck(host, 'host:startQuiz', {});
  assert.equal(started.ok, true);
  const stateAfterStart = await (await fetch(`${baseUrl}/api/host/state`, { headers: { 'x-host-pin': '2026' } })).json();
  assert.equal(stateAfterStart.mode, 'slide');
  assert.equal(stateAfterStart.currentSlideIndex, 0);

  const restarted = await emitAck(host, 'host:restartQuiz', { keepPlayers: true });
  assert.equal(restarted.ok, true);
  const stateAfterRestart = await (await fetch(`${baseUrl}/api/host/state`, { headers: { 'x-host-pin': '2026' } })).json();
  assert.equal(stateAfterRestart.mode, 'lobby');
  assert.equal(stateAfterRestart.playerCount, 1);
  assert.equal(stateAfterRestart.leaderboard[0].score, 0);

  await emitAck(host, 'host:resetCurrentSlide', {});
  const afterSlideReset = await (await fetch(`${baseUrl}/api/host/state`, { headers: { 'x-host-pin': '2026' } })).json();
  assert.equal(afterSlideReset.currentAggregate.responseCount, 0);

  // 7. Create second quiz (starts in Standby), start it, join via 6-digit code, stop it & verify code rotation
  const room2HostWait = waitForEvent(host, 'state:host', (s) => s.quizSlug === 'sommerfest-pubquiz');
  const created = await emitAck(host, 'host:createQuiz', { title: 'Sommerfest Pubquiz', template: 'blank' });
  assert.equal(created.ok, true);
  assert.equal(created.slug, 'sommerfest-pubquiz');
  const room2HostState = await room2HostWait;
  assert.equal(room2HostState.isLive, false);
  const room2Code = room2HostState.joinCode;
  assert.match(room2Code, /^\d{6}$/);
  assert.notEqual(room2Code, liveCode);

  await emitAck(host, 'host:startSession', { quizId: created.quizId });

  // Connect on / and join parallel quiz using only its 6-digit joinCode
  const pRoom2 = ioClient(baseUrl, { auth: { role: 'player', playerId: 'p-r2' }, transports: ['websocket'] });
  await waitForEvent(pRoom2, 'state:player');
  const joinedR2 = await emitAck(pRoom2, 'player:join', { playerId: 'p-r2', name: 'Clara', joinCode: room2Code });
  assert.equal(joinedR2.ok, true);
  assert.equal(joinedR2.quizSlug, 'sommerfest-pubquiz');

  // Stop Quiz 2 -> connected player receives sessionEnded & old joinCode expires
  const r2EndedWait = waitForEvent(pRoom2, 'player:sessionEnded');
  const r2StopWait = waitForEvent(host, 'state:host', (s) => s.quizId === created.quizId && s.isLive === false);
  await emitAck(host, 'host:stopSession', { quizId: created.quizId });
  await Promise.all([r2EndedWait, r2StopWait]);
  const stoppedRoomLookup = await fetch(`${baseUrl}/api/room/${room2Code}`);
  assert.equal(stoppedRoomLookup.status, 404);

  // Restore host selection to primary quiz before clean shutdown/exports check
  await emitAck(host, 'host:selectQuiz', { quizId: hostState1.quizId });

  // Clean shutdown of Server #1
  host.disconnect();
  beamer.disconnect();
  p1.disconnect();
  p2.disconnect();
  pRoom2.disconnect();
  srv1.store.dispose();
  await new Promise((resolve) => srv1.httpServer.close(resolve));

  // Boot #2 on SAME dataDir -> Verify SQLite WAL persistence!
  const srv2 = await createAppServer({
    dataDir: tmpDir,
    hostPin: '2026',
    publicUrl: 'https://quiz.sh.example'
  });
  await new Promise((resolve) => srv2.httpServer.listen(0, '127.0.0.1', resolve));
  port = srv2.httpServer.address().port;
  baseUrl = `http://127.0.0.1:${port}`;

  const h2 = await (await fetch(`${baseUrl}/health`)).json();
  assert.equal(h2.ok, true);
  const persistedState = await (await fetch(`${baseUrl}/api/host/state`, { headers: { 'x-host-pin': '2026' } })).json();
  assert.equal(persistedState.quizzes.length, 2);
  assert.equal(persistedState.playerCount, 1);
  assert.equal(persistedState.autoLeaderboard, false);

  const mdText = await (await fetch(`${baseUrl}/api/host/export.md`, { headers: { 'x-host-pin': '2026' } })).text();
  assert.match(mdText, /Anna/);
  assert.match(mdText, /Wann ist das Sommerfest\?/);

  const csvRes = await fetch(`${baseUrl}/api/host/export.csv`, { headers: { 'x-host-pin': '2026' } });
  const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
  assert.deepEqual([...csvBytes.slice(0, 3)], [0xEF, 0xBB, 0xBF]);

  // Clear all players on live quiz + delete second quiz cleanly
  const host2 = ioClient(baseUrl, { auth: { role: 'host', pin: '2026' }, transports: ['websocket'] });
  await waitForEvent(host2, 'state:host');
  const pCheck = ioClient(baseUrl, { auth: { role: 'player', playerId: 'p1-id' }, transports: ['websocket'] });
  await waitForEvent(pCheck, 'state:player');
  const pResetWait = waitForEvent(pCheck, 'player:resetSession');
  const cleared = await emitAck(host2, 'host:clearAllPlayers', {});
  assert.equal(cleared.ok, true);
  await pResetWait;
  const hAfterClear = await (await fetch(`${baseUrl}/api/host/state`, { headers: { 'x-host-pin': '2026' } })).json();
  assert.equal(hAfterClear.playerCount, 0);
  pCheck.disconnect();

  await emitAck(host2, 'host:deleteQuiz', { quizId: created.quizId });
  const hAfterDel = await (await fetch(`${baseUrl}/api/host/state`, { headers: { 'x-host-pin': '2026' } })).json();
  assert.equal(hAfterDel.quizzes.length, 1);

  host2.disconnect();
  srv2.store.dispose();
  await new Promise((resolve) => srv2.httpServer.close(resolve));
});

test('Kick-refresh isolation & all slide-type controls matrix', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sh-asus-matrix-'));
  const clients = [];
  const srv = await createAppServer({
    dataDir: tmpDir,
    hostPin: '2026',
    publicUrl: 'https://quiz.sh.example'
  });
  await new Promise((resolve) => srv.httpServer.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${srv.httpServer.address().port}`;

  t.after(async () => {
    for (const c of clients) c.disconnect();
    srv.store.dispose();
    await new Promise((resolve) => srv.httpServer.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  const host = ioClient(baseUrl, { auth: { role: 'host', pin: '2026' }, transports: ['websocket'] });
  clients.push(host);
  const matrixHostState = await waitForEvent(host, 'state:host');
  const matrixCode = matrixHostState.joinCode;
  await emitAck(host, 'host:startSession', {});
  const beamer = ioClient(baseUrl, { auth: { role: 'beamer', quizSlug: matrixHostState.quizSlug, code: matrixCode }, transports: ['websocket'] });
  clients.push(beamer);
  await waitForEvent(beamer, 'state:beamer', (s) => s.isLive === true);

  // 1. Kick-while-disconnected + refresh: kicked playerId must NOT auto-restore
  const pKick = ioClient(baseUrl, { auth: { role: 'player', playerId: 'kick-p1' }, transports: ['websocket'] });
  clients.push(pKick);
  await waitForEvent(pKick, 'state:player');
  const joinKick = await emitAck(pKick, 'player:join', { playerId: 'kick-p1', name: 'KickMe', joinCode: matrixCode });
  assert.equal(joinKick.ok, true);
  pKick.disconnect();

  await emitAck(host, 'host:kickPlayer', { playerId: 'kick-p1' });
  const pKickRefresh = ioClient(baseUrl, { auth: { role: 'player', playerId: 'kick-p1' }, transports: ['websocket'] });
  clients.push(pKickRefresh);
  const kickedRefreshState = await waitForEvent(pKickRefresh, 'state:player');
  assert.equal(kickedRefreshState.myPlayer, null);
  assert.equal(kickedRefreshState.hasActiveSession, true);
  const afterKickHost = await (await fetch(`${baseUrl}/api/host/state`, { headers: { 'x-host-pin': '2026' } })).json();
  assert.equal(afterKickHost.playerCount, 0);
  pKickRefresh.disconnect();

  // Active non-kicked player stays connected on refresh even while joinLocked is true
  const pStay = ioClient(baseUrl, { auth: { role: 'player', playerId: 'stay-p1' }, transports: ['websocket'] });
  clients.push(pStay);
  await waitForEvent(pStay, 'state:player');
  await emitAck(pStay, 'player:join', { playerId: 'stay-p1', name: 'StayUser', joinCode: matrixCode });
  await emitAck(host, 'host:toggleOption', { option: 'joinLocked', value: true });
  pStay.disconnect();

  const pStayRefresh = ioClient(baseUrl, { auth: { role: 'player', playerId: 'stay-p1' }, transports: ['websocket'] });
  clients.push(pStayRefresh);
  const stayState = await waitForEvent(pStayRefresh, 'state:player');
  assert.equal(stayState.myPlayer?.name, 'StayUser');
  await emitAck(host, 'host:toggleOption', { option: 'joinLocked', value: false });

  // 2. Full deck covering every slide type
  const deck = [
    { id: 'm-poll', type: 'poll', title: 'Single Poll', allowMultiple: false, options: ['A1', 'B1'] },
    { id: 'm-mpoll', type: 'poll', title: 'Multi Poll', allowMultiple: true, options: ['M1', 'M2', 'M3'] },
    { id: 'm-cloud', type: 'wordcloud', title: 'Cloud', maxEntriesPerPlayer: 2 },
    { id: 'm-quiz', type: 'quiz', title: 'Quiz', options: ['Q1', 'Q2'], correctIndex: 0, durationSec: 30 },
    { id: 'm-est', type: 'estimate', title: 'Estimate', min: 0, max: 100, step: 5, correctValue: 50, durationSec: 30 },
    { id: 'm-rank', type: 'ranking', title: 'Ranking', items: ['R1', 'R2', 'R3'], maxSelect: 2 },
    { id: 'm-scale', type: 'scale', title: 'Scale', statements: ['S1', 'S2'], maxScale: 5 },
    { id: 'm-open', type: 'open', title: 'Open', maxLength: 120 },
    { id: 'm-qa', type: 'qa', title: 'QA Slide' }
  ];
  const savedDeck = await emitAck(host, 'host:saveSlides', { slides: deck });
  assert.equal(savedDeck.ok, true);

  const sampleAnswers = [
    { choiceIndex: 1 },
    { choiceIndices: [0, 2] },
    { word: 'Solidarity' },
    { choiceIndex: 0 },
    { value: 50 },
    { order: [1, 0] },
    { ratings: [4, 5] },
    { text: 'Super Idee für alle!' }
  ];

  // Test allowAnytimeQa toggle while on slide 0 (non-QA)
  await emitAck(host, 'host:goToSlide', { index: 0 });
  await emitAck(host, 'host:toggleOption', { option: 'allowAnytimeQa', value: false });
  const deniedAnytime = await emitAck(pStayRefresh, 'qa:submit', { text: 'Blocked QA?', anonymous: true });
  assert.equal(deniedAnytime.ok, false);
  await emitAck(host, 'host:toggleOption', { option: 'allowAnytimeQa', value: true });
  const allowedAnytime = await emitAck(pStayRefresh, 'qa:submit', { text: 'Anytime QA?', anonymous: false });
  assert.equal(allowedAnytime.ok, true);
  await emitAck(host, 'host:toggleOption', { option: 'allowAnytimeQa', value: false });
  const deniedUpvote = await emitAck(pStayRefresh, 'qa:upvote', { qaId: allowedAnytime.item.id });
  assert.equal(deniedUpvote.ok, false);

  // Enable hideResults & showQrOverlay and walk all 9 slides
  await emitAck(host, 'host:toggleOption', { option: 'hideResults', value: true });
  await emitAck(host, 'host:toggleOption', { option: 'showQrOverlay', value: true });

  for (let i = 0; i < deck.length; i += 1) {
    const slide = deck[i];
    const navWait = waitForEvent(beamer, 'state:beamer', (s) => s.currentSlideIndex === i);
    await emitAck(host, 'host:goToSlide', { index: i });
    const bOpen = await navWait;
    assert.equal(bOpen.showQrOverlay, true);
    assert.equal(bOpen.slide.id, slide.id);
    assert.equal(bOpen.aggregate.hidden, true);

    if (slide.type !== 'qa') {
      const ansOk = await emitAck(pStayRefresh, 'player:answer', sampleAnswers[i]);
      assert.equal(ansOk.ok, true, `open answer failed for ${slide.id}`);
    } else {
      const qaOk = await emitAck(pStayRefresh, 'qa:submit', { text: 'Frage auf QA Folie', anonymous: false });
      assert.equal(qaOk.ok, true);
      const upOk = await emitAck(pStayRefresh, 'qa:upvote', { qaId: qaOk.item.id });
      assert.equal(upOk.ok, true);
    }

    // Reveal shows data even while hideResults is true
    const revWait = waitForEvent(beamer, 'state:beamer', (s) => s.currentSlideIndex === i && s.slidePhase === 'revealed');
    await emitAck(host, 'host:setPhase', { phase: 'revealed' });
    const bRev = await revWait;
    assert.notEqual(bRev.aggregate.hidden, true);
    assert.ok(bRev.aggregate.responseCount >= 1);

    // Sperren locks submission AND un-reveals
    const lockWait = waitForEvent(beamer, 'state:beamer', (s) => s.currentSlideIndex === i && s.slidePhase === 'locked');
    await emitAck(host, 'host:setPhase', { phase: 'locked' });
    const bLock = await lockWait;
    assert.equal(bLock.aggregate.hidden, true);

    if (slide.type !== 'qa') {
      const ansBlocked = await emitAck(pStayRefresh, 'player:answer', sampleAnswers[i]);
      assert.equal(ansBlocked.ok, false, `locked should block ${slide.id}`);
    } else {
      const qaBlocked = await emitAck(pStayRefresh, 'qa:submit', { text: 'Blocked on lock', anonymous: true });
      assert.equal(qaBlocked.ok, false);
      const upBlocked = await emitAck(pStayRefresh, 'qa:upvote', { qaId: allowedAnytime.item.id });
      assert.equal(upBlocked.ok, false);
    }

    // Reset clears answers (and QA items on QA slide) and re-opens
    const resetWait = waitForEvent(host, 'state:host', (s) => s.currentSlideIndex === i && s.slidePhase === 'open' && s.currentAggregate.responseCount === 0);
    await emitAck(host, 'host:resetCurrentSlide', {});
    const hReset = await resetWait;
    assert.equal(hReset.currentAggregate.responseCount, 0);

    // Re-submit on Neu öffnen check
    await emitAck(host, 'host:setPhase', { phase: 'open' });
    if (slide.type !== 'qa') {
      const reAns = await emitAck(pStayRefresh, 'player:answer', sampleAnswers[i]);
      assert.equal(reAns.ok, true, `re-open answer failed for ${slide.id}`);
    } else {
      const reQa = await emitAck(pStayRefresh, 'qa:submit', { text: 'Reopened QA', anonymous: true });
      assert.equal(reQa.ok, true);
    }
  }

  // Test Zurück navigation from last slide
  const backWait = waitForEvent(beamer, 'state:beamer', (s) => s.currentSlideIndex === deck.length - 2);
  await emitAck(host, 'host:goToSlide', { index: deck.length - 2 });
  await backWait;

  // Test reactions toggle OFF -> blocked
  await emitAck(host, 'host:toggleOption', { option: 'reactionsEnabled', value: false });
  const reactOff = await emitAck(pStayRefresh, 'player:reaction', { emoji: '👏' });
  assert.equal(reactOff.ok, false);
  await emitAck(host, 'host:toggleOption', { option: 'reactionsEnabled', value: true });
  const reactOn = await emitAck(pStayRefresh, 'player:reaction', { emoji: '👏' });
  assert.equal(reactOn.ok, true);

  // CSV formula neutralization check & stopSession preserves export data while switching beamer to standby
  await emitAck(host, 'host:toggleOption', { option: 'allowAnytimeQa', value: true });
  const formulaQa = await emitAck(pStayRefresh, 'qa:submit', { text: '=1+1 formula', anonymous: false });
  assert.equal(formulaQa.ok, true);

  const beamerStopWait = waitForEvent(beamer, 'state:beamer', (s) => s.standby === true && s.isLive === false);
  await emitAck(host, 'host:stopSession', {});
  const beamerAfterStop = await beamerStopWait;
  assert.equal(beamerAfterStop.joinCode, undefined);

  // Old Beamer code is now expired on fresh connect
  const expiredBeamer = ioClient(baseUrl, { auth: { role: 'beamer', quizSlug: matrixHostState.quizSlug, code: matrixCode }, transports: ['websocket'] });
  clients.push(expiredBeamer);
  const expiredLock = await waitForEvent(expiredBeamer, 'beamer:locked');
  assert.match(expiredLock.error, /Ungültiger/);

  const csvFormulaRes = await fetch(`${baseUrl}/api/host/export.csv`, { headers: { 'x-host-pin': '2026' } });
  assert.equal(csvFormulaRes.headers.get('cache-control'), 'no-store');
  const csvFormulaText = await csvFormulaRes.text();
  assert.match(csvFormulaText, /"'=1\+1 formula"/);
});

test('Slide editor multi-save ack, single host broadcast & SQLite persistence', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sh-asus-editor-'));
  let srv = await createAppServer({
    dataDir: tmpDir,
    hostPin: '2026',
    publicUrl: 'https://quiz.sh.example'
  });
  await new Promise((resolve) => srv.httpServer.listen(0, '127.0.0.1', resolve));
  let baseUrl = `http://127.0.0.1:${srv.httpServer.address().port}`;
  let host = ioClient(baseUrl, { auth: { role: 'host', pin: '2026' }, transports: ['websocket'] });

  t.after(async () => {
    host?.disconnect();
    srv?.store?.dispose();
    await new Promise((resolve) => srv?.httpServer?.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  const initState = await waitForEvent(host, 'state:host');
  let hostStateEvents = 0;
  host.on('state:host', () => { hostStateEvents += 1; });

  // Save #1: delete options on slide 1 (must emit exactly ONE state:host event back to saving host)
  const slides1 = structuredClone(initState.slides);
  slides1[0].options = ['Ort A', 'Ort B'];
  const ack1 = await emitAck(host, 'host:saveSlides', { slides: slides1 });
  assert.equal(ack1.ok, true);
  assert.equal(ack1.slides[0].options.length, 2);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(hostStateEvents, 1, 'host:saveSlides must deliver exactly ONE state:host event to saving host');

  // Save #2: edit title AND add new options immediately after Save #1
  hostStateEvents = 0;
  const slides2 = structuredClone(ack1.slides);
  slides2[0].title = 'Geänderte Frage nach erstem Speichern?';
  slides2[0].options.push('Ort C', 'Ort D');
  const ack2 = await emitAck(host, 'host:saveSlides', { slides: slides2 });
  assert.equal(ack2.ok, true);
  assert.equal(ack2.slides[0].title, 'Geänderte Frage nach erstem Speichern?');
  assert.deepEqual(ack2.slides[0].options, ['Ort A', 'Ort B', 'Ort C', 'Ort D']);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(hostStateEvents, 1, 'Second consecutive save must also emit exactly ONE state:host event');

  // Save #3: add a new quiz slide, edit its options & correctIndex, and reorder
  const slides3 = structuredClone(ack2.slides);
  slides3.push({
    id: 'slide-custom-quiz',
    type: 'quiz',
    title: 'Neue Zusatzfrage',
    subtitle: 'E2E Test',
    options: ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon'],
    correctIndex: 4,
    durationSec: 30,
    explanation: 'Epsilon stimmt'
  });
  const ack3 = await emitAck(host, 'host:saveSlides', { slides: slides3 });
  assert.equal(ack3.ok, true);
  assert.equal(ack3.slides.length, initState.slides.length + 1);
  const savedCustom = ack3.slides[ack3.slides.length - 1];
  assert.equal(savedCustom.correctIndex, 4);
  assert.deepEqual(savedCustom.options, ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon']);

  // Restart server on same dataDir and confirm all 3 saves persisted in SQLite WAL
  host.disconnect();
  srv.store.dispose();
  await new Promise((resolve) => srv.httpServer.close(resolve));

  srv = await createAppServer({
    dataDir: tmpDir,
    hostPin: '2026',
    publicUrl: 'https://quiz.sh.example'
  });
  await new Promise((resolve) => srv.httpServer.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${srv.httpServer.address().port}`;
  host = ioClient(baseUrl, { auth: { role: 'host', pin: '2026' }, transports: ['websocket'] });
  const reloaded = await waitForEvent(host, 'state:host');
  assert.equal(reloaded.slides[0].title, 'Geänderte Frage nach erstem Speichern?');
  assert.deepEqual(reloaded.slides[0].options, ['Ort A', 'Ort B', 'Ort C', 'Ort D']);
  assert.equal(reloaded.slides.at(-1).id, 'slide-custom-quiz');
  assert.equal(reloaded.slides.at(-1).correctIndex, 4);
});
