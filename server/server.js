import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { randomBytes, scryptSync, timingSafeEqual } from 'crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(process.env.AMBOX_DATA_DIR || __dirname);
fs.mkdirSync(DATA_DIR, { recursive: true });
const WORLDS_FILE = path.join(DATA_DIR, 'ambox_worlds.json');
const PROFILES_FILE = path.join(DATA_DIR, 'ambox_profiles.json');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));
app.get('/', (_req, res) => res.send('Ambox v6 server aktif — 3D Cars, Cities, Characters'));
app.get('/health', (_req, res) => res.status(200).json({ ok: true, service: 'ambox', uptime: Math.round(process.uptime()) }));

const configuredOrigins = (process.env.FRONTEND_ORIGINS || '').split(',').map(v => v.trim()).filter(Boolean);
const httpServer = createServer(app);
const io = new Server(httpServer, {
  maxHttpBufferSize: 1e6,
  cors: {
    origin: (origin, callback) => {
      if (!origin || configuredOrigins.length === 0 || configuredOrigins.includes('*') || configuredOrigins.includes(origin)) return callback(null, true);
      return callback(new Error('Origin tidak diizinkan'));
    },
    methods: ['GET', 'POST']
  }
});

function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(String(password), salt, 64).toString('hex');
  return 'scrypt:' + salt + ':' + hash;
}
function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  if (!stored.startsWith('scrypt:'
