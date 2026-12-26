// Loaded with --import before every test file. Tests must never read a real .env
// or reach a real bot, so every credential here is a fixed fake value.
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL ??= 'error';
process.env.DISCORD_TOKEN = 'test-token';
process.env.CLIENT_ID = '100000000000000001';
process.env.GUILD_ID = '100000000000000002';
delete process.env.DATABASE_URL;

if (process.env.TITANBOT_INTEGRATION !== 'true') {
    // Unit tests that touch Postgres by accident fail fast instead of finding
    // a developer's local database.
    process.env.POSTGRES_URL = 'postgresql://unit:unit@127.0.0.1:1/unit';
}
