import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getLavalinkNodes, getLavalinkSource } from '../../src/config/music/lavalink.js';

beforeEach(() => {
    for (const name of Object.keys(process.env)) {
        if (name.startsWith('LAVALINK_')) delete process.env[name];
    }
});

test('no Lavalink server is used unless one is configured', () => {
    assert.deepEqual(getLavalinkNodes(), []);
});

test('a missing or example Lavalink password is refused', () => {
    process.env.LAVALINK_HOST = '10.0.0.2';
    assert.deepEqual(getLavalinkNodes(), []);
    process.env.LAVALINK_PASSWORD = 'youshallnotpass';
    assert.deepEqual(getLavalinkNodes(), []);
});

test('a configured Lavalink server with its own password is used', () => {
    process.env.LAVALINK_HOST = '10.0.0.2';
    process.env.LAVALINK_PASSWORD = 'private-value';
    assert.deepEqual(getLavalinkNodes(), [
        { host: '10.0.0.2', port: 2333, password: 'private-value', secure: false, name: 'Main' },
    ]);
});

test('LAVALINK_HOST wins over a node list and a node file, even when it is unusable', () => {
    const listed = [{ host: 'public.example', port: 443, password: 'shared', secure: true }];
    const file = path.join(os.tmpdir(), `titanbot-nodes-${process.pid}.json`);
    fs.writeFileSync(file, JSON.stringify(listed));
    try {
        process.env.LAVALINK_NODES_FILE = file;
        assert.equal(getLavalinkSource(), 'LAVALINK_NODES_FILE');
        process.env.LAVALINK_NODES = JSON.stringify(listed);
        assert.equal(getLavalinkSource(), 'LAVALINK_NODES');

        process.env.LAVALINK_HOST = '10.0.0.2';
        assert.equal(getLavalinkSource(), 'LAVALINK_HOST');
        assert.deepEqual(getLavalinkNodes(), []);
        process.env.LAVALINK_PASSWORD = 'private-value';
        assert.deepEqual(getLavalinkNodes().map((node) => node.host), ['10.0.0.2']);
    } finally {
        fs.rmSync(file);
    }
});
