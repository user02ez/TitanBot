import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { ChannelType, PermissionFlagsBits } from 'discord.js';
import reportCommand from '../../src/commands/Utility/modules/report.js';
import { createReport, deliverReport, retryQueuedReports } from '../../src/services/reportService.js';
import { setLogChannel, setLoggingEnabled } from '../../src/services/loggingService.js';
import { db, pgDb } from '../../src/utils/database.js';
import { connectTestDatabase, isDatabaseError, withDatabaseDown } from '../helpers/database.js';
import { fakeChannel, fakeGuild, fakeInteraction, replyText } from '../helpers/discord.js';

const GUILD = '200000000000000030';
const OWNER = '300000000000000030';
const MODS = ['300000000000000031', '300000000000000032'];
const REPORTER = { id: '300000000000000033', tag: 'reporter' };
const TARGET = { id: '300000000000000034', tag: 'target' };
const STAFF_QUEUE = '400000000000000030';
const MOD_LOG = '400000000000000031';
const FILED_IN = '400000000000000032';

let staffQueue;
let modLog;
let guild;
let client;

before(async () => {
    process.env.MODERATOR_IDS = MODS.join(', ');
    await connectTestDatabase();
});
after(() => pgDb.disconnect());

beforeEach(async () => {
    await db.query('DELETE FROM reports');
    staffQueue = fakeChannel(STAFF_QUEUE);
    modLog = fakeChannel(MOD_LOG);
    guild = fakeGuild({ id: GUILD, ownerId: OWNER, channels: [staffQueue, modLog] });
    client = { db, isReady: () => true, guilds: { cache: new Map([[GUILD, guild]]) } };
    await setLogChannel(client, GUILD, 'reports', STAFF_QUEUE);
    await setLogChannel(client, GUILD, 'audit', MOD_LOG);
    await setLoggingEnabled(client, GUILD, true);
});

async function fileReport() {
    const interaction = fakeInteraction({
        guild, client, user: REPORTER, channelId: FILED_IN,
        options: { user: TARGET, reason: 'spam in general @everyone' },
    });
    await reportCommand.execute(interaction, {}, client);
    const { rows } = await db.query('SELECT * FROM reports ORDER BY id DESC LIMIT 1');
    return { interaction, text: replyText(interaction), report: rows[0] };
}

const reloaded = async (id) => (await db.query('SELECT * FROM reports WHERE id = $1', [id])).rows[0];

function assertQueued({ interaction, text, report }, reason) {
    assert.ok(interaction.deferOptions.ephemeral || interaction.deferOptions.flags, 'the reply must be ephemeral');
    assert.match(text, /queued, delivery pending/i);
    assert.doesNotMatch(text, /successfully|was delivered/i);
    assert.equal(report.status, 'queued');
    assert.equal(report.delivered_at, null);
    assert.equal(report.message_id, null);
    assert.equal(report.attempts, 1);
    assert.match(report.last_error, reason);
    assert.equal(staffQueue.sent.length, 0);
}

test('a delivered report mentions the owner and both moderators, and only them', async () => {
    const { text, report } = await fileReport();
    assert.equal(report.status, 'delivered');
    assert.ok(report.delivered_at instanceof Date);
    assert.equal(report.delivered_channel_id, STAFF_QUEUE);
    assert.equal(report.channel_id, FILED_IN);
    assert.match(report.message_id, /^\d+$/);
    assert.match(text, /was delivered/);

    for (const channel of [staffQueue, modLog]) {
        assert.equal(channel.sent.length, 1);
        const [message] = channel.sent;
        assert.deepEqual(message.allowedMentions, { parse: [], users: [OWNER, ...MODS] });
        for (const id of [OWNER, ...MODS]) assert.ok(message.content.includes(`<@${id}>`));
        assert.ok(!message.content.includes('@everyone'));
    }
});

test('logging turned off leaves the report queued', async () => {
    await setLoggingEnabled(client, GUILD, false);
    assertQueued(await fileReport(), /logging is turned off/);
});

test('no configured or a deleted staff channel leaves the report queued', async () => {
    guild.channels.cache.delete(STAFF_QUEUE);
    assertQueued(await fileReport(), /no longer exists/);
    await setLogChannel(client, GUILD, 'reports', null);
    assertQueued(await fileReport(), /no reports channel is set/);
});

