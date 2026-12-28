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
// Migrate existing JSON saves into the persistent mount on first boot.
for (const filename of ['ambox_worlds.json', 'ambox_profiles.json']) {
  const legacyPath = path.join(__dirname, filename);
  const persistentPath = path.join(DATA_DIR, filename);
  if (legacyPath !== persistentPath && fs.existsSync(legacyPath) && !fs.existsSync(persistentPath)) {
    fs.copyFileSync(legacyPath, persistentPath, fs.constants.COPYFILE_EXCL);
    console.log(JSON.stringify({ event: 'data_migrated', filename }));
  }
}
const WORLDS_FILE = path.join(DATA_DIR, 'ambox_worlds.json');
const PROFILES_FILE = path.join(DATA_DIR, 'ambox_profiles.json');

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(express.json({ limit: '32kb' }));
app.get('/', (_req, res) => res.send('Ambox v6 server aktif — 3D Cars, Cities, Characters'));
app.get('/health', (_req, res) => res.status(200).json({ ok: true, service: 'ambox', uptime: Math.round(process.uptime()) }));
app.get('/health/ready', (_req, res) => {
  try {
    fs.accessSync(DATA_DIR, fs.constants.R_OK | fs.constants.W_OK);
    return res.status(200).json({ ok: true, storage: 'ready' });
  } catch {
    return res.status(503).json({ ok: false, storage: 'unavailable' });
  }
});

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
  if (!stored.startsWith('scrypt:')) return stored === String(password);
  const parts = stored.split(':');
  const salt = parts[1];
  const expected = parts[2];
  if (!salt || !expected) return false;
  const actual = scryptSync(String(password), salt, 64);
  const expectedBuffer = Buffer.from(expected, 'hex');
  return actual.length === expectedBuffer.length && timingSafeEqual(actual, expectedBuffer);
}
function publicProfile(profile) {
  if (!profile) return null;
  const { password, passwordHash, ...safe } = profile;
  return safe;
}
function writeJsonAtomic(file, value) {
  const temp = file + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(temp, file);
}


// ================= DEFAULT SEED DATA =================
const DEFAULT_WORLDS = {
  HILL01: {
    code: 'HILL01',
    name: 'Hillside Anime Town',
    seed: 1001,
    theme: 'day',
    mapId: 'hillside',
    density: 1.0,
    grav: 22,
    pvp: false,
    cops: true,
    ragdoll: true,
    mode: 'free',
    maxPlayers: 16,
    creator: 'System',
    createdAt: Date.now(),
    savedAt: Date.now()
  },
  RAIL02: {
    code: 'RAIL02',
    name: 'Railway Suburb',
    seed: 2002,
    theme: 'day',
    mapId: 'railway',
    density: 1.2,
    grav: 22,
    pvp: true,
    cops: true,
    ragdoll: true,
    mode: 'storyline',
    maxPlayers: 16,
    creator: 'System',
    createdAt: Date.now(),
    savedAt: Date.now()
  },
  METRO3: {
    code: 'METRO3',
    name: 'Downtown Metro Sandbox',
    seed: 3003,
    theme: 'night',
    mapId: 'downtown',
    density: 1.4,
    grav: 22,
    pvp: true,
    cops: true,
    ragdoll: true,
    mode: 'sandbox',
    maxPlayers: 24,
    creator: 'System',
    createdAt: Date.now(),
    savedAt: Date.now()
  }
};

// ================= PERSISTENCE =================
let worlds = {};
let profiles = {};

function loadData() {
  try {
    if (fs.existsSync(WORLDS_FILE)) {
      worlds = JSON.parse(fs.readFileSync(WORLDS_FILE, 'utf8')) || {};
    }
  } catch { worlds = {}; }

  if (Object.keys(worlds).length === 0) {
    worlds = { ...DEFAULT_WORLDS };
    saveWorlds();
  }

  try {
    if (fs.existsSync(PROFILES_FILE)) {
      profiles = JSON.parse(fs.readFileSync(PROFILES_FILE, 'utf8')) || {};
    }
  } catch { profiles = {}; }
}

function saveWorlds() {
  try { writeJsonAtomic(WORLDS_FILE, worlds); } catch (e) { console.warn('saveWorlds:', e.message); }
}
function saveProfiles() {
  try { writeJsonAtomic(PROFILES_FILE, profiles); } catch (e) { console.warn('saveProfiles:', e.message); }
}
loadData();

