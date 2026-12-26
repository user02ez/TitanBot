import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import wipedataCommand from '../../src/commands/Utility/wipedata.js';
import { wipedataConfirmHandler } from '../../src/handlers/wipedataButtons.js';
import { WarningService } from '../../src/services/moderation/warningService.js';
import { db, pgDb, getAFKKey, getFromDb, getUserLevelKey, getUserNotesKey, setInDb } from '../../src/utils/database.js';
import { connectTestDatabase, isDatabaseError, withDatabaseDown } from '../helpers/database.js';
import { fakeGuild, fakeInteraction, replyText } from '../helpers/discord.js';

const GUILD = '200000000000000040';
const USER = '300000000000000040';
const OTHER = '300000000000000041';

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

function pressConfirm() {
    const interaction = fakeInteraction({ guild: fakeGuild({ id: GUILD, ownerId: '1' }), user: { id: USER, tag: 'member' } });
    interaction.deferUpdate = async () => { interaction.deferred = true; };
    return { interaction, done: wipedataConfirmHandler.execute(interaction) };
}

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
    assert.equal(rows[0].actor_id, USER);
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

test('the command deletes nothing by itself and asks for confirmation', async () => {
    const interaction = fakeInteraction({ guild: fakeGuild({ id: GUILD, ownerId: '1' }), user: { id: USER, tag: 'member' } });
    await wipedataCommand.execute(interaction, {}, {});
    const buttons = interaction.replies[0].components[0].toJSON().components.map((button) => button.custom_id);
    assert.deepEqual(buttons, ['wipedata_yes', 'wipedata_no']);
    assert.match(replyText(interaction), /Staff records are kept/);
    assert.equal(await db.exists(getUserLevelKey(GUILD, USER)), true);
});
