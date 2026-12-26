import { PermissionFlagsBits, RESTJSONErrorCodes } from 'discord.js';
import { pgConfig } from '../config/database/postgres.js';
import { db, getAFKKey, getUserLevelKey } from '../utils/database.js';
import { createError, ErrorTypes } from '../utils/errorHandler.js';
import { ModerationService } from './moderation/moderationService.js';

/**
 * Everything that counts as a member's own data. Warnings, staff notes, moderation
 * cases, reports, tickets and applications are staff records: never list them here.
 */
const wipeableKeys = (guildId, userId) => ({
    'XP and level': getUserLevelKey(guildId, userId),
    'AFK status': getAFKKey(guildId, userId),
    'personal to-do list': `todo_${userId}`,
});

/** Staff only, and not against the owner or someone with an equal or higher role. Throws if not allowed. */
export async function assertMayWipe(interaction, targetId) {
    const refuse = (message) => createError('Data wipe refused', ErrorTypes.PERMISSION, message, { targetId });

    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers)) {
        throw refuse('You need the **Timeout Members** permission to delete member data.');
    }
    if (!/^\d{17,20}$/.test(targetId ?? '')) {
        throw refuse('Please run /wipedata again and choose a member.');
    }
    if (targetId === interaction.user.id || interaction.user.id === interaction.guild.ownerId) {
        return;
    }
    if (targetId === interaction.guild.ownerId) {
        throw refuse('Only the server owner can delete their own data.');
    }

    // Someone who already left has no roles to compare.
    const target = await interaction.guild.members.fetch(targetId).catch((error) => {
        if (error.code === RESTJSONErrorCodes.UnknownMember || error.code === RESTJSONErrorCodes.UnknownUser) return null;
        throw error;
    });
    const { valid, error } = target ? ModerationService.validateHierarchy(interaction.member, target, 'wipe data of') : { valid: true };
    if (!valid) {
        throw refuse(error);
    }
}

/**
 * Delete a member's own data and record that it happened, all in one transaction:
 * if anything fails, nothing is deleted. Returns the names of what was deleted.
 */
export async function wipeMemberData({ guildId, targetId, actorId }) {
    return db.transaction(async () => {
        const deleted = [];
        for (const [name, key] of Object.entries(wipeableKeys(guildId, targetId))) {
            if (await db.exists(key)) {
                await db.delete(key);
                deleted.push(name);
            }
        }

        await db.query(
            `INSERT INTO ${pgConfig.tables.audit_log} (guild_id, actor_id, target_id, action, details)
             VALUES ($1, $2, $3, 'member_data_wipe', $4)`,
            [guildId, actorId, targetId, { deleted }],
        );
        return deleted;
    }, { lockKey: `wipe:${guildId}:${targetId}` });
}
