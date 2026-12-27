import pg from 'pg';
import { db, pgDb } from '../../src/utils/database.js';

export async function connectTestDatabase() {
    await db.initialize();
    return { db };
}

/** Run fn while every query fails with a real refused connection, then restore. */
export async function withDatabaseDown(fn) {
    const workingPool = pgDb.pool;
    const deadPool = new pg.Pool({ host: '127.0.0.1', port: 1, connectionTimeoutMillis: 1000 });
    pgDb.pool = deadPool;
    try {
        return await fn();
    } finally {
        pgDb.pool = workingPool;
        await deadPool.end();
    }
}

export const isDatabaseError = (error) => error.name === 'TitanBotError' && error.type === 'database';
