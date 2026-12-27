import { logger } from '../utils/logger.js';

export const DEGRADED_CHECKS_BEFORE_RESTART = 3;

/**
 * Returns a check to run every minute. After three failed database checks in a
 * row it shuts the bot down with a non-zero exit code so Docker restarts it.
 */
export function createDatabaseWatchdog(client) {
    let failures = 0;

    return async function checkDatabase() {
        if (await client.db.ping()) {
            if (failures > 0) logger.info(`Database is answering again after ${failures} failed check(s).`);
            failures = 0;
            return;
        }

        failures += 1;
        logger.error(`Database check failed (${failures} of ${DEGRADED_CHECKS_BEFORE_RESTART}).`);
        if (failures >= DEGRADED_CHECKS_BEFORE_RESTART) {
            await client.shutdown('DB_DEGRADED', 1);
        }
    };
}
