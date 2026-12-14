import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { io as ioClient } from 'socket.io-client';
import { createAppServer } from '../src/server.js';

function emitAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${event}`)), 4000);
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
    }, 4000);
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

test('sh.asus Quiz full real-time lifecycle, anti-cheat, scoring, moderation & exports', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sh-asus-test-'));
  const { httpServer, store } = await createAppServer({
    dataDir: tmpDir,
    hostPin: '2026',
    publicUrl: 'https://quiz.sh.example'
  });

  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const sockets = [];
  t.after(async () => {
    for (const s of sockets) s.disconnect();
    store.dispose();
    await store.flush();
    await new Promise((resolve) => httpServer.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  // 1. Health & QR endpoints
  const healthRes = await fetch(`${baseUrl}/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.slides, 14);

  const qrRes = await fetch(`${baseUrl}/api/qr`);
  assert.equal(qrRes.status, 200);
  const qr = await qrRes.json();
  assert.equal(qr.url, 'https://quiz.sh.example');
  assert.match(qr.svg, /<svg/);

  // 2. Host auth check
  const badAuth = await fetch(`${baseUrl}/api/host/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: 'wrong' })
  });
  assert.equal(badAuth.status, 401);

  const goodAuth = await fetch(`${baseUrl}/api/host/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '2026' })
  });
  assert.equal(goodAuth.status, 200);

  // 3. Connect host, beamer, and two players
  const host = ioClient(baseUrl, { auth: { role: 'host', pin: '2026' } });
  const beamer = ioClient(baseUrl, { auth: { role: 'beamer' } });
  const p1 = ioClient(baseUrl, { auth: { role: 'player', playerId: 'p1-id' } });
  const p2 = ioClient(baseUrl, { auth: { role: 'player', playerId: 'p2-id' } });
  sockets.push(host, beamer, p1, p2);

  await Promise.all([
    waitForEvent(host, 'state:host'),
    waitForEvent(beamer, 'state:beamer'),
    waitForEvent(p1, 'state:player'),
    waitForEvent(p2, 'state:player')
  ]);

  const j1 = await emitAck(p1, 'player:join', { playerId: 'p1-id', name: 'Anna', branch: 'Innsbruck' });
  const j2 = await emitAck(p2, 'player:join', { playerId: 'p2-id', name: 'Lukas', branch: 'Wien' });
  assert.equal(j1.ok, true);
  assert.equal(j2.ok, true);

  // 4. Slide 0 (poll)
  await emitAck(host, 'host:goToSlide', { index: 0 });
  const a1Poll = await emitAck(p1, 'player:answer', { choiceIndex: 0 });
  const a2Poll = await emitAck(p2, 'player:answer', { choiceIndex: 1 });
  assert.equal(a1Poll.ok, true);
  assert.equal(a2Poll.ok, true);

  // 5. Slide 1 (wordcloud)
  await emitAck(host, 'host:goToSlide', { index: 1 });
  await emitAck(p1, 'player:answer', { word: 'Motiviert' });
  await emitAck(p2, 'player:answer', { word: 'motiviert' });

  // 6. Slide 2 (quiz) - anti-cheat before reveal & deterministic scoring on reveal
  const quizWait = waitForEvent(p1, 'state:player', (s) => s.mode === 'slide' && s.slide?.type === 'quiz');
  await emitAck(host, 'host:goToSlide', { index: 2 });
  const quizStateBeforeReveal = await quizWait;
  assert.equal(quizStateBeforeReveal.slide.correctIndex, undefined);
  assert.equal(quizStateBeforeReveal.aggregate.correctIndex, null);

  await emitAck(p1, 'player:answer', { choiceIndex: 0 }); // correct
  const dupAttempt = await emitAck(p1, 'player:answer', { choiceIndex: 1 });
  assert.equal(dupAttempt.ok, false);
  await emitAck(p2, 'player:answer', { choiceIndex: 2 }); // wrong

  const revealWait = waitForEvent(p1, 'state:player', (s) => s.slidePhase === 'revealed' && s.slide?.id === 'slide-3-founding-quiz');
  await emitAck(host, 'host:setPhase', { phase: 'revealed' });
  const revealedState = await revealWait;
  assert.equal(revealedState.aggregate.correctIndex, 0);
  assert.ok(revealedState.myPlayer.score >= 500 && revealedState.myPlayer.score <= 1000);
  assert.equal(revealedState.topLeaderboard.find((r) => r.id === 'p2-id')?.score, 0);

  // 7. Slide 5 (estimate)
  await emitAck(host, 'host:goToSlide', { index: 5 });
  await emitAck(p1, 'player:answer', { value: 15000 }); // exact = +1000
  await emitAck(p2, 'player:answer', { value: 18000 }); // close = partial
  const estRevealWait = waitForEvent(p1, 'state:player', (s) => s.slidePhase === 'revealed' && s.slide?.id === 'slide-6-students-estimate');
  await emitAck(host, 'host:setPhase', { phase: 'revealed' });
  const estRevealed = await estRevealWait;
  assert.equal(estRevealed.aggregate.correctValue, 15000);
  const p1Total = estRevealed.topLeaderboard.find((r) => r.id === 'p1-id').score;
  const p2Total = estRevealed.topLeaderboard.find((r) => r.id === 'p2-id').score;
  assert.ok(p1Total > p2Total && p2Total > 0);

  // 8. Slide 6 (ranking)
  await emitAck(host, 'host:goToSlide', { index: 6 });
  const rankAck = await emitAck(p1, 'player:answer', { order: [1, 0, 3] });
  assert.equal(rankAck.ok, true);

  // 9. Q&A submit, upvote, moderate
  const qaSub = await emitAck(p1, 'qa:submit', { text: 'Mehr Workshops in Innsbruck bitte!', anonymous: true });
  assert.equal(qaSub.ok, true);
  assert.equal(qaSub.item.author, 'Anonym');
  const upAck = await emitAck(p2, 'qa:upvote', { qaId: qaSub.item.id });
  assert.equal(upAck.ok, true);
  assert.equal(upAck.item.upvotes.length, 2);

  await emitAck(host, 'host:moderateQa', { qaId: qaSub.item.id, action: 'togglePin' });
  await emitAck(host, 'host:moderateQa', { qaId: qaSub.item.id, action: 'toggleAnswered' });

  // 10. Exports (Markdown & UTF-8 BOM CSV)
  const mdRes = await fetch(`${baseUrl}/api/host/export.md`, { headers: { 'x-host-pin': '2026' } });
  assert.equal(mdRes.status, 200);
  const mdText = await mdRes.text();
  assert.match(mdText, /sh\.asus Vollversammlung/);
  assert.match(mdText, /Mehr Workshops in Innsbruck bitte!/);
  assert.match(mdText, /Motiviert/i);

  const csvRes = await fetch(`${baseUrl}/api/host/export.csv`, { headers: { 'x-host-pin': '2026' } });
  assert.equal(csvRes.status, 200);
  const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
  assert.deepEqual([...csvBytes.slice(0, 3)], [0xEF, 0xBB, 0xBF]);
  const csvText = new TextDecoder('utf-8', { ignoreBOM: true }).decode(csvBytes);
  assert.match(csvText, /Anna/);

  // 11. Slide editor save & deck JSON roundtrip
  const hostState = await (await fetch(`${baseUrl}/api/host/state`, { headers: { 'x-host-pin': '2026' } })).json();
  const editedSlides = [...hostState.slides, { id: 'custom-poll', type: 'poll', title: 'Pizza danach?', options: ['Ja', 'Klar'] }];
  const saveAck = await emitAck(host, 'host:saveSlides', { slides: editedSlides });
  assert.equal(saveAck.ok, true);

  const deckJson = await (await fetch(`${baseUrl}/api/host/deck.json`, { headers: { 'x-host-pin': '2026' } })).json();
  assert.equal(deckJson.length, 15);

  // 12. Reset responses
  const resetAck = await emitAck(host, 'host:resetResponses', { includePlayers: true, includeQa: true });
  assert.equal(resetAck.ok, true);
  const afterReset = await (await fetch(`${baseUrl}/api/host/state`, { headers: { 'x-host-pin': '2026' } })).json();
  assert.equal(afterReset.playerCount, 0);
  assert.equal(afterReset.qaItems.length, 0);
});
