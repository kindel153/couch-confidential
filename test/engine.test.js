// Plays full games with only bots, very fast, and checks the game reaches the end.
// Run: node test/engine.test.js
const assert = require('assert');
const { Room } = require('../game');

function playGame(nBots) {
  return new Promise((resolve, reject) => {
    const seen = new Set();
    const room = new Room('TEST', (r) => {
      seen.add(r.phase + (r.item ? ':' + r.item.type : ''));
      if (r.phase === 'results') resolve({ room: r, seen });
    });
    room.scale = (sec) => sec * 15; // 1 game second = 15 ms
    for (let i = 0; i < nBots; i++) assert.ok(room.addBot().player);
    assert.ok(room.start().ok);
    setTimeout(() => reject(new Error('game did not finish')), 20000);
  });
}

(async () => {
  for (const n of [3, 5, 8]) {
    const { room, seen } = await playGame(n);
    assert.equal(room.rounds.length, 4, 'three rounds plus finale');
    for (const t of ['question:pick', 'question:closest', 'question:rank', 'question:order', 'question:tf', 'question:whosaid', 'scores', 'intro', 'aboutme', 'warn'])
      assert.ok(seen.has(t), `missed ${t}`);
    const friendItems = room.rounds.flatMap((r) => r.items).filter((i) => i.subjectId);
    assert.ok(friendItems.length >= 5, 'friend questions were made');
    assert.ok(room.results.winners.length >= 1);
    const total = room.players.reduce((s, p) => s + p.score, 0);
    console.log(`${n} bots: OK. ${room.players.map((p) => `${p.name} ${p.score}`).join(', ')} | awards: ${room.results.awards.map((a) => a.title).join(', ')} | total ${total}`);
    // play again works and deals new prompts
    const before = room.players[0].aboutMe.prompts.join();
    assert.ok(room.start().ok);
    assert.notEqual(room.players[0].aboutMe.prompts.join(), before);
    room.destroy();
  }
  // rules
  const r = new Room('RULE');
  r.addBot(); r.addBot();
  assert.ok(r.start().error, 'needs 3 players');
  assert.ok(r.addPlayer({ name: 'robo rita' }).error, 'duplicate names blocked');
  assert.ok(r.addPlayer({ name: '   ' }).error, 'empty name blocked');
  r.destroy();
  console.log('All engine tests passed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
