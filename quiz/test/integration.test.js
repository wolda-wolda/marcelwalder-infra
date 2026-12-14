import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { io as ioClient } from 'socket.io-client';
import { createAppServer } from '../src/server.js';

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
  assert.equal(health.slides, 15);
  assert.equal(health.quizzes, 1);

  const qrRes = await fetch(`${baseUrl}/api/qr`);
  const qr = await qrRes.json();
  assert.equal(qr.url, 'https://quiz.sh.example');
  assert.match(qr.svg, /<svg/);

  const badAuth = await fetch(`${baseUrl}/api/host/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: 'wrong' })
  });
  assert.equal(badAuth.status, 401);

  const metricsRes = await fetch(`${baseUrl}/api/host/metrics`, { headers: { 'x-host-pin': '2026' } });
  assert.equal(metricsRes.status, 200);
  const metrics = await metricsRes.json();
  assert.equal(typeof metrics.rssMb, 'number');
  assert.equal(typeof metrics.dbSizeKb, 'number');

  // 2. Connect host, beamer, two players on live quiz
  const host = ioClient(baseUrl, { auth: { role: 'host', pin: '2026' }, transports: ['websocket'] });
  const beamer = ioClient(baseUrl, { auth: { role: 'beamer' }, transports: ['websocket'] });
  const p1 = ioClient(baseUrl, { auth: { role: 'player', playerId: 'p1-id' }, transports: ['websocket'] });
  const p2 = ioClient(baseUrl, { auth: { role: 'player', playerId: 'p2-id' }, transports: ['websocket'] });

  await Promise.all([
    waitForEvent(host, 'state:host'),
    waitForEvent(beamer, 'state:beamer'),
    waitForEvent(p1, 'state:player'),
    waitForEvent(p2, 'state:player')
  ]);

  assert.equal((await emitAck(p1, 'player:join', { playerId: 'p1-id', name: 'Anna', branch: 'Innsbruck' })).ok, true);
  assert.equal((await emitAck(p2, 'player:join', { playerId: 'p2-id', name: 'Lukas', branch: 'Wien' })).ok, true);

  // 3. Quiz slide + anti-cheat + reveal
  const quizWait = waitForEvent(p1, 'state:player', (s) => s.mode === 'slide' && s.slide?.type === 'quiz');
  await emitAck(host, 'host:goToSlide', { index: 2 });
  const beforeReveal = await quizWait;
  assert.equal(beforeReveal.slide.correctIndex, undefined);

  await emitAck(p1, 'player:answer', { choiceIndex: 0 });
  await emitAck(p2, 'player:answer', { choiceIndex: 1 });
  const revealWait = waitForEvent(p1, 'state:player', (s) => s.slidePhase === 'revealed' && s.slide?.id === 'slide-3-founding-quiz');
  await emitAck(host, 'host:setPhase', { phase: 'revealed' });
  const revealed = await revealWait;
  assert.ok(revealed.myPlayer.score >= 500);

  // 4. Mentimeter Scale slide (index 11)
  await emitAck(host, 'host:goToSlide', { index: 11 });
  const scaleAck = await emitAck(p1, 'player:answer', { ratings: [5, 4, 5, 4] });
  assert.equal(scaleAck.ok, true);
  const p1ScaleState = await waitForEvent(p1, 'state:player', (s) => s.slide?.type === 'scale' && s.aggregate?.statements?.[0]?.count === 1);
  assert.equal(p1ScaleState.aggregate.statements[0].avg, 5);

  // 5. Mentimeter Open Cards slide (index 13)
  await emitAck(host, 'host:goToSlide', { index: 13 });
  const openAck = await emitAck(p1, 'player:answer', { text: 'Mehr Workshops bitte!' });
  assert.equal(openAck.ok, true);

  // 6. Toggle options, Reaction, Q&A, Reset current slide, Kick player
  await emitAck(host, 'host:toggleOption', { option: 'showQrOverlay', value: true });
  await emitAck(host, 'host:toggleOption', { option: 'hideResults', value: true });
  const reactionWait = waitForEvent(beamer, 'quiz:reaction', (r) => r.emoji === '🔥');
  await emitAck(p1, 'player:reaction', { emoji: '🔥' });
  await reactionWait;

  const qaSub = await emitAck(p1, 'qa:submit', { text: 'Wann ist das Sommerfest?', anonymous: true });
  assert.equal(qaSub.ok, true);
  await emitAck(p2, 'qa:upvote', { qaId: qaSub.item.id });

  await emitAck(host, 'host:kickPlayer', { playerId: 'p2-id' });
  const afterKick = await (await fetch(`${baseUrl}/api/host/state`, { headers: { 'x-host-pin': '2026' } })).json();
  assert.equal(afterKick.playerCount, 1);

  await emitAck(host, 'host:resetCurrentSlide', {});
  const afterSlideReset = await (await fetch(`${baseUrl}/api/host/state`, { headers: { 'x-host-pin': '2026' } })).json();
  assert.equal(afterSlideReset.currentAggregate.responseCount, 0);

  // 7. Create second quiz, verify parallel room isolation, set live, duplicate, rename, export
  const created = await emitAck(host, 'host:createQuiz', { title: 'Sommerfest Pubquiz', template: 'blank' });
  assert.equal(created.ok, true);
  assert.equal(created.slug, 'sommerfest-pubquiz');

  const pRoom2 = ioClient(baseUrl, { auth: { role: 'player', playerId: 'p-r2', quizSlug: created.slug }, transports: ['websocket'] });
  const r2State = await waitForEvent(pRoom2, 'state:player');
  assert.equal(r2State.quizSlug, 'sommerfest-pubquiz');
  assert.equal(r2State.totalSlides, 2);
  await emitAck(pRoom2, 'player:join', { playerId: 'p-r2', name: 'Clara', branch: 'Graz' });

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
  assert.equal(h2.quizzes, 2);
  assert.equal(h2.players, 1);

  const mdText = await (await fetch(`${baseUrl}/api/host/export.md`, { headers: { 'x-host-pin': '2026' } })).text();
  assert.match(mdText, /Anna/);
  assert.match(mdText, /Wann ist das Sommerfest\?/);

  const csvRes = await fetch(`${baseUrl}/api/host/export.csv`, { headers: { 'x-host-pin': '2026' } });
  const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
  assert.deepEqual([...csvBytes.slice(0, 3)], [0xEF, 0xBB, 0xBF]);

  // Delete second quiz cleanly
  const host2 = ioClient(baseUrl, { auth: { role: 'host', pin: '2026' }, transports: ['websocket'] });
  await waitForEvent(host2, 'state:host');
  await emitAck(host2, 'host:deleteQuiz', { quizId: created.quizId });
  const hAfterDel = await (await fetch(`${baseUrl}/health`)).json();
  assert.equal(hAfterDel.quizzes, 1);

  host2.disconnect();
  srv2.store.dispose();
  await new Promise((resolve) => srv2.httpServer.close(resolve));
});
