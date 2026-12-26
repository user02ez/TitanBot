// postgresDatabase.js

import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import { pgConfig, resolvePostgresPoolConfig } from '../config/database/postgres.js';
import { logger } from './logger.js';
import { createError, ErrorTypes, TitanBotError } from './errorHandler.js';
import { assertAllowlistedIdentifier, quoteIdentifier } from './sqlIdentifiers.js';
import {
    canonicalizeKey,
    getLegacyVariantsForCanonical,
} from './database/keys.js';
import {
    parseKey,
    isTempBackedType,
    getStructuredListPlan,
} from './database/keyParser.js';
import { runKeyMigration } from './database/keyMigration.js';
import {
    tableStatements,
    indexStatements,
    UPDATE_TIMESTAMP_FUNCTION,
    triggerDefinitions,
} from './database/schema.js';

// The schema uses TIMESTAMP without a time zone, so both sides must agree on one.
// Without this, a bot running outside UTC stores local times that the database then
// compares with its own clock, and giveaways end hours early or late.
pg.defaults.parseInputDatesAsUTC = true;
pg.types.setTypeParser(pg.types.builtins.TIMESTAMP, (value) => new Date(`${value.replace(' ', 'T')}Z`));

function normalizeTimestampInput(value, fallback = new Date()) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
        return value;
    }

    const numericValue = typeof value === 'string' && /^[0-9]+$/.test(value)
        ? Number(value)
        : Number(value);

    if (Number.isFinite(numericValue) && numericValue >= 0) {
        const date = new Date(numericValue);
        if (!Number.isNaN(date.getTime())) {
            return date;
        }
    }

    const parsedDate = new Date(value);
    return !Number.isNaN(parsedDate.getTime()) ? parsedDate : fallback;
}

export const DATABASE_UNAVAILABLE_MESSAGE =
    'I could not reach my database, so this was not completed. Please try again in a few minutes.';

/**
 * Every database failure leaves this module as a typed DATABASE error, so callers
 * can tell "no data" from "the read failed" and never mistake a lost write for a save.
 */
function toDatabaseError(error, operation) {
    if (error instanceof TitanBotError) {
        return error;
    }

    const wrapped = createError(
        `Database ${operation} failed: ${error?.message || error}`,
        ErrorTypes.DATABASE,
        DATABASE_UNAVAILABLE_MESSAGE,
        { operation, pgCode: error?.code },
    );
    wrapped.cause = error;
    return wrapped;
}

function unsupportedKeyError(parsedKey, operation) {
    return createError(
        `No storage is defined for key ${parsedKey.fullKey} (type ${parsedKey.type})`,
        ErrorTypes.DATABASE,
        DATABASE_UNAVAILABLE_MESSAGE,
        { operation, keyType: parsedKey.type },
    );
}

class PostgreSQLDatabase {
    constructor() {
        this.transactionStorage = new AsyncLocalStorage();
        this.pool = null;
        this.isConnected = false;
        this.connectionPromise = null;
        this.allowedTableIdentifiers = new Set(Object.values(pgConfig.tables));
        this.allowedMigrationIdentifiers = new Set([pgConfig.migration.table]);
        this.lastFailureReason = null;
        this.lastFailureMessage = null;
    }

    async connect() {
        if (this.connectionPromise) {
            return this.connectionPromise;
        }

        this.connectionPromise = this._establishConnection();
        const connected = await this.connectionPromise;
        if (!connected) {
            this.connectionPromise = null;
        }
        return connected;
    }

