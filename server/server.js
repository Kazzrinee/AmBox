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
  const qCode = String(socket.handshake.query.code || '').toUpperCase();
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
    if (p) {
      p.name = profile.username;
      p.code = profile.code || null;
      p.accountKey = key;
    }
    if (profile.code) codeToSocket.set(profile.code, socket.id);
  }

  function emitProfile(key, eventName = 'profileLoaded') {
    const safe = publicProfile(profiles[key]);
    socket.emit(eventName, safe);
    broadcastPresence();
  }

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
      profile = profiles[key] = {
        username: uname,
        password: hashPassword(pass),
        code: ucode || ('AMB-' + genServerCode().slice(0, 4)),
        money: 500, kills: 0, level: 1,
        unlockedWeapons: ['pistol'],
        unlockedCars: ['e30', 'supra', 'hellcat'],
        character: qChar, carModel: qCar,
        speedMultiplier: 1, maxHp: 100,
        updatedAt: Date.now()
      };
    }
    attachProfile(key, profile);
    saveProfiles();
    emitProfile(key, 'profileLoaded');
  });

  socket.on('registerProfile', ({ username, password, code } = {}) => {
    const uname = String(username || '').trim().slice(0, 14);
    const pass = String(password || '');
    if (!/^[a-zA-Z0-9_]{3,14}$/.test(uname)) return socket.emit('profileError', 'Username harus 3–14 karakter (huruf, angka, _)');
    if (pass.length < 3 || pass.length > 128) return socket.emit('profileError', 'Password tidak valid');
    const key = uname.toLowerCase();
    if (profiles[key]) return socket.emit('profileError', 'Username sudah dipakai');
    const ucode = String(code || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12);
    profiles[key] = {
      username: uname, password: hashPassword(pass),
      code: ucode || ('AMB-' + genServerCode().slice(0, 4)),
      money: 500, kills: 0, level: 1,
      unlockedWeapons: ['pistol'], unlockedCars: ['e30', 'supra', 'hellcat'],
      character: qChar, carModel: qCar, speedMultiplier: 1, maxHp: 100,
      updatedAt: Date.now()
    };
    attachProfile(key, profiles[key]);
    saveProfiles();
    emitProfile(key, 'profileSaved');
  });

  socket.on('loginProfile', ({ username, password } = {}) => {
    const key = String(username || '').trim().toLowerCase();
    const profile = profiles[key];
    if (!profile || !verifyPassword(password, profile.password || profile.passwordHash || '')) return socket.emit('profileError', 'Akun atau password salah');
    if (!String(profile.password || '').startsWith('scrypt:')) profile.password = hashPassword(password);
    delete profile.passwordHash;
    attachProfile(key, profile);
    saveProfiles();
    emitProfile(key, 'profileLoaded');
  });

  socket.on('fetchProfile', ({ username } = {}) => {
    const key = String(username || '').trim().toLowerCase();
    if (players.get(socket.id)?.accountKey !== key || !profiles[key]) return socket.emit('profileError', 'Silakan login untuk memuat profil');
    emitProfile(key, 'profileLoaded');
  });

  socket.on('saveProfile', (data = {}) => {
    const key = String(data.username || '').trim().toLowerCase();
    if (!key || players.get(socket.id)?.accountKey !== key || !profiles[key]) return socket.emit('profileError', 'Sesi akun tidak valid');
    const existing = profiles[key];
    existing.money = Math.max(0, Math.min(999999999, Number(data.money) || 0));
    existing.kills = Math.max(0, Math.min(999999999, Number(data.kills) || 0));
    existing.level = Math.max(1, Math.min(9999, Number(data.level) || 1));
    existing.unlockedWeapons = Array.isArray(data.unlockedWeapons) ? data.unlockedWeapons.slice(0, 12).map(String) : (existing.unlockedWeapons || ['pistol']);
    existing.unlockedCars = Array.isArray(data.unlockedCars) ? data.unlockedCars.slice(0, 12).map(String) : (existing.unlockedCars || ['e30', 'supra', 'hellcat']);
    existing.character = String(data.character || existing.character || 'ghost').slice(0, 24);
    existing.carModel = String(data.carModel || existing.carModel || 'e30').slice(0, 24);
    existing.speedMultiplier = Math.max(0.5, Math.min(3, Number(data.speedMultiplier) || 1));
    existing.maxHp = Math.max(1, Math.min(500, Number(data.maxHp) || 100));
    existing.updatedAt = Date.now();
    saveProfiles();
    socket.emit('profileSaved', publicProfile(existing));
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
    if (worlds[c].creator !== me?.name && worlds[c].creator !== 'System') return;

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
    if (worlds[c].creator !== me?.name) return;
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
  socket.on('setCharacter', ({ character }) => {
    const p = players.get(socket.id);
    if (p) {
      p.character = String(character || 'ghost');
      socket.emit('characterSet', p.character);
    }
  });

  socket.on('setCarModel', ({ carModel }) => {
    const p = players.get(socket.id);
    if (p) {
      p.carModel = String(carModel || 'e30');
      socket.emit('carModelSet', p.carModel);
    }
  });

  // ================= GAMEPLAY SYNC =================
  socket.on('move', (data = {}) => {
    const p = players.get(socket.id);
    if (!p) return;
    const now = Date.now();
    if (now - p.lastMoveAt < 25) return;
    p.lastMoveAt = now;
    const finite = (v, min, max) => Number.isFinite(Number(v)) ? Math.max(min, Math.min(max, Number(v))) : 0;
    p.x = finite(data.x, -100000, 100000);
    p.y = finite(data.y, -10000, 10000);
    p.z = finite(data.z, -100000, 100000);
    p.yaw = finite(data.yaw, -Math.PI * 100, Math.PI * 100);
    p.inVehicle = !!data.inVehicle;
    if (data.carModel) p.carModel = data.carModel;
    if (p.roomCode) socket.to(p.roomCode).emit('playerMove', [socket.id, data]);
  });

  socket.on('shoot', (data = {}) => {
    const p = players.get(socket.id);
    if (!p || !p.roomCode) return;
    socket.to(p.roomCode).emit('playerShoot', [socket.id, data]);
  });

  socket.on('useAbility', (data = {}) => {
    const p = players.get(socket.id);
    if (!p || !p.roomCode) return;
    socket.to(p.roomCode).emit('playerAbility', [socket.id, data]);
  });

  socket.on('hit', ({ targetId, damage }) => {
    const attacker = players.get(socket.id);
    const target = players.get(targetId);
    if (!attacker || !target) return;
    if (attacker.roomCode !== target.roomCode) return;

    const world = worlds[attacker.roomCode];
    if (world && !world.pvp) return;

    const now = Date.now();
    if (now - attacker.lastHitAt < 250) return;
    attacker.lastHitAt = now;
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
    if (!p || !p.roomCode) return;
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

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
  console.log(`Ambox v6 server aktif di http://localhost:${PORT}`);
});)) return stored === String(password); // migrasi akun lama saat login
  const [, salt, expected] = stored.split('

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
  try { fs.writeFileSync(WORLDS_FILE, JSON.stringify(worlds, null, 2)); } catch (e) { console.warn('saveWorlds:', e.message); }
}
function saveProfiles() {
  try { fs.writeFileSync(PROFILES_FILE, JSON.stringify(profiles, null, 2)); } catch (e) { console.warn('saveProfiles:', e.message); }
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
  const qCode = String(socket.handshake.query.code || '').toUpperCase();
  const qChar = String(socket.handshake.query.character || 'ghost');
  const qCar = String(socket.handshake.query.carModel || 'e30');

  players.set(socket.id, {
    id: socket.id,
    name: qName,
    code: qCode || null,
    x: 0, y: 0, z: 0, yaw: 0,
    hp: 100,
    inVehicle: false,
    character: qChar,
    carModel: qCar,
    roomCode: null
  });

  if (qCode) codeToSocket.set(qCode, socket.id);

  // Kirim daftar dunia/server langsung saat connect biar tidak pernah kosong
  socket.emit('roomsList', publicRoomList());
  socket.emit('worldsList', publicRoomList());
  socket.emit('presence', []);

  // ================= PROFIL AKUN =================
  socket.on('registerProfile', ({ username, password, code }) => {
    const uname = String(username || '').trim().slice(0, 14);
    if (uname.length < 3) return socket.emit('profileError', 'Username minimal 3 karakter');
    const pass = String(password || '');
    if (pass.length < 3) return socket.emit('profileError', 'Password minimal 3 karakter');

    const key = uname.toLowerCase();
    const existing = profiles[key];
    if (existing && existing.password && existing.password !== pass) {
      return socket.emit('profileError', 'Username sudah dipakai');
    }

    const ucode = String(code || existing?.code || '').toUpperCase();
    profiles[key] = {
      username: uname,
      password: pass,
      code: ucode || ('AMB-' + genServerCode().slice(0, 4)),
      money: existing?.money ?? 500,
      kills: existing?.kills ?? 0,
      level: existing?.level ?? 1,
      unlockedWeapons: existing?.unlockedWeapons ?? ['pistol'],
      unlockedCars: existing?.unlockedCars ?? ['e30', 'supra', 'hellcat'],
      character: existing?.character || qChar,
      carModel: existing?.carModel || qCar,
      speedMultiplier: existing?.speedMultiplier ?? 1,
      maxHp: existing?.maxHp ?? 100,
      updatedAt: Date.now()
    };
    saveProfiles();

    const p = players.get(socket.id);
    if (p) {
      p.name = uname;
      if (ucode) p.code = ucode;
    }
    if (ucode) codeToSocket.set(ucode, socket.id);
    socket.emit('profileSaved', profiles[key]);
    broadcastPresence();
  });

  socket.on('loginProfile', ({ username, password, code }) => {
    const key = String(username || '').trim().toLowerCase();
    const existing = profiles[key];
    if (!existing) return socket.emit('profileError', 'Akun tidak ditemukan');
    if (existing.password && existing.password !== String(password || '')) {
      return socket.emit('profileError', 'Password salah');
    }
    const ucode = String(code || existing.code || '').toUpperCase();
    existing.code = ucode || existing.code;
    saveProfiles();

    const p = players.get(socket.id);
    if (p) {
      p.name = existing.username;
      if (existing.code) p.code = existing.code;
    }
    if (existing.code) codeToSocket.set(existing.code, socket.id);
    socket.emit('profileLoaded', existing);
    broadcastPresence();
  });

  socket.on('fetchProfile', ({ username }) => {
    const key = String(username || '').trim().toLowerCase();
    const existing = profiles[key];
    if (!existing) return socket.emit('profileError', 'Profil tidak ditemukan');
    socket.emit('profileLoaded', existing);
  });

  socket.on('saveProfile', (data) => {
    const key = String(data.username || '').trim().toLowerCase();
    if (!key) return;
    const existing = profiles[key] || {};
    profiles[key] = {
      ...existing,
      username: data.username,
      code: data.code || existing.code || '',
      money: Number(data.money) || 0,
      kills: Number(data.kills) || 0,
      level: Number(data.level) || 1,
      unlockedWeapons: Array.isArray(data.unlockedWeapons)
        ? data.unlockedWeapons.slice(0, 12)
        : (existing.unlockedWeapons || ['pistol']),
      unlockedCars: Array.isArray(data.unlockedCars)
        ? data.unlockedCars.slice(0, 12)
        : (existing.unlockedCars || ['e30', 'supra', 'hellcat']),
      character: data.character || existing.character || 'ghost',
      carModel: data.carModel || existing.carModel || 'e30',
      speedMultiplier: Number(data.speedMultiplier) || existing.speedMultiplier || 1,
      maxHp: Number(data.maxHp) || existing.maxHp || 100,
      updatedAt: Date.now()
    };
    saveProfiles();
    if (data.code) codeToSocket.set(data.code, socket.id);
    socket.emit('profileSaved', profiles[key]);
    broadcastPresence();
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
    if (worlds[c].creator !== me?.name && worlds[c].creator !== 'System') return;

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
    if (worlds[c].creator !== me?.name) return;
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
  socket.on('setCharacter', ({ character }) => {
    const p = players.get(socket.id);
    if (p) {
      p.character = String(character || 'ghost');
      socket.emit('characterSet', p.character);
    }
  });

  socket.on('setCarModel', ({ carModel }) => {
    const p = players.get(socket.id);
    if (p) {
      p.carModel = String(carModel || 'e30');
      socket.emit('carModelSet', p.carModel);
    }
  });

  // ================= GAMEPLAY SYNC =================
  socket.on('move', (data = {}) => {
    const p = players.get(socket.id);
    if (!p) return;
    p.x = Number(data.x) || 0;
    p.y = Number(data.y) || 0;
    p.z = Number(data.z) || 0;
    p.yaw = Number(data.yaw) || 0;
    p.inVehicle = !!data.inVehicle;
    if (data.carModel) p.carModel = data.carModel;
    if (p.roomCode) socket.to(p.roomCode).emit('playerMove', [socket.id, data]);
  });

  socket.on('shoot', (data = {}) => {
    const p = players.get(socket.id);
    if (!p || !p.roomCode) return;
    socket.to(p.roomCode).emit('playerShoot', [socket.id, data]);
  });

  socket.on('useAbility', (data = {}) => {
    const p = players.get(socket.id);
    if (!p || !p.roomCode) return;
    socket.to(p.roomCode).emit('playerAbility', [socket.id, data]);
  });

  socket.on('hit', ({ targetId, damage }) => {
    const attacker = players.get(socket.id);
    const target = players.get(targetId);
    if (!attacker || !target) return;
    if (attacker.roomCode !== target.roomCode) return;

    const world = worlds[attacker.roomCode];
    if (world && !world.pvp) return;

    const dmg = Number(damage) || 25;
    target.hp -= dmg;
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
    if (!p || !p.roomCode) return;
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

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
  console.log(`Ambox v6 server aktif di http://localhost:${PORT}`);
}););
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
  try { fs.writeFileSync(WORLDS_FILE, JSON.stringify(worlds, null, 2)); } catch (e) { console.warn('saveWorlds:', e.message); }
}
function saveProfiles() {
  try { fs.writeFileSync(PROFILES_FILE, JSON.stringify(profiles, null, 2)); } catch (e) { console.warn('saveProfiles:', e.message); }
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
  const qCode = String(socket.handshake.query.code || '').toUpperCase();
  const qChar = String(socket.handshake.query.character || 'ghost');
  const qCar = String(socket.handshake.query.carModel || 'e30');

  players.set(socket.id, {
    id: socket.id,
    name: qName,
    code: qCode || null,
    x: 0, y: 0, z: 0, yaw: 0,
    hp: 100,
    inVehicle: false,
    character: qChar,
    carModel: qCar,
    roomCode: null
  });

  if (qCode) codeToSocket.set(qCode, socket.id);

  // Kirim daftar dunia/server langsung saat connect biar tidak pernah kosong
  socket.emit('roomsList', publicRoomList());
  socket.emit('worldsList', publicRoomList());
  socket.emit('presence', []);

  // ================= PROFIL AKUN =================
  socket.on('registerProfile', ({ username, password, code }) => {
    const uname = String(username || '').trim().slice(0, 14);
    if (uname.length < 3) return socket.emit('profileError', 'Username minimal 3 karakter');
    const pass = String(password || '');
    if (pass.length < 3) return socket.emit('profileError', 'Password minimal 3 karakter');

    const key = uname.toLowerCase();
    const existing = profiles[key];
    if (existing && existing.password && existing.password !== pass) {
      return socket.emit('profileError', 'Username sudah dipakai');
    }

    const ucode = String(code || existing?.code || '').toUpperCase();
    profiles[key] = {
      username: uname,
      password: pass,
      code: ucode || ('AMB-' + genServerCode().slice(0, 4)),
      money: existing?.money ?? 500,
      kills: existing?.kills ?? 0,
      level: existing?.level ?? 1,
      unlockedWeapons: existing?.unlockedWeapons ?? ['pistol'],
      unlockedCars: existing?.unlockedCars ?? ['e30', 'supra', 'hellcat'],
      character: existing?.character || qChar,
      carModel: existing?.carModel || qCar,
      speedMultiplier: existing?.speedMultiplier ?? 1,
      maxHp: existing?.maxHp ?? 100,
      updatedAt: Date.now()
    };
    saveProfiles();

    const p = players.get(socket.id);
    if (p) {
      p.name = uname;
      if (ucode) p.code = ucode;
    }
    if (ucode) codeToSocket.set(ucode, socket.id);
    socket.emit('profileSaved', profiles[key]);
    broadcastPresence();
  });

  socket.on('loginProfile', ({ username, password, code }) => {
    const key = String(username || '').trim().toLowerCase();
    const existing = profiles[key];
    if (!existing) return socket.emit('profileError', 'Akun tidak ditemukan');
    if (existing.password && existing.password !== String(password || '')) {
      return socket.emit('profileError', 'Password salah');
    }
    const ucode = String(code || existing.code || '').toUpperCase();
    existing.code = ucode || existing.code;
    saveProfiles();

    const p = players.get(socket.id);
    if (p) {
      p.name = existing.username;
      if (existing.code) p.code = existing.code;
    }
    if (existing.code) codeToSocket.set(existing.code, socket.id);
    socket.emit('profileLoaded', existing);
    broadcastPresence();
  });

  socket.on('fetchProfile', ({ username }) => {
    const key = String(username || '').trim().toLowerCase();
    const existing = profiles[key];
    if (!existing) return socket.emit('profileError', 'Profil tidak ditemukan');
    socket.emit('profileLoaded', existing);
  });

  socket.on('saveProfile', (data) => {
    const key = String(data.username || '').trim().toLowerCase();
    if (!key) return;
    const existing = profiles[key] || {};
    profiles[key] = {
      ...existing,
      username: data.username,
      code: data.code || existing.code || '',
      money: Number(data.money) || 0,
      kills: Number(data.kills) || 0,
      level: Number(data.level) || 1,
      unlockedWeapons: Array.isArray(data.unlockedWeapons)
        ? data.unlockedWeapons.slice(0, 12)
        : (existing.unlockedWeapons || ['pistol']),
      unlockedCars: Array.isArray(data.unlockedCars)
        ? data.unlockedCars.slice(0, 12)
        : (existing.unlockedCars || ['e30', 'supra', 'hellcat']),
      character: data.character || existing.character || 'ghost',
      carModel: data.carModel || existing.carModel || 'e30',
      speedMultiplier: Number(data.speedMultiplier) || existing.speedMultiplier || 1,
      maxHp: Number(data.maxHp) || existing.maxHp || 100,
      updatedAt: Date.now()
    };
    saveProfiles();
    if (data.code) codeToSocket.set(data.code, socket.id);
    socket.emit('profileSaved', profiles[key]);
    broadcastPresence();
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
    if (worlds[c].creator !== me?.name && worlds[c].creator !== 'System') return;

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
    if (worlds[c].creator !== me?.name) return;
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
  socket.on('setCharacter', ({ character }) => {
    const p = players.get(socket.id);
    if (p) {
      p.character = String(character || 'ghost');
      socket.emit('characterSet', p.character);
    }
  });

  socket.on('setCarModel', ({ carModel }) => {
    const p = players.get(socket.id);
    if (p) {
      p.carModel = String(carModel || 'e30');
      socket.emit('carModelSet', p.carModel);
    }
  });

  // ================= GAMEPLAY SYNC =================
  socket.on('move', (data = {}) => {
    const p = players.get(socket.id);
    if (!p) return;
    p.x = Number(data.x) || 0;
    p.y = Number(data.y) || 0;
    p.z = Number(data.z) || 0;
    p.yaw = Number(data.yaw) || 0;
    p.inVehicle = !!data.inVehicle;
    if (data.carModel) p.carModel = data.carModel;
    if (p.roomCode) socket.to(p.roomCode).emit('playerMove', [socket.id, data]);
  });

  socket.on('shoot', (data = {}) => {
    const p = players.get(socket.id);
    if (!p || !p.roomCode) return;
    socket.to(p.roomCode).emit('playerShoot', [socket.id, data]);
  });

  socket.on('useAbility', (data = {}) => {
    const p = players.get(socket.id);
    if (!p || !p.roomCode) return;
    socket.to(p.roomCode).emit('playerAbility', [socket.id, data]);
  });

  socket.on('hit', ({ targetId, damage }) => {
    const attacker = players.get(socket.id);
    const target = players.get(targetId);
    if (!attacker || !target) return;
    if (attacker.roomCode !== target.roomCode) return;

    const world = worlds[attacker.roomCode];
    if (world && !world.pvp) return;

    const dmg = Number(damage) || 25;
    target.hp -= dmg;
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
    if (!p || !p.roomCode) return;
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

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
  console.log(`Ambox v6 server aktif di http://localhost:${PORT}`);
});