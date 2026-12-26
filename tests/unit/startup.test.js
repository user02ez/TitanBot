import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runBotUntilExit } from '../helpers/runBot.js';

test('the bot exits with an error when PostgreSQL is unreachable', { timeout: 60_000 }, async () => {
    const { code, output } = await runBotUntilExit({});
    assert.equal(code, 1, output);
    assert.match(output, /PostgreSQL is not usable/);
});
