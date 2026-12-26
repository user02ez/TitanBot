import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { watchJoin, watchMentions } from '../../src/services/raidWatchService.js';
import { setLogChannel } from '../../src/services/loggingService.js';
import { pgDb } from '../../src/utils/database.js';
import { connectTestDatabase } from '../helpers/database.js';
import { fakeChannel, fakeGuild } from '../helpers/discord.js';

const OWNER = '300000000000000090';
const MOD = '300000000000000091';
const STAFF_QUEUE = '400000000000000090';
let guildNumber = 90n;
let db;
let guild;
let client;
let staffQueue;

before(async () => {
    process.env.MODERATOR_IDS = MOD;
    ({ db } = await connectTestDatabase());
});
after(() => pgDb.disconnect());

beforeEach(async () => {
    guildNumber += 1n; // the counters live in memory, so each test gets its own server
    staffQueue = fakeChannel(STAFF_QUEUE);
    guild = fakeGuild({ id: String(200000000000000000n + guildNumber), ownerId: OWNER, channels: [staffQueue] });
    client = { db };
    await setLogChannel(client, guild.id, 'reports', STAFF_QUEUE);
});

const join = (now) => watchJoin({ id: '1', guild, client }, now);
const mention = (users, now, { author = '2', permissions = [] } = {}) => watchMentions({
    guild, client, author: { id: author }, url: 'https://discord.com/x',
    member: { permissions: new PermissionsBitField(permissions) },
    mentions: { users: { size: users }, roles: { size: 0 }, everyone: false },
}, now);

test('five joins within a minute alert staff once', async () => {
    for (let second = 0; second < 4; second += 1) await join(second * 1000);
    assert.equal(staffQueue.sent.length, 0);
    await join(5000);
    await join(6000);
    assert.equal(staffQueue.sent.length, 1);
    assert.deepEqual(staffQueue.sent[0].allowedMentions, { parse: [], users: [OWNER, MOD] });
});

test('joins spread over time do not alert', async () => {
    for (let index = 0; index < 20; index += 1) await join(index * 20_000);
    assert.equal(staffQueue.sent.length, 0);
});

test('five mentions within ten seconds alert staff, across several messages', async () => {
    await mention(2, 0);
    await mention(2, 4000);
    assert.equal(staffQueue.sent.length, 0);
    await mention(1, 9000);
    assert.equal(staffQueue.sent.length, 1);
});

test('slow mentions, different members and moderators do not alert', async () => {
    await mention(4, 0);
    await mention(4, 10_000);
    await mention(3, 20_000, { author: '3' });
    await mention(3, 20_000, { author: '4' });
    await mention(9, 20_000, { author: '5', permissions: [PermissionFlagsBits.ManageMessages] });
    assert.equal(staffQueue.sent.length, 0);
});

test('an alert that could not be posted is tried again on the next event', async () => {
    staffQueue.sendError = new Error('boom');
    await mention(5, 0);
    staffQueue.sendError = null;
    await mention(1, 1000);
    assert.equal(staffQueue.sent.length, 1);
});
