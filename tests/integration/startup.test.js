import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { runBotUntilExit } from '../helpers/runBot.js';

// Its own database, so a broken schema here cannot affect the other tests.
const NAME = 'titanbot_startup_test';
const url = new URL(process.env.POSTGRES_URL);
url.pathname = `/${NAME}`;

async function sql(connectionString, ...statements) {
    const client = new pg.Client({ connectionString });
    await client.connect();
    try {
        for (const statement of statements) await client.query(statement);
    } finally {
        await client.end();
    }
}

before(() => sql(process.env.POSTGRES_URL, `CREATE DATABASE ${NAME}`));
after(() => sql(process.env.POSTGRES_URL, `DROP DATABASE ${NAME} WITH (FORCE)`));

test('the bot exits with an error when a table cannot be created', { timeout: 60_000 }, async () => {
    await sql(url.href, 'CREATE VIEW guilds AS SELECT 1 AS wrong');
    const { code, output } = await runBotUntilExit({ POSTGRES_URL: url.href });
    assert.equal(code, 1, output);
    assert.match(output, /PostgreSQL is not usable/);
    await sql(url.href, 'DROP VIEW guilds');
});

test('the bot exits with an error when the schema version is not the expected one', { timeout: 60_000 }, async () => {
    await sql(url.href,
        'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, label VARCHAR(255) NOT NULL, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)',
        "INSERT INTO schema_migrations (version, label) VALUES (999, 'future')");
    const { code, output } = await runBotUntilExit({ POSTGRES_URL: url.href });
    assert.equal(code, 1, output);
    assert.match(output, /SCHEMA_VERSION_MISMATCH/);
});
