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
    assert.throws(() => assertCommandCount({ commands: { size: 79 } }), /expected at most 78/);
});

test('no economy, birthday or server counter command is sent to Discord', async () => {
    let registered;
    await registerCommands(
        { ...client, rest: { put: async (_route, { body }) => { registered = body.map((c) => c.name); } } },
        { clientId: '1' },
    );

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

test('only the giveaway check and the report retry are scheduled', () => {
    setupScheduledJobs({});
    const names = [...cron.getTasks().values()].map((task) => task.name);
    assert.deepEqual(names, ['giveaway_check', 'report_retry']);
});

test('cron jobs are only created in scheduledJobs.js, and no removed module is left', async () => {
    const entries = await readdir(srcDir, { recursive: true, withFileTypes: true });
    const files = entries.filter((e) => e.isFile() && e.name.endsWith('.js')).map((e) => path.join(e.parentPath, e.name));

    const schedulers = [];
    const leftovers = [];
    for (const file of files) {
        const source = await readFile(file, 'utf8');
        const name = path.relative(srcDir, file).replaceAll('\\', '/');
        if (/cron\.schedule\(/.test(source) && name !== 'utils/errorHandler.js') schedulers.push(name);
        if (/checkBirthdays|updateCounter\(|getServerCounters\(|economyService/.test(source)) leftovers.push(name);
    }

    assert.deepEqual(schedulers, ['scheduledJobs.js']);
    assert.deepEqual(leftovers, []);
});
