import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Start the real bot process and wait for it to exit. Only for startups that must fail before login. */
export function runBotUntilExit(env) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ['--import', './tests/setup.js', 'src/app.js'], {
            cwd: root,
            env: { ...process.env, POSTGRES_RETRIES: '1', PORT: '0', ...env },
        });
        let output = '';
        child.stdout.on('data', (chunk) => { output += chunk; });
        child.stderr.on('data', (chunk) => { output += chunk; });
        child.on('error', reject);
        child.on('exit', (code, signal) => resolve({ code, signal, output }));
    });
}
