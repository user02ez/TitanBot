// Creates or updates the bot's Discord AutoMod rules in GUILD_ID.
//   npm run automod:setup -- <staff-queue channel ID>            show the plan only
//   npm run automod:setup -- <staff-queue channel ID> --apply    make the changes
// The bot needs Manage Server while this runs. You can remove it afterwards.
import 'dotenv/config';
import { REST } from '@discordjs/rest';
import { setUpAutomod } from '../src/services/automodSetup.js';

const args = process.argv.slice(2);
const channelId = args.find((arg) => /^\d{17,20}$/.test(arg));
const { DISCORD_TOKEN, GUILD_ID } = process.env;

if (!channelId || !DISCORD_TOKEN || !GUILD_ID) {
    console.error('Usage: npm run automod:setup -- <staff-queue channel ID> [--apply]\nDISCORD_TOKEN and GUILD_ID must be set.');
    process.exit(1);
}

try {
    const complete = await setUpAutomod({
        rest: new REST({ version: '10' }).setToken(DISCORD_TOKEN),
        guildId: GUILD_ID,
        channelId,
        apply: args.includes('--apply'),
        log: console.log,
    });
    if (!complete) process.exitCode = 1;
} catch (error) {
    console.error(`AutoMod setup failed: ${error.message}`);
    process.exitCode = 1;
}
