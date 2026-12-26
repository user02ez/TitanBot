import { createEmbed, successEmbed } from '../utils/embeds.js';
import { logger } from '../utils/logger.js';
import { wipeMemberData } from '../services/dataWipeService.js';

// The prompt is only visible to the member who ran /wipedata, and only their own
// ID is used. A failure is thrown so the member sees an error, never a false success.
const wipedataConfirmHandler = {
  name: 'wipedata_yes',
  async execute(interaction) {
    await interaction.deferUpdate();
    const deleted = await wipeMemberData(interaction.guildId, interaction.user.id);

    await interaction.editReply({
      embeds: [successEmbed(
        'Data Wipe Complete',
        deleted.length > 0
          ? `Deleted: ${deleted.join(', ')}.\n\nWarnings and other staff records were kept.`
          : 'There was no personal data to delete. Warnings and other staff records were kept.',
      )],
      components: [],
    });

    logger.info(`User ${interaction.user.id} wiped their data in guild ${interaction.guildId}`, { deleted });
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
