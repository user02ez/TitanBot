import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { pgConfig } from '../config/database/postgres.js';
import { getModeratorIds } from '../config/staff.js';
import { db } from '../utils/database.js';
import { logger } from '../utils/logger.js';
import { buildStandardLogEmbed, formatLogLine } from '../utils/logging/logEmbeds.js';
import { getGuildConfig } from './config/guildConfig.js';
import { EVENT_COLORS, EVENT_TYPES, isEventEnabled, resolveLogChannel } from './loggingService.js';

const table = pgConfig.tables.reports;
const ALERT_OWNER_AFTER_ATTEMPTS = 3;
const RETRY_BATCH_SIZE = 25;

const REQUIRED_PERMISSIONS = [
    ['View Channel', PermissionFlagsBits.ViewChannel],
    ['Send Messages', PermissionFlagsBits.SendMessages],
    ['Embed Links', PermissionFlagsBits.EmbedLinks],
];

/** Save the report before anything is sent, so it cannot be lost. Throws if it was not saved. */
export async function createReport({ guildId, reporterId, targetId, channelId, reason }) {
    const { rows } = await db.query(
        `INSERT INTO ${table} (guild_id, reporter_id, target_id, channel_id, reason)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [guildId, reporterId, targetId, channelId, reason],
    );
    return rows[0].id;
}

/** Find a channel the bot can post reports in, or say why it cannot. */
async function findPostableChannel(guild, channelId, label) {
    if (!channelId) {
        return { problem: `no ${label} channel is set` };
    }

    const channel = guild.channels.cache.get(channelId)
        ?? await guild.channels.fetch(channelId).catch(() => null);
    if (!channel || channel.type !== ChannelType.GuildText) {
        return { problem: `the ${label} channel no longer exists or is not a text channel` };
    }

    const permissions = channel.permissionsFor(guild.members.me);
    const missing = REQUIRED_PERMISSIONS.filter(([, flag]) => !permissions?.has(flag)).map(([name]) => name);
    if (missing.length > 0) {
        return { problem: `I am missing ${missing.join(' and ')} in <#${channelId}>` };
    }

    return { channel };
}

function buildReportMessage(guild, report) {
    const staffIds = [...new Set([guild.ownerId, ...getModeratorIds()])];

    return {
        content: `${staffIds.map((id) => `<@${id}>`).join(' ')} New report #${report.id}`,
        embeds: [buildStandardLogEmbed({
            color: EVENT_COLORS[EVENT_TYPES.REPORT_FILE],
            title: 'User Report',
            description: [
                formatLogLine('Reported User', `<@${report.target_id}> (\`${report.target_id}\`)`),
                formatLogLine('Reported By', `<@${report.reporter_id}> (\`${report.reporter_id}\`)`),
                formatLogLine('Channel', `<#${report.channel_id}>`),
                formatLogLine('Filed', `<t:${Math.floor(report.created_at.getTime() / 1000)}:f>`),
            ].join('\n'),
            fields: [{ name: 'Reason', value: report.reason }],
            footer: { text: `Report #${report.id}` },
        })],
        allowedMentions: { parse: [], users: staffIds },
    };
}

async function postToStaffQueue(guild, config, report) {
    if (!isEventEnabled(config, EVENT_TYPES.REPORT_FILE)) {
        return { problem: 'logging is turned off for reports' };
    }

    const { channel, problem } = await findPostableChannel(guild, resolveLogChannel(config, 'reports'), 'reports');
    if (problem) {
        return { problem };
    }

    try {
        const message = await channel.send({
            ...buildReportMessage(guild, report),
            // If a retry repeats a post that did go through, Discord returns the first
            // message instead of creating a second one (it remembers for a few minutes).
            nonce: `report-${report.id}`,
            enforceNonce: true,
        });
        return message?.id ? { message, channel } : { problem: 'Discord did not confirm the message' };
    } catch (error) {
        logger.error(`Report ${report.id} could not be posted:`, error);
        return { problem: `Discord refused the message (${error.code ?? error.name})` };
    }
}

