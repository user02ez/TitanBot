import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fixture = fs.readFileSync(path.join(root, 'tests/fixtures/upstream-schema-v1.sql'), 'utf8');
const GUILD = '200000000000000900';
const USER = '300000000000000900';
const OLD = databaseUrl('titanbot_upgrade_old');
const FRESH = databaseUrl('titanbot_upgrade_fresh');

function databaseUrl(name) {
    const url = new URL(process.env.POSTGRES_URL);
    url.pathname = `/${name}`;
    return url.href;
}

async function sql(connectionString, statement, params) {
    const client = new pg.Client({ connectionString });
    await client.connect();
    try {
        return (await client.query(statement, params)).rows;
    } finally {
        await client.end();
    }
}

function runNode(url, args, env = {}) {
    const { status, stdout, stderr } = spawnSync(process.execPath, args, {
        cwd: root, encoding: 'utf8', env: { ...process.env, POSTGRES_URL: url, POSTGRES_RETRIES: '0', ...env },
    });
    return { status, output: stdout + stderr };
}

const migrate = (url, command) => runNode(url, ['scripts/migrate.js', command]);

// Connects the way the bot does at startup, then reads through the bot's own storage code.
const START = `
    const { pgDb } = await import('./src/utils/postgresDatabase.js');
    const connected = await pgDb.connect();
    if (connected) console.log('LEVEL=' + (await pgDb.get('guild:${GUILD}:leveling:users:${USER}')).totalXp);
    process.exit(connected ? 0 : 1);`;
const start = (url, env) => runNode(url, ['--import', './tests/setup.js', '--input-type=module', '-e', START], env);

async function recreate(url) {
    const name = new URL(url).pathname.slice(1);
    await sql(process.env.POSTGRES_URL, `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await sql(process.env.POSTGRES_URL, `CREATE DATABASE ${name}`);
}

const versions = async (url) => (await sql(url, 'SELECT version FROM schema_migrations ORDER BY version')).map((row) => row.version);

/** Every column, constraint, index and trigger, in a form two databases can be compared by. */
async function describe(url) {
    return {
        columns: await sql(url, `SELECT table_name, column_name, data_type, character_maximum_length, is_nullable, column_default
            FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1, 2`),
        constraints: await sql(url, `SELECT conrelid::regclass::text AS on_table, pg_get_constraintdef(oid) AS definition
            FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2`),
        indexes: await sql(url, "SELECT tablename, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2"),
        triggers: await sql(url, `SELECT tgrelid::regclass::text AS on_table, tgname, pg_get_triggerdef(oid) AS definition
            FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1, 2`),
    };
}

before(async () => {
    await recreate(FRESH);
    assert.equal(migrate(FRESH, 'apply').status, 0);
});
beforeEach(async () => {
    await recreate(OLD);
    await sql(OLD, fixture);
});
after(async () => {
    for (const url of [OLD, FRESH]) {
        await sql(process.env.POSTGRES_URL, `DROP DATABASE IF EXISTS ${new URL(url).pathname.slice(1)} WITH (FORCE)`);
    }
});

async function assertDataKept() {
    const [level] = await sql(OLD, 'SELECT xp, level, total_xp, left_at FROM user_levels WHERE guild_id = $1 AND user_id = $2', [GUILD, USER]);
    assert.deepEqual([Number(level.xp), level.level, Number(level.total_xp), level.left_at], [40, 7, 900, null]);
    const [{ value: warnings }] = await sql(OLD, 'SELECT value FROM temp_data WHERE key = $1', [`guild:${GUILD}:warnings:${USER}`]);
    assert.equal(warnings[0].reason, 'spam');
    const [{ value: notes }] = await sql(OLD, 'SELECT value FROM temp_data WHERE key = $1', [`guild:${GUILD}:usernotes:${USER}`]);
    assert.deepEqual(notes, [{ note: 'staff only' }]);
    assert.equal((await sql(OLD, 'SELECT config FROM guilds WHERE id = $1', [GUILD]))[0].config.prefix, '?');
    assert.equal((await sql(OLD, 'SELECT config FROM welcome_configs WHERE guild_id = $1', [GUILD]))[0].config.enabled, true);
}

test('migrate:check fails on an upstream database until it is migrated', async () => {
    const check = migrate(OLD, 'check');
    assert.equal(check.status, 1, check.output);
    assert.match(check.output, /Expected v2, found v1/);

    assert.equal(migrate(OLD, 'apply').status, 0);
    assert.equal(migrate(OLD, 'check').status, 0);
    assert.deepEqual(await versions(OLD), [1, 2]);
    await assertDataKept();
});

test('an upgraded database has exactly the schema of a new one, also after migrating twice', async () => {
    for (let i = 0; i < 2; i += 1) {
        const result = migrate(OLD, 'apply');
        assert.equal(result.status, 0, result.output);
        assert.deepEqual(await describe(OLD), await describe(FRESH));
    }
});

test('with AUTO_MIGRATE on, starting the bot upgrades an upstream database', async () => {
    const result = start(OLD, { AUTO_MIGRATE: 'true' });
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /LEVEL=900/);
    assert.deepEqual(await describe(OLD), await describe(FRESH));
    assert.equal(migrate(OLD, 'check').status, 0);
    await assertDataKept();
});

test('with AUTO_MIGRATE off, starting the bot changes nothing until migrate has run', async () => {
    const original = await describe(OLD);
    const refused = start(OLD, { AUTO_MIGRATE: 'false' });
    assert.equal(refused.status, 1, refused.output);
    assert.match(refused.output, /expected 2 but found 1.*npm run migrate/);
    assert.deepEqual(await describe(OLD), original);

    assert.equal(migrate(OLD, 'apply').status, 0);
    assert.equal(start(OLD, { AUTO_MIGRATE: 'false' }).status, 0);
});

test('a database from a newer bot is left alone', async () => {
    await sql(OLD, "INSERT INTO schema_migrations (version, label) VALUES (3, 'future')");
    const original = await describe(OLD);
    assert.equal(migrate(OLD, 'apply').status, 1);
    assert.equal(start(OLD, { AUTO_MIGRATE: 'true' }).status, 1);
    assert.deepEqual(await describe(OLD), original);
});
