import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { pgDb } from '../../src/utils/postgresDatabase.js';
import { pgConfig } from '../../src/config/database/postgres.js';
import { triggerDefinitions } from '../../src/utils/database/schema.js';
import { getAFKKey } from '../../src/utils/database/keys.js';

before(async () => {
    assert.equal(await pgDb.connect(), true);
});

after(async () => {
    await pgDb.disconnect();
});

test('startup creates every configured table', async () => {
    const { rows } = await pgDb.pool.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
    );
    const existing = new Set(rows.map((row) => row.table_name));
    const missing = Object.values(pgConfig.tables).filter((table) => !existing.has(table));
    assert.deepEqual(missing, []);
});

test('every table with an updated_at trigger has that column', async () => {
    const { rows } = await pgDb.pool.query(
        "SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'updated_at'",
    );
    const withColumn = new Set(rows.map((row) => row.table_name));
    assert.deepEqual(triggerDefinitions.map(({ table }) => table).filter((table) => !withColumn.has(table)), []);
});

test('AFK can be set again while it is already set', async () => {
    const key = getAFKKey('200000000000000001', '300000000000000001');
    await pgDb.set(key, { reason: 'lunch' });
    await pgDb.set(key, { reason: 'dinner' });
    assert.equal((await pgDb.get(key)).reason, 'dinner');
});

test('a guild config survives a write and a read', async () => {
    const key = 'guild:200000000000000001:config';
    await pgDb.set(key, { prefix: '?' });
    assert.deepEqual(await pgDb.get(key), { prefix: '?' });
});
