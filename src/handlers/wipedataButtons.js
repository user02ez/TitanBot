import { createEmbed, successEmbed } from '../utils/embeds.js';
import { logger } from '../utils/logger.js';
import { assertMayWipe, wipeMemberData } from '../services/dataWipeService.js';

// The prompt is only visible to the staff member who ran /wipedata. Their permission is
// checked again here, because it may have been taken away since. A failure is thrown so
// they see an error, never a false success.
const wipedataConfirmHandler = {
  name: 'wipedata_yes',
  async execute(interaction, client, [targetId]) {
    await interaction.deferUpdate();
    await assertMayWipe(interaction, targetId);
    const deleted = await wipeMemberData({ guildId: interaction.guildId, targetId, actorId: interaction.user.id });

    await interaction.editReply({
      embeds: [successEmbed(
        'Data Wipe Complete',
        deleted.length > 0
          ? `Deleted for <@${targetId}>: ${deleted.join(', ')}.\n\nWarnings and other staff records were kept.`
          : `There was no personal data to delete for <@${targetId}>. Warnings and other staff records were kept.`,
      )],
      components: [],
    });

    logger.info(`User ${interaction.user.id} wiped the data of ${targetId} in guild ${interaction.guildId}`, { deleted });
  },
};

const wipedataCancelHandler = {
  name: 'wipedata_no',
  async execute(interaction) {
    await interaction.update({
      embeds: [
        createEmbed({
          title: '❌ Data Wipe Cancelled',
          description: 'Nothing was deleted.',
          color: 'info',
        }),
      ],
      components: [],
    });
  },
};

export { wipedataConfirmHandler, wipedataCancelHandler };
