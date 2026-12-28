import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'crypto';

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
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_PROFILE_SESSIONS = 5;

function hashSessionToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}
function issueSession(profile, now = Date.now()) {
  const token = randomBytes(32).toString('base64url');
  const existing = Array.isArray(profile.sessions)
    ? profile.sessions.filter(session =>
      session && typeof session.tokenHash === 'string'
      && /^[a-f0-9]{64}$/.test(session.tokenHash)
      && Number.isFinite(session.expiresAt) && session.expiresAt > now
    ).slice(-(MAX_PROFILE_SESSIONS - 1))
    : [];
  profile.sessions = [...existing, {
    tokenHash: hashSessionToken(token),
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS
  }];
  return token;
}
function findValidSession(profile, token, now = Date.now()) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const expected = Buffer.from(hashSessionToken(token), 'hex');
  if (!Array.isArray(profile?.sessions)) return null;
  return profile.sessions.find(session => {
    if (!session || !Number.isFinite(session.expiresAt) || session.expiresAt <= now) return false;
    const stored = Buffer.from(String(session.tokenHash || ''), 'hex');
    return stored.length === expected.length && timingSafeEqual(stored, expected);
  }) || null;
}
function hasActiveProfileSession(profile, tokenHash, now = Date.now()) {
  return typeof tokenHash === 'string'
    && /^[a-f0-9]{64}$/.test(tokenHash)
    && Array.isArray(profile?.sessions)
    && profile.sessions.some(session =>
      session && session.tokenHash === tokenHash
      && Number.isFinite(session.expiresAt) && session.expiresAt > now
    );
}
function publicProfile(profile) {
  if (!profile) return null;
  const { password, passwordHash, sessions, ...safe } = profile;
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
let profiles = Object.create(null);
let profilesLoadError = false;
const hasProfile = key => Object.hasOwn(profiles, key);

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

  profiles = Object.create(null);
  profilesLoadError = false;
  if (fs.existsSync(PROFILES_FILE)) {
    try {
      const loadedProfiles = JSON.parse(fs.readFileSync(PROFILES_FILE, 'utf8'));
      if (!loadedProfiles || typeof loadedProfiles !== 'object' || Array.isArray(loadedProfiles)) {
        throw new TypeError('Profile data must be a JSON object');
      }
      profiles = Object.assign(Object.create(null), loadedProfiles);
    } catch (error) {
      // Preserve the source file and block profile writes until manual recovery.
      profiles = Object.create(null);
      profilesLoadError = true;
      console.error(JSON.stringify({
        event: 'profile_store_load_failed',
        message: error instanceof Error ? error.message : 'Invalid profile data'
      }));
    }
  }
}

function saveWorlds() {
  try { writeJsonAtomic(WORLDS_FILE, worlds); } catch (e) { console.warn('saveWorlds:', e.message); }
}
function saveProfiles() {
  if (profilesLoadError) return false;
  try {
    writeJsonAtomic(PROFILES_FILE, profiles);
    return true;
  } catch {
    console.warn(JSON.stringify({ event: 'profile_store_save_failed' }));
    return false;
  }
}
loadData();

// ================= RUNTIME STATE =================
const players = new Map();      // socket.id -> player
const codeToSocket = new Map(); // AMB-XXXX -> Set(socket.id)
const activeRooms = new Map();  // code -> Set(socketId)
const friendWatchers = new Map(); // friend code -> Set(socketId)

function isAuthenticatedPlayer(player) {
  return !!player?.accountKey
    && hasActiveProfileSession(profiles[player.accountKey], player.sessionTokenHash);
}
function addAccountSocket(code, socketId) {
  if (!code || !socketId) return;
  if (!codeToSocket.has(code)) codeToSocket.set(code, new Set());
  codeToSocket.get(code).add(socketId);
}
function removeAccountSocket(code, socketId) {
  const sockets = codeToSocket.get(code);
  if (!sockets) return;
  if (sockets instanceof Set) {
    sockets.delete(socketId);
    if (!sockets.size) codeToSocket.delete(code);
  } else if (sockets === socketId) {
    codeToSocket.delete(code);
  }
}
function findOnlinePlayerForCode(code) {
  const sockets = codeToSocket.get(code);
  if (!sockets) return null;
  const ids = sockets instanceof Set ? sockets : [sockets];
  for (const socketId of ids) {
    const player = players.get(socketId);
    if (isAuthenticatedPlayer(player)) return player;
  }
  return null;
}
const roomChatHistory = new Map(); // room code -> bounded in-memory message history
const CHAT_MESSAGE_LIMIT = 180;
const CHAT_HISTORY_LIMIT = 30;
const CHAT_HISTORY_ROOM_LIMIT = 100;

