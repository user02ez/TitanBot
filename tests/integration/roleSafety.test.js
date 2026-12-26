import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Collection, PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import autorole from '../../src/commands/Welcome/autorole.js';
import guildMemberAdd from '../../src/events/guildMemberAdd.js';
import { addXp } from '../../src/services/leveling/xpSystem.js';
import { getLevelingConfig, saveLevelingConfig } from '../../src/services/leveling/leveling.js';
import { reconcileLevelRoles } from '../../src/services/leveling/levelRoleSyncService.js';
import { getWelcomeConfig, pgDb, updateWelcomeConfig } from '../../src/utils/database.js';
import { getRoleGrantProblem } from '../../src/utils/roleSafety.js';
import { connectTestDatabase } from '../helpers/database.js';
import { fakeGuild, fakeInteraction, replyText } from '../helpers/discord.js';

const GUILD = '200000000000000070';
const MEMBER = '300000000000000070';
const BOT_POSITION = 10;
let db;
let guild;
let client;
let member;
let roles;

before(async () => { ({ db } = await connectTestDatabase()); });
after(() => pgDb.disconnect());

beforeEach(async () => {
    guild = fakeGuild({ id: GUILD, ownerId: '1' });
    const role = (id, options = {}) => ({
        id, name: id, guild, managed: false, position: 1, toString: () => `<@&${id}>`,
        ...options, permissions: new PermissionsBitField(options.permissions ?? []),
    });
    roles = {
        safe: role('500000000000000001'),
        admin: role('500000000000000002', { permissions: [PermissionFlagsBits.Administrator] }),
        manageRoles: role('500000000000000003', { permissions: [PermissionFlagsBits.ManageRoles] }),
        level: role('500000000000000004', { position: BOT_POSITION }),
        above: role('500000000000000005', { position: BOT_POSITION + 1 }),
        managed: role('500000000000000006', { managed: true }),
    };
    const cache = new Collection(Object.values(roles).map((entry) => [entry.id, entry]));
    guild.roles = { cache, fetch: async (id) => cache.get(id) ?? null };
    guild.members.me = { id: '1', roles: { highest: { position: BOT_POSITION } } };
    client = { db, guilds: { cache: new Map([[GUILD, guild]]), fetch: async () => guild } };
    const added = [];
    member = {
        id: MEMBER, guild, client, added,
        user: { id: MEMBER, tag: 'member', username: 'member', displayName: 'member', createdTimestamp: 0, displayAvatarURL: () => 'https://example.com/a.png' },
        roles: { cache: new Map(), add: async (given) => { added.push(given.id); } },
    };
    guild.members.fetch = async () => member;
    await updateWelcomeConfig(client, GUILD, { roleIds: [] });
});

const unsafe = ['admin', 'manageRoles', 'level', 'above', 'managed'];

test('only a harmless role below the bot can be handed out', () => {
    assert.equal(getRoleGrantProblem(roles.safe), null);
    for (const name of unsafe) assert.ok(getRoleGrantProblem(roles[name]), name);
    assert.ok(getRoleGrantProblem(null));
});

async function addAutorole(role) {
    const interaction = fakeInteraction({ guild, client, user: { id: '1', tag: 'admin' } });
    interaction.memberPermissions = new PermissionsBitField(PermissionsBitField.All);
    interaction.options.getSubcommand = () => 'add';
    interaction.options.getRole = async () => role; // a promise, as with prefix commands
    await autorole.execute(interaction);
    return (await getWelcomeConfig(client, GUILD)).roleIds;
}

test('/autorole refuses unsafe roles and saves a safe one', async () => {
    for (const name of unsafe) assert.deepEqual(await addAutorole(roles[name]), [], name);
    assert.deepEqual(await addAutorole(roles.safe), [roles.safe.id]);
});

test('a join never grants an auto-role that became unsafe after it was configured', async () => {
    for (const name of unsafe) {
        await updateWelcomeConfig(client, GUILD, { roleIds: [roles[name].id] });
        await guildMemberAdd.execute(member);
        assert.deepEqual(member.added, [], name);
    }
    await updateWelcomeConfig(client, GUILD, { roleIds: [roles.safe.id] });
    await guildMemberAdd.execute(member);
    assert.deepEqual(member.added, [roles.safe.id]);
});

test('level rewards skip unsafe roles, both on level-up and in the startup sync', async () => {
    const config = await getLevelingConfig(client, GUILD);
    const roleRewards = { 1: roles.admin.id, 2: roles.above.id, 3: roles.safe.id };
    await saveLevelingConfig(client, GUILD, { ...config, enabled: true, announceLevelUp: false, roleRewards });

    await addXp(client, guild, member, 5000);
    assert.deepEqual(member.added, [roles.safe.id]);

    member.added.length = 0;
    await reconcileLevelRoles(client);
    assert.deepEqual(member.added, [roles.safe.id]);
    assert.deepEqual((await getLevelingConfig(client, GUILD)).roleRewards, roleRewards);
});