// ================= RUNTIME STATE =================
const players = new Map();      // socket.id -> player
const codeToSocket = new Map(); // AMB-XXXX -> socket.id
const activeRooms = new Map();  // code -> Set(socketId)

function genServerCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c = '';
  for (let i = 0; i < 6; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return c;
}

function sanitizeCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

function getRoomPlayerCount(code) {
  return activeRooms.get(code)?.size || 0;
}

function publicRoomList() {
  return Object.values(worlds).map(w => ({
    code: w.code,
    name: w.name,
    players: getRoomPlayerCount(w.code),
    maxPlayers: w.maxPlayers || 16,
    theme: w.theme || 'sunset',
    mapId: w.mapId || 'hillside',
    mode: w.mode || 'free',
    creator: w.creator || 'Host',
    savedAt: w.savedAt || Date.now()
  }));
}

function broadcastRooms() {
  const list = publicRoomList();
  io.emit('roomsList', list);
  io.emit('worldsList', list);
}

function serializePlayersInRoom(code) {
  const out = [];
  players.forEach((p, id) => {
    if (p.roomCode === code) {
      out.push([id, {
        x: p.x, y: p.y, z: p.z, yaw: p.yaw,
        name: p.name, hp: p.hp,
        character: p.character,
        carModel: p.carModel,
        inVehicle: p.inVehicle
      }]);
    }
  });
  return out;
}

function broadcastPresence() {
  const online = [];
  codeToSocket.forEach((sid, code) => {
    const p = players.get(sid);
    if (p) {
      online.push({
        code,
        name: p.name,
        roomCode: p.roomCode,
        character: p.character
      });
    }
  });
  io.emit('presence', online);
}

function moveSocketToRoom(socket, roomCode) {
  const p = players.get(socket.id);
  if (!p) return;

  const prevCode = p.roomCode;
  if (prevCode && prevCode !== roomCode) {
    activeRooms.get(prevCode)?.delete(socket.id);
    socket.leave(prevCode);
    socket.to(prevCode).emit('playerLeave', socket.id);
    if (getRoomPlayerCount(prevCode) === 0 && !DEFAULT_WORLDS[prevCode]) {
      // keep saved worlds persistent; just clear active room set
      activeRooms.delete(prevCode);
    }
  }

  if (!activeRooms.has(roomCode)) activeRooms.set(roomCode, new Set());
  activeRooms.get(roomCode).add(socket.id);
  p.roomCode = roomCode;
  p.x = 0; p.y = 0; p.z = 0; p.yaw = 0;
  socket.join(roomCode);

  const world = worlds[roomCode];
  socket.emit('roomJoined', world);
  socket.emit('init', {
    id: socket.id,
    players: serializePlayersInRoom(roomCode)
  });

  socket.to(roomCode).emit('playerJoin', [socket.id, {
    x: p.x, y: p.y, z: p.z, yaw: p.yaw,
    name: p.name, hp: p.hp,
    character: p.character,
    carModel: p.carModel,
    inVehicle: p.inVehicle
  }]);

  broadcastRooms();
  broadcastPresence();
}

