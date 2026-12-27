import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createWebApp } from '../../src/webApp.js';
import { pgDb } from '../../src/utils/database.js';
import { createDatabaseWatchdog } from '../../src/services/databaseWatchdog.js';
import { connectTestDatabase, withDatabaseDown } from '../helpers/database.js';

let server;
let url;

before(async () => {
    const { db } = await connectTestDatabase();
    server = createWebApp({ config: {}, db, isReady: () => true }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    url = `http://127.0.0.1:${server.address().port}/health`;
});
after(async () => {
    server.close();
    await pgDb.disconnect();
});

test('/health follows the real database: 200, then 503 when it is lost, then 200 again', async () => {
    assert.equal((await fetch(url)).status, 200);
    await withDatabaseDown(async () => assert.equal((await fetch(url)).status, 503));
    assert.equal((await fetch(url)).status, 200);
});

test('the watchdog asks for a restart after three checks against a lost database', async () => {
    const shutdowns = [];
    const check = createDatabaseWatchdog({ db: pgDb, shutdown: async (...args) => { shutdowns.push(args); } });
    await check();
    await withDatabaseDown(async () => { await check(); await check(); await check(); });
    assert.deepEqual(shutdowns, [['DB_DEGRADED', 1]]);
});
