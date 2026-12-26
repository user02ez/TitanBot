import { pgConfig } from '../config/database/postgres.js';
import { db, getAFKKey, getUserLevelKey } from '../utils/database.js';

/**
 * Everything a member may delete about themselves. Warnings, staff notes, moderation
 * cases, reports, tickets and applications are staff records: never list them here.
 */
const wipeableKeys = (guildId, userId) => ({
    'XP and level': getUserLevelKey(guildId, userId),
    'AFK status': getAFKKey(guildId, userId),
    'personal to-do list': `todo_${userId}`,
});

/**
 * Delete a member's own data and record that it happened, all in one transaction:
 * if anything fails, nothing is deleted. Returns the names of what was deleted.
 */
export async function wipeMemberData(guildId, userId) {
    return db.transaction(async () => {
        const deleted = [];
        for (const [name, key] of Object.entries(wipeableKeys(guildId, userId))) {
            if (await db.exists(key)) {
                await db.delete(key);
                deleted.push(name);
            }
        }

        await db.query(
            `INSERT INTO ${pgConfig.tables.audit_log} (guild_id, actor_id, target_id, action, details)
             VALUES ($1, $2, $2, 'member_data_wipe', $3)`,
            [guildId, userId, { deleted }],
        );
        return deleted;
    }, { lockKey: `wipe:${guildId}:${userId}` });
}
