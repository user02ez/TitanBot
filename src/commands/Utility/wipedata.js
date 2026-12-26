import { SlashCommandBuilder, MessageFlags } from 'discord.js';
import { warningEmbed } from '../../utils/embeds.js';
import { getConfirmationButtons } from '../../utils/components.js';
import { logger } from '../../utils/logger.js';

import { InteractionHelper } from '../../utils/interactionHelper.js';
export default {
    slashOnly: true,
    data: new SlashCommandBuilder()
        .setName('wipedata')
        .setDescription('Delete your XP and personal data from the bot (irreversible)'),

    async execute(interaction, guildConfig, client) {
        const warningMessage =
            `⚠️ **THIS CANNOT BE UNDONE** ⚠️\n\n` +
            `This permanently deletes:\n` +
            `• Your XP and level in this server\n` +
            `• Your AFK status in this server\n` +
            `• Your personal to-do list (it is shared by every server this bot is in)\n\n` +
            `Staff records are kept: warnings, moderation cases, staff notes, reports, tickets and applications. Shared to-do lists are kept too, because other members use them.\n\n` +
            `**Are you sure?**`;

        const embed = warningEmbed('Wipe Your Data', warningMessage);

        const confirmButtons = getConfirmationButtons('wipedata');

        await InteractionHelper.safeReply(interaction, {
            embeds: [embed],
            components: [confirmButtons],
            flags: MessageFlags.Ephemeral
        });

        logger.info(`Wipedata command executed - confirmation prompt shown`, {
            userId: interaction.user.id,
            guildId: interaction.guildId
        });
    }
};