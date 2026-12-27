// warningService.js

import { db, getFromDb, setInDb, getWarningsKey, getWarningsPrefix } from '../../utils/database.js';
import { logger } from '../../utils/logger.js';
import { createError, ErrorTypes, wrapServiceClassMethods } from '../../utils/errorHandler.js';

function assertWarningList(warnings, context) {
  if (Array.isArray(warnings)) {
    return;
  }

  // Leave the stored value alone: these are moderation records someone may need to recover.
  throw createError(
    'Corrupted warning data',
    ErrorTypes.DATABASE,
    'The saved warnings for this member are not readable, so nothing was changed. Tell the server owner.',
    { ...context, service: 'warningService' }
  );
}

/** Change a member's warnings without losing a concurrent change. */
async function updateWarnings(guildId, userId, change) {
  const key = getWarningsKey(guildId, userId);

  return await db.transaction(async () => {
    const warnings = await getFromDb(key, []);
    assertWarningList(warnings, { guildId, userId });
    const { next, result } = change(warnings);
    await setInDb(key, next);
    return result;
  }, { lockKey: key });
}

class WarningService {

  static async addWarning({
    guildId,
    userId,
    moderatorId,
    reason,
    timestamp = Date.now()
  }) {
    const result = await updateWarnings(guildId, userId, (warnings) => {
      const warning = {
        id: Date.now(),
        guildId,
        userId,
        moderatorId,
        reason,
        timestamp,
        status: 'active'
      };
      const next = [...warnings, warning];
      return { next, result: { id: warning.id, totalCount: next.filter(w => w?.status !== 'deleted').length } };
    });

    logger.info(`Warning added: ${userId} in ${guildId} by ${moderatorId}`);
    return result;
  }

  static async getWarnings(guildId, userId) {
    const key = getWarningsKey(guildId, userId);
    const warnings = await getFromDb(key, []);

    assertWarningList(warnings, { guildId, userId });
    return warnings.filter(w => w && w.status !== 'deleted');
  }

  static async getWarningCount(guildId, userId) {
    const warnings = await this.getWarnings(guildId, userId);
    return warnings.length;
  }

  static async removeWarning(guildId, userId, warningId) {
    await updateWarnings(guildId, userId, (warnings) => {
      const index = warnings.findIndex(w => w?.id === warningId);
      if (index === -1) {
        throw createError(
          'Warning not found',
          ErrorTypes.USER_INPUT,
          'That warning could not be found. It may have already been removed.',
          { guildId, userId, warningId, service: 'warningService', operation: 'removeWarning' }
        );
      }

      return {
        next: warnings.map((w, i) => (i === index ? { ...w, status: 'deleted' } : w)),
        result: true,
      };
    });

    logger.info(`Warning removed: ${warningId} for ${userId} in ${guildId}`);
    return { removed: true };
  }

  static async clearWarnings(guildId, userId) {
    const count = await updateWarnings(guildId, userId, (warnings) => ({
      next: [],
      result: warnings.filter(w => w && w.status !== 'deleted').length,
    }));

    logger.info(`Warnings cleared for ${userId} in ${guildId} (${count} removed)`);
    return { count };
  }

  static async getGuildWarnings(guildId, filters = {}) {
    const { moderatorId, limit = 100 } = filters;
    const prefix = getWarningsPrefix(guildId);

    const keys = await db.list(prefix);
    const allWarnings = [];

    for (const key of Array.isArray(keys) ? keys : []) {
      const warnings = await getFromDb(key, []);
      if (!Array.isArray(warnings)) continue;

      for (const warning of warnings) {
        if (!warning || warning.status === 'deleted') continue;
        if (moderatorId && warning.moderatorId !== moderatorId) continue;
        allWarnings.push(warning);
      }
    }

    allWarnings.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

    logger.debug(`Fetched guild warnings for ${guildId} with ${allWarnings.length} total`);
    return allWarnings.slice(0, limit);
  }
}

wrapServiceClassMethods(WarningService);

export { WarningService };
