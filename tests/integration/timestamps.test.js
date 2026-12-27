import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { pgDb } from '../../src/utils/postgresDatabase.js';

before(() => pgDb.connect());
after(() => pgDb.disconnect());

async function dueNow(guildId) {
    const { rows } = await pgDb.pool.query(
        'SELECT message_id FROM giveaways WHERE guild_id = $1 AND ends_at <= NOW()',
        [guildId],
    );
    return rows.map((row) => row.message_id);
}

test('giveaway end times do not depend on the time zone the bot runs in', async () => {
    const guildId = '200000000000000012';
    const originalZone = process.env.TZ;
    try {
        for (const zone of ['America/Los_Angeles', 'Asia/Tokyo']) {
            process.env.TZ = zone;
            await pgDb.set(`guild:${guildId}:giveaways`, [
                { messageId: '20', endsAt: Date.now() - 60_000 },
                { messageId: '21', endsAt: Date.now() + 60_000 },
            ]);
            assert.deepEqual(await dueNow(guildId), ['20'], zone);
        }

        const lastMessage = Date.now();
        await pgDb.set(`guild:${guildId}:leveling:users:300000000000000012`, { xp: 1, lastMessage });
        assert.equal((await pgDb.get(`guild:${guildId}:leveling:users:300000000000000012`)).lastMessage, lastMessage);
    } finally {
        if (originalZone === undefined) delete process.env.TZ; else process.env.TZ = originalZone;
    }
});