    async _establishConnection() {
        const retries = Number.isFinite(pgConfig.options.retries) ? pgConfig.options.retries : 0;
        const baseDelay = Number.isFinite(pgConfig.options.backoffBase) ? pgConfig.options.backoffBase : 100;
        const multiplier = Number.isFinite(pgConfig.options.backoffMultiplier) ? pgConfig.options.backoffMultiplier : 2;
        const attempts = Math.max(1, retries + 1);

        for (let attempt = 1; attempt <= attempts; attempt += 1) {
            try {
                await new Promise(resolve => setTimeout(resolve, 100));

                this.pool = new pg.Pool(resolvePostgresPoolConfig());

                this.pool.on('error', (error, client) => {
                    logger.error('PostgreSQL pool error:', error);
                });

                const client = await this.pool.connect();
                await client.query('SELECT NOW()');
                client.release();


                if (pgConfig.features.autoCreateTables) {
                    await this.createTables();

                    await this.pool.query(`
                        ALTER TABLE ${pgConfig.tables.guilds}
                        ADD COLUMN IF NOT EXISTS counters JSONB DEFAULT '[]'
                    `);
                }

                if (pgConfig.migration.enabled) {
                    const migrationCheck = await this.verifySchemaVersion();
                    if (!migrationCheck.ok) {
                        const shouldBootstrapSchema =
                            migrationCheck.reason === 'MISSING_MIGRATION_VERSION'
                            && pgConfig.features.autoMigrate;

                        if (shouldBootstrapSchema) {
                            await this.setSchemaVersion(
                                pgConfig.migration.expectedVersion,
                                pgConfig.migration.expectedLabel
                            );
                            logger.warn(
                                `No schema version found. Bootstrapped schema ledger to version ${pgConfig.migration.expectedVersion} (${pgConfig.migration.expectedLabel}).`
                            );
                            await this.runStartupKeyMigration();
                            return this._markConnected();
                        }

                        const error = new Error(
                            `Schema version check failed: expected ${migrationCheck.expectedVersion} but found ${migrationCheck.currentVersion === null ? 'none' : migrationCheck.currentVersion}`
                        );
                        error.code = 'SCHEMA_VERSION_MISMATCH';
                        throw error;
                    }
                }

                await this.runStartupKeyMigration();
                return this._markConnected();
            } catch (error) {
                this.lastFailureReason = error.code || 'POSTGRES_CONNECTION_FAILED';
                this.lastFailureMessage = error.message || 'Unknown PostgreSQL error';

                if (this.pool) {
                    try {
                        await this.pool.end();
                    } catch (closeError) {
                        logger.warn('Failed to close PostgreSQL pool after error:', closeError.message);
                    }
                    this.pool = null;
                }

                const isLastAttempt = attempt >= attempts;
                const isSchemaMismatch = error.code === 'SCHEMA_VERSION_MISMATCH';
                if (isLastAttempt) {
                    logger.error('Failed to initialize PostgreSQL Database:', error);
                    this.isConnected = false;
                    return false;
                }

                if (isSchemaMismatch) {
                    logger.error('Failed to initialize PostgreSQL Database:', error);
                    this.isConnected = false;
                    return false;
                }

                logger.warn(`PostgreSQL connection attempt ${attempt} failed: ${error.message}`);
                const backoff = Math.round(baseDelay * Math.pow(multiplier, attempt - 1));
                await new Promise(resolve => setTimeout(resolve, backoff));
            }
        }

        this.isConnected = false;
        return false;
    }

    // Only called once the schema is usable, so isAvailable() never says yes too early.
    _markConnected() {
        this.lastFailureReason = null;
        this.lastFailureMessage = null;
        this.isConnected = true;
        logger.info('PostgreSQL Database initialized successfully');
        return true;
    }

    async runStartupKeyMigration() {
        if (pgConfig.features.autoMigrate === false) {
            return;
        }

        try {
            const result = await runKeyMigration({ pool: this.pool, logger });
            if (result?.alreadyDone) {
                logger.debug('Key migration already applied, skipping.');
            } else if (result && (result.migrated > 0 || result.errors > 0)) {
                logger.info('Startup key migration finished', result);
            }
        } catch (error) {
            // Never block startup on key migration; legacy reads still work via fallback.
            logger.error('Startup key migration failed (continuing with legacy fallback):', error);
        }
    }

    isAvailable() {
        return this.isConnected && this.pool;
    }

    getLastFailure() {
        return {
            reason: this.lastFailureReason,
            message: this.lastFailureMessage
        };
    }

