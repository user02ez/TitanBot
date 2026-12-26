import cron from 'node-cron';
import { checkGiveaways } from './services/giveawayService.js';
import { retryQueuedReports } from './services/reportService.js';
import { createDatabaseWatchdog } from './services/databaseWatchdog.js';
import { runSafeTask } from './utils/errorHandler.js';

/** Every recurring job the bot runs. Add new ones here so tests can see them. */
export function setupScheduledJobs(client) {
  cron.schedule('* * * * *', runSafeTask('giveaway_check', () => checkGiveaways(client)), { name: 'giveaway_check' });
  cron.schedule('* * * * *', runSafeTask('report_retry', () => retryQueuedReports(client)), { name: 'report_retry', noOverlap: true });
  cron.schedule('* * * * *', runSafeTask('database_watchdog', createDatabaseWatchdog(client)), { name: 'database_watchdog', noOverlap: true });
}