function sanitizeRoomChatText(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.normalize('NFKC').replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim();
  const chars = Array.from(normalized);
  if (!chars.length || chars.length > CHAT_MESSAGE_LIMIT) return null;
  return chars.join('');
}

function sendFriendStatus(code, status) {
  const watchers = friendWatchers.get(code);
  if (!watchers) return;
  const payload = { code, username: status.username || '', online: !!status.online, roomCode: status.roomCode || null };
  for (const watcherId of watchers) io.sockets.sockets.get(watcherId)?.emit('friendStatus', payload);
}

function removeFriendWatchers(socketId) {
  for (const [code, watchers] of friendWatchers) {
    watchers.delete(socketId);
    if (!watchers.size) friendWatchers.delete(code);
  }
}

function getRoomChatMessages(roomCode) {
  return roomChatHistory.get(roomCode) || [];
}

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
  // Friend presence is private and reflects at least one unexpired authenticated session.
  for (const code of codeToSocket.keys()) {
    const player = findOnlinePlayerForCode(code);
    const profile = Object.values(profiles).find(item => item.code === code);
    sendFriendStatus(code, player
      ? { username: player.name, online: true, roomCode: player.roomCode }
      : { username: profile?.username || '', online: false, roomCode: null });
  }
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
  p.x = 0; p.y = 0; p.z = 0; p.yaw = 0; p.lastMoveAt = 0;
  socket.join(roomCode);

  const world = worlds[roomCode];
  socket.emit('roomJoined', world);
  socket.emit('roomChatHistory', getRoomChatMessages(roomCode));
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
const VALID_CHARACTER_IDS = new Set(['jett', 'ghost', 'tank', 'runner', 'medic']);
const VALID_CAR_MODEL_IDS = new Set(['e30', 'supra', 'hellcat']);

const isPlainObject = value => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

