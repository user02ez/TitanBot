import { SlashCommandBuilder, PermissionFlagsBits } from 'discord.js';
import { successEmbed } from '../../utils/embeds.js';
import { InteractionHelper } from '../../utils/interactionHelper.js';
import { ModerationService } from '../../services/moderation/moderationService.js';
import { TitanBotError, ErrorTypes } from '../../utils/errorHandler.js';

const HOUR = 60 * 60;
const DELETE_MESSAGE_CHOICES = [
    { name: 'None', value: 0 },
    { name: 'Last hour', value: HOUR },
    { name: 'Last 6 hours', value: 6 * HOUR },
    { name: 'Last 24 hours', value: 24 * HOUR },
    { name: 'Last 3 days', value: 3 * 24 * HOUR },
    { name: 'Last 7 days', value: 7 * 24 * HOUR },
];

export default {
    data: new SlashCommandBuilder()
        .setName("ban")
        .setDescription("Ban a user from the server")
        .addUserOption((option) =>
            option
                .setName("target")
                .setDescription("The user to ban")
                .setRequired(true),
        )
        .addStringOption((option) =>
            option.setName("reason").setDescription("Reason for the ban"),
        )
        .addIntegerOption((option) =>
            option
                .setName("delete_message_seconds")
                .setDescription("Also delete the user's recent messages (default: none)")
                .addChoices(...DELETE_MESSAGE_CHOICES),
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),
    category: "moderation",

    async execute(interaction, config, client) {
        const user = interaction.options.getUser("target");
        const reason = interaction.options.getString("reason") || "No reason provided";

        // Prefix arguments are positional, so a word of the reason could land here.
        const deleteMessageSeconds = interaction._isPrefixCommand
            ? 0
            : interaction.options.getInteger("delete_message_seconds") ?? 0;

        if (!user) {
            throw new TitanBotError(
                'Missing target user',
                ErrorTypes.USER_INPUT,
                'You must specify a user to ban.',
                { subtype: 'invalid_user' },
            );
        }

        if (user.id === interaction.user.id) {
            throw new TitanBotError(
                'Cannot ban self',
                ErrorTypes.VALIDATION,
                'You cannot ban yourself.',
            );
        }
        if (user.id === client.user.id) {
            throw new TitanBotError(
                'Cannot ban bot',
                ErrorTypes.VALIDATION,
                'You cannot ban the bot.',
            );
        }

        const result = await ModerationService.banUser({
            guild: interaction.guild,
            user,
            moderator: interaction.member,
            reason,
            deleteMessageSeconds,
        });

        await InteractionHelper.universalReply(interaction, {
            embeds: [
                successEmbed(
                    `🚫 **Banned** ${user.tag}`,
                    `**Reason:** ${reason}\n**Messages deleted:** ${DELETE_MESSAGE_CHOICES.find(({ value }) => value === deleteMessageSeconds)?.name ?? 'None'}\n**Case ID:** #${result.caseId}`,
                ),
            ],
        });
    },
};
