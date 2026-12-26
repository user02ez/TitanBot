import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { PermissionsBitField } from 'discord.js';
import wipedataCommand from '../../src/commands/Utility/wipedata.js';
import { wipedataConfirmHandler } from '../../src/handlers/wipedataButtons.js';
import { WarningService } from '../../src/services/moderation/warningService.js';
import { db, pgDb, getAFKKey, getFromDb, getUserLevelKey, getUserNotesKey, setInDb } from '../../src/utils/database.js';
import { connectTestDatabase, isDatabaseError, withDatabaseDown } from '../helpers/database.js';
import { fakeGuild, fakeInteraction, replyText } from '../helpers/discord.js';

const GUILD = '200000000000000040';
const USER = '300000000000000040';
const OTHER = '300000000000000041';
const STAFF = '300000000000000042';
const OWNER = '300000000000000043';

before(connectTestDatabase);
after(() => pgDb.disconnect());

beforeEach(async () => {
    await db.query('DELETE FROM audit_log');
    for (const id of [USER, OTHER]) {
        await setInDb(getUserLevelKey(GUILD, id), { xp: 10, level: 3, totalXp: 500 });
        await setInDb(getAFKKey(GUILD, id), { reason: 'lunch' });
        await setInDb(`todo_${id}`, { tasks: ['x'] });
        await setInDb(getUserNotesKey(GUILD, id), [{ note: 'staff only' }]);
    }
});

const withRole = (id, guild, position) => ({ id, guild, user: { id, tag: id }, roles: { highest: { name: `role ${position}`, position } } });

function staffInteraction({ actor = STAFF, target = USER, targetPosition = 1, permissions = ['ModerateMembers'] } = {}) {
    const guild = fakeGuild({ id: GUILD, ownerId: OWNER });
    const interaction = fakeInteraction({ guild, user: { id: actor, tag: 'staff' }, options: { user: { id: target } } });
    interaction.member = withRole(actor, guild, 5);
    interaction.memberPermissions = new PermissionsBitField(permissions);
    guild.members.fetch = async (id) => {
        if (targetPosition === null) throw Object.assign(new Error('Unknown Member'), { code: 10007 });
        return withRole(id, guild, targetPosition);
    };
    interaction.deferUpdate = async () => { interaction.deferred = true; };
    return interaction;
}

function pressConfirm(options = {}) {
    const interaction = staffInteraction(options);
    return { interaction, done: wipedataConfirmHandler.execute(interaction, {}, [options.target ?? USER]) };
}

const isRefused = (error) => error.name === 'TitanBotError' && error.type === 'permission';

test('wiping removes personal data, keeps staff records and writes an audit row', async () => {
    await WarningService.addWarning({ guildId: GUILD, userId: USER, moderatorId: OTHER, reason: 'spam' });
    // Warnings may also be stored under the key an older version used.
    await db.query(`INSERT INTO temp_data (key, value) VALUES ($1, '[]') ON CONFLICT DO NOTHING`, [`moderation:warnings:${GUILD}:${USER}`]);
    const warningRows = async () => (await db.query("SELECT key, value FROM temp_data WHERE key LIKE '%warnings%' AND key LIKE $1 ORDER BY key", [`%${GUILD}%${USER}%`])).rows;
    const before = await warningRows();
    assert.ok(before.length >= 1);

    const { interaction, done } = pressConfirm();
    await done;

    assert.equal(await db.exists(getUserLevelKey(GUILD, USER)), false);
    assert.equal(await db.exists(getAFKKey(GUILD, USER)), false);
    assert.equal(await getFromDb(`todo_${USER}`), null);
    assert.deepEqual(await getFromDb(getUserNotesKey(GUILD, USER)), [{ note: 'staff only' }]);
    assert.deepEqual(await warningRows(), before);
    assert.equal((await WarningService.getWarnings(GUILD, USER)).length >= 1, true);

    assert.equal(await db.exists(getUserLevelKey(GUILD, OTHER)), true);
    assert.deepEqual(await getFromDb(`todo_${OTHER}`), { tasks: ['x'] });

    const { rows } = await db.query('SELECT * FROM audit_log');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].action, 'member_data_wipe');
    assert.equal(rows[0].actor_id, STAFF);
    assert.equal(rows[0].target_id, USER);
    assert.deepEqual(rows[0].details.deleted, ['XP and level', 'AFK status', 'personal to-do list']);
    assert.match(replyText(interaction), /Data Wipe Complete/);
    assert.deepEqual(interaction.replies.at(-1).components, []);
});

test('if the audit row cannot be written, nothing is deleted and no success is shown', async () => {
    await db.query('ALTER TABLE audit_log RENAME TO audit_log_hidden');
    try {
        const { interaction, done } = pressConfirm();
        await assert.rejects(done, isDatabaseError);
        assert.equal(interaction.replies.length, 0);
    } finally {
        await db.query('ALTER TABLE audit_log_hidden RENAME TO audit_log');
    }
    assert.equal(await db.exists(getUserLevelKey(GUILD, USER)), true);
    assert.deepEqual(await getFromDb(`todo_${USER}`), { tasks: ['x'] });
});

test('a wipe during a database outage shows no success', async () => {
    const { interaction, done } = await withDatabaseDown(async () => {
        const press = pressConfirm();
        await assert.rejects(press.done, isDatabaseError);
        return press;
    });
    assert.equal(interaction.replies.length, 0);
    await assert.rejects(done);
});

test('only staff can wipe data, both at the command and at the button', async () => {
    const refused = [
        ['no permission', { permissions: ['SendMessages'] }],
        ['own data without permission', { actor: USER, permissions: [] }],
        ['an equal role', { targetPosition: 5 }],
        ['a higher role', { targetPosition: 6 }],
        ['the owner', { target: OWNER, targetPosition: 1 }],
        ['a broken ID', { target: 'x' }],
    ];
    for (const [name, options] of refused) {
        const interaction = staffInteraction(options);
        await assert.rejects(wipedataCommand.execute(interaction, {}, {}), isRefused, name);
        assert.equal(interaction.replies.length, 0, name);
        await assert.rejects(pressConfirm(options).done, isRefused, name);
    }
    assert.equal(await db.exists(getUserLevelKey(GUILD, USER)), true);
    assert.equal((await db.query('SELECT 1 FROM audit_log')).rowCount, 0);
});

test('staff can wipe someone who already left, and the owner can wipe anyone', async () => {
    await pressConfirm({ targetPosition: null }).done;
    assert.equal(await db.exists(getUserLevelKey(GUILD, USER)), false);
    await pressConfirm({ actor: OWNER, target: OTHER, targetPosition: 9 }).done;
    assert.equal(await db.exists(getUserLevelKey(GUILD, OTHER)), false);
});

test('the command deletes nothing by itself and asks for confirmation', async () => {
    const interaction = staffInteraction();
    await wipedataCommand.execute(interaction, {}, {});
    const buttons = interaction.replies[0].components[0].toJSON().components.map((button) => button.custom_id);
    assert.deepEqual(buttons, [`wipedata_yes:${USER}`, 'wipedata_no']);
    assert.match(replyText(interaction), /Staff records are kept/);
    assert.equal(await db.exists(getUserLevelKey(GUILD, USER)), true);
});
