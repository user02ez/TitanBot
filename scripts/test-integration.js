// Starts a disposable PostgreSQL, runs the integration tests against it, and
// always removes it again. Fails (rather than skipping) when Docker is missing.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const compose = ['compose', '-f', 'docker-compose.test.yml'];

function run(command, args, env = process.env) {
    const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', env });
    if (result.error) {
        console.error(`Could not run ${command}: ${result.error.message}`);
        return 1;
    }
    return result.status ?? 1;
}

let exitCode = run('docker', [...compose, 'up', '--detach', '--wait']);

if (exitCode === 0) {
    exitCode = run(
        process.execPath,
        // One file at a time: they share a single database.
        ['--import', './tests/setup.js', '--test', '--test-concurrency=1', 'tests/integration/**/*.test.js'],
        {
            ...process.env,
            TITANBOT_INTEGRATION: 'true',
            POSTGRES_URL: 'postgresql://titanbot_test:titanbot_test@127.0.0.1:55432/titanbot_test',
            POSTGRES_SSL: 'false',
        },
    );
}

const cleanupCode = run('docker', [...compose, 'down', '--volumes']);
process.exit(exitCode || cleanupCode);