function validatePlayerMove(player, data, now = Date.now()) {
  if (!player || !isPlainObject(data)) return null;
  if (!['x', 'y', 'z', 'yaw'].every(key => typeof data[key] === 'number' && Number.isFinite(data[key]))) return null;
  if (typeof data.inVehicle !== 'boolean') return null;
  if (data.carModel !== undefined && (typeof data.carModel !== 'string' || !VALID_CAR_MODEL_IDS.has(data.carModel))) return null;
  if (Math.abs(data.x) > 500 || Math.abs(data.z) > 500 || data.y < -5 || data.y > 100) return null;

  const hasPreviousMove = player.lastMoveAt > 0;
  const elapsed = hasPreviousMove
    ? Math.min(0.5, Math.max(0, (now - player.lastMoveAt) / 1000))
    : 0;
  const maxPlanarStep = hasPreviousMove ? Math.min(60, 8 + elapsed * 110) : 20;
  const maxVerticalStep = hasPreviousMove ? Math.min(15, 3 + elapsed * 30) : 5;
  if (Math.hypot(data.x - player.x, data.z - player.z) > maxPlanarStep
    || Math.abs(data.y - player.y) > maxVerticalStep) return null;

  return {
    x: data.x, y: data.y, z: data.z,
    yaw: Math.atan2(Math.sin(data.yaw), Math.cos(data.yaw)),
    inVehicle: data.inVehicle,
    carModel: data.carModel || player.carModel
  };
}
io.on('connection', (socket) => {
  const qName = String(socket.handshake.query.name || 'Player').slice(0, 16);
  const requestedCharacter = String(socket.handshake.query.character || 'ghost');
  const requestedCar = String(socket.handshake.query.carModel || 'e30');
  const qChar = VALID_CHARACTER_IDS.has(requestedCharacter) ? requestedCharacter : 'ghost';
  const qCar = VALID_CAR_MODEL_IDS.has(requestedCar) ? requestedCar : 'e30';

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
    sessionTokenHash: null,
    lastMoveAt: 0,
    lastWorldCreateAt: 0,
    lastJoinAt: 0,
    lastShootAt: 0,
    lastAbilityAt: 0,
    lastMissionAt: 0,
    lastInviteAt: 0,
    lastHitAt: 0,
    lastChatAt: 0,
    chatWindowStartedAt: 0,
    chatWindowCount: 0
  });

  // Drop malformed payloads and contain synchronous handler failures per socket event.
  const on = (event, handler, isValid = isPlainObject) => socket.on(event, payload => {
    if (!isValid(payload)) return;
    try {
      handler(payload);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(JSON.stringify({ event: 'socket_handler_error', name: event, message }));
    }
  });

  // Opt-in diagnostics use Socket.IO acknowledgements; no broadcast or stored state.
  socket.on('perfPing', (payload, acknowledge) => {
    if (!isPlainObject(payload) || typeof acknowledge !== 'function') return;
    acknowledge({ ok: true, serverTime: Date.now() });
  });

  // Friend codes are registered only after account authentication.

  // Kirim daftar dunia/server langsung saat connect biar tidak pernah kosong
  socket.emit('roomsList', publicRoomList());
  socket.emit('worldsList', publicRoomList());
  // ================= PROFIL AKUN =================
  function attachProfile(key, profile, sessionToken) {
    const p = players.get(socket.id);
    if (p) {
      if (p.code && p.code !== profile.code) {
        removeAccountSocket(p.code, socket.id);
        const otherSession = findOnlinePlayerForCode(p.code);
        sendFriendStatus(p.code, otherSession
          ? { username: otherSession.name, online: true, roomCode: otherSession.roomCode }
          : { username: p.name, online: false, roomCode: null });
      }
      p.name = profile.username;
      p.code = profile.code || null;
      p.accountKey = key;
      p.sessionTokenHash = hashSessionToken(sessionToken);
    }
    if (profile.code) addAccountSocket(profile.code, socket.id);
  }
  function emitProfile(key, eventName, sessionToken = null) {
    const payload = publicProfile(profiles[key]);
    if (sessionToken) payload.sessionToken = sessionToken;
    socket.emit(eventName || 'profileLoaded', payload);
    broadcastPresence();
  }
  function completeProfileAuthentication(key, profile, eventName) {
    const previousSessions = Array.isArray(profile.sessions)
      ? profile.sessions.map(session => ({ ...session }))
      : null;
    const sessionToken = issueSession(profile);
    if (!saveProfiles()) {
      if (previousSessions) profile.sessions = previousSessions;
      else delete profile.sessions;
      socket.emit('profileError', 'Profil gagal disimpan. Periksa penyimpanan server lalu coba lagi.');
      return false;
    }
    attachProfile(key, profile, sessionToken);
    emitProfile(key, eventName, sessionToken);
    return true;
  }

  // Backward-compatible migration endpoint for accounts created by older local-only builds.
  on('authenticateProfile', ({ username, password, code } = {}) => {
    if (profilesLoadError) return socket.emit('profileError', 'Penyimpanan profil bermasalah; data tidak diubah.');
    const uname = String(username || '').trim();
    const pass = String(password || '');
    if (!/^[a-zA-Z0-9_]{3,14}$/.test(uname)) return socket.emit('profileError', 'Username harus 3–14 karakter (huruf, angka, _)');
    if (pass.length < 3 || pass.length > 128) return socket.emit('profileError', 'Password tidak valid');
    const key = uname.toLowerCase();
    const wasNew = !hasProfile(key);
    let profile = hasProfile(key) ? profiles[key] : null;
    if (profile) {
      if (!verifyPassword(pass, profile.password || profile.passwordHash || '')) return socket.emit('profileError', 'Password salah');
      if (!String(profile.password || '').startsWith('scrypt:')) profile.password = hashPassword(pass);
      delete profile.passwordHash;
    } else {
      const ucode = String(code || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12);
      profile = profiles[key] = {
        username: uname, password: hashPassword(pass),
        code: ucode || ('AMB-' + genServerCode().slice(0, 4)),
        money: 500, kills: 0, level: 1,
        unlockedWeapons: ['pistol'], unlockedCars: ['e30', 'supra', 'hellcat'],
        character: qChar, carModel: qCar, speedMultiplier: 1, maxHp: 100,
        updatedAt: Date.now()
      };
    }
    if (!completeProfileAuthentication(key, profile, 'profileLoaded') && wasNew) delete profiles[key];
  });

  on('registerProfile', ({ username, password, code } = {}) => {
    if (profilesLoadError) return socket.emit('profileError', 'Penyimpanan profil bermasalah; data tidak diubah.');
    const uname = String(username || '').trim();
    const pass = String(password || '');
    if (!/^[a-zA-Z0-9_]{3,14}$/.test(uname)) return socket.emit('profileError', 'Username harus 3–14 karakter (huruf, angka, _)');
    if (pass.length < 3 || pass.length > 128) return socket.emit('profileError', 'Password tidak valid');
    const key = uname.toLowerCase();
    if (hasProfile(key)) return socket.emit('profileError', 'Username sudah dipakai');
    const ucode = String(code || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12);
    const profile = profiles[key] = {
      username: uname, password: hashPassword(pass),
      code: ucode || ('AMB-' + genServerCode().slice(0, 4)),
      money: 500, kills: 0, level: 1,
      unlockedWeapons: ['pistol'], unlockedCars: ['e30', 'supra', 'hellcat'],
      character: qChar, carModel: qCar, speedMultiplier: 1, maxHp: 100,
      updatedAt: Date.now()
    };
    if (!completeProfileAuthentication(key, profile, 'profileSaved')) delete profiles[key];
  });

  on('loginProfile', ({ username, password } = {}) => {
    if (profilesLoadError) return socket.emit('profileError', 'Penyimpanan profil bermasalah; data tidak diubah.');
    const uname = String(username || '').trim();
    const pass = String(password || '');
    if (!/^[a-zA-Z0-9_]{3,14}$/.test(uname) || pass.length < 3 || pass.length > 128) {
      return socket.emit('profileError', 'Akun atau password salah');
    }
    const key = uname.toLowerCase();
    const profile = hasProfile(key) ? profiles[key] : null;
    if (!profile || !verifyPassword(pass, profile.password || profile.passwordHash || '')) {
      return socket.emit('profileError', 'Akun atau password salah');
    }
    if (!String(profile.password || '').startsWith('scrypt:')) profile.password = hashPassword(pass);
    delete profile.passwordHash;
    completeProfileAuthentication(key, profile, 'profileLoaded');
  });

  on('resumeProfile', ({ username, sessionToken } = {}) => {
    if (profilesLoadError) return socket.emit('profileError', 'Penyimpanan profil bermasalah; data tidak diubah.');
    const key = String(username || '').trim().toLowerCase();
    const profile = hasProfile(key) ? profiles[key] : null;
    if (!profile || !findValidSession(profile, sessionToken)) {
      return socket.emit('profileError', 'Sesi berakhir atau tidak valid. Silakan login kembali.');
    }
    attachProfile(key, profile, sessionToken);
    emitProfile(key, 'profileLoaded', sessionToken);
  });

  on('logoutProfile', () => {
    const player = players.get(socket.id);
    if (!player?.accountKey) {
      socket.emit('logoutComplete', { ok: true });
      return;
    }
    const key = player.accountKey;
    const profile = profiles[key];
    const sessionHash = player.sessionTokenHash;
    const previousSessions = Array.isArray(profile?.sessions)
      ? profile.sessions.map(session => ({ ...session }))
      : null;
    if (profile && sessionHash) {
      profile.sessions = (profile.sessions || []).filter(session => session.tokenHash !== sessionHash);
      if (!saveProfiles()) {
        if (previousSessions) profile.sessions = previousSessions;
        return socket.emit('profileError', 'Logout gagal disimpan. Coba lagi.');
      }
    }

    const affectedCodes = new Map();
    // A copied token may be active in several tabs. Revoke every socket using it.
    for (const activePlayer of players.values()) {
      if (activePlayer.accountKey !== key || activePlayer.sessionTokenHash !== sessionHash) continue;
      if (activePlayer.code) {
        affectedCodes.set(activePlayer.code, activePlayer.name);
        removeAccountSocket(activePlayer.code, activePlayer.id);
      }
      removeFriendWatchers(activePlayer.id);
      activePlayer.name = 'Player';
      activePlayer.code = null;
      activePlayer.accountKey = null;
      activePlayer.sessionTokenHash = null;
      io.sockets.sockets.get(activePlayer.id)?.emit('logoutComplete', { ok: true });
    }
    for (const [code, previousName] of affectedCodes) {
      const remainingPlayer = findOnlinePlayerForCode(code);
      sendFriendStatus(code, remainingPlayer
        ? { username: remainingPlayer.name, online: true, roomCode: remainingPlayer.roomCode }
        : { username: previousName, online: false, roomCode: null });
    }
    broadcastPresence();
  });

  on('fetchProfile', ({ username } = {}) => {
    const key = String(username || '').trim().toLowerCase();
    if (!isAuthenticatedPlayer(players.get(socket.id)) || players.get(socket.id)?.accountKey !== key || !hasProfile(key)) {
      return socket.emit('profileError', 'Silakan login untuk memuat profil');
    }
    emitProfile(key, 'profileLoaded');
  });

  on('saveProfile', (data = {}) => {
    if (profilesLoadError) return socket.emit('profileError', 'Penyimpanan profil bermasalah; data tidak diubah.');
    const key = String(data.username || '').trim().toLowerCase();
    if (!key || players.get(socket.id)?.accountKey !== key || !hasProfile(key)) {
      return socket.emit('profileError', 'Sesi akun tidak valid');
    }
    const profile = profiles[key];
    const player = players.get(socket.id);
    if (!player || !hasActiveProfileSession(profile, player.sessionTokenHash)) {
      return socket.emit('profileError', 'Sesi akun berakhir. Silakan login kembali.');
    }
    const previous = JSON.parse(JSON.stringify(profile));
    profile.money = Math.max(0, Math.min(999999999, Number(data.money) || 0));
    profile.kills = Math.max(0, Math.min(999999999, Number(data.kills) || 0));
    profile.level = Math.max(1, Math.min(9999, Number(data.level) || 1));
    profile.unlockedWeapons = Array.isArray(data.unlockedWeapons)
      ? data.unlockedWeapons.slice(0, 12).map(String)
      : (profile.unlockedWeapons || ['pistol']);
    profile.unlockedCars = Array.isArray(data.unlockedCars)
      ? [...new Set(data.unlockedCars.filter(id => typeof id === 'string' && VALID_CAR_MODEL_IDS.has(id)))].slice(0, 12)
      : (Array.isArray(profile.unlockedCars) ? profile.unlockedCars.filter(id => VALID_CAR_MODEL_IDS.has(id)) : ['e30', 'supra', 'hellcat']);
    const requestedCharacter = String(data.character || '');
    const requestedCarModel = String(data.carModel || '');
    profile.character = VALID_CHARACTER_IDS.has(requestedCharacter)
      ? requestedCharacter : (VALID_CHARACTER_IDS.has(profile.character) ? profile.character : 'ghost');
    profile.carModel = VALID_CAR_MODEL_IDS.has(requestedCarModel)
      ? requestedCarModel : (VALID_CAR_MODEL_IDS.has(profile.carModel) ? profile.carModel : 'e30');
    profile.speedMultiplier = Math.max(0.5, Math.min(3, Number(data.speedMultiplier) || 1));
    profile.maxHp = Math.max(1, Math.min(500, Number(data.maxHp) || 100));
    profile.updatedAt = Date.now();
    if (!saveProfiles()) {
      profiles[key] = previous;
      return socket.emit('profileError', 'Profil gagal disimpan. Perubahan tidak diterapkan.');
    }
    socket.emit('profileSaved', publicProfile(profile));
  });
  // ================= TEMAN =================
  on('lookupFriend', ({ code }) => {
    const requester = players.get(socket.id);
    const c = String(code || '').trim().toUpperCase();
    if (!isAuthenticatedPlayer(requester) || !/^[A-Z0-9-]{4,12}$/.test(c)) {
      return socket.emit('friendLookupResult', { code: c, username: '', online: false, roomCode: null });
    }
    const onlinePlayer = findOnlinePlayerForCode(c);
    const online = !!onlinePlayer;
    let name = '';
    let roomCode = null;
    if (onlinePlayer) {
      name = onlinePlayer.name || '';
      roomCode = onlinePlayer.roomCode || null;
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

  on('watchFriend', ({ code }) => {
    const requester = players.get(socket.id);
    const c = String(code || '').trim().toUpperCase();
    if (!isAuthenticatedPlayer(requester) || !/^[A-Z0-9-]{4,12}$/.test(c)) return;
    if (!friendWatchers.has(c)) friendWatchers.set(c, new Set());
    friendWatchers.get(c).add(socket.id);
    const onlinePlayer = findOnlinePlayerForCode(c);
    const online = !!onlinePlayer;
    const name = onlinePlayer?.name || '';
    const roomCode = onlinePlayer?.roomCode || null;
    sendFriendStatus(c, { username: name, online, roomCode });
  });

  on('inviteFriend', ({ code, roomCode }) => {
    const sender = players.get(socket.id);
    const friendCode = String(code || '').trim().toUpperCase();
    const requestedRoomCode = sanitizeCode(roomCode);
    const targetPlayer = findOnlinePlayerForCode(friendCode);
    const room = worlds[requestedRoomCode];
    if (!isAuthenticatedPlayer(sender) || !sender.code || !sender.roomCode || sender.roomCode !== requestedRoomCode || !room
      || !/^[A-Z0-9-]{4,12}$/.test(friendCode) || friendCode === sender.code
      || !targetPlayer || targetPlayer.id === socket.id) return;
    const now = Date.now();
    if (now - sender.lastInviteAt < 3000) return;
    sender.lastInviteAt = now;
    io.to(targetPlayer.id).emit('friendInvite', {
      fromName: sender.name || 'Player',
      fromCode: sender.code,
      roomCode: room.code
    });
  });

  // ================= DUNIA / SERVER =================
  on('createWorld', (cfg = {}) => {
    const creator = players.get(socket.id);
    if (!creator) return;
    const now = Date.now();
    if (now - creator.lastWorldCreateAt < 15000) {
      return socket.emit('worldError', 'Tunggu 15 detik sebelum membuat dunia lagi');
    }
    creator.lastWorldCreateAt = now;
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
      mode: ['free', 'storyline', 'sandbox', 'explore'].includes(cfg.mode) ? cfg.mode : 'free',
      maxPlayers: Math.min(32, Math.max(2, Number(cfg.maxPlayers) || 16)),
      creator: me?.name || 'Host',
      creatorAccountKey: isAuthenticatedPlayer(me) ? me.accountKey : null,
      createdAt: Date.now(),
      savedAt: Date.now()
    };

    worlds[code] = world;
    saveWorlds();

    socket.emit('worldCreated', world);
    broadcastRooms();
    moveSocketToRoom(socket, code);
  });

  on('updateWorld', (cfg = {}) => {
    const c = sanitizeCode(cfg.code);
    if (!worlds[c]) return;
    const me = players.get(socket.id);
    const world = worlds[c];
    const ownsWorld = isAuthenticatedPlayer(me) && world.creatorAccountKey === me.accountKey;
    if (!ownsWorld) {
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
      mode: ['free', 'storyline', 'sandbox', 'explore'].includes(cfg.mode) ? cfg.mode : worlds[c].mode,
      maxPlayers: Math.min(32, Math.max(2, Number(cfg.maxPlayers) || worlds[c].maxPlayers)),
      savedAt: Date.now()
    };
    saveWorlds();
    socket.emit('worldUpdated', worlds[c]);
    broadcastRooms();
  });

  on('deleteWorld', ({ code }) => {
    const c = sanitizeCode(code);
    if (!worlds[c]) return;
    const me = players.get(socket.id);
    const world = worlds[c];
    const ownsWorld = isAuthenticatedPlayer(me) && world.creatorAccountKey === me.accountKey;
    if (!ownsWorld) {
      return socket.emit('worldError', 'Hanya pemilik akun pembuat dunia yang dapat menghapus dunia ini');
    }
    delete worlds[c];
    saveWorlds();
    broadcastRooms();
  });

  on('joinWorld', ({ code }) => {
    const c = sanitizeCode(code);
    if (c.length !== 6) {
      return socket.emit('joinError', 'Kode server harus 6 karakter (contoh: A7K2M9)');
    }
    if (!worlds[c]) {
      return socket.emit('joinError', 'Server dengan kode ' + c + ' tidak ditemukan');
    }
    const player = players.get(socket.id);
    if (!player) return;
    const room = worlds[c];
    const alreadyInRoom = player.roomCode === c;
    const now = Date.now();
    if (!alreadyInRoom && now - player.lastJoinAt < 500) {
      return socket.emit('joinError', 'Tunggu sebentar sebelum bergabung ke dunia lain');
    }
    const capacity = Math.min(32, Math.max(2, Number(room.maxPlayers) || 16));
    if (!alreadyInRoom && getRoomPlayerCount(c) >= capacity) {
      return socket.emit('joinError', 'Server penuh');
    }
    if (!alreadyInRoom) player.lastJoinAt = now;
    moveSocketToRoom(socket, c);
  });

  on('requestRoomChatHistory', () => {
    const p = players.get(socket.id);
    if (p?.roomCode && worlds[p.roomCode]) socket.emit('roomChatHistory', getRoomChatMessages(p.roomCode));
  });

  on('sendRoomMessage', ({ text }) => {
    const p = players.get(socket.id);
    if (!p?.roomCode || !worlds[p.roomCode]) {
      return socket.emit('roomChatError', 'Masuk ke server terlebih dahulu untuk mengirim pesan.');
    }
    const cleanText = sanitizeRoomChatText(text);
    if (!cleanText) {
      return socket.emit('roomChatError', 'Pesan harus berisi 1–180 karakter teks.');
    }
    const now = Date.now();
    if (now - p.lastChatAt < 750) {
      return socket.emit('roomChatError', 'Terlalu cepat. Tunggu sebentar sebelum mengirim lagi.');
    }
    if (now - p.chatWindowStartedAt >= 10000) {
      p.chatWindowStartedAt = now;
      p.chatWindowCount = 0;
    }
    if (p.chatWindowCount >= 6) {
      return socket.emit('roomChatError', 'Batas chat tercapai. Coba lagi beberapa detik.');
    }
    p.lastChatAt = now;
    p.chatWindowCount += 1;
    const message = {
      id: randomBytes(8).toString('hex'),
      senderId: socket.id,
      senderName: String(p.name || 'Player').slice(0, 16),
      senderCode: p.code || null,
      text: cleanText,
      createdAt: now
    };
    const history = getRoomChatMessages(p.roomCode).concat(message).slice(-CHAT_HISTORY_LIMIT);
    roomChatHistory.delete(p.roomCode);
    roomChatHistory.set(p.roomCode, history);
    while (roomChatHistory.size > CHAT_HISTORY_ROOM_LIMIT) {
      roomChatHistory.delete(roomChatHistory.keys().next().value);
    }
    io.to(p.roomCode).emit('roomChatMessage', message);
  });

  socket.on('leaveWorld', () => {
    const p = players.get(socket.id);
    if (!p || !p.roomCode) return;
    const prev = p.roomCode;
    activeRooms.get(prev)?.delete(socket.id);
    socket.leave(prev);
    socket.to(prev).emit('playerLeave', socket.id);
    p.roomCode = null;
    socket.emit('roomChatHistory', []);
    socket.emit('roomLeft');
    broadcastRooms();
    broadcastPresence();
  });

  // ================= KARAKTER & MOBIL =================
  on('setCharacter', ({ character }) => {
    const p = players.get(socket.id);
    if (p) {
      const requested = String(character || 'ghost');
      p.character = VALID_CHARACTER_IDS.has(requested) ? requested : 'ghost';
      socket.emit('characterSet', p.character);
    }
  });

  on('setCarModel', ({ carModel }) => {
    const p = players.get(socket.id);
    if (p) {
      const requested = String(carModel || 'e30');
      p.carModel = VALID_CAR_MODEL_IDS.has(requested) ? requested : 'e30';
      socket.emit('carModelSet', p.carModel);
    }
  });

  // ================= GAMEPLAY SYNC =================
  on('move', (data = {}) => {
    const p = players.get(socket.id);
    if (!p) return;
    const now = Date.now();
    if (now - p.lastMoveAt < 25) return;
    const movement = validatePlayerMove(p, data, now);
    if (!movement) return;
    p.lastMoveAt = now;
    p.x = movement.x; p.y = movement.y; p.z = movement.z; p.yaw = movement.yaw;
    p.inVehicle = movement.inVehicle;
    p.carModel = movement.carModel;
    if (p.roomCode) socket.to(p.roomCode).emit('playerMove', [socket.id, {
      x: p.x, y: p.y, z: p.z, yaw: p.yaw,
      inVehicle: p.inVehicle, carModel: p.carModel
    }]);
  });

  on('shoot', (data = {}) => {
    const p = players.get(socket.id);
    if (!p || !p.roomCode || !worlds[p.roomCode] || !data || typeof data !== 'object') return;
    const now = Date.now();
    if (now - p.lastShootAt < 80) return;
    const keys = ['x', 'y', 'z', 'dx', 'dy', 'dz'];
    const shot = {};
    for (const key of keys) {
      const value = Number(data[key]);
      if (!Number.isFinite(value) || Math.abs(value) > 100000) return;
      shot[key] = value;
    }
    p.lastShootAt = now;
    socket.to(p.roomCode).emit('playerShoot', [socket.id, shot]);
  });

  on('useAbility', (data = {}) => {
    const p = players.get(socket.id);
    if (!p || !p.roomCode || !worlds[p.roomCode] || !data || typeof data !== 'object') return;
    const now = Date.now();
    if (now - p.lastAbilityAt < 500) return;
    const ability = String(data.ability || '').slice(0, 24);
    if (!ability) return;
    const payload = { ability };
    for (const key of ['x', 'y', 'z']) {
      if (data[key] === undefined) continue;
      const value = Number(data[key]);
      if (!Number.isFinite(value) || Math.abs(value) > 100000) return;
      payload[key] = value;
    }
    p.lastAbilityAt = now;
    socket.to(p.roomCode).emit('playerAbility', [socket.id, payload]);
  });

  on('hit', ({ targetId, damage }) => {
    const attacker = players.get(socket.id);
    const target = players.get(targetId);
    if (!attacker || !target || !attacker.roomCode) return;
    if (attacker.roomCode !== target.roomCode) return;
    if (!activeRooms.get(attacker.roomCode)?.has(socket.id) ||
        !activeRooms.get(attacker.roomCode)?.has(targetId)) return;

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

  on('missionComplete', (missionId) => {
    const p = players.get(socket.id);
    if (!p || !p.roomCode || !worlds[p.roomCode]) return;
    const now = Date.now();
    if (now - p.lastMissionAt < 1000) return;
    if (typeof missionId !== 'string' || !/^[a-zA-Z0-9_-]{1,40}$/.test(missionId)) return;
    p.lastMissionAt = now;
    io.to(p.roomCode).emit('missionDone', { id: socket.id, missionId });
  }, value => typeof value === 'string');

  // ================= DISCONNECT =================
  socket.on('disconnect', () => {
    const p = players.get(socket.id);
    if (p) {
      if (p.code) {
        const disconnectedCode = p.code;
        removeAccountSocket(disconnectedCode, socket.id);
        const remainingPlayer = findOnlinePlayerForCode(disconnectedCode);
        sendFriendStatus(disconnectedCode, remainingPlayer
          ? { username: remainingPlayer.name, online: true, roomCode: remainingPlayer.roomCode }
          : { username: p.name, online: false, roomCode: null });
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
    removeFriendWatchers(socket.id);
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