import { pgConfig } from '../config/database/postgres.js';
import { db } from '../utils/database.js';
import { logger } from '../utils/logger.js';
import { buildStandardLogEmbed, formatLogLine } from '../utils/logging/logEmbeds.js';
import { getGuildConfig } from './config/guildConfig.js';
import { EVENT_COLORS, EVENT_TYPES, isEventEnabled, resolveLogChannel } from './loggingService.js';
import { findPostableChannel, mentionStaff } from './staffQueue.js';

const table = pgConfig.tables.reports;
const ALERT_OWNER_AFTER_ATTEMPTS = 3;
const RETRY_BATCH_SIZE = 25;

// Deliveries running right now, by report ID. One bot process serves the server,
// so this is enough to stop a double post without holding a database lock while
// waiting for Discord.
const inFlight = new Map();
// Posted, but the database could not record it. The next try only records it.
const postedNotRecorded = new Map();

// Once an hour after the first try, in case the owner's direct messages are closed.
function shouldAlertOwner(report) {
    const extraAttempts = report.attempts - ALERT_OWNER_AFTER_ATTEMPTS;
    return !report.owner_alerted_at && extraAttempts >= 0 && extraAttempts % 60 === 0;
}

/** Save the report before anything is sent, so it cannot be lost. Throws if it was not saved. */
export async function createReport({ guildId, reporterId, targetId, channelId, reason }) {
    const { rows } = await db.query(
        `INSERT INTO ${table} (guild_id, reporter_id, target_id, channel_id, reason)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [guildId, reporterId, targetId, channelId, reason],
    );
    return rows[0].id;
}

function buildReportMessage(guild, report) {
    return {
        ...mentionStaff(guild, `New report #${report.id}`),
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

async function attemptDelivery(client, reportId) {
    const { rows: [report] } = await db.query(`SELECT * FROM ${table} WHERE id = $1`, [reportId]);
    if (!report || report.status === 'delivered') {
        return Boolean(report);
    }

    const guild = client.guilds.cache.get(report.guild_id);
    const config = guild && await getGuildConfig(client, report.guild_id);

    let post = postedNotRecorded.get(reportId);
    if (!post) {
        const { message, channel, problem } = guild
            ? await postToStaffQueue(guild, config, report)
            : { problem: 'the server is not available' };

        if (problem) {
            const { rows: [updated] } = await db.query(
                `UPDATE ${table} SET attempts = attempts + 1, last_error = $2 WHERE id = $1 RETURNING *`,
                [reportId, problem],
            );
            logger.warn(`Report ${reportId} is still queued: ${problem}`);
            if (guild && shouldAlertOwner(updated)) {
                await alertOwner(guild, updated, problem);
            }
            return false;
        }

        post = { channelId: channel.id, messageId: message.id };
        postedNotRecorded.set(reportId, post);
    }

    await db.query(
        `UPDATE ${table}
         SET status = 'delivered', delivered_at = CURRENT_TIMESTAMP, attempts = attempts + 1, last_error = NULL,
             delivered_channel_id = $2, message_id = $3
         WHERE id = $1 AND status = 'queued'`,
        [reportId, post.channelId, post.messageId],
    );
    postedNotRecorded.delete(reportId);

    if (guild) {
        await copyToModLog(guild, config, report, post.channelId);
    }
    return true;
}

/**
 * Try once to post a queued report. Returns true only when the staff channel
 * returned a message and the report is saved as delivered. If the command and the
 * retry job ask for the same report at once, they share one attempt.
 */
export function deliverReport(client, reportId) {
    if (!inFlight.has(reportId)) {
        inFlight.set(reportId, attemptDelivery(client, reportId).finally(() => inFlight.delete(reportId)));
    }
    return inFlight.get(reportId);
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
