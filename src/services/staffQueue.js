import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { getModeratorIds } from '../config/staff.js';

const REQUIRED_PERMISSIONS = [
    ['View Channel', PermissionFlagsBits.ViewChannel],
    ['Send Messages', PermissionFlagsBits.SendMessages],
    ['Embed Links', PermissionFlagsBits.EmbedLinks],
];

// The same two types /logging lets you choose.
const POSTABLE_TYPES = [ChannelType.GuildText, ChannelType.GuildAnnouncement];

/** Find a channel the bot can post staff messages in, or say why it cannot. */
export async function findPostableChannel(guild, channelId, label) {
    if (!channelId) {
        return { problem: `no ${label} channel is set` };
    }

    const channel = guild.channels.cache.get(channelId)
        ?? await guild.channels.fetch(channelId).catch(() => null);
    if (!channel || !POSTABLE_TYPES.includes(channel.type)) {
        return { problem: `the ${label} channel no longer exists or is not a text channel` };
    }

    const permissions = channel.permissionsFor(guild.members.me);
    const missing = REQUIRED_PERMISSIONS.filter(([, flag]) => !permissions?.has(flag)).map(([name]) => name);
    if (missing.length > 0) {
        return { problem: `I am missing ${missing.join(' and ')} in <#${channelId}>` };
    }

    return { channel };
}

/** Message text that notifies the owner and the moderators, and nobody else. */
export function mentionStaff(guild, text) {
    const staffIds = [...new Set([guild.ownerId, ...getModeratorIds()])];
    return {
        content: `${staffIds.map((id) => `<@${id}>`).join(' ')} ${text}`,
        allowedMentions: { parse: [], users: staffIds },
    };
}
