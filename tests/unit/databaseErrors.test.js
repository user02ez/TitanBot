import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getWelcomeConfig, pgDb } from '../../src/utils/database.js';
import { getUserMessage } from '../../src/utils/errorHandler.js';

const key = 'guild:200000000000000001:config';

for (const [name, call] of Object.entries({
    get: () => pgDb.get(key, {}),
    set: () => pgDb.set(key, {}),
    delete: () => pgDb.delete(key),
    list: () => pgDb.list('guild:'),
    exists: () => pgDb.exists(key),
    increment: () => pgDb.increment('counter'),
    decrement: () => pgDb.decrement('counter'),
    query: () => pgDb.query('SELECT 1'),
    transaction: () => pgDb.transaction(async () => {}),
    insertVerificationAudit: () => pgDb.insertVerificationAudit({ guildId: '1', userId: '2', action: 'x' }),
})) {
    test(`${name}() throws a database error when Postgres is not connected`, async () => {
        await assert.rejects(call, (error) => {
            assert.equal(error.type, 'database');
            assert.match(getUserMessage(error), /could not reach my database/);
            return true;
        });
    });
}

test('getWelcomeConfig throws, instead of returning defaults, when the database is unavailable', async () => {
    const isDatabaseError = (error) => error.type === 'database';
    await assert.rejects(getWelcomeConfig({}, '200000000000000001'), isDatabaseError);
    await assert.rejects(getWelcomeConfig({ db: pgDb }, '200000000000000001'), isDatabaseError);
});
