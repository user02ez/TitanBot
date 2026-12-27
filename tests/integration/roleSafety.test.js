import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Collection, PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import autorole from '../../src/commands/Welcome/autorole.js';
import guildMemberAdd from '../../src/events/guildMemberAdd.js';
import { addXp } from '../../src/services/leveling/xpSystem.js';
import { autoVerifyOnJoin, verifyUser } from '../../src/services/verificationService.js';
import { getGuildConfig, setGuildConfig } from '../../src/services/config/guildConfig.js';
import { getLevelingConfig, saveLevelingConfig } from '../../src/services/leveling/leveling.js';
import { reconcileLevelRoles, tryAwardRole } from '../../src/services/leveling/levelRoleSyncService.js';
import { getWelcomeConfig, pgDb, updateWelcomeConfig } from '../../src/utils/database.js';
import { DANGEROUS_PERMISSIONS, getRoleGrantProblem, isDangerousRole } from '../../src/utils/roleSafety.js';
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
    guild.members.me = { id: '1', roles: { highest: { position: BOT_POSITION } }, permissions: new PermissionsBitField(PermissionsBitField.All) };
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

test('every dangerous permission makes a role dangerous, on its own', () => {
    for (const name of DANGEROUS_PERMISSIONS) {
        assert.equal(isDangerousRole({ permissions: new PermissionsBitField(name) }), true, name);
    }
    assert.equal(isDangerousRole({ permissions: new PermissionsBitField(['SendMessages', 'ViewChannel']) }), false);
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

test('level rewards never grant unsafe roles, and the startup sync removes dangerous ones from the settings', async () => {
    const config = await getLevelingConfig(client, GUILD);
    const roleRewards = { 1: roles.admin.id, 2: roles.above.id, 3: roles.safe.id };
    await saveLevelingConfig(client, GUILD, { ...config, enabled: true, announceLevelUp: false, roleRewards });

    await addXp(client, guild, member, 5000);
    assert.deepEqual(member.added, [roles.safe.id]);

    member.added.length = 0;
    await reconcileLevelRoles(client);
    assert.deepEqual(member.added, [roles.safe.id]);
    // The administrator role is gone for good. The one above the bot stays, so staff can move it.
    assert.deepEqual((await getLevelingConfig(client, GUILD)).roleRewards, { 2: roles.above.id, 3: roles.safe.id });
});

test('the startup sync refuses a dangerous role even when asked directly', async () => {
    assert.equal(await tryAwardRole(member, roles.admin.id, 1), false);
    assert.deepEqual(member.added, []);
    assert.equal(await tryAwardRole(member, roles.safe.id, 1), true);
});

async function useVerifiedRole(role) {
    const config = await getGuildConfig(client, GUILD);
    config.verification = { enabled: true, roleId: role.id, autoVerify: { enabled: false } };
    await setGuildConfig(client, GUILD, config);
}

async function useAutoVerifyRole(role) {
    const config = await getGuildConfig(client, GUILD);
    config.verification = { enabled: false, autoVerify: { enabled: true, criteria: 'none', roleId: role.id } };
    await setGuildConfig(client, GUILD, config);
}

test('verification refuses a role that became unsafe after setup', async () => {
    for (const name of unsafe) {
        await useVerifiedRole(roles[name]);
        await assert.rejects(verifyUser(client, GUILD, MEMBER, { source: 'button_click' }), undefined, name);
        await useAutoVerifyRole(roles[name]);
        assert.equal((await autoVerifyOnJoin(client, guild, member, (await getGuildConfig(client, GUILD)).verification)).autoVerified, false, name);
    }
    assert.deepEqual(member.added, []);

    await useVerifiedRole(roles.safe);
    await verifyUser(client, GUILD, MEMBER, { source: 'button_click' });
    await useAutoVerifyRole(roles.safe);
    assert.equal((await autoVerifyOnJoin(client, guild, member, (await getGuildConfig(client, GUILD)).verification)).autoVerified, true);
    assert.equal(member.added.length, 2);
});