for (const [name, missing] of [['Send Messages', 'SendMessages'], ['Embed Links', 'EmbedLinks'], ['View Channel', 'ViewChannel']]) {
    test(`missing ${name} leaves the report queued`, async () => {
        staffQueue.permissions = staffQueue.permissions.filter((flag) => flag !== PermissionFlagsBits[missing]);
        assertQueued(await fileReport(), new RegExp(`missing ${name}`));
    });
}

test('a Discord error leaves the report queued, and the retry delivers it once', async () => {
    staffQueue.sendError = Object.assign(new Error('boom'), { code: 500 });
    const filed = await fileReport();
    assertQueued(filed, /refused the message/);

    staffQueue.sendError = null;
    await retryQueuedReports(client);
    await retryQueuedReports(client);
    const report = await reloaded(filed.report.id);
    assert.equal(report.status, 'delivered');
    assert.equal(report.attempts, 2);
    assert.equal(staffQueue.sent.length, 1);
});

test('the owner gets one direct message after three failures', async () => {
    guild.channels.cache.delete(STAFF_QUEUE);
    const { report } = await fileReport();
    await retryQueuedReports(client);
    assert.equal(guild.ownerMessages.length, 0);
    await retryQueuedReports(client);
    assert.equal(guild.ownerMessages.length, 1);
    assert.match(guild.ownerMessages[0].content, new RegExp(`Report #${report.id}`));
    await retryQueuedReports(client);
    assert.equal(guild.ownerMessages.length, 1);
    assert.equal((await reloaded(report.id)).attempts, 4);
});

test('a broken audit log channel does not undo a delivery', async () => {
    modLog.sendError = new Error('boom');
    const { text, report } = await fileReport();
    assert.equal(report.status, 'delivered');
    assert.match(text, /was delivered/);
});

test('delivering the same report twice at the same time posts it once', async () => {
    const id = await createReport({ guildId: GUILD, reporterId: REPORTER.id, targetId: TARGET.id, channelId: FILED_IN, reason: 'x' });
    assert.deepEqual(await Promise.all([deliverReport(client, id), deliverReport(client, id)]), [true, true]);
    assert.equal(staffQueue.sent.length, 1);
});

test('a post that could not be recorded is recorded later, not posted again', async () => {
    const id = await createReport({ guildId: GUILD, reporterId: REPORTER.id, targetId: TARGET.id, channelId: FILED_IN, reason: 'x' });
    // The database goes away between the Discord post and the update that records it.
    const workingPool = pgDb.pool;
    const send = staffQueue.send.bind(staffQueue);
    staffQueue.send = async (options) => {
        const message = await send(options);
        pgDb.pool = { query: async () => { throw new Error('connection lost'); } };
        return message;
    };
    await assert.rejects(deliverReport(client, id), isDatabaseError);
    pgDb.pool = workingPool;
    assert.equal((await reloaded(id)).status, 'queued');

    assert.equal(await deliverReport(client, id), true);
    assert.equal(staffQueue.sent.length, 1);
    assert.equal((await reloaded(id)).status, 'delivered');
});

test('a slow Discord does not hold a database connection', async () => {
    const id = await createReport({ guildId: GUILD, reporterId: REPORTER.id, targetId: TARGET.id, channelId: FILED_IN, reason: 'x' });
    const send = staffQueue.send.bind(staffQueue);
    let busy;
    staffQueue.send = async (options) => {
        busy = pgDb.pool.totalCount - pgDb.pool.idleCount;
        return send(options);
    };
    await deliverReport(client, id);
    assert.equal(busy, 0);
});

test('an owner with closed direct messages is tried again hourly, not every minute', async () => {
    guild.channels.cache.delete(STAFF_QUEUE);
    let tries = 0;
    guild.fetchOwner = async () => ({ send: async () => { tries += 1; throw new Error('Cannot send messages to this user'); } });
    await fileReport();
    for (let i = 0; i < 61; i += 1) await retryQueuedReports(client);
    assert.equal(tries, 1);
    await retryQueuedReports(client);
    assert.equal(tries, 2);
});

test('an announcement channel can be the staff queue', async () => {
    staffQueue.type = ChannelType.GuildAnnouncement;
    assert.equal((await fileReport()).report.status, 'delivered');
});

test('a report that cannot be saved is refused, not confirmed', async () => {
    await withDatabaseDown(async () => {
        await assert.rejects(fileReport(), isDatabaseError);
    });
    assert.equal(staffQueue.sent.length, 0);
});
