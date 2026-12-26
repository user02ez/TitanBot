import { GUILD_CONFIG_DEFAULTS } from '../../config/guild/guildConfigDefaults.js';
import { normalizeGuildConfig, validateGuildConfigOrThrow } from '../schemas.js';
import { createError, ErrorTypes } from '../errorHandler.js';
import { getGuildConfigKey } from './keys.js';

export function unwrapReplitData(data) {
    if (
        typeof data === 'object' &&
        data !== null &&
        data.ok !== undefined &&
        data.value !== undefined
    ) {
        return unwrapReplitData(data.value);
    }
    return data;
}

/**
 * Low-level guild config read. Defaults mean the guild has no saved config yet.
 * Throws if the read fails, so a failed read can never be merged and saved back
 * over the real configuration.
 */
export async function readGuildConfig(client, guildId, context = {}) {
    if (!client?.db || typeof client.db.get !== 'function') {
        throw createError(
            'Database client unavailable for guild config read',
            ErrorTypes.DATABASE,
            'Failed to load server configuration. The database is unavailable.',
            { guildId, ...context },
        );
    }

    const rawConfig = await client.db.get(getGuildConfigKey(guildId), null);
    return normalizeGuildConfig(unwrapReplitData(rawConfig) ?? {}, GUILD_CONFIG_DEFAULTS);
}

/**
 * Low-level guild config write. Validates payload and throws on failure.
 */
export async function writeGuildConfig(client, guildId, config, context = {}) {
    if (!client?.db || typeof client.db.set !== 'function') {
        throw createError(
            'Database client unavailable for guild config write',
            ErrorTypes.DATABASE,
            'Failed to save server configuration. The database is unavailable.',
            { guildId, ...context },
        );
    }

    const validated = validateGuildConfigOrThrow(config, { guildId, ...context });
    await client.db.set(getGuildConfigKey(guildId), validated);
    return validated;
}
