import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { warningEmbed } from '../../utils/embeds.js';
import { logger } from '../../utils/logger.js';
import { InteractionHelper } from '../../utils/interactionHelper.js';
import { assertMayWipe } from '../../services/dataWipeService.js';

// The member's ID travels in the button, so the wipe is for exactly the person shown.
function confirmationButtons(targetId) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`wipedata_yes:${targetId}`).setLabel('Delete data').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('wipedata_no').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
    );
}

export default {
    slashOnly: true,
    data: new SlashCommandBuilder()
        .setName('wipedata')
        .setDescription('Staff: delete a member\'s XP and personal data from the bot (irreversible)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .addUserOption((option) => option
            .setName('user')
            .setDescription('Whose data to delete')
            .setRequired(true)),

    async execute(interaction) {
        const target = interaction.options.getUser('user');
        await assertMayWipe(interaction, target.id);

        const warningMessage =
            `⚠️ **THIS CANNOT BE UNDONE** ⚠️\n\n` +
            `This permanently deletes for <@${target.id}> (\`${target.id}\`):\n` +
            `• XP and level in this server\n` +
            `• AFK status in this server\n` +
            `• Personal to-do list (it is shared by every server this bot is in)\n\n` +
            `Staff records are kept: warnings, moderation cases, staff notes, reports, tickets and applications. Shared to-do lists are kept too, because other members use them.\n\n` +
            `**Are you sure?**`;

        await InteractionHelper.safeReply(interaction, {
            embeds: [warningEmbed('Wipe Member Data', warningMessage)],
            components: [confirmationButtons(target.id)],
            flags: MessageFlags.Ephemeral,
        });

        logger.info('Wipedata confirmation shown', {
            userId: interaction.user.id,
            targetId: target.id,
            guildId: interaction.guildId,
        });
    },
};
