// Creates or updates the bot's Discord AutoMod rules in GUILD_ID.
//   npm run automod:setup -- <staff-queue channel ID>            show the plan only
//   npm run automod:setup -- <staff-queue channel ID> --apply    make the changes
// The bot needs Manage Server while this runs. You can remove it afterwards.
import 'dotenv/config';
import { REST } from '@discordjs/rest';
import { Routes } from 'discord.js';
import { buildAutomodRules, planAutomodChanges } from '../src/config/automodRules.js';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const channelId = args.find((arg) => /^\d{17,20}$/.test(arg));
const { DISCORD_TOKEN, GUILD_ID } = process.env;

if (!channelId || !DISCORD_TOKEN || !GUILD_ID) {
    console.error('Usage: npm run automod:setup -- <staff-queue channel ID> [--apply]\nDISCORD_TOKEN and GUILD_ID must be set.');
    process.exit(1);
}

const rest = new REST({ version: '10' }).setToken(DISCORD_TOKEN);

try {
    const channel = await rest.get(Routes.channel(channelId));
    if (channel.guild_id !== GUILD_ID) {
        throw new Error(`Channel ${channelId} is not in the server GUILD_ID points to.`);
    }

    const plan = planAutomodChanges(await rest.get(Routes.guildAutoModerationRules(GUILD_ID)), buildAutomodRules(channelId));
    console.log(`Alerts go to #${channel.name}.`);

    for (const { action, id, rule, existingName } of plan) {
        if (action === 'conflict') {
            console.error(`SKIPPED ${rule.name}: Discord allows one rule of this type and "${existingName}" already exists. Delete or edit it in Server Settings.`);
            process.exitCode = 1;
            continue;
        }
        if (apply && action === 'create') {
            await rest.post(Routes.guildAutoModerationRules(GUILD_ID), { body: rule });
        } else if (apply) {
            await rest.patch(Routes.guildAutoModerationRule(GUILD_ID, id), { body: rule });
        }
        console.log(`${apply ? 'Done' : 'Would'}: ${action} ${rule.name}`);
    }

    if (!apply) {
        console.log('Nothing was changed. Run again with --apply to make these changes.');
    }
} catch (error) {
    console.error(`AutoMod setup failed: ${error.message}`);
    process.exitCode = 1;
}
