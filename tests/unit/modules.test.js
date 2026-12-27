import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src');

// The loaders catch and log import errors, so a broken module would otherwise
// only show up as a missing command or a dead button in production.
test('every source module imports without errors', async () => {
    const entries = await readdir(srcDir, { recursive: true, withFileTypes: true });
    const files = entries
        .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
        .map((entry) => path.join(entry.parentPath, entry.name))
        // app.js starts the bot as soon as it is imported.
        .filter((file) => path.relative(srcDir, file) !== 'app.js');

    assert.ok(files.length > 100, `expected the whole source tree, found ${files.length} files`);

    const failures = [];
    for (const file of files) {
        try {
            await import(pathToFileURL(file).href);
        } catch (error) {
            failures.push(`${path.relative(srcDir, file)}: ${error.message}`);
        }
    }

    assert.deepEqual(failures, []);
});
