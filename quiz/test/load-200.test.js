import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { io as ioClient } from 'socket.io-client';
import { createAppServer } from '../src/server.js';

function emitAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout on ${event}`)), 12000);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

function waitForEvent(socket, event, predicate = () => true, timeoutMs = 12000) {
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

async function run200PlayerSuite({ baseUrl, distinctIps }) {
  const host = ioClient(baseUrl, { auth: { role: 'host', pin: '9988' }, transports: ['websocket'] });
  const hostState = await waitForEvent(host, 'state:host');
  const liveJoinCode = hostState.joinCode;
  assert.match(liveJoinCode, /^\d{6}$/);
  await emitAck(host, 'host:startSession', {});
  const beamer = ioClient(baseUrl, { auth: { role: 'beamer', quizSlug: hostState.quizSlug, code: liveJoinCode }, transports: ['websocket'] });
  await waitForEvent(beamer, 'state:beamer', (s) => s.isLive === true);

  const N = 200;
  const players = [];
  for (let i = 0; i < N; i += 1) {
    const extraHeaders = distinctIps
      ? { 'x-forwarded-for': `198.51.100.${(i % 250) + 1}` }
      : { 'x-forwarded-for': '203.0.113.42' };
    const s = ioClient(baseUrl, {
      auth: { role: 'player', playerId: `load-${distinctIps ? 'diff' : 'same'}-${i}` },
      transports: ['websocket'],
      extraHeaders
    });
    players.push(s);
  }

  try {
    await Promise.all(players.map((s) => waitForEvent(s, 'state:player')));

    const branches = ['Innsbruck', 'Wien', 'Graz', 'Salzburg', 'Bologna', 'BBB', 'Sonstige'];
    const joinResults = await Promise.all(
      players.map((s, i) =>
        emitAck(s, 'player:join', {
          playerId: `load-${distinctIps ? 'diff' : 'same'}-${i}`,
          name: `Studi-${i + 1}`,
          branch: branches[i % branches.length],
          joinCode: liveJoinCode
        })
      )
    );
    assert.equal(joinResults.filter((r) => r.ok).length, N);

    // Quiz burst
    const slideOpenedAll = Promise.all(
      players.map((s) => waitForEvent(s, 'state:player', (st) => st.mode === 'slide' && st.slide?.id === 'slide-3-founding-quiz'))
    );
    await emitAck(host, 'host:goToSlide', { index: 2 });
    await slideOpenedAll;

    const tStart = performance.now();
    const answerResults = await Promise.all(
      players.map((s, i) => emitAck(s, 'player:answer', { choiceIndex: i % 2 === 0 ? 0 : 1 }))
    );
    const answerBurstMs = Math.round(performance.now() - tStart);
    assert.equal(answerResults.filter((r) => r.ok).length, N);

    const revealAll = Promise.all(
      players.map((s) => waitForEvent(s, 'state:player', (st) => st.slidePhase === 'revealed' && st.slide?.id === 'slide-3-founding-quiz'))
    );
    await emitAck(host, 'host:setPhase', { phase: 'revealed' });
    const revealedStates = await revealAll;
    assert.ok(revealedStates[0].myPlayer.score >= 500);
    assert.equal(revealedStates[1].myPlayer.score, 0);

    // Mentimeter Scale burst (200 concurrent matrix submissions)
    const scaleOpenAll = Promise.all(
      players.map((s) => waitForEvent(s, 'state:player', (st) => st.slide?.type === 'scale'))
    );
    await emitAck(host, 'host:goToSlide', { index: 11 });
    await scaleOpenAll;
    const scaleRes = await Promise.all(
      players.map((s, i) => emitAck(s, 'player:answer', { ratings: [(i % 5) + 1, 4, 5, 3] }))
    );
    assert.equal(scaleRes.filter((r) => r.ok).length, N);

    // 200 concurrent reactions + 199 Q&A upvotes
    const reactRes = await Promise.all(players.map((s) => emitAck(s, 'player:reaction', { emoji: '👏' })));
    assert.equal(reactRes.filter((r) => r.ok).length, N);

    const qaRes = await emitAck(players[0], 'qa:submit', { text: 'Testfrage für 200 Studierende', anonymous: true });
    assert.equal(qaRes.ok, true);
    const upvoteRes = await Promise.all(
      players.slice(1).map((s) => emitAck(s, 'qa:upvote', { qaId: qaRes.item.id }))
    );
    assert.equal(upvoteRes.filter((r) => r.ok).length, N - 1);

    await emitAck(host, 'host:resetResponses', { includePlayers: true, includeQa: true });
    return answerBurstMs;
  } finally {
    host.disconnect();
    beamer.disconnect();
    for (const s of players) s.disconnect();
  }
}

test('200 concurrent players load test (same NAT IP & 200 distinct IPs) with SQLite WAL < 220 MiB RSS', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sh-asus-load200-'));
  const { httpServer, store } = await createAppServer({
    dataDir: tmpDir,
    hostPin: '9988',
    publicUrl: 'https://quiz.marcelwalder.eu'
  });

  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    store.dispose();
    await new Promise((resolve) => httpServer.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  const sameIpMs = await run200PlayerSuite({ baseUrl, distinctIps: false });
  const diffIpMs = await run200PlayerSuite({ baseUrl, distinctIps: true });

  const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
  console.log(`200-user bursts -> Same IP: ${sameIpMs}ms | Distinct IPs: ${diffIpMs}ms | Process RSS: ${memMb} MiB`);
  assert.ok(memMb < 220, `Expected RSS < 220 MiB, got ${memMb} MiB`);
});
