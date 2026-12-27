import { RESTJSONErrorCodes, Routes } from 'discord.js';
import { buildAutomodRules, planAutomodChanges } from '../config/automodRules.js';

const MISSING_ACCESS = new Set([RESTJSONErrorCodes.MissingPermissions, RESTJSONErrorCodes.MissingAccess]);

/**
 * Create or update the bot's AutoMod rules. The rules are read first, which needs the
 * same Manage Server permission as writing them, so without it nothing is changed. If a
 * later step fails, the rules this run created are removed again.
 * Returns false if a rule had to be skipped.
 */
export async function setUpAutomod({ rest, guildId, channelId, apply, log }) {
    const created = [];
    try {
        const channel = await rest.get(Routes.channel(channelId));
        if (channel.guild_id !== guildId) {
            throw new Error(`Channel ${channelId} is not in the server GUILD_ID points to.`);
        }

        const bot = await rest.get(Routes.user('@me'));
        const existing = await rest.get(Routes.guildAutoModerationRules(guildId));
        const plan = planAutomodChanges(existing, buildAutomodRules(channelId), bot.id);
        log(`Alerts go to #${channel.name}.`);

        for (const { action, id, rule, existingName } of plan) {
            if (action === 'conflict') {
                log(`SKIPPED ${rule.name}: Discord allows one rule of this type and "${existingName}" already exists. Delete or edit it in Server Settings.`);
                continue;
            }
            if (apply && action === 'create') {
                created.push(await rest.post(Routes.guildAutoModerationRules(guildId), { body: rule }));
            } else if (apply) {
                await rest.patch(Routes.guildAutoModerationRule(guildId, id), { body: rule });
            }
            log(`${apply ? 'Done' : 'Would'}: ${action} ${rule.name}`);
        }

        if (!apply) {
            log('Nothing was changed. Run again with --apply to make these changes.');
        }
        return plan.every(({ action }) => action !== 'conflict');
    } catch (error) {
        for (const rule of created) {
            await rest.delete(Routes.guildAutoModerationRule(guildId, rule.id)).then(
                () => log(`Removed again: ${rule.name}`),
                (cause) => log(`COULD NOT REMOVE ${rule.name} (${cause.message}). Delete it in Server Settings.`),
            );
        }
        if (MISSING_ACCESS.has(error.code)) {
            throw new Error('The bot needs the Manage Server permission, and must be able to see the staff channel.', { cause: error });
        }
        throw error;
    }
}
