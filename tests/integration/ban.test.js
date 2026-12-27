import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { PermissionsBitField } from 'discord.js';
import ban from '../../src/commands/Moderation/ban.js';
import { getModerationCases } from '../../src/utils/moderation.js';
import { pgDb } from '../../src/utils/database.js';
import { connectTestDatabase } from '../helpers/database.js';
import { fakeGuild, fakeInteraction } from '../helpers/discord.js';

const GUILD = '200000000000000060';
const OWNER = '300000000000000060';
let db;

before(async () => { ({ db } = await connectTestDatabase()); });
after(() => pgDb.disconnect());

async function runBan({ seconds, prefix = false }) {
    const bans = [];
    const guild = fakeGuild({ id: GUILD, ownerId: OWNER });
    const client = { db, user: { id: '1' }, guilds: { cache: new Map([[GUILD, guild]]) } };
    guild.client = client;
    guild.members.fetch = async () => null;
    guild.members.ban = async (id, options) => { bans.push({ id, ...options }); };

    const user = { id: OWNER, tag: 'owner' };
    const interaction = fakeInteraction({ guild, client, user, options: { target: { id: '300000000000000061', tag: 'spammer' }, reason: 'spam' } });
    interaction.member = { id: OWNER, user, permissions: new PermissionsBitField(PermissionsBitField.All) };
    interaction.options.getInteger = () => seconds;
    interaction._isPrefixCommand = prefix;
    await ban.execute(interaction, {}, client);
    return bans;
}

test('/ban passes the chosen message window to Discord and records it', async () => {
    assert.deepEqual(await runBan({ seconds: 86400 }), [{ id: '300000000000000061', reason: 'spam', deleteMessageSeconds: 86400 }]);
    const [latest] = await getModerationCases(GUILD);
    assert.equal(latest.metadata.deleteMessageSeconds, 86400);
});

test('/ban deletes no messages by default or from a prefix command', async () => {
    assert.equal((await runBan({ seconds: null }))[0].deleteMessageSeconds, 0);
    assert.equal((await runBan({ seconds: 7, prefix: true }))[0].deleteMessageSeconds, 0);
});

test('every /ban choice is within the 7 days Discord allows', () => {
    const { choices } = ban.data.toJSON().options.find(({ name }) => name === 'delete_message_seconds');
    assert.ok(choices.every(({ value }) => value >= 0 && value <= 604800));
});

test('the ban service never asks Discord for more than 7 days or less than nothing', async () => {
    for (const [asked, sent] of [[-5, 0], [0, 0], [3600, 3600], [604800, 604800], [604801, 604800], [1e12, 604800], [90.7, 90], [NaN, 0], ['x', 0]]) {
        assert.equal((await runBan({ seconds: asked }))[0].deleteMessageSeconds, sent, String(asked));
    }
});
