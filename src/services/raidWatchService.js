import { PermissionFlagsBits } from 'discord.js';
import { logger } from '../utils/logger.js';
import { buildStandardLogEmbed } from '../utils/logging/logEmbeds.js';
import { getGuildConfig } from './config/guildConfig.js';
import { resolveLogChannel } from './loggingService.js';
import { findPostableChannel, mentionStaff } from './staffQueue.js';

/**
 * Two rate limits Discord AutoMod does not offer. They only alert staff: nothing is
 * deleted and nobody is punished. Message content is left to Discord AutoMod
 * (scripts/setup-automod.js).
 */
export const RAID_LIMITS = {
    joins: { count: 5, windowMs: 60_000 },
    mentions: { count: 5, windowMs: 10_000 },
};
const ALERT_COOLDOWN_MS = 10 * 60_000;
const MAX_TRACKED_KEYS = 1000;

const events = new Map();
const lastAlerts = new Map();

/** Count events for a key and return true when the limit is reached and no alert is recent. */
function reachesLimit(key, amount, { count, windowMs }, now) {
    if (events.size > MAX_TRACKED_KEYS) {
        for (const [oldKey, times] of events) {
            if (now - times.at(-1) >= RAID_LIMITS.joins.windowMs) events.delete(oldKey);
        }
        for (const [oldKey, time] of lastAlerts) {
            if (now - time >= ALERT_COOLDOWN_MS) lastAlerts.delete(oldKey);
        }
    }

    const recent = (events.get(key) ?? []).filter((time) => now - time < windowMs);
    recent.push(...Array(Math.min(amount, count)).fill(now));
    events.set(key, recent);

    return recent.length >= count && now - (lastAlerts.get(key) ?? -Infinity) >= ALERT_COOLDOWN_MS;
}

async function alertStaff(client, guild, key, now, title, description) {
    // Set before sending so that a burst of events makes one alert.
    lastAlerts.set(key, now);
    try {
        const config = await getGuildConfig(client, guild.id);
        const { channel, problem } = await findPostableChannel(guild, resolveLogChannel(config, 'reports'), 'reports');
        if (problem) {
            throw new Error(problem);
        }
        await channel.send({
            ...mentionStaff(guild, title),
            embeds: [buildStandardLogEmbed({ color: 0xED4245, title, description })],
        });
    } catch (error) {
        lastAlerts.delete(key);
        logger.error(`Staff alert "${title}" was not delivered in guild ${guild.id}: ${error.message}`);
    }
}

export async function watchJoin(member, now = Date.now()) {
    const { guild, client } = member;
    const { count, windowMs } = RAID_LIMITS.joins;
    const key = `join:${guild.id}`;

    if (reachesLimit(key, 1, RAID_LIMITS.joins, now)) {
        await alertStaff(client, guild, key, now, 'Possible raid: many joins',
            `At least ${count} accounts joined within ${windowMs / 1000} seconds. The latest is <@${member.id}> (\`${member.id}\`).\n\nNothing was done automatically.`);
    }
}

export async function watchMentions(message, now = Date.now()) {
    const { guild, client, author, mentions } = message;
    const amount = mentions.users.size + mentions.roles.size + (mentions.everyone ? 1 : 0);
    if (amount === 0 || message.member?.permissions.has(PermissionFlagsBits.ManageMessages)) {
        return;
    }

    const { count, windowMs } = RAID_LIMITS.mentions;
    const key = `mention:${guild.id}:${author.id}`;
    if (reachesLimit(key, amount, RAID_LIMITS.mentions, now)) {
        await alertStaff(client, guild, key, now, 'Possible mention spam',
            `<@${author.id}> (\`${author.id}\`) made at least ${count} mentions within ${windowMs / 1000} seconds. [Latest message](${message.url})\n\nNothing was done automatically.`);
    }
}
