import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import guildMemberAdd from '../../src/events/guildMemberAdd.js';
import guildMemberRemove from '../../src/events/guildMemberRemove.js';
import { getUserLevelData, saveUserLevelData } from '../../src/services/leveling/leveling.js';
import { getGuildBirthdays, pgDb, setBirthday, updateWelcomeConfig } from '../../src/utils/database.js';
import { getServerCountersKey } from '../../src/utils/database/keys.js';
import { connectTestDatabase } from '../helpers/database.js';
import { fakeChannel, fakeGuild } from '../helpers/discord.js';

const GUILD = '200000000000000100';
const USER = '300000000000000100';
const GOODBYE = '400000000000000100';
const COUNTERS = [{ id: 'c1', type: 'members' }];
let db;
let member;
let client;

before(async () => { ({ db } = await connectTestDatabase()); });
after(() => pgDb.disconnect());

beforeEach(async () => {
    const goodbye = Object.assign(fakeChannel(GOODBYE, { permissions: [] }), { isTextBased: () => true });
    const guild = Object.assign(fakeGuild({ id: GUILD, ownerId: '1', channels: [goodbye] }), { memberCount: 34 });
    client = { db, guilds: { cache: new Map([[GUILD, guild]]) } };
    member = {
        id: USER, guild, client, joinedTimestamp: 0, roles: { cache: new Map() },
        user: { id: USER, tag: 'member', username: 'member', displayName: 'member', createdTimestamp: 0, displayAvatarURL: () => 'https://example.com/a.png' },
    };
    await saveUserLevelData(client, GUILD, USER, { xp: 5, level: 7, totalXp: 900, lastMessage: Date.now() });
    await setBirthday(client, GUILD, USER, 5, 17);
    await db.set(getServerCountersKey(GUILD), COUNTERS);
    // The bot may not post in the goodbye channel. The cleanup must run anyway.
    await updateWelcomeConfig(client, GUILD, { goodbyeEnabled: true, goodbyeChannelId: GOODBYE });
});

const leftAt = async () => (await db.query('SELECT left_at FROM user_levels WHERE guild_id = $1 AND user_id = $2', [GUILD, USER])).rows[0].left_at;

test('leaving keeps XP and records when, and touches no birthday or counter', async () => {
    assert.equal(await leftAt(), null);
    await guildMemberRemove.execute(member);

    const data = await getUserLevelData(client, GUILD, USER);
    assert.equal(data.level, 7);
    assert.equal(data.totalXp, 900);
    assert.ok(Math.abs(Date.now() - (await leftAt()).getTime()) < 60_000);
    assert.deepEqual((await getGuildBirthdays(client, GUILD))[USER], { month: 5, day: 17 });
    assert.deepEqual(await db.get(getServerCountersKey(GUILD)), COUNTERS);
});

test('coming back clears the leave date and keeps the level', async () => {
    await guildMemberRemove.execute(member);
    await guildMemberAdd.execute(member);
    assert.equal(await leftAt(), null);
    assert.equal((await getUserLevelData(client, GUILD, USER)).level, 7);
});
