import { ChannelType, Collection, PermissionFlagsBits, PermissionsBitField } from 'discord.js';

const CAN_POST = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
let nextMessageId = 700000000000000000n;

/** A text channel that records what was sent to it. */
export function fakeChannel(id, { permissions = CAN_POST, sendError = null } = {}) {
    return {
        id,
        type: ChannelType.GuildText,
        permissions,
        sendError,
        sent: [],
        permissionsFor() { return new PermissionsBitField(this.permissions); },
        async send(options) {
            if (this.sendError) throw this.sendError;
            this.sent.push(options);
            nextMessageId += 1n;
            return { id: String(nextMessageId), channelId: id };
        },
    };
}

export function fakeGuild({ id, ownerId, channels = [] }) {
    const cache = new Collection(channels.map((channel) => [channel.id, channel]));
    const ownerMessages = [];
    return {
        id,
        ownerId,
        name: 'Test Server',
        ownerMessages,
        members: { me: { id: '1' } },
        channels: { cache, fetch: async (channelId) => {
            if (!cache.has(channelId)) throw Object.assign(new Error('Unknown Channel'), { code: 10003 });
            return cache.get(channelId);
        } },
        fetchOwner: async () => ({ id: ownerId, send: async (options) => { ownerMessages.push(options); } }),
    };
}

/** A slash command interaction that records every reply it was given. */
export function fakeInteraction({ guild, client, user, channelId, options = {} }) {
    const replies = [];
    return {
        id: '800000000000000001',
        client,
        guild,
        guildId: guild.id,
        channelId,
        user,
        createdTimestamp: Date.now(),
        deferred: false,
        replied: false,
        replies,
        options: { getUser: (name) => options[name], getString: (name) => options[name] },
        isRepliable: () => true,
        isChatInputCommand: () => true,
        async deferReply(value) { this.deferred = true; this.deferOptions = value; },
        async editReply(value) { this.replied = true; replies.push(value); return value; },
        async reply(value) { this.replied = true; replies.push(value); return value; },
    };
}

export function replyText(interaction) {
    return interaction.replies
        .flatMap((reply) => reply.embeds ?? [])
        .map((embed) => { const data = embed.toJSON?.() ?? embed; return `${data.title}\n${data.description}`; })
        .join('\n');
}
