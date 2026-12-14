import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { io as ioClient } from 'socket.io-client';
import { createAppServer } from '../src/server.js';

function emitAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout on ${event}`)), 10000);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

function waitForEvent(socket, event, predicate = () => true, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timeout waiting for ${event}`));
    }, timeoutMs);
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

test('200 concurrent players burst load test stays within 220 MB RSS with 0 errors', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sh-asus-load200-'));
  const { httpServer, store } = await createAppServer({
    dataDir: tmpDir,
    hostPin: '9988',
    publicUrl: 'https://quiz.marcelwalder.eu'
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

  const host = ioClient(baseUrl, { auth: { role: 'host', pin: '9988' }, transports: ['websocket'] });
  const beamer = ioClient(baseUrl, { auth: { role: 'beamer' }, transports: ['websocket'] });
  sockets.push(host, beamer);
  await Promise.all([waitForEvent(host, 'state:host'), waitForEvent(beamer, 'state:beamer')]);

  const N = 200;
  const players = [];
  for (let i = 0; i < N; i += 1) {
    const s = ioClient(baseUrl, {
      auth: { role: 'player', playerId: `load-p-${i}` },
      transports: ['websocket']
    });
    sockets.push(s);
    players.push(s);
  }

  await Promise.all(players.map((s) => waitForEvent(s, 'state:player')));

  const branches = ['Innsbruck', 'Wien', 'Graz', 'Salzburg', 'Bologna', 'BBB', 'Sonstige'];
  const joinResults = await Promise.all(
    players.map((s, i) =>
      emitAck(s, 'player:join', {
        playerId: `load-p-${i}`,
        name: `Studi-${i + 1}`,
        branch: branches[i % branches.length]
      })
    )
  );
  assert.equal(joinResults.filter((r) => r.ok).length, N);

  // Open Quiz slide (index 2)
  const slideOpenedAll = Promise.all(
    players.map((s) => waitForEvent(s, 'state:player', (st) => st.mode === 'slide' && st.slide?.id === 'slide-3-founding-quiz'))
  );
  await emitAck(host, 'host:goToSlide', { index: 2 });
  await slideOpenedAll;

  // 200 concurrent answer burst
  const tStart = performance.now();
  const answerResults = await Promise.all(
    players.map((s, i) => emitAck(s, 'player:answer', { choiceIndex: i % 2 === 0 ? 0 : 1 }))
  );
  const answerBurstMs = Math.round(performance.now() - tStart);
  assert.equal(answerResults.filter((r) => r.ok).length, N);

  // Reveal and verify all 200 receive scores
  const revealAll = Promise.all(
    players.map((s) => waitForEvent(s, 'state:player', (st) => st.slidePhase === 'revealed' && st.slide?.id === 'slide-3-founding-quiz'))
  );
  await emitAck(host, 'host:setPhase', { phase: 'revealed' });
  const revealedStates = await revealAll;
  assert.ok(revealedStates[0].myPlayer.score >= 500);
  assert.equal(revealedStates[1].myPlayer.score, 0);

  // 50 concurrent wordcloud entries + 200 Q&A upvotes
  await emitAck(host, 'host:goToSlide', { index: 1 });
  const wcRes = await Promise.all(
    players.slice(0, 50).map((s, i) => emitAck(s, 'player:answer', { word: `Idee-${i % 10}` }))
  );
  assert.equal(wcRes.filter((r) => r.ok).length, 50);

  const qaRes = await emitAck(players[0], 'qa:submit', { text: 'Testfrage für 200 Studierende', anonymous: true });
  assert.equal(qaRes.ok, true);
  const upvoteRes = await Promise.all(
    players.slice(1).map((s) => emitAck(s, 'qa:upvote', { qaId: qaRes.item.id }))
  );
  assert.equal(upvoteRes.filter((r) => r.ok).length, N - 1);

  const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
  console.log(`200-user burst completed in ${answerBurstMs}ms | Process RSS: ${memMb} MiB`);
  assert.ok(memMb < 220, `Expected RSS < 220 MiB, got ${memMb} MiB`);
});
