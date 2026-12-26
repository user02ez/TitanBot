import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDatabaseWatchdog } from '../../src/services/databaseWatchdog.js';

async function run(answers) {
    const shutdowns = [];
    const client = {
        db: { ping: async () => answers.shift() },
        shutdown: async (...args) => { shutdowns.push(args); },
    };
    const check = createDatabaseWatchdog(client);
    while (answers.length > 0) await check();
    return shutdowns;
}

test('three failed checks in a row shut the bot down with a non-zero exit code', async () => {
    assert.deepEqual(await run([false, false]), []);
    assert.deepEqual(await run([false, false, false]), [['DB_DEGRADED', 1]]);
});

test('one good check starts the count again', async () => {
    assert.deepEqual(await run([false, false, true, false, false]), []);
});
