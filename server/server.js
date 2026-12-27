import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORLDS_FILE = path.join(__dirname, 'ambox_worlds.json');
const PROFILES_FILE = path.join(__dirname, 'ambox_profiles.json');

const app = express();
app.use(express.json());
app.get('/', (req, res) => res.send('Ambox v5 server aktif'));

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

// ===== PERSISTENCE =====
let worlds = {};
let profiles = {};
try {
  if (fs.existsSync(WORLDS_FILE)) worlds = JSON.parse(fs.readFileSync(WORLDS_FILE, 'utf8'));
} catch {}
try {
  if (fs.existsSync(PROFILES_FILE)) profiles = JSON.parse(fs.readFileSync(PROFILES_FILE, 'utf8'));
} catch {}

function saveWorlds() {
  try { fs.writeFileSync(WORLDS_FILE, JSON.stringify(worlds, null, 2)); } catch {}
}
function saveProfiles() {
  try { fs.writeFileSync(PROFILES_FILE, JSON.stringify(profiles, null, 2)); } catch {}
}

// ===== RUNTIME STATE =====
const players = new Map();
const codeToSocket = new Map();
const activeRooms = new Map(); // code -> Set(socketId)

function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c = '';
  for (let i = 0; i < 6; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return c;
}

function roomList() {
  return Object.values(worlds).map(w => ({
    code: w.code,
    name: w.name,
    players: activeRooms.get(w.code)?.size || 0,
    maxPlayers: w.maxPlayers || 16,
    theme: w.theme,
    mode: w.mode,
    creator: w.creator,
    savedAt: w.savedAt
  }));
}

function worldsListForBrowser() {
  return Object.values(worlds).map(w => ({
    code: w.code, name: w.name, mode: w.mode, theme: w.theme,
    creator: w.creator, savedAt: w.savedAt,
    players: activeRooms.get(w.code)?.size || 0
  }));
}

function broadcastRooms() {
  io.emit('roomsList', roomList());
}

function serializePlayersInRoom(code) {
  const out = [];
  players.forEach((p, id) => {
    if (p.roomCode === code) out.push([id, {
      x: p.x, y: p.y, z: p.z, yaw: p.yaw, name: p.name, hp: p.hp,
      character: p.character, inVehicle: p.inVehicle
    }]);
  });
  return out;
}

function moveToRoom(socket, code) {
  const p = players.get(socket.id);
  if (!p) return;
  const prev = p.roomCode;
  if (prev && prev !== code) {
    activeRooms.get(prev)?.delete(socket.id);
    socket.leave(prev);
    socket.to(prev).emit('playerLeave', socket.id);
  }
  if (!activeRooms.has(code)) activeRooms.set(code, new Set());
  activeRooms.get(code).add(socket.id);
  p.roomCode = code;
  socket.join(code);

  const w = worlds[code];
  socket.emit('roomJoined', w);
  socket.emit('init', { id: socket.id, players: serializePlayersInRoom(code) });
  socket.to(code).emit('playerJoin', [socket.id, {
    x: p.x, y: p.y, z: p.z, yaw: p.yaw, name: p.name, hp: p.hp,
    character: p.character
  }]);
  broadcastRooms();
}

