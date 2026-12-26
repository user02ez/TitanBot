// giveaways.js

import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { logger } from './logger.js';
import { TitanBotError, ErrorTypes } from './errorHandler.js';
import { unwrapReplitData } from './database.js';
import { 
    createGiveawayEmbed as createGiveawayEmbedService,
    createGiveawayButtons as createGiveawayButtonsService,
    selectWinners as selectWinnersService
} from '../services/giveawayService.js';

export function giveawayKey(guildId) {
    return `guild:${guildId}:giveaways`;
}

function arrayToGiveawayMap(giveaways) {
    const map = {};
    if (Array.isArray(giveaways)) {
        for (const giveaway of giveaways) {
            if (giveaway && giveaway.messageId) {
                map[giveaway.messageId] = giveaway;
            }
        }
    }
    return map;
}

export async function getGuildGiveaways(client, guildId) {
    const giveaways = unwrapReplitData(await client.db.get(giveawayKey(guildId), {}));

    if (Array.isArray(giveaways)) {
        return giveaways;
    }
    return typeof giveaways === 'object' ? Object.values(giveaways || {}) : [];
}

/** Read, change and save a guild's giveaways without losing a concurrent change. */
async function updateGuildGiveaways(client, guildId, change) {
    const key = giveawayKey(guildId);

    return await client.db.transaction(async () => {
        const giveawayMap = arrayToGiveawayMap(await getGuildGiveaways(client, guildId));
        const changed = change(giveawayMap);
        if (changed) {
            await client.db.set(key, giveawayMap);
        }
        return changed;
    }, { lockKey: key });
}

export async function saveGiveaway(client, guildId, giveawayData) {
    if (!giveawayData || !giveawayData.messageId) {
        throw new TitanBotError(
            'Invalid giveaway data: missing messageId',
            ErrorTypes.VALIDATION,
            'Cannot save giveaway without a message ID.',
            { giveawayData }
        );
    }

    await updateGuildGiveaways(client, guildId, (giveawayMap) => {
        giveawayMap[giveawayData.messageId] = giveawayData;
        return true;
    });

    logger.debug(`Saved giveaway ${giveawayData.messageId} in guild ${guildId}`);
    return true;
}

/** Returns false only when there was no such giveaway. Throws if the delete fails. */
export async function deleteGiveaway(client, guildId, messageId) {
    if (!messageId) {
        throw new TitanBotError(
            'Missing messageId parameter',
            ErrorTypes.VALIDATION,
            'Cannot delete giveaway without a message ID.',
            { messageId }
        );
    }

    const deleted = await updateGuildGiveaways(client, guildId, (giveawayMap) => {
        if (!giveawayMap[messageId]) {
            return false;
        }
        delete giveawayMap[messageId];
        return true;
    });

    logger.debug(`Giveaway ${messageId} in guild ${guildId}: ${deleted ? 'deleted' : 'not found'}`);
    return deleted;
}

export function createGiveawayEmbed(giveaway, status, winners = []) {
    try {
        return createGiveawayEmbedService(giveaway, status, winners);
    } catch (error) {
        logger.error('Error creating giveaway embed:', error);
        throw error;
    }
}

export function isGiveawayEnded(giveaway) {
    if (!giveaway) return true;
    const endTime = giveaway.endsAt || giveaway.endTime;
    return Date.now() > endTime;
}

export function pickWinners(entrants, count) {
    try {
        return selectWinnersService(entrants, count);
    } catch (error) {
        logger.error('Error picking winners:', error);
        
        if (!entrants || entrants.length === 0) return [];
        const requested = Math.min(count, entrants.length);
        const shuffled = [...entrants];
        for (let i = shuffled.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        return shuffled.slice(0, requested);
    }
}

export function giveawayEmbed(giveaway, status, winners = []) {
    return createGiveawayEmbed(giveaway, status, winners);
}

export function giveawayButtons(ended = false) {
    try {
        return createGiveawayButtonsService(ended);
    } catch (error) {
        logger.error('Error creating giveaway buttons:', error);
        
        const row = new ActionRowBuilder();
        if (ended) {
            row.addComponents(
                new ButtonBuilder()
                    .setCustomId('giveaway_reroll')
                    .setLabel('🎲 Reroll')
                    .setStyle(ButtonStyle.Secondary),
                new ButtonBuilder()
                    .setCustomId('giveaway_view')
                    .setLabel('👁️ View')
                    .setStyle(ButtonStyle.Primary)
            );
        } else {
            row.addComponents(
                new ButtonBuilder()
                    .setCustomId('giveaway_join')
                    .setLabel('🎉 Join')
                    .setStyle(ButtonStyle.Primary),
                new ButtonBuilder()
                    .setCustomId('giveaway_end')
                    .setLabel('🛑 End')
                    .setStyle(ButtonStyle.Danger)
            );
        }
        return row;
    }
}