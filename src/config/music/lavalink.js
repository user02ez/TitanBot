import { existsSync, readFileSync } from 'fs';
import { logger } from '../../utils/logger.js';

// Lavalink's documented example password. Anyone could use a server that keeps it.
const PUBLIC_DEFAULT_PASSWORD = 'youshallnotpass';

function parseBoolean(value, defaultValue = false) {
    if (value === undefined || value === null || value === '') {
        return defaultValue;
    }
    return ['true', '1', 'yes'].includes(String(value).toLowerCase());
}

function parseNodesFromEnv() {
    const raw = process.env.LAVALINK_NODES?.trim();
    if (!raw) {
        return null;
    }

    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

function parseNodesPayload(parsed) {
    if (Array.isArray(parsed)) {
        return parsed;
    }
    if (Array.isArray(parsed?.nodes)) {
        return parsed.nodes;
    }
    return null;
}

function loadNodesFromFile() {
    const nodesFile = process.env.LAVALINK_NODES_FILE?.trim();
    if (!nodesFile || !existsSync(nodesFile)) {
        return null;
    }

    try {
        const parsed = JSON.parse(readFileSync(nodesFile, 'utf8'));
        return parseNodesPayload(parsed);
    } catch {
        return null;
    }
}

function loadNodeFromEnv() {
    const host = process.env.LAVALINK_HOST?.trim();
    if (!host) {
        return [];
    }

    return [{
        host,
        port: Number(process.env.LAVALINK_PORT || 2333),
        password: process.env.LAVALINK_PASSWORD?.trim(),
        secure: parseBoolean(process.env.LAVALINK_SECURE, false),
        name: process.env.LAVALINK_NAME || 'Main',
    }];
}

/**
 * Which setting the nodes come from. LAVALINK_HOST (the private server) always
 * wins: if it is set, a list or file is never read, not even when the host turns
 * out to be unusable.
 */
function findNodeSource() {
    const sources = [
        ['LAVALINK_HOST', loadNodeFromEnv],
        ['LAVALINK_NODES', parseNodesFromEnv],
        ['LAVALINK_NODES_FILE', loadNodesFromFile],
    ];
    for (const [source, load] of sources) {
        const nodes = load();
        if (nodes?.length) return { source, nodes };
    }
    return { source: null, nodes: [] };
}

export function getLavalinkSource() {
    return findNodeSource().source;
}

/** Only nodes the owner configured. There is no public server or password to fall back to. */
export function getLavalinkNodes() {
    const { nodes } = findNodeSource();

    return nodes.filter((node) => {
        if (node?.password && node.password !== PUBLIC_DEFAULT_PASSWORD) {
            return true;
        }
        logger.error(`Lavalink node ${node?.name || node?.host} skipped: set a private password for it.`);
        return false;
    });
}

export const lavalinkConfig = {
    source: getLavalinkSource(),
    nodes: getLavalinkNodes(),
    defaultSearchPlatform: process.env.LAVALINK_SEARCH_PLATFORM || 'ytmsearch',
    restVersion: process.env.LAVALINK_REST_VERSION || 'v4',
};

export default lavalinkConfig;