// ===== CONNECTION =====
io.on('connection', (socket) => {
  const qName = String(socket.handshake.query.name || 'Player').slice(0, 16);
  const qCode = String(socket.handshake.query.code || '').toUpperCase();

  players.set(socket.id, {
    id: socket.id, name: qName, code: qCode || null,
    x: 0, y: 0, z: 0, yaw: 0, hp: 100, inVehicle: false,
    character: 'ghost', roomCode: null
  });
  if (qCode) codeToSocket.set(qCode, socket.id);

  // selalu kirim daftar room saat connect
  socket.emit('roomsList', roomList());
  socket.emit('worldsList', worldsListForBrowser());

  // ===== PROFILES =====
  socket.on('registerProfile', ({ username, password, code }) => {
    const uname = String(username || '').trim().slice(0, 14);
    if (uname.length < 3) return socket.emit('profileError', 'Username minimal 3 karakter');
    const key = uname.toLowerCase();
    const ucode = String(code || '').toUpperCase();
    const existing = profiles[key];

    if (existing && existing.password && existing.password !== password) {
      return socket.emit('profileError', 'Username sudah dipakai');
    }

    profiles[key] = {
      username: uname,
      password: password || '',
      code: ucode || existing?.code || '',
      money: existing?.money ?? 500,
      kills: existing?.kills ?? 0,
      level: existing?.level ?? 1,
      unlockedWeapons: existing?.unlockedWeapons ?? ['pistol'],
      character: existing?.character || 'ghost',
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

  socket.on('fetchProfile', ({ username }) => {
    const key = String(username || '').trim().toLowerCase();
    const p = profiles[key];
    if (!p) return socket.emit('profileError', 'Profil tidak ditemukan');
    socket.emit('profileLoaded', p);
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
        ? data.unlockedWeapons.slice(0, 12) : existing.unlockedWeapons || ['pistol'],
      character: data.character || existing.character || 'ghost',
      speedMultiplier: Number(data.speedMultiplier) || existing.speedMultiplier || 1,
      maxHp: Number(data.maxHp) || existing.maxHp || 100,
      updatedAt: Date.now()
    };
    saveProfiles();
    if (data.code) codeToSocket.set(data.code, socket.id);
    broadcastPresence();
  });

  // ===== FRIENDS =====
  function broadcastPresence() {
    const online = [];
    codeToSocket.forEach((sid, code) => {
      const p = players.get(sid);
      if (p) online.push({ code, name: p.name, roomCode: p.roomCode });
    });
    io.emit('presence', online);
  }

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
    socket.emit('friendLookupResult', { code: c, username: name || 'Tidak ditemukan', online, roomCode });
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

  // ===== WORLDS =====
  socket.on('createWorld', (cfg) => {
    let code = String(cfg.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) code = genCode();
    while (worlds[code]) code = genCode();

    const w = {
      code,
      name: String(cfg.name || 'Ambox World').slice(0, 24),
      seed: Number.isFinite(Number(cfg.seed)) ? Number(cfg.seed) : Math.floor(Math.random() * 99999),
      theme: ['sunset', 'day', 'night', 'storm'].includes(cfg.theme) ? cfg.theme : 'sunset',
      density: Math.max(0.4, Math.min(2, Number(cfg.density) || 1)),
      grav: Math.max(5, Math.min(25, Number(cfg.grav) || 22)),
      pvp: cfg.pvp !== false,
      cops: cfg.cops !== false,
      ragdoll: cfg.ragdoll !== false,
      mode: ['free', 'storyline', 'sandbox'].includes(cfg.mode) ? cfg.mode : 'free',
      maxPlayers: Math.min(32, Number(cfg.maxPlayers) || 16),
      creator: players.get(socket.id)?.name || 'Host',
      createdAt: Date.now(),
      savedAt: Date.now()
    };
    worlds[code] = w;
    saveWorlds();

    socket.emit('worldCreated', w);
    broadcastRooms();
    io.emit('worldsList', worldsListForBrowser());
    moveToRoom(socket, code);
  });

  socket.on('updateWorld', (cfg) => {
    const c = String(cfg.code || '').toUpperCase();
    if (!worlds[c]) return;
    const hostName = players.get(socket.id)?.name;
    if (worlds[c].creator !== hostName) return;
    worlds[c] = {
      ...worlds[c],
      name: String(cfg.name || worlds[c].name).slice(0, 24),
      seed: Number(cfg.seed) || worlds[c].seed,
      theme: cfg.theme || worlds[c].theme,
      density: Number(cfg.density) || worlds[c].density,
      grav: Number(cfg.grav) || worlds[c].grav,
      pvp: cfg.pvp !== false,
      cops: cfg.cops !== false,
      ragdoll: cfg.ragdoll !== false,
      mode: cfg.mode || worlds[c].mode,
      savedAt: Date.now()
    };
    saveWorlds();
    io.emit('worldsList', worldsListForBrowser());
    broadcastRooms();
  });

  socket.on('joinWorld', ({ code }) => {
    const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (c.length !== 6) {
      return socket.emit('joinError', 'Kode server harus 6 karakter');
    }
    if (!worlds[c]) {
      return socket.emit('joinError', 'Kode server tidak ditemukan: ' + c);
    }
    moveToRoom(socket, c);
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

  socket.on('deleteWorld', ({ code }) => {
    const c = String(code || '').toUpperCase();
    if (!worlds[c]) return;
    if (worlds[c].creator !== players.get(socket.id)?.name) return;
    delete worlds[c];
    saveWorlds();
    io.emit('worldsList', worldsListForBrowser());
    broadcastRooms();
  });

  // ===== GAMEPLAY =====
  socket.on('setCharacter', ({ character }) => {
    const p = players.get(socket.id);
    if (p) p.character = character;
  });

  socket.on('move', (data) => {
    const p = players.get(socket.id);
    if (!p) return;
    p.x = Number(data.x) || 0;
    p.y = Number(data.y) || 0;
    p.z = Number(data.z) || 0;
    p.yaw = Number(data.yaw) || 0;
    p.inVehicle = !!data.inVehicle;
    if (p.roomCode) socket.to(p.roomCode).emit('playerMove', [socket.id, data]);
  });

  socket.on('shoot', (data) => {
    const p = players.get(socket.id);
    if (!p || !p.roomCode) return;
    socket.to(p.roomCode).emit('playerShoot', [socket.id, data]);
  });

  socket.on('hit', ({ targetId, damage }) => {
    const attacker = players.get(socket.id);
    const target = players.get(targetId);
    if (!attacker || !target) return;
    if (attacker.roomCode !== target.roomCode) return;
    const world = worlds[attacker.roomCode];
    if (world && !world.pvp) return;

    target.hp -= Number(damage) || 25;
    io.to(targetId).emit('takeDamage', { from: socket.id, damage: Number(damage) || 25, hp: target.hp });

    if (target.hp <= 0) {
      const dir = { x: target.x - attacker.x, y: 0, z: target.z - attacker.z };
      io.to(target.roomCode).emit('playerDied', {
        id: targetId, killer: socket.id, killerName: attacker.name, dir
      });
      target.hp = 100; target.x = 0; target.y = 0; target.z = 0;
      setTimeout(() => {
        if (players.has(targetId)) {
          const t = players.get(targetId);
          io.to(t.roomCode).emit('playerRespawn', [targetId, {
            x: 0, y: 0, z: 0, yaw: 0, name: t.name, hp: 100, character: t.character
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

  socket.on('disconnect', () => {
    const p = players.get(socket.id);
    if (p) {
      if (p.code && codeToSocket.get(p.code) === socket.id) {
        codeToSocket.delete(p.code);
      }
      if (p.roomCode) {
        activeRooms.get(p.roomCode)?.delete(socket.id);
        socket.to(p.roomCode).emit('playerLeave', socket.id);
      }
    }
    players.delete(socket.id);
    broadcastRooms();
    broadcastPresence();
  });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
  console.log(`Ambox v5 server: http://localhost:${PORT}`);
});