// ================= SOCKET CONNECTION =================
io.on('connection', (socket) => {
  const qName = String(socket.handshake.query.name || 'Player').slice(0, 16);
  const qChar = String(socket.handshake.query.character || 'ghost');
  const qCar = String(socket.handshake.query.carModel || 'e30');

  players.set(socket.id, {
    id: socket.id,
    name: qName,
    code: null,
    x: 0, y: 0, z: 0, yaw: 0,
    hp: 100,
    inVehicle: false,
    character: qChar,
    carModel: qCar,
    roomCode: null,
    accountKey: null,
    lastMoveAt: 0,
    lastShootAt: 0,
    lastAbilityAt: 0,
    lastMissionAt: 0,
    lastHitAt: 0
  });

  // Friend codes are registered only after account authentication.

  // Kirim daftar dunia/server langsung saat connect biar tidak pernah kosong
  socket.emit('roomsList', publicRoomList());
  socket.emit('worldsList', publicRoomList());
  socket.emit('presence', []);

  // ================= PROFIL AKUN =================
  function attachProfile(key, profile) {
    const p = players.get(socket.id);
    if (p) { p.name = profile.username; p.code = profile.code || null; p.accountKey = key; }
    if (profile.code) codeToSocket.set(profile.code, socket.id);
  }
  function emitProfile(key, eventName) { socket.emit(eventName || 'profileLoaded', publicProfile(profiles[key])); broadcastPresence(); }
  socket.on('authenticateProfile', ({ username, password, code } = {}) => {
    const uname = String(username || '').trim().slice(0, 14);
    const pass = String(password || '');
    if (!/^[a-zA-Z0-9_]{3,14}$/.test(uname)) return socket.emit('profileError', 'Username harus 3–14 karakter (huruf, angka, _)');
    if (pass.length < 3 || pass.length > 128) return socket.emit('profileError', 'Password tidak valid');
    const key = uname.toLowerCase();
    let profile = profiles[key];
    if (profile) {
      if (!verifyPassword(pass, profile.password || profile.passwordHash || '')) return socket.emit('profileError', 'Password salah');
      if (!String(profile.password || '').startsWith('scrypt:')) profile.password = hashPassword(pass);
      delete profile.passwordHash;
    } else {
      const ucode = String(code || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12);
      profile = profiles[key] = { username: uname, password: hashPassword(pass), code: ucode || ('AMB-' + genServerCode().slice(0, 4)), money: 500, kills: 0, level: 1, unlockedWeapons: ['pistol'], unlockedCars: ['e30', 'supra', 'hellcat'], character: qChar, carModel: qCar, speedMultiplier: 1, maxHp: 100, updatedAt: Date.now() };
    }
    attachProfile(key, profile); saveProfiles(); emitProfile(key, 'profileLoaded');
  });
  socket.on('registerProfile', ({ username, password, code } = {}) => {
    const uname = String(username || '').trim().slice(0, 14); const pass = String(password || '');
    if (!/^[a-zA-Z0-9_]{3,14}$/.test(uname)) return socket.emit('profileError', 'Username harus 3–14 karakter (huruf, angka, _)');
    if (pass.length < 3 || pass.length > 128) return socket.emit('profileError', 'Password tidak valid');
    const key = uname.toLowerCase(); if (profiles[key]) return socket.emit('profileError', 'Username sudah dipakai');
    const ucode = String(code || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12);
    profiles[key] = { username: uname, password: hashPassword(pass), code: ucode || ('AMB-' + genServerCode().slice(0, 4)), money: 500, kills: 0, level: 1, unlockedWeapons: ['pistol'], unlockedCars: ['e30', 'supra', 'hellcat'], character: qChar, carModel: qCar, speedMultiplier: 1, maxHp: 100, updatedAt: Date.now() };
    attachProfile(key, profiles[key]); saveProfiles(); emitProfile(key, 'profileSaved');
  });
  socket.on('loginProfile', ({ username, password } = {}) => {
    const key = String(username || '').trim().toLowerCase(); const profile = profiles[key];
    if (!profile || !verifyPassword(password, profile.password || profile.passwordHash || '')) return socket.emit('profileError', 'Akun atau password salah');
    if (!String(profile.password || '').startsWith('scrypt:')) profile.password = hashPassword(password);
    delete profile.passwordHash; attachProfile(key, profile); saveProfiles(); emitProfile(key, 'profileLoaded');
  });
  socket.on('fetchProfile', ({ username } = {}) => {
    const key = String(username || '').trim().toLowerCase();
    if (players.get(socket.id)?.accountKey !== key || !profiles[key]) return socket.emit('profileError', 'Silakan login untuk memuat profil');
    emitProfile(key, 'profileLoaded');
  });
  socket.on('saveProfile', (data = {}) => {
    const key = String(data.username || '').trim().toLowerCase();
    if (!key || players.get(socket.id)?.accountKey !== key || !profiles[key]) return socket.emit('profileError', 'Sesi akun tidak valid');
    const p = profiles[key];
    p.money = Math.max(0, Math.min(999999999, Number(data.money) || 0)); p.kills = Math.max(0, Math.min(999999999, Number(data.kills) || 0)); p.level = Math.max(1, Math.min(9999, Number(data.level) || 1));
    p.unlockedWeapons = Array.isArray(data.unlockedWeapons) ? data.unlockedWeapons.slice(0, 12).map(String) : (p.unlockedWeapons || ['pistol']);
    p.unlockedCars = Array.isArray(data.unlockedCars) ? data.unlockedCars.slice(0, 12).map(String) : (p.unlockedCars || ['e30', 'supra', 'hellcat']);
    p.character = String(data.character || p.character || 'ghost').slice(0, 24); p.carModel = String(data.carModel || p.carModel || 'e30').slice(0, 24);
    p.speedMultiplier = Math.max(0.5, Math.min(3, Number(data.speedMultiplier) || 1)); p.maxHp = Math.max(1, Math.min(500, Number(data.maxHp) || 100)); p.updatedAt = Date.now();
    saveProfiles(); socket.emit('profileSaved', publicProfile(p));
  });
  // ================= TEMAN =================
  socket.on('lookupFriend', ({ code }) => {
    const c = String(code || '').toUpperCase();
    const sid = codeToSocket.get(c);
    const online = !!sid;
    let name = '';
    let roomCode = null;
    if (online) {
      const p = players.get(sid);
      name = p?.name || '';
      roomCode = p?.roomCode || null;
    } else {
      for (const k in profiles) {
        if ((profiles[k].code || '').toUpperCase() === c) {
          name = profiles[k].username;
          break;
        }
      }
    }
    socket.emit('friendLookupResult', {
      code: c,
      username: name || 'Tidak ditemukan',
      online,
      roomCode
    });
  });

  socket.on('watchFriend', ({ code }) => {
    const c = String(code || '').toUpperCase();
    const sid = codeToSocket.get(c);
    const online = !!sid;
    let name = '';
    let roomCode = null;
    if (online) {
      const p = players.get(sid);
      name = p?.name || '';
      roomCode = p?.roomCode || null;
    }
    socket.emit('friendStatus', { code: c, username: name, online, roomCode });
  });

  socket.on('inviteFriend', ({ code, roomCode }) => {
    const c = String(code || '').toUpperCase();
    const targetSid = codeToSocket.get(c);
    if (!targetSid) return;
    const room = worlds[roomCode];
    if (!room) return;
    const sender = players.get(socket.id);
    io.to(targetSid).emit('friendInvite', {
      fromName: sender?.name || 'Player',
      fromCode: sender?.code || '',
      roomCode: room.code
    });
  });

  // ================= DUNIA / SERVER =================
  socket.on('createWorld', (cfg = {}) => {
    let code = sanitizeCode(cfg.code);
    if (code.length !== 6 || worlds[code]) {
      do { code = genServerCode(); } while (worlds[code]);
    }

    const me = players.get(socket.id);
    const world = {
      code,
      name: String(cfg.name || 'Ambox World').slice(0, 24),
      seed: Number.isFinite(Number(cfg.seed)) ? Number(cfg.seed) : Math.floor(Math.random() * 99999),
      theme: ['sunset', 'day', 'night', 'storm'].includes(cfg.theme) ? cfg.theme : 'sunset',
      mapId: ['hillside', 'railway', 'downtown', 'logo'].includes(cfg.mapId) ? cfg.mapId : 'hillside',
      density: Math.max(0.4, Math.min(2, Number(cfg.density) || 1)),
      grav: Math.max(5, Math.min(25, Number(cfg.grav) || 22)),
      pvp: cfg.pvp !== false,
      cops: cfg.cops !== false,
      ragdoll: cfg.ragdoll !== false,
      mode: ['free', 'storyline', 'sandbox'].includes(cfg.mode) ? cfg.mode : 'free',
      maxPlayers: Math.min(32, Math.max(2, Number(cfg.maxPlayers) || 16)),
      creator: me?.name || 'Host',
      creatorAccountKey: me?.accountKey || null,
      createdAt: Date.now(),
      savedAt: Date.now()
    };

    worlds[code] = world;
    saveWorlds();

    socket.emit('worldCreated', world);
    broadcastRooms();
    moveSocketToRoom(socket, code);
  });

  socket.on('updateWorld', (cfg = {}) => {
    const c = sanitizeCode(cfg.code);
    if (!worlds[c]) return;
    const me = players.get(socket.id);
    const world = worlds[c];
    const isSystemWorld = world.creator === 'System';
    const ownsWorld = !!me?.accountKey && world.creatorAccountKey === me.accountKey;
    if (!isSystemWorld && !ownsWorld) {
      return socket.emit('worldError', 'Hanya pemilik akun pembuat dunia yang dapat mengubah dunia ini');
    }

    worlds[c] = {
      ...worlds[c],
      name: String(cfg.name || worlds[c].name).slice(0, 24),
      seed: Number.isFinite(Number(cfg.seed)) ? Number(cfg.seed) : worlds[c].seed,
      theme: ['sunset', 'day', 'night', 'storm'].includes(cfg.theme) ? cfg.theme : worlds[c].theme,
      mapId: ['hillside', 'railway', 'downtown', 'logo'].includes(cfg.mapId) ? cfg.mapId : worlds[c].mapId,
      density: Math.max(0.4, Math.min(2, Number(cfg.density) || worlds[c].density)),
      grav: Math.max(5, Math.min(25, Number(cfg.grav) || worlds[c].grav)),
      pvp: cfg.pvp !== false,
      cops: cfg.cops !== false,
      ragdoll: cfg.ragdoll !== false,
      mode: ['free', 'storyline', 'sandbox'].includes(cfg.mode) ? cfg.mode : worlds[c].mode,
      maxPlayers: Math.min(32, Math.max(2, Number(cfg.maxPlayers) || worlds[c].maxPlayers)),
      savedAt: Date.now()
    };
    saveWorlds();
    socket.emit('worldUpdated', worlds[c]);
    broadcastRooms();
  });

  socket.on('deleteWorld', ({ code }) => {
    const c = sanitizeCode(code);
    if (!worlds[c]) return;
    const me = players.get(socket.id);
    const world = worlds[c];
    const ownsWorld = !!me?.accountKey && world.creatorAccountKey === me.accountKey;
    if (!ownsWorld) {
      return socket.emit('worldError', 'Hanya pemilik akun pembuat dunia yang dapat menghapus dunia ini');
    }
    delete worlds[c];
    saveWorlds();
    broadcastRooms();
  });

  socket.on('joinWorld', ({ code }) => {
    const c = sanitizeCode(code);
    if (c.length !== 6) {
      return socket.emit('joinError', 'Kode server harus 6 karakter (contoh: A7K2M9)');
    }
    if (!worlds[c]) {
      return socket.emit('joinError', 'Server dengan kode ' + c + ' tidak ditemukan');
    }
    const player = players.get(socket.id);
    const room = worlds[c];
    const alreadyInRoom = player?.roomCode === c;
    const capacity = Math.min(32, Math.max(2, Number(room.maxPlayers) || 16));
    if (!alreadyInRoom && getRoomPlayerCount(c) >= capacity) {
      return socket.emit('joinError', 'Server penuh');
    }
    moveSocketToRoom(socket, c);
  });

  socket.on('leaveWorld', () => {
    const p = players.get(socket.id);
    if (!p || !p.roomCode) return;
    const prev = p.roomCode;
    activeRooms.get(prev)?.delete(socket.id);
    socket.leave(prev);
    socket.to(prev).emit('playerLeave', socket.id);
    p.roomCode = null;
    broadcastRooms();
  });

  // ================= KARAKTER & MOBIL =================
  socket.on('setCharacter', ({ character } = {}) => {
    const p = players.get(socket.id);
    if (!p) return;
    const allowed = ['jett', 'ghost', 'tank', 'runner', 'medic'];
    if (!allowed.includes(character)) return socket.emit('gameplayError', 'Karakter tidak valid');
    p.character = character;
    socket.emit('characterSet', p.character);
  });

  socket.on('setCarModel', ({ carModel } = {}) => {
    const p = players.get(socket.id);
    if (!p) return;
    const allowed = ['e30', 'supra', 'hellcat'];
    if (!allowed.includes(carModel)) return socket.emit('gameplayError', 'Model mobil tidak valid');
    p.carModel = carModel;
    socket.emit('carModelSet', p.carModel);
  });

  // ================= GAMEPLAY SYNC =================
  socket.on('move', (data = {}) => {
    const p = players.get(socket.id);
    if (!p) return;
    const now = Date.now(); if (now - p.lastMoveAt < 25) return; p.lastMoveAt = now;
    const finite = (v, min, max) => Number.isFinite(Number(v)) ? Math.max(min, Math.min(max, Number(v))) : 0;
    p.x = finite(data.x, -100000, 100000); p.y = finite(data.y, -10000, 10000); p.z = finite(data.z, -100000, 100000); p.yaw = finite(data.yaw, -Math.PI * 100, Math.PI * 100);
    p.inVehicle = !!data.inVehicle;
    if (['e30', 'supra', 'hellcat'].includes(data.carModel)) p.carModel = data.carModel;
    if (p.roomCode) socket.to(p.roomCode).emit('playerMove', [socket.id, { x: p.x, y: p.y, z: p.z, yaw: p.yaw, inVehicle: p.inVehicle, carModel: p.carModel }]);
  });

  socket.on('shoot', (data = {}) => {
    const p = players.get(socket.id);
    if (!p || !p.roomCode || !data || typeof data !== 'object' || Array.isArray(data)) return;
    const now = Date.now();
    if (now - p.lastShootAt < 60) return;
    const values = ['x', 'y', 'z', 'dx', 'dy', 'dz'];
    if (!values.every(key => Number.isFinite(data[key]) && Math.abs(data[key]) <= 100000)) return;
    const directionLength = Math.hypot(data.dx, data.dy, data.dz);
    if (directionLength < 0.5 || directionLength > 1.5) return;
    p.lastShootAt = now;
    const safeShot = { x: data.x, y: data.y, z: data.z, dx: data.dx, dy: data.dy, dz: data.dz };
    socket.to(p.roomCode).emit('playerShoot', [socket.id, safeShot]);
  });

  socket.on('useAbility', (data = {}) => {
    const p = players.get(socket.id);
    if (!p || !p.roomCode || !data || typeof data !== 'object' || Array.isArray(data)) return;
    const now = Date.now();
    if (now - p.lastAbilityAt < 500) return;
    const allowed = ['jett', 'ghost', 'tank', 'runner', 'medic'];
    if (!allowed.includes(data.ability)) return;
    const safeAbility = { ability: data.ability };
    for (const key of ['x', 'y', 'z']) {
      if (data[key] !== undefined) {
        if (!Number.isFinite(data[key]) || Math.abs(data[key]) > 100000) return;
        safeAbility[key] = data[key];
      }
    }
    p.lastAbilityAt = now;
    socket.to(p.roomCode).emit('playerAbility', [socket.id, safeAbility]);
  });

  socket.on('hit', ({ targetId, damage }) => {
    const attacker = players.get(socket.id);
    const target = players.get(targetId);
    if (!attacker || !target) return;
    if (attacker.roomCode !== target.roomCode) return;

    const world = worlds[attacker.roomCode];
    if (world && !world.pvp) return;

    const now = Date.now(); if (now - attacker.lastHitAt < 250) return; attacker.lastHitAt = now;
    const dmg = Math.max(1, Math.min(40, Number.isFinite(Number(damage)) ? Number(damage) : 25));
    target.hp = Math.max(0, target.hp - dmg);
    io.to(targetId).emit('takeDamage', { from: socket.id, damage: dmg, hp: target.hp });

    if (target.hp <= 0) {
      const dir = {
        x: target.x - attacker.x,
        y: 0,
        z: target.z - attacker.z
      };
      io.to(target.roomCode).emit('playerDied', {
        id: targetId,
        killer: socket.id,
        killerName: attacker.name,
        dir
      });
      target.hp = 100;
      target.x = 0; target.y = 0; target.z = 0;
      setTimeout(() => {
        if (players.has(targetId)) {
          const t = players.get(targetId);
          io.to(t.roomCode).emit('playerRespawn', [targetId, {
            x: t.x, y: t.y, z: t.z, yaw: t.yaw,
            name: t.name, hp: t.hp,
            character: t.character,
            carModel: t.carModel,
            inVehicle: false
          }]);
        }
      }, 2000);
    }
  });

  socket.on('missionComplete', (missionId) => {
    const p = players.get(socket.id);
    if (!p || !p.roomCode || typeof missionId !== 'string' || !/^[a-zA-Z0-9_-]{1,40}$/.test(missionId)) return;
    const now = Date.now();
    if (now - p.lastMissionAt < 1000) return;
    p.lastMissionAt = now;
    io.to(p.roomCode).emit('missionDone', { id: socket.id, missionId });
  });

  // ================= DISCONNECT =================
  socket.on('disconnect', () => {
    const p = players.get(socket.id);
    if (p) {
      if (p.code && codeToSocket.get(p.code) === socket.id) {
        codeToSocket.delete(p.code);
      }
      if (p.roomCode) {
        activeRooms.get(p.roomCode)?.delete(socket.id);
        socket.to(p.roomCode).emit('playerLeave', socket.id);
        if (getRoomPlayerCount(p.roomCode) === 0 && !DEFAULT_WORLDS[p.roomCode]) {
          activeRooms.delete(p.roomCode);
        }
      }
    }
    players.delete(socket.id);
    broadcastRooms();
    broadcastPresence();
  });
});

const PORT = Number(process.env.PORT) || 8080;
httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(JSON.stringify({ event: 'server_ready', port: PORT, dataDir: DATA_DIR, environment: process.env.NODE_ENV || 'development' }));
});

function shutdown(signal) {
  console.log(JSON.stringify({ event: 'server_shutdown', signal }));
  io.close(() => httpServer.close(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));