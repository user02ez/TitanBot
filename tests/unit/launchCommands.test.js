import { afterEach, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cron from 'node-cron';
import {
    assertCommandCount,
    EXPECTED_COMMAND_COUNT,
    loadCommands,
    registerCommands,
} from '../../src/handlers/loaders/commandLoader.js';
import loadInteractions from '../../src/handlers/loaders/interactions.js';
import { commandAliases } from '../../src/config/commands/commandAliases.js';
import { setupScheduledJobs } from '../../src/scheduledJobs.js';

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const client = {};

const REMOVED_COMMANDS = [
    'balance', 'beg', 'buy', 'crime', 'daily', 'deposit', 'economy', 'eleaderboard',
    'fish', 'gamble', 'inventory', 'mine', 'pay', 'rob', 'shop', 'slut', 'withdraw', 'work',
    'birthday', 'serverstats',
];

before(async () => {
    await loadCommands(client);
});

afterEach(() => {
    for (const task of cron.getTasks().values()) task.destroy();
});

test('exactly 78 commands load, leaving 22 free global slots', () => {
    assert.equal(EXPECTED_COMMAND_COUNT, 78);
    assert.equal(client.commands.size, 78);
    assert.doesNotThrow(() => assertCommandCount(client));
});

test('startup stops when more commands load than expected', () => {
    const extra = new Map(client.commands).set('extra', { data: { name: 'extra', toJSON: () => ({ name: 'extra' }) } });
    assert.throws(() => assertCommandCount({ commands: extra }), /expected at most 78/);
});

test('no economy, birthday or server counter command is sent to Discord', async () => {
    let registered;
    await registerCommands(
        { ...client, rest: { put: async (_route, { body }) => { registered = body.map((c) => c.name); } } },
        { clientId: '1' },
    );

    assert.ok(registered.length <= 78);
    assert.equal(registered.length, 78);
    assert.deepEqual(registered.filter((name) => REMOVED_COMMANDS.includes(name)), []);
});

test('every prefix alias points to a command that exists', () => {
    const dead = Object.entries(commandAliases).filter(([, target]) => !client.commands.has(target));
    assert.deepEqual(dead, []);
});

test('/search has no Urban Dictionary subcommand', () => {
    const subcommands = client.commands.get('search').data.toJSON().options.map((option) => option.name);
    assert.deepEqual(subcommands, ['define', 'google']);
});

test('only the giveaway check, the report retry and the database watchdog are scheduled', () => {
    setupScheduledJobs({});
    const names = [...cron.getTasks().values()].map((task) => task.name);
    assert.deepEqual(names, ['giveaway_check', 'report_retry', 'database_watchdog']);
});

// Everything that belongs to a cut module. These files stay on disk but nothing may use them.
const CUT_FILES = [
    /^commands\/(Birthday|Economy|ServerStats)\//, /^config\/shop\//,
    /^services\/(birthday|economy|serverstats)Service\.js$/, /^utils\/economy\.js$/,
    /^handlers\/counterButtons\.js$/, /^interactions\/buttons\/counter\//,
];

test('cron jobs are only created in scheduledJobs.js, and no running code uses a cut module', async () => {
    const entries = await readdir(srcDir, { recursive: true, withFileTypes: true });
    const files = entries.filter((e) => e.isFile() && e.name.endsWith('.js')).map((e) => path.join(e.parentPath, e.name));

    const schedulers = [];
    const leftovers = [];
    for (const file of files) {
        const source = await readFile(file, 'utf8');
        const name = path.relative(srcDir, file).replaceAll('\\', '/');
        if (/cron\.schedule\(/.test(source) && name !== 'utils/errorHandler.js') schedulers.push(name);
        if (CUT_FILES.some((pattern) => pattern.test(name))) continue;
        if (/checkBirthdays|updateCounter\(|saveServerCounters\(|getServerCounters\(|deleteUserLevelData|(birthday|economy|serverstats)Service|utils\/economy\.js|\/shop\/index\.js|counterButtons/.test(source)) leftovers.push(name);
        if (/(getGuildBirthdays|deleteBirthday)\(/.test(source) && name !== 'utils/database.js') leftovers.push(name);
    }

    assert.deepEqual(schedulers, ['scheduledJobs.js']);
    assert.deepEqual(leftovers, []);
});

test('the buttons of cut modules are not loaded', async () => {
    const buttons = { buttons: new Map(), selectMenus: new Map(), modals: new Map() };
    await loadInteractions(buttons);
    assert.ok(buttons.buttons.size > 0);
    assert.deepEqual([...buttons.buttons.keys()].filter((name) => name.includes('counter')), []);
});
