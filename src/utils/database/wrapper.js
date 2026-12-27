import { pgDb } from '../postgresDatabase.js';
import { logger } from '../logger.js';
import { validateGuildConfigOrThrow } from '../schemas.js';

class DatabaseWrapper {
    constructor() {
        this.initialized = false;
        this.db = pgDb;
    }

    /** Throws if PostgreSQL cannot be reached: the bot must not run without storage. */
    async initialize() {
        if (this.initialized) {
            return;
        }

        const connected = await pgDb.connect();
        if (!connected) {
            const { reason, message } = pgDb.getLastFailure();
            const error = new Error(`PostgreSQL is not usable (${reason}): ${message}`);
            error.code = reason;
            throw error;
        }

        this.initialized = true;
    }

    async set(key, value, ttl = null) {
        if (typeof key === 'string' && /^guild:[^:]+:config$/.test(key)) {
            const guildId = key.split(':')[1];
            validateGuildConfigOrThrow(value, {
                guildId,
                errorCode: 'VALIDATION_FAILED',
            });
        }

        return this.db.set(key, value, ttl);
    }

    async get(key, defaultValue = null) {
        return this.db.get(key, defaultValue);
    }

    async delete(key) {
        return this.db.delete(key);
    }

    async list(prefix) {
        return this.db.list(prefix);
    }

    async exists(key) {
        return this.db.exists(key);
    }

    async increment(key, amount = 1) {
        return this.db.increment(key, amount);
    }

    async decrement(key, amount = 1) {
        return this.db.decrement(key, amount);
    }

    /** Parameterized SQL on the current transaction, or on the pool. Throws on failure. */
    async query(text, params) {
        return this.db.query(text, params);
    }

    /** Run every read and write inside fn atomically. See PostgreSQLDatabase.transaction. */
    async transaction(fn, options) {
        return this.db.transaction(fn, options);
    }

    /** True if PostgreSQL answers a query right now. Never throws. */
    async ping() {
        return this.db.ping();
    }

    isAvailable() {
        return Boolean(this.db.isAvailable());
    }
}

export const db = new DatabaseWrapper();

export async function initializeDatabase() {
    logger.info('Connecting to PostgreSQL...');
    await db.initialize();
    logger.info('✅ Database initialized');
    return { db };
}

/** Returns defaultValue only when the key has no value. Throws if the read fails. */
export async function getFromDb(key, defaultValue = null) {
    const value = await db.get(key);
    return value === null ? defaultValue : value;
}

/** Throws if the write fails; returning means it was saved. */
export async function setInDb(key, value, ttl = null) {
    await db.set(key, value, ttl);
    return true;
}

/** Throws if the delete fails. */
export async function deleteFromDb(key) {
    await db.delete(key);
    return true;
}
