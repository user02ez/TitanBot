import express from 'express';
import pkg from '../package.json' with { type: 'json' };
import { EXPECTED_SCHEMA_VERSION, EXPECTED_SCHEMA_LABEL } from './config/database/schemaVersion.js';

/** Build the HTTP endpoints. Kept apart from app.js so they can be tested without a bot. */
export function createWebApp(bot) {
  const app = express();
  const corsOrigin = bot.config.api?.cors?.origin || '*';
  
  app.use((req, res, next) => {
    const allowedOrigins = Array.isArray(corsOrigin) ? corsOrigin : [corsOrigin];
    const origin = req.headers.origin;
    
    if (allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
      res.header('Access-Control-Allow-Origin', origin || '*');
    }
    res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    
    if (req.method === 'OPTIONS') {
      return res.sendStatus(200);
    }
    next();
  });

  const requestCounts = new Map();
  const windowMs = bot.config.api?.rateLimit?.windowMs || 60000;
  const maxRequests = bot.config.api?.rateLimit?.max || 100;
  
  app.use((req, res, next) => {
    const ip = req.ip;
    const now = Date.now();
    const windowStart = now - windowMs;
    
    if (!requestCounts.has(ip)) {
      requestCounts.set(ip, []);
    }
    
    const times = requestCounts.get(ip).filter(t => t > windowStart);
    
    if (times.length >= maxRequests) {
      return res.status(429).json({ error: 'Too many requests' });
    }
    
    times.push(now);
    requestCounts.set(ip, times);
    next();
  });

  // 503 tells Docker and any uptime monitor that commands cannot work right now.
  app.get('/health', async (req, res) => {
    const connected = await bot.db.ping();
    res.status(connected ? 200 : 503).json({
      status: connected ? 'healthy' : 'degraded',
      ...(connected ? {} : { reason: 'Database unavailable' }),
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      database: { connected }
    });
  });

  app.get('/ready', async (req, res) => {
    const connected = await bot.db.ping();
    const loggedIn = bot.isReady();
    const ready = connected && loggedIn;

    res.status(ready ? 200 : 503).json({
      ready,
      ...(ready ? {} : { reason: loggedIn ? 'Database unavailable' : 'Bot not logged in to Discord' }),
      metrics: {
        guildCount: bot.guilds?.cache?.size ?? 0,
        commandCount: bot.commands?.size ?? 0,
        database: { connected },
        schemaVersion: EXPECTED_SCHEMA_VERSION,
        schemaLabel: EXPECTED_SCHEMA_LABEL,
      },
    });
  });

  app.get('/', (req, res) => {
    res.status(200).json({ 
      message: 'TitanBot System Online',
      version: pkg.version,
      timestamp: new Date().toISOString()
    });
  });

  return app;
}
