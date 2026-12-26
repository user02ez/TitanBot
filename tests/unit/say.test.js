import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PermissionFlagsBits } from 'discord.js';
import say from '../../src/commands/Moderation/say.js';
import { fakeChannel, fakeGuild, fakeInteraction } from '../helpers/discord.js';

test('/say never notifies anyone, whatever the message contains', async () => {
    const channel = fakeChannel('400000000000000050', { permissions: [PermissionFlagsBits.SendMessages] });
    const interaction = fakeInteraction({
        guild: fakeGuild({ id: '200000000000000050', ownerId: '1', channels: [channel] }),
        user: { id: '300000000000000050', tag: 'mod' },
        options: { message: '@everyone @here <@&500000000000000050> <@300000000000000051>' },
    });
    interaction.options.getChannel = () => channel;

    // Logging needs a database, which unit tests do not have. The post comes first.
    await say.execute(interaction, {}, { guilds: { cache: new Map() } }).catch(() => {});

    assert.equal(channel.sent.length, 1);
    assert.deepEqual(channel.sent[0].allowedMentions, { parse: [] });
});
