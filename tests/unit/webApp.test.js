import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createWebApp } from '../../src/webApp.js';

const state = { database: true, loggedIn: true };
const bot = {
    config: {},
    db: { ping: async () => state.database },
    isReady: () => state.loggedIn,
    guilds: { cache: new Map() },
    commands: new Map(),
};
let server;
let base;

before(async () => {
    server = createWebApp(bot).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function check(database, loggedIn) {
    Object.assign(state, { database, loggedIn });
    const [health, ready] = await Promise.all([fetch(`${base}/health`), fetch(`${base}/ready`)]);
    return { health: health.status, ready: ready.status, body: await health.json() };
}

test('/health returns 503 while the database is down and 200 once it is back', async () => {
    const down = await check(false, true);
    assert.equal(down.health, 503);
    assert.equal(down.body.status, 'degraded');
    assert.equal(down.body.reason, 'Database unavailable');
    assert.deepEqual(down.body.database, { connected: false });
    assert.equal(down.ready, 503);

    const up = await check(true, true);
    assert.equal(up.health, 200);
    assert.equal(up.body.status, 'healthy');
    assert.equal('reason' in up.body, false);
    assert.equal(up.ready, 200);
});

test('/ready also needs the Discord login', async () => {
    const result = await check(true, false);
    assert.equal(result.health, 200);
    assert.equal(result.ready, 503);
});
