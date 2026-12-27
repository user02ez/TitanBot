import { createEmbed } from '../../../utils/embeds.js';
import { createReport, deliverReport } from '../../../services/reportService.js';
import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { logger } from '../../../utils/logger.js';

export default {
    async execute(interaction, config, client) {
        const deferSuccess = await InteractionHelper.safeDefer(interaction, { ephemeral: true });
        if (!deferSuccess) {
            logger.warn('Report interaction defer failed', { userId: interaction.user.id, guildId: interaction.guildId });
            return;
        }

        const targetUser = interaction.options.getUser('user');
        const reportId = await createReport({
            guildId: interaction.guildId,
            reporterId: interaction.user.id,
            targetId: targetUser.id,
            channelId: interaction.channelId,
            reason: interaction.options.getString('reason'),
        });

        let delivered = false;
        try {
            delivered = await deliverReport(client, reportId);
        } catch (error) {
            // The report is already saved, so the retry job will pick it up.
            logger.error(`First delivery of report ${reportId} failed:`, error);
        }

        await InteractionHelper.safeEditReply(interaction, {
            embeds: [createEmbed(delivered
                ? {
                    title: 'Report Delivered',
                    description: `Your report #${reportId} against **${targetUser.tag}** was delivered to the staff team. Thank you!`,
                }
                : {
                    title: 'Report Queued, Delivery Pending',
                    description: `Your report #${reportId} against **${targetUser.tag}** is saved, but staff have not received it yet. `
                        + 'I will keep trying every minute, so you do not need to send it again. If this is urgent, message a staff member directly.',
                })],
        });
    },
};
