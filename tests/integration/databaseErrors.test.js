import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { db, pgDb, getFromDb, setInDb, deleteFromDb, saveTicketData, getOpenTicketCountForUser, incrementTicketCounter, getWelcomeConfig, updateWelcomeConfig, markGiveawayEnded, getEndedGiveaways, getWarningsKey } from '../../src/utils/database.js';
import { getGuildConfig, setGuildConfig, updateGuildConfig } from '../../src/services/config/guildConfig.js';
import { WarningService } from '../../src/services/moderation/warningService.js';
import { getModerationCases, logModerationAction } from '../../src/utils/moderation.js';
import { getGuildGiveaways, saveGiveaway } from '../../src/utils/giveaways.js';
import { setLogChannel } from '../../src/services/loggingService.js';
import { connectTestDatabase, isDatabaseError, withDatabaseDown } from '../helpers/database.js';

const GUILD = '200000000000000010';
const USER = '300000000000000010';
let client;

before(async () => { client = await connectTestDatabase(); });
after(() => pgDb.disconnect());

test('every storage helper throws when Postgres goes away, and works again after', async () => {
    await setInDb('probe', 1);
    await withDatabaseDown(async () => {
        await assert.rejects(getFromDb('probe', 'default'), isDatabaseError);
        await assert.rejects(setInDb('probe', 2), isDatabaseError);
        await assert.rejects(deleteFromDb('probe'), isDatabaseError);
        await assert.rejects(getGuildConfig(client, GUILD), isDatabaseError);
        await assert.rejects(setLogChannel(client, GUILD, 'reports', '1'), isDatabaseError);
        await assert.rejects(getWelcomeConfig(client, GUILD), isDatabaseError);
        await assert.rejects(getOpenTicketCountForUser(GUILD, USER), isDatabaseError);
        await assert.rejects(getGuildGiveaways(client, GUILD), isDatabaseError);
        await assert.rejects(WarningService.getWarnings(GUILD, USER), isDatabaseError);
        await assert.rejects(getModerationCases(GUILD), isDatabaseError);
        assert.equal(await pgDb.ping(), false);
    });
    assert.equal(await getFromDb('probe'), 1);
    assert.equal(await pgDb.ping(), true);
});

test('a failed read during an update does not overwrite the saved settings', async () => {
    await setGuildConfig(client, GUILD, { prefix: '?' });
    await updateWelcomeConfig(client, GUILD, { enabled: true, channelId: '123' });
    await withDatabaseDown(async () => {
        await assert.rejects(updateGuildConfig(client, GUILD, { dmOnClose: false }), isDatabaseError);
        await assert.rejects(updateWelcomeConfig(client, GUILD, { goodbyeEnabled: true }), isDatabaseError);
    });
    assert.equal((await getGuildConfig(client, GUILD)).prefix, '?');
    assert.equal((await getWelcomeConfig(client, GUILD)).channelId, '123');
});

test('a transaction saves everything or nothing', async () => {
    await assert.rejects(db.transaction(async () => {
        await setInDb('tx:a', 1);
        await db.transaction(() => setInDb('tx:b', 1));
        throw new Error('stop');
    }), /stop/);
    assert.equal(await getFromDb('tx:a'), null);
    assert.equal(await getFromDb('tx:b'), null);
});

test('losing the connection during a transaction fails that transaction, not the bot', async () => {
    await setInDb('lost', 1);
    await assert.rejects(db.transaction(async () => {
        await setInDb('lost', 2);
        const { rows: [{ pid }] } = await db.query('SELECT pg_backend_pid() AS pid');
        await pgDb.pool.query('SELECT pg_terminate_backend($1)', [pid]);
        await new Promise((resolve) => setTimeout(resolve, 200));
        await setInDb('lost', 3);
    }), isDatabaseError);
    assert.equal(await getFromDb('lost'), 1);
});

test('a transaction that swallowed a query error is reported as failed', async () => {
    await assert.rejects(db.transaction(async () => {
        await setInDb('tx:c', 1);
        await db.query('SELECT * FROM no_such_table').catch(() => {});
    }), isDatabaseError);
    assert.equal(await getFromDb('tx:c'), null);
});

test('a structured write that fails halfway leaves the old rows in place', async () => {
    const key = `guild:${GUILD}:giveaways`;
    await db.set(key, [{ messageId: '1', endsAt: Date.now() + 1e6 }]);
    await assert.rejects(db.set(key, [{ messageId: '2' }, { messageId: 'x'.repeat(50) }]), isDatabaseError);
    assert.deepEqual((await db.get(key)).map((g) => g.messageId), ['1']);
});

test('concurrent counters and warnings do not lose updates', async () => {
    const numbers = await Promise.all(Array.from({ length: 10 }, () => incrementTicketCounter(GUILD)));
    assert.equal(new Set(numbers).size, 10);

    await Promise.all(Array.from({ length: 5 }, (_, i) =>
        WarningService.addWarning({ guildId: GUILD, userId: USER, moderatorId: '1', reason: `r${i}` })));
    assert.equal(await WarningService.getWarningCount(GUILD, USER), 5);
});

test('unreadable warning data is reported and left untouched', async () => {
    const key = getWarningsKey(GUILD, '300000000000000011');
    await setInDb(key, { broken: true });
    await assert.rejects(
        WarningService.addWarning({ guildId: GUILD, userId: '300000000000000011', moderatorId: '1', reason: 'x' }),
        isDatabaseError,
    );
    assert.deepEqual(await getFromDb(key), { broken: true });
});

test('a moderation action whose case cannot be saved says the action still happened', async () => {
    const guild = { id: GUILD };
    const event = { action: 'Member Banned', target: `someone (${USER})`, executor: 'mod (1)', metadata: { userId: USER } };
    const logClient = { ...client, guilds: { cache: new Map(), fetch: async () => null } };

    await withDatabaseDown(() => assert.rejects(
        logModerationAction({ client: logClient, guild, event }),
        (error) => isDatabaseError(error) && /went through.*could not save the case/.test(error.userMessage),
    ));
    assert.deepEqual(await getModerationCases(GUILD), []);

    const ids = await Promise.all([1, 2, 3].map(() => logModerationAction({ client: logClient, guild, event })));
    assert.deepEqual(ids.sort(), [1, 2, 3]);
    assert.equal((await getModerationCases(GUILD)).length, 3);
});

test('an ended giveaway stays ended even after another save rewrote its row', async () => {
    const guildId = '200000000000000011';
    await saveGiveaway(client, guildId, { messageId: '10', endsAt: Date.now() - 1000, participants: [] });
    const [due] = (await getEndedGiveaways()).filter((row) => row.guild_id === guildId);
    await saveGiveaway(client, guildId, { messageId: '11', endsAt: Date.now() + 1e6, participants: [] });

    await markGiveawayEnded(guildId, due.message_id, { ...due.data, ended: true });
    assert.equal((await getEndedGiveaways()).filter((row) => row.guild_id === guildId).length, 0);
    await assert.rejects(markGiveawayEnded(guildId, 'missing', {}), isDatabaseError);
});

test('open tickets are counted per member', async () => {
    await saveTicketData(GUILD, '400000000000000001', { userId: USER, status: 'open' });
    await saveTicketData(GUILD, '400000000000000002', { userId: USER, status: 'closed' });
    assert.equal(await getOpenTicketCountForUser(GUILD, USER), 1);
});