// A second copy for the record. The report already counts as delivered.
async function copyToModLog(guild, config, report, staffQueueId) {
    const modLogId = resolveLogChannel(config, 'audit');
    if (!modLogId || modLogId === staffQueueId) {
        return;
    }

    try {
        const { channel, problem } = await findPostableChannel(guild, modLogId, 'audit log');
        if (problem) {
            logger.warn(`Report ${report.id} was not copied to the audit log: ${problem}`);
            return;
        }
        await channel.send(buildReportMessage(guild, report));
    } catch (error) {
        logger.warn(`Report ${report.id} was not copied to the audit log: ${error.message}`);
    }
}

async function alertOwner(guild, report, problem) {
    try {
        const owner = await guild.fetchOwner();
        await owner.send({
            content: `Report #${report.id} in **${guild.name}** has not reached the staff channel after ${report.attempts} tries: ${problem}.\n`
                + 'It is saved, and I will keep trying every minute. Check `/logging dashboard` and my permissions in that channel.',
            allowedMentions: { parse: [] },
        });
        await db.query(`UPDATE ${table} SET owner_alerted_at = CURRENT_TIMESTAMP WHERE id = $1`, [report.id]);
    } catch (error) {
        logger.error(`Could not tell the owner that report ${report.id} is stuck:`, error);
    }
}

/**
 * Try once to post a queued report. Returns true only when the staff channel
 * returned a message and the report is saved as delivered.
 */
export async function deliverReport(client, reportId) {
    // The lock stops the command and the retry job from posting the same report twice.
    const attempt = await db.transaction(async () => {
        const { rows: [report] } = await db.query(`SELECT * FROM ${table} WHERE id = $1`, [reportId]);
        if (!report || report.status === 'delivered') {
            return { delivered: Boolean(report) };
        }

        const guild = client.guilds.cache.get(report.guild_id);
        const config = guild && await getGuildConfig(client, report.guild_id);
        const { message, channel, problem } = guild
            ? await postToStaffQueue(guild, config, report)
            : { problem: 'the server is not available' };

        report.attempts += 1;
        if (problem) {
            await db.query(
                `UPDATE ${table} SET attempts = $2, last_error = $3 WHERE id = $1`,
                [report.id, report.attempts, problem],
            );
            return { delivered: false, guild, report, problem };
        }

        await db.query(
            `UPDATE ${table}
             SET status = 'delivered', delivered_at = CURRENT_TIMESTAMP, attempts = $2, last_error = NULL,
                 delivered_channel_id = $3, message_id = $4
             WHERE id = $1`,
            [report.id, report.attempts, channel.id, message.id],
        );
        return { delivered: true, guild, config, report, channel };
    }, { lockKey: `report:${reportId}` });

    if (attempt.channel) {
        await copyToModLog(attempt.guild, attempt.config, attempt.report, attempt.channel.id);
    }

    if (attempt.problem) {
        logger.warn(`Report ${reportId} is still queued: ${attempt.problem}`);
        if (attempt.guild && attempt.report.attempts >= ALERT_OWNER_AFTER_ATTEMPTS && !attempt.report.owner_alerted_at) {
            await alertOwner(attempt.guild, attempt.report, attempt.problem);
        }
    }

    return attempt.delivered;
}

/** Runs every minute. One stuck report does not hold up the others. */
export async function retryQueuedReports(client) {
    if (!client.isReady()) {
        return;
    }

    const { rows } = await db.query(
        `SELECT id FROM ${table} WHERE status = 'queued' ORDER BY attempts, id LIMIT $1`,
        [RETRY_BATCH_SIZE],
    );

    for (const { id } of rows) {
        try {
            await deliverReport(client, id);
        } catch (error) {
            logger.error(`Retrying report ${id} failed:`, error);
        }
    }
}