    async ensureMigrationLedger() {
        const migrationTable = assertAllowlistedIdentifier(
            pgConfig.migration.table,
            this.allowedMigrationIdentifiers,
            'PostgreSQL migration table identifier'
        );
        const safeMigrationTable = quoteIdentifier(migrationTable);

        await this.pool.query(`
            CREATE TABLE IF NOT EXISTS ${safeMigrationTable} (
                version INTEGER PRIMARY KEY,
                label VARCHAR(255) NOT NULL,
                applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);

        return safeMigrationTable;
    }

    async getLatestSchemaVersion() {
        const safeMigrationTable = await this.ensureMigrationLedger();
        const result = await this.pool.query(
            `SELECT version, label, applied_at FROM ${safeMigrationTable} ORDER BY version DESC LIMIT 1`
        );

        if (result.rows.length === 0) {
            return null;
        }

        return result.rows[0];
    }

    async setSchemaVersion(version, label) {
        const safeMigrationTable = await this.ensureMigrationLedger();
        await this.pool.query(
            `INSERT INTO ${safeMigrationTable} (version, label)
             VALUES ($1, $2)
             ON CONFLICT (version)
             DO UPDATE SET label = EXCLUDED.label, applied_at = CURRENT_TIMESTAMP`,
            [version, label]
        );
    }

    async verifySchemaVersion() {
        const latest = await this.getLatestSchemaVersion();
        const expectedVersion = Number(pgConfig.migration.expectedVersion);

        if (!latest) {
            return {
                ok: false,
                expectedVersion,
                currentVersion: null,
                reason: 'MISSING_MIGRATION_VERSION'
            };
        }

        const currentVersion = Number(latest.version);
        const isValid = currentVersion === expectedVersion;

        return {
            ok: isValid,
            expectedVersion,
            currentVersion,
            label: latest.label,
            appliedAt: latest.applied_at,
            reason: isValid ? 'OK' : 'SCHEMA_VERSION_MISMATCH'
        };
    }

    async createTables() {
        // A missing table would break commands later, so let the failure stop startup.
        for (const table of tableStatements) {
            await this.pool.query(table);
        }
        
        logger.info('Database tables created/verified');
        
        await this.createIndexes();
        await this.createAuditTriggers();
    }

    async createIndexes() {
        for (const index of indexStatements) {
            try {
                await this.pool.query(index);
            } catch (error) {
                logger.warn('Error creating index:', error.message);
            }
        }
        
        logger.info('Performance indexes created/verified');
    }

    async createAuditTriggers() {
        try {
            await this.pool.query(UPDATE_TIMESTAMP_FUNCTION);

            const triggers = triggerDefinitions;

            const allowedTriggerIdentifiers = new Set(triggers.map(trigger => trigger.name));

            for (const trigger of triggers) {
                try {
                    const safeTriggerIdentifier = assertAllowlistedIdentifier(
                        trigger.name,
                        allowedTriggerIdentifiers,
                        'Trigger identifier'
                    );
                    const safeTableIdentifier = assertAllowlistedIdentifier(
                        trigger.table,
                        this.allowedTableIdentifiers,
                        'Trigger table identifier'
                    );

                    await this.pool.query(
                        `DROP TRIGGER IF EXISTS ${quoteIdentifier(safeTriggerIdentifier)} ON ${quoteIdentifier(safeTableIdentifier)};`
                    );
                    await this.pool.query(
                        `CREATE TRIGGER ${quoteIdentifier(safeTriggerIdentifier)}
                         BEFORE UPDATE ON ${quoteIdentifier(safeTableIdentifier)}
                         FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();`
                    );
                } catch (error) {
                    logger.warn(`Error creating trigger ${trigger.name} on ${trigger.table}: ${error.message}`);
                }
            }
            
            logger.info('Audit triggers created/verified');
        } catch (error) {
            logger.warn('Error creating audit triggers:', error.message);
        }
    }

    /**
     * Run a statement on the current transaction if there is one, otherwise on the pool.
     * Throws a typed DATABASE error on any failure.
     */
    async query(text, params) {
        const transaction = this.transactionStorage.getStore();

        try {
            if (transaction && !transaction.finished) {
                return await transaction.client.query(text, params);
            }

            if (!this.isAvailable()) {
                throw new Error('PostgreSQL is not connected');
            }

            return await this.pool.query(text, params);
        } catch (error) {
            throw toDatabaseError(error, 'query');
        }
    }

    /**
     * Run fn atomically: every query made inside it commits together or not at all.
     * Nested calls join the outer transaction. Pass lockKey to serialize a
     * read-modify-write against other transactions that use the same key.
     */
    async transaction(fn, { lockKey = null } = {}) {
        const lock = async () => {
            if (lockKey) {
                await this.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey]);
            }
        };

        const current = this.transactionStorage.getStore();
        if (current && !current.finished) {
            await lock();
            return fn();
        }

        if (!this.isAvailable()) {
            throw toDatabaseError(new Error('PostgreSQL is not connected'), 'transaction');
        }

        let client;
        try {
            client = await this.pool.connect();
        } catch (error) {
            throw toDatabaseError(error, 'transaction');
        }

        const transaction = { client, finished: false };
        let releaseError;
        // The pool only listens for errors on idle connections. Without this, losing
        // the database during a transaction would crash the whole process.
        const onConnectionError = (error) => {
            releaseError = error;
            logger.error('PostgreSQL connection lost during a transaction:', error);
        };
        client.on('error', onConnectionError);

        try {
            return await this.transactionStorage.run(transaction, async () => {
                await this.query('BEGIN');
                await lock();
                const result = await fn();
                const commit = await this.query('COMMIT');
                // PostgreSQL answers COMMIT with ROLLBACK when an earlier statement
                // failed, which happens if fn swallowed a query error.
                if (commit.command !== 'COMMIT') {
                    throw toDatabaseError(new Error('transaction was rolled back'), 'commit');
                }
                return result;
            });
        } catch (error) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                releaseError = rollbackError;
            }
            throw error;
        } finally {
            transaction.finished = true;
            client.removeListener('error', onConnectionError);
            client.release(releaseError);
        }
    }

    /** Live check used by /health and /ready. Never throws and never hangs. */
    async ping(timeoutMs = 3000) {
        let timer;
        try {
            return await Promise.race([
                this.query('SELECT 1').then(() => true, () => false),
                new Promise((resolve) => {
                    timer = setTimeout(resolve, timeoutMs, false);
                }),
            ]);
        } finally {
            clearTimeout(timer);
        }
    }

    async _getTempValue(key, defaultValue = null) {
        const result = await this.query(
            `SELECT value FROM ${pgConfig.tables.temp_data} WHERE key = $1 AND (expires_at IS NULL OR expires_at > NOW())`,
            [key],
        );
        return result.rows.length > 0 ? result.rows[0].value : defaultValue;
    }

    async _getWithLegacyFallback(canonicalKey, originalKey, defaultValue) {
        let value = await this._getTempValue(canonicalKey, defaultValue);
        if (value !== defaultValue) {
            return value;
        }

        const legacyKeys = new Set([
            ...(originalKey !== canonicalKey ? [originalKey] : []),
            ...getLegacyVariantsForCanonical(canonicalKey),
        ]);

        for (const legacyKey of legacyKeys) {
            value = await this._getTempValue(legacyKey, defaultValue);
            if (value !== defaultValue) {
                return value;
            }
        }

        return defaultValue;
    }

    async get(key, defaultValue = null) {
        const canonicalKey = canonicalizeKey(key);
        const parsedKey = parseKey(canonicalKey);

        if (parsedKey.type === 'temp' || isTempBackedType(parsedKey.type)) {
            return await this._getWithLegacyFallback(parsedKey.fullKey, key, defaultValue);
        }

        if (parsedKey.type === 'cache') {
            const result = await this.query(
                `SELECT value FROM ${pgConfig.tables.cache_data} WHERE key = $1 AND (expires_at IS NULL OR expires_at > NOW())`,
                [parsedKey.fullKey],
            );
            return result.rows.length > 0 ? result.rows[0].value : defaultValue;
        }

        const structuredValue = await this.getStructuredData(parsedKey, defaultValue);
        if (structuredValue !== defaultValue) {
            return structuredValue;
        }

        if (canonicalKey !== key) {
            const legacyParsed = parseKey(key);
            if (legacyParsed.fullKey !== parsedKey.fullKey) {
                return await this.getStructuredData(legacyParsed, defaultValue);
            }
        }

        return structuredValue;
    }

    async set(key, value, ttl = null) {
        const canonicalKey = canonicalizeKey(key);
        const parsedKey = parseKey(canonicalKey);
        const expiresAt = ttl ? new Date(Date.now() + ttl * 1000) : null;
        const jsonValue = JSON.stringify(value ?? null);

        if (parsedKey.type === 'temp' || isTempBackedType(parsedKey.type)) {
            await this.query(
                `INSERT INTO ${pgConfig.tables.temp_data} (key, value, expires_at)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (key) DO UPDATE SET value = $2, expires_at = $3`,
                [parsedKey.fullKey, jsonValue, expiresAt],
            );
            return true;
        }

        if (parsedKey.type === 'cache') {
            await this.query(
                `INSERT INTO ${pgConfig.tables.cache_data} (key, value, expires_at)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (key) DO UPDATE SET value = $2, expires_at = $3`,
                [parsedKey.fullKey, jsonValue, expiresAt],
            );
            return true;
        }

        return await this.transaction(() => this.setStructuredData(parsedKey, value, ttl));
    }

    async delete(key) {
        return await this.transaction(() => this._deleteKey(key));
    }

    async _deleteKey(key) {
        const canonicalKey = canonicalizeKey(key);
        const parsedKey = parseKey(canonicalKey);
        let deleted = false;

        if (parsedKey.type === 'temp' || isTempBackedType(parsedKey.type)) {
            await this.query(`DELETE FROM ${pgConfig.tables.temp_data} WHERE key = $1`, [parsedKey.fullKey]);
            deleted = true;
        } else if (parsedKey.type === 'cache') {
            await this.query(`DELETE FROM ${pgConfig.tables.cache_data} WHERE key = $1`, [parsedKey.fullKey]);
            deleted = true;
        } else {
            deleted = await this.deleteStructuredData(parsedKey);
        }

        for (const legacyKey of getLegacyVariantsForCanonical(canonicalKey)) {
            await this.query(`DELETE FROM ${pgConfig.tables.temp_data} WHERE key = $1`, [legacyKey]);
        }

        if (key !== canonicalKey) {
            await this.query(`DELETE FROM ${pgConfig.tables.temp_data} WHERE key = $1`, [key]);
        }

        return deleted;
    }

    async list(prefix) {
        const keys = new Set();
        const plan = getStructuredListPlan(prefix, pgConfig.tables);
        const tempPrefixes = plan.tempPrefixes ?? [prefix];

        for (const tempPrefix of tempPrefixes) {
            const tempResult = await this.query(
                `SELECT key FROM ${pgConfig.tables.temp_data} WHERE key LIKE $1 AND (expires_at IS NULL OR expires_at > NOW())`,
                [`${tempPrefix}%`],
            );
            for (const row of tempResult.rows) {
                keys.add(canonicalizeKey(row.key));
            }
        }

        const cacheResult = await this.query(
            `SELECT key FROM ${pgConfig.tables.cache_data} WHERE key LIKE $1 AND (expires_at IS NULL OR expires_at > NOW())`,
            [`${prefix}%`],
        );
        for (const row of cacheResult.rows) {
            keys.add(row.key);
        }

        for (const query of plan.queries) {
            const result = await this.query(query.sql, query.params);
            for (const row of result.rows) {
                keys.add(query.mapKey(row));
            }
        }

        for (const staticKey of plan.staticKeys ?? []) {
            if (!staticKey.startsWith(prefix)) continue;
            if (await this.exists(staticKey)) {
                keys.add(staticKey);
            }
        }

        return [...keys];
    }

    async insertVerificationAudit(record) {
        const {
            guildId,
            userId,
            action,
            source = null,
            moderatorId = null,
            metadata = {},
            createdAt = new Date()
        } = record;

        const timestamp = createdAt instanceof Date ? createdAt : new Date(createdAt);

        await this.query(
            `INSERT INTO ${pgConfig.tables.verification_audit} (guild_id, user_id, action, source, moderator_id, metadata, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [guildId, userId, action, source, moderatorId, metadata, timestamp]
        );

        return true;
    }

    async exists(key) {
        const value = await this.get(key);
        return value !== null;
    }

    async increment(key, amount = 1) {
        return await this.transaction(async () => {
            const currentValue = await this.get(key, 0);
            const newValue = (typeof currentValue === 'number' ? currentValue : 0) + amount;
            await this.set(key, newValue);
            return newValue;
        }, { lockKey: canonicalizeKey(key) });
    }

    async decrement(key, amount = 1) {
        return await this.increment(key, -amount);
    }

    async getStructuredData(parsedKey, defaultValue) {
        switch (parsedKey.type) {
            case 'guild_config':
                const guildResult = await this.query(
                    `SELECT config FROM ${pgConfig.tables.guilds} WHERE id = $1`,
                    [parsedKey.guildId]
                );
                return guildResult.rows.length > 0 ? guildResult.rows[0].config : defaultValue;
            
            case 'guild_birthdays':
                const birthdayResult = await this.query(
                    `SELECT user_id, month, day FROM ${pgConfig.tables.birthdays} WHERE guild_id = $1`,
                    [parsedKey.guildId]
                );
                const birthdays = {};
                birthdayResult.rows.forEach(row => {
                    birthdays[row.user_id] = { month: row.month, day: row.day };
                });
                return birthdays;
            
            case 'guild_giveaways':
                const giveawayResult = await this.query(
                    `SELECT data FROM ${pgConfig.tables.giveaways} WHERE guild_id = $1`,
                    [parsedKey.guildId]
                );
                return giveawayResult.rows.map(row => row.data);
            
            case 'welcome_config':
                const welcomeResult = await this.query(
                    `SELECT config FROM ${pgConfig.tables.welcome_configs} WHERE guild_id = $1`,
                    [parsedKey.guildId]
                );
                return welcomeResult.rows.length > 0 ? welcomeResult.rows[0].config : defaultValue;
            
            case 'leveling_config':
                const levelingConfigResult = await this.query(
                    `SELECT config FROM ${pgConfig.tables.leveling_configs} WHERE guild_id = $1`,
                    [parsedKey.guildId]
                );
                return levelingConfigResult.rows.length > 0 ? levelingConfigResult.rows[0].config : defaultValue;
            
            case 'user_level': {
                const userLevelResult = await this.query(
                    `SELECT xp, level, total_xp, last_message, rank FROM ${pgConfig.tables.user_levels} WHERE guild_id = $1 AND user_id = $2`,
                    [parsedKey.guildId, parsedKey.userId]
                );
                if (userLevelResult.rows.length === 0) return defaultValue;
                // Map snake_case columns to the camelCase shape consumers expect
                const levelRow = userLevelResult.rows[0];
                return {
                    xp: Number(levelRow.xp) || 0,
                    level: Number(levelRow.level) || 0,
                    totalXp: Number(levelRow.total_xp) || 0,
                    lastMessage: Number(levelRow.last_message) || 0,
                    rank: Number(levelRow.rank) || 0,
                };
            }
            
            case 'economy': {
                const economyResult = await this.query(
                    `SELECT balance, bank, data FROM ${pgConfig.tables.economy} WHERE guild_id = $1 AND user_id = $2`,
                    [parsedKey.guildId, parsedKey.userId]
                );
                if (economyResult.rows.length === 0) return defaultValue;
                const row = economyResult.rows[0];

                if (row.data && typeof row.data === 'object' && Object.keys(row.data).length > 0) {
                    return row.data;
                }
                return { wallet: row.balance ?? 0, bank: row.bank ?? 0 };
            }
            
            case 'afk_status': {
                const afkResult = await this.query(
                    `SELECT reason, status_at, expires_at FROM ${pgConfig.tables.afk_status} WHERE guild_id = $1 AND user_id = $2`,
                    [parsedKey.guildId, parsedKey.userId],
                );
                if (afkResult.rows.length === 0) return defaultValue;
                const row = afkResult.rows[0];
                return {
                    reason: row.reason,
                    setAt: row.status_at,
                    expiresAt: row.expires_at,
                };
            }
            
            case 'ticket':
                const ticketResult = await this.query(
                    `SELECT data FROM ${pgConfig.tables.tickets} WHERE guild_id = $1 AND channel_id = $2`,
                    [parsedKey.guildId, parsedKey.channelId]
                );
                return ticketResult.rows.length > 0 ? ticketResult.rows[0].data : defaultValue;
            
            case 'counters':
                const counterResult = await this.query(
                    `SELECT counters FROM ${pgConfig.tables.guilds} WHERE id = $1`,
                    [parsedKey.guildId]
                );
                return counterResult.rows.length > 0 ? counterResult.rows[0].counters : defaultValue;
            
            default:
                throw unsupportedKeyError(parsedKey, 'read');
        }
    }

    async setStructuredData(parsedKey, value, ttl) {
        switch (parsedKey.type) {
            case 'guild_config':
                await this.query(
                    `INSERT INTO ${pgConfig.tables.guilds} (id, config, updated_at) 
                     VALUES ($1, $2, CURRENT_TIMESTAMP) 
                     ON CONFLICT (id) DO UPDATE SET config = $2, updated_at = CURRENT_TIMESTAMP`,
                    [parsedKey.guildId, value]
                );
                return true;
            
            case 'guild_birthdays':
                await this.query(
                    `INSERT INTO ${pgConfig.tables.guilds} (id, created_at) 
                     VALUES ($1, CURRENT_TIMESTAMP) 
                     ON CONFLICT (id) DO NOTHING`,
                    [parsedKey.guildId]
                );
                
                await this.query(`DELETE FROM ${pgConfig.tables.birthdays} WHERE guild_id = $1`, [parsedKey.guildId]);
                
                for (const [userId, birthday] of Object.entries(value)) {
                    await this.query(
                        `INSERT INTO ${pgConfig.tables.users} (id, created_at) 
                         VALUES ($1, CURRENT_TIMESTAMP) 
                         ON CONFLICT (id) DO NOTHING`,
                        [userId]
                    );
                    
                    await this.query(
                        `INSERT INTO ${pgConfig.tables.birthdays} (guild_id, user_id, month, day) 
                         VALUES ($1, $2, $3, $4)`,
                        [parsedKey.guildId, userId, birthday.month, birthday.day]
                    );
                }
                return true;
            
            case 'guild_giveaways':
                await this.query(
                    `INSERT INTO ${pgConfig.tables.guilds} (id, created_at) 
                     VALUES ($1, CURRENT_TIMESTAMP) 
                     ON CONFLICT (id) DO NOTHING`,
                    [parsedKey.guildId]
                );
                
                await this.query(`DELETE FROM ${pgConfig.tables.giveaways} WHERE guild_id = $1`, [parsedKey.guildId]);

                const giveaways = Array.isArray(value)
                    ? value
                    : (value && typeof value === 'object' ? Object.values(value) : []);

                for (const giveaway of giveaways) {
                    if (!giveaway?.messageId) {
                        continue;
                    }
                    await this.query(
                        `INSERT INTO ${pgConfig.tables.giveaways} (guild_id, message_id, data, ends_at) 
                         VALUES ($1, $2, $3, $4)`,
                        [parsedKey.guildId, giveaway.messageId, giveaway, giveaway.endsAt ? new Date(giveaway.endsAt) : null]
                    );
                }
                return true;
            
            case 'welcome_config':
                await this.query(
                    `INSERT INTO ${pgConfig.tables.guilds} (id, created_at) 
                     VALUES ($1, CURRENT_TIMESTAMP) 
                     ON CONFLICT (id) DO NOTHING`,
                    [parsedKey.guildId]
                );
                
                await this.query(
                    `INSERT INTO ${pgConfig.tables.welcome_configs} (guild_id, config, updated_at) 
                     VALUES ($1, $2, CURRENT_TIMESTAMP) 
                     ON CONFLICT (guild_id) DO UPDATE SET config = $2, updated_at = CURRENT_TIMESTAMP`,
                    [parsedKey.guildId, value]
                );
                return true;
            
            case 'leveling_config':
                await this.query(
                    `INSERT INTO ${pgConfig.tables.guilds} (id, created_at) 
                     VALUES ($1, CURRENT_TIMESTAMP) 
                     ON CONFLICT (id) DO NOTHING`,
                    [parsedKey.guildId]
                );
                
                await this.query(
                    `INSERT INTO ${pgConfig.tables.leveling_configs} (guild_id, config, updated_at) 
                     VALUES ($1, $2, CURRENT_TIMESTAMP) 
                     ON CONFLICT (guild_id) DO UPDATE SET config = $2, updated_at = CURRENT_TIMESTAMP`,
                    [parsedKey.guildId, value]
                );
                return true;
            
            case 'user_level':
                await this.query(
                    `INSERT INTO ${pgConfig.tables.guilds} (id, created_at) 
                     VALUES ($1, CURRENT_TIMESTAMP) 
                     ON CONFLICT (id) DO NOTHING`,
                    [parsedKey.guildId]
                );
                
                await this.query(
                    `INSERT INTO ${pgConfig.tables.users} (id, created_at) 
                     VALUES ($1, CURRENT_TIMESTAMP) 
                     ON CONFLICT (id) DO NOTHING`,
                    [parsedKey.userId]
                );

                const lastMessageValue = value?.lastMessage ?? value?.last_message;
                const normalizedLastMessage = normalizeTimestampInput(lastMessageValue, new Date());
                
                await this.query(
                    `INSERT INTO ${pgConfig.tables.user_levels} (guild_id, user_id, xp, level, total_xp, last_message, rank, updated_at) 
                     VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP) 
                     ON CONFLICT (guild_id, user_id) DO UPDATE SET 
                     xp = $3, level = $4, total_xp = $5, last_message = $6, rank = $7, left_at = NULL, updated_at = CURRENT_TIMESTAMP`,
                    [parsedKey.guildId, parsedKey.userId, value.xp || 0, value.level || 0, value.totalXp || 0, normalizedLastMessage, value.rank || 0]
                );
                return true;
            
            case 'economy':
                await this.query(
                    `INSERT INTO ${pgConfig.tables.guilds} (id, created_at) 
                     VALUES ($1, CURRENT_TIMESTAMP) 
                     ON CONFLICT (id) DO NOTHING`,
                    [parsedKey.guildId]
                );
                
                await this.query(
                    `INSERT INTO ${pgConfig.tables.users} (id, created_at) 
                     VALUES ($1, CURRENT_TIMESTAMP) 
                     ON CONFLICT (id) DO NOTHING`,
                    [parsedKey.userId]
                );
                
                await this.query(
                    `INSERT INTO ${pgConfig.tables.economy} (guild_id, user_id, balance, bank, data, updated_at) 
                     VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP) 
                     ON CONFLICT (guild_id, user_id) DO UPDATE SET 
                     balance = $3, bank = $4, data = $5, updated_at = CURRENT_TIMESTAMP`,
                    [parsedKey.guildId, parsedKey.userId, value.wallet ?? value.balance ?? 0, value.bank ?? 0, value]
                );
                return true;
            
            case 'afk_status':
                await this.query(
                    `INSERT INTO ${pgConfig.tables.guilds} (id, created_at) 
                     VALUES ($1, CURRENT_TIMESTAMP) 
                     ON CONFLICT (id) DO NOTHING`,
                    [parsedKey.guildId]
                );
                
                await this.query(
                    `INSERT INTO ${pgConfig.tables.users} (id, created_at) 
                     VALUES ($1, CURRENT_TIMESTAMP) 
                     ON CONFLICT (id) DO NOTHING`,
                    [parsedKey.userId]
                );
                
                await this.query(
                    `INSERT INTO ${pgConfig.tables.afk_status} (guild_id, user_id, reason, expires_at) 
                     VALUES ($1, $2, $3, $4) 
                     ON CONFLICT (guild_id, user_id) DO UPDATE SET 
                     reason = $3, expires_at = $4, status_at = CURRENT_TIMESTAMP`,
                    [parsedKey.guildId, parsedKey.userId, value.reason, (value.expiresAt ?? value.expires_at) ? new Date(value.expiresAt ?? value.expires_at) : null]
                );
                return true;
            
            case 'ticket':
                await this.query(
                    `INSERT INTO ${pgConfig.tables.guilds} (id, created_at) 
                     VALUES ($1, CURRENT_TIMESTAMP) 
                     ON CONFLICT (id) DO NOTHING`,
                    [parsedKey.guildId]
                );
                
                await this.query(
                    `INSERT INTO ${pgConfig.tables.tickets} (guild_id, channel_id, data, expires_at) 
                     VALUES ($1, $2, $3, $4) 
                     ON CONFLICT (channel_id) DO UPDATE SET 
                     data = $3, expires_at = $4, updated_at = CURRENT_TIMESTAMP`,
                    [parsedKey.guildId, parsedKey.channelId, value, ttl ? new Date(Date.now() + ttl * 1000) : null]
                );
                return true;
            
            case 'counters':
                await this.query(
                    `INSERT INTO ${pgConfig.tables.guilds} (id, created_at) 
                     VALUES ($1, CURRENT_TIMESTAMP) 
                     ON CONFLICT (id) DO NOTHING`,
                    [parsedKey.guildId]
                );
                
                const columnCheck = await this.query(`
                    SELECT column_name 
                    FROM information_schema.columns 
                    WHERE table_name = '${pgConfig.tables.guilds}' AND column_name = 'counters'
                `);
                
                if (columnCheck.rows.length === 0) {
                    logger.warn('Counters column does not exist, attempting to add it...');
                    try {
                        await this.query(`
                            ALTER TABLE ${pgConfig.tables.guilds} 
                            ADD COLUMN counters JSONB DEFAULT '[]'
                        `);
                        logger.info('Added counters column to guilds table');
                    } catch (alterError) {
                        logger.error('Failed to add counters column:', alterError);
                        throw new Error(`Counters column missing and could not be created: ${alterError.message}`);
                    }
                }
                
                logger.debug('Saving counter data to PostgreSQL', { type: typeof value, isArray: Array.isArray(value) });

                const normalizedCounters = Array.isArray(value) ? value : [];
                const jsonString = JSON.stringify(normalizedCounters);

                try {
                    await this.query(
                        `INSERT INTO ${pgConfig.tables.guilds} (id, counters, updated_at) 
                         VALUES ($1, $2::jsonb, CURRENT_TIMESTAMP) 
                         ON CONFLICT (id) DO UPDATE SET counters = $2::jsonb, updated_at = CURRENT_TIMESTAMP`,
                        [parsedKey.guildId, jsonString]
                    );
                } catch (queryError) {
                    logger.error('PostgreSQL query error', { message: queryError.message, detail: queryError.detail, hint: queryError.hint });
                    throw queryError;
                }
                return true;
            
            default:
                throw unsupportedKeyError(parsedKey, 'write');
        }
    }

    async deleteStructuredData(parsedKey) {
        switch (parsedKey.type) {
            case 'guild_config':
                await this.query(`DELETE FROM ${pgConfig.tables.guilds} WHERE id = $1`, [parsedKey.guildId]);
                return true;
            
            case 'guild_birthdays':
                await this.query(`DELETE FROM ${pgConfig.tables.birthdays} WHERE guild_id = $1`, [parsedKey.guildId]);
                return true;
            
            case 'guild_giveaways':
                await this.query(`DELETE FROM ${pgConfig.tables.giveaways} WHERE guild_id = $1`, [parsedKey.guildId]);
                return true;
            
            case 'welcome_config':
                await this.query(`DELETE FROM ${pgConfig.tables.welcome_configs} WHERE guild_id = $1`, [parsedKey.guildId]);
                return true;
            
            case 'leveling_config':
                await this.query(`DELETE FROM ${pgConfig.tables.leveling_configs} WHERE guild_id = $1`, [parsedKey.guildId]);
                return true;
            
            case 'user_level':
                await this.query(`DELETE FROM ${pgConfig.tables.user_levels} WHERE guild_id = $1 AND user_id = $2`, [parsedKey.guildId, parsedKey.userId]);
                return true;
            
            case 'economy':
                await this.query(`DELETE FROM ${pgConfig.tables.economy} WHERE guild_id = $1 AND user_id = $2`, [parsedKey.guildId, parsedKey.userId]);
                return true;
            
            case 'afk_status':
                await this.query(`DELETE FROM ${pgConfig.tables.afk_status} WHERE guild_id = $1 AND user_id = $2`, [parsedKey.guildId, parsedKey.userId]);
                return true;
            
            case 'ticket':
                await this.query(`DELETE FROM ${pgConfig.tables.tickets} WHERE guild_id = $1 AND channel_id = $2`, [parsedKey.guildId, parsedKey.channelId]);
                return true;

            case 'counters':
                await this.query(
                    `UPDATE ${pgConfig.tables.guilds} SET counters = '[]'::jsonb, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
                    [parsedKey.guildId],
                );
                return true;
            
            default:
                throw unsupportedKeyError(parsedKey, 'delete');
        }
    }

    async disconnect() {
        try {
            if (this.pool) {
                this.isConnected = false;
                await this.pool.end();
                logger.info('PostgreSQL connection closed');
            }
        } catch (error) {
            logger.error('Error closing PostgreSQL connection:', error);
        }
    }

    async getInfo() {
        try {
            if (!this.isAvailable()) {
                return null;
            }

            const result = await this.pool.query('SELECT version()');
            return {
                version: result.rows[0].version,
                connected: this.isConnected,
                poolSize: this.pool.totalCount,
                idleCount: this.pool.idleCount,
                waitingCount: this.pool.waitingCount
            };
        } catch (error) {
            logger.error('Error getting PostgreSQL info:', error);
            return null;
        }
    }
}

const pgDb = new PostgreSQLDatabase();

export { PostgreSQLDatabase, pgDb };