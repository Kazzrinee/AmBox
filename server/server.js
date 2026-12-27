import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.join(__dirname, 'ambox_data.json');

const app = express();
app.use(express.json());
app.get('/', (req, res) => res.send('Ambox v4 server aktif'));

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

// ================= PERSISTENCE =================
let savedProfiles = {}; // key: username lowercase -> profile object
try {
  if (fs.existsSync(DATA_FILE)) {
    savedProfiles = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) || {};
  }
} catch (e) {
  console.warn('Gagal baca data profil:', e.message);
}

let saveTimer = null;
function persistProfilesSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.writeFileSync(DATA_FILE, JSON.stringify(savedProfiles, null, 2));
    } catch (e) {
      console.warn('Gagal simpan profil:', e.message);
    }
  }, 800);
}

// ================= STATE =================
const players = new Map();     // socket.id -> player state
const codeToSocket = new Map(); // AMB-XXXX -> socket.id
const watchers = new Map();     // code -> Set(socketId)
const rooms = new Map();        // roomCode -> room object

// Default global room
function ensureGlobalRoom() {
  if (!rooms.has('GLOB')) {
    rooms.set('GLOB', {
      code: 'GLOB',
      name: 'Global World',
      seed: 1337,
      theme: 'sunset',
      density: 1,
      grav: 22,
      pvp: true,
      cops: true,
      ragdoll: true,
      maxPlayers: 32,
      hostId: null,
      players: new Set()
    });
  }
  return rooms.get('GLOB');
}
ensureGlobalRoom();

function getRoomPublicList() {
  const arr = [];
  rooms.forEach(r => {
    arr.push({
      code: r.code,
      name: r.name,
      players: r.players.size,
      maxPlayers: r.maxPlayers,
      theme: r.theme,
      seed: r.seed
    });
  });
  return arr;
}

function broadcastRooms() {
  io.emit('roomsList', getRoomPublicList());
}

function broadcastFriendStatus(code) {
  const online = codeToSocket.has(code);
  let username = '';
  let roomCode = null;
  if (online) {
    const sid = codeToSocket.get(code);
    const p = players.get(sid);
    if (p) {
      username = p.name;
      roomCode = p.roomCode && p.roomCode !== 'GLOB' ? p.roomCode : null;
    }
  }
  if (!username) {
    for (const key in savedProfiles) {
      if (savedProfiles[key].code === code) {
        username = savedProfiles[key].username;
        break;
      }
    }
  }
  const payload = { code, username, online, roomCode };
  io.emit('friendStatus', payload);
  const wSet = watchers.get(code);
  if (wSet) {
    wSet.forEach(sid => {
      const s = io.sockets.sockets.get(sid);
      if (s) s.emit('friendStatus', payload);
    });
  }
}

function sanitizeRoomConfig(data, fallbackCode) {
  return {
    code: String(data.code || fallbackCode || 'AMBO').toUpperCase().slice(0, 4).replace(/[^A-Z0-9]/g, '') || 'AMBO',
    name: String(data.name || 'Ambox Room').slice(0, 20),
    seed: Number.isFinite(Number(data.seed)) ? Number(data.seed) : 1337,
    theme: ['sunset', 'day', 'night', 'storm'].includes(data.theme) ? data.theme : 'sunset',
    density: Math.max(0.4, Math.min(2, Number(data.density) || 1)),
    grav: Math.max(5, Math.min(25, Number(data.grav) || 22)),
    pvp: data.pvp !== false,
    cops: data.cops !== false,
    ragdoll: data.ragdoll !== false,
    maxPlayers: 16
  };
}

function serializeRoomPlayers(roomCode) {
  const out = [];
  players.forEach((p, id) => {
    if (p.roomCode === roomCode) {
      out.push([id, {
        x: p.x, y: p.y, z: p.z, yaw: p.yaw, name: p.name, hp: p.hp, inVehicle: p.inVehicle
      }]);
    }
  });
  return out;
}

function moveSocketToRoom(socket, room) {
  const p = players.get(socket.id);
  if (!p) return;

  const prevCode = p.roomCode;
  if (prevCode && rooms.has(prevCode)) {
    const prevRoom = rooms.get(prevCode);
    prevRoom.players.delete(socket.id);
    if (prevCode !== 'GLOB') {
      socket.leave(prevCode);
      socket.to(prevCode).emit('playerLeave', socket.id);
      if (prevRoom.players.size === 0) rooms.delete(prevCode);
    }
  }

  p.roomCode = room.code;
  p.x = 0; p.y = 0; p.z = 0; p.yaw = 0;
  room.players.add(socket.id);
  socket.join(room.code);

  socket.emit('roomJoined', {
    code: room.code,
    name: room.name,
    seed: room.seed,
    theme: room.theme,
    density: room.density,
    grav: room.grav,
    pvp: room.pvp,
    cops: room.cops,
    ragdoll: room.ragdoll
  });

  socket.emit('init', {
    id: socket.id,
    players: serializeRoomPlayers(room.code)
  });

  socket.to(room.code).emit('playerJoin', [socket.id, {
    x: p.x, y: p.y, z: p.z, yaw: p.yaw, name: p.name, hp: p.hp, inVehicle: p.inVehicle
  }]);

  if (p.code) broadcastFriendStatus(p.code);
  broadcastRooms();
}

// ================= SOCKET CONNECTION =================
io.on('connection', (socket) => {
  const qName = String(socket.handshake.query.name || 'Player').slice(0, 16);
  const qCode = String(socket.handshake.query.code || '').toUpperCase();

  const player = {
    id: socket.id,
    name: qName,
    code: qCode || null,
    x: 0, y: 0, z: 0, yaw: 0,
    hp: 100,
    inVehicle: false,
    roomCode: 'GLOB'
  };
  players.set(socket.id, player);

  if (qCode) {
    codeToSocket.set(qCode, socket.id);
    if (!savedProfiles[qName.toLowerCase()]) {
      savedProfiles[qName.toLowerCase()] = { username: qName, code: qCode };
      persistProfilesSoon();
    }
  }

  ensureGlobalRoom().players.add(socket.id);
  socket.join('GLOB');

  socket.emit('roomsList', getRoomPublicList());
  socket.emit('roomJoined', {
    code: 'GLOB', name: 'Global World',
    seed: 1337, theme: 'sunset', density: 1, grav: 22,
    pvp: true, cops: true, ragdoll: true
  });
  socket.emit('init', {
    id: socket.id,
    players: serializeRoomPlayers('GLOB')
  });
  socket.to('GLOB').emit('playerJoin', [socket.id, {
    x: player.x, y: player.y, z: player.z, yaw: player.yaw,
    name: player.name, hp: player.hp, inVehicle: player.inVehicle
  }]);

  if (qCode) broadcastFriendStatus(qCode);
  broadcastRooms();

  // ===== AKUN & PROFIL =====
  socket.on('registerUser', ({ username, code }) => {
    const uname = String(username || player.name || 'Player').slice(0, 16);
    const ucode = String(code || player.code || '').toUpperCase();
    player.name = uname;
    if (ucode) {
      if (player.code && codeToSocket.get(player.code) === socket.id) {
        codeToSocket.delete(player.code);
      }
      player.code = ucode;
      codeToSocket.set(ucode, socket.id);
      const key = uname.toLowerCase();
      if (!savedProfiles[key]) savedProfiles[key] = { username: uname, code: ucode };
      else {
        savedProfiles[key].username = uname;
        savedProfiles[key].code = ucode;
      }
      persistProfilesSoon();
      broadcastFriendStatus(ucode);
    }
  });

  socket.on('saveProfile', (data) => {
    const uname = String(data.username || player.name || 'Player').slice(0, 16).toLowerCase();
    const ucode = String(data.code || player.code || '').toUpperCase();
    savedProfiles[uname] = {
      username: data.username || player.name,
      code: ucode,
      money: Number(data.money) || 0,
      kills: Number(data.kills) || 0,
      level: Number(data.level) || 1,
      unlockedWeapons: Array.isArray(data.unlockedWeapons) ? data.unlockedWeapons.slice(0, 10) : ['pistol'],
      speedMultiplier: Number(data.speedMultiplier) || 1,
      maxHp: Number(data.maxHp) || 100
    };
    persistProfilesSoon();
    if (ucode) broadcastFriendStatus(ucode);
  });

  // ===== TEMAN =====
  socket.on('lookupFriend', ({ code }) => {
    const c = String(code || '').toUpperCase();
    const online = codeToSocket.has(c);
    let username = '';
    let roomCode = null;
    if (online) {
      const sid = codeToSocket.get(c);
      const p = players.get(sid);
      if (p) {
        username = p.name;
        roomCode = p.roomCode && p.roomCode !== 'GLOB' ? p.roomCode : null;
      }
    }
    if (!username) {
      for (const key in savedProfiles) {
        if (savedProfiles[key].code === c) {
          username = savedProfiles[key].username;
          break;
        }
      }
    }
    socket.emit('friendLookupResult', {
      code: c,
      username: username || 'Tidak Ditemukan',
      online,
      roomCode
    });
  });

  socket.on('watchFriend', ({ code }) => {
    const c = String(code || '').toUpperCase();
    if (!watchers.has(c)) watchers.set(c, new Set());
    watchers.get(c).add(socket.id);
    socket.on('disconnect', () => {
      watchers.get(c)?.delete(socket.id);
    });
  });

  socket.on('inviteFriend', ({ code, roomCode }) => {
    const c = String(code || '').toUpperCase();
    const targetSid = codeToSocket.get(c);
    if (!targetSid) return;
    const room = rooms.get(roomCode);
    if (!room) return;
    const sender = players.get(socket.id);
    io.to(targetSid).emit('friendInvite', {
      fromName: sender?.name || 'Player',
      fromCode: sender?.code || '',
      roomCode: room.code
    });
  });

  // ===== ROOM / CUSTOM SERVER =====
  socket.on('createRoom', (rawConfig) => {
    const cfg = sanitizeRoomConfig(rawConfig || {}, 'AMBO');
    if (rooms.has(cfg.code) && cfg.code !== 'GLOB') {
      // jika sudah ada dan kosong, timpa
      const existing = rooms.get(cfg.code);
      if (existing.players.size > 0 && existing.hostId !== socket.id) {
        cfg.code = cfg.code.slice(0, 3) + Math.floor(Math.random() * 10);
      }
    }
    const room = {
      ...cfg,
      hostId: socket.id,
      players: new Set()
    };
    rooms.set(room.code, room);
    moveSocketToRoom(socket, room);
  });

  socket.on('joinRoom', ({ code }) => {
    const c = String(code || '').toUpperCase().slice(0, 4);
    let room = rooms.get(c);
    if (!room) {
      // auto-create room dengan kode tsb agar teman tetap bisa main
      room = {
        ...sanitizeRoomConfig({ code: c, name: 'Room ' + c }, c),
        hostId: null,
        players: new Set()
      };
      rooms.set(c, room);
    }
    moveSocketToRoom(socket, room);
  });

  // ===== GAMEPLAY SYNC (PER ROOM) =====
  socket.on('move', (data) => {
    const p = players.get(socket.id);
    if (!p) return;
    p.x = Number(data.x) || 0;
    p.y = Number(data.y) || 0;
    p.z = Number(data.z) || 0;
    p.yaw = Number(data.yaw) || 0;
    p.inVehicle = !!data.inVehicle;
    socket.to(p.roomCode).emit('playerMove', [socket.id, data]);
  });

  socket.on('shoot', (data) => {
    const p = players.get(socket.id);
    if (!p) return;
    socket.to(p.roomCode).emit('playerShoot', [socket.id, data]);
  });

  socket.on('hit', ({ targetId, damage }) => {
    const attacker = players.get(socket.id);
    const target = players.get(targetId);
    if (!attacker || !target) return;
    if (attacker.roomCode !== target.roomCode) return;

    const room = rooms.get(attacker.roomCode);
    if (room && room.code !== 'GLOB' && !room.pvp) {
      socket.emit('takeDamage', { hp: 100 });
      return;
    }

    target.hp -= Number(damage) || 25;
    io.to(targetId).emit('takeDamage', {
      from: socket.id,
      damage: Number(damage) || 25,
      hp: target.hp
    });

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
            name: t.name, hp: t.hp, inVehicle: false
          }]);
        }
      }, 2200);
    }
  });

  socket.on('missionComplete', (missionId) => {
    const p = players.get(socket.id);
    if (!p) return;
    io.to(p.roomCode).emit('missionDone', { id: socket.id, missionId });
  });

  // ===== DISCONNECT =====
  socket.on('disconnect', () => {
    const p = players.get(socket.id);
    if (p) {
      if (p.code && codeToSocket.get(p.code) === socket.id) {
        codeToSocket.delete(p.code);
      }
      const room = rooms.get(p.roomCode);
      if (room) {
        room.players.delete(socket.id);
        if (room.code !== 'GLOB' && room.players.size === 0) {
          rooms.delete(room.code);
        }
      }
      socket.to(p.roomCode).emit('playerLeave', socket.id);
      if (p.code) broadcastFriendStatus(p.code);
    }
    players.delete(socket.id);
    broadcastRooms();
  });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
  console.log(`Ambox v4 server jalan di http://localhost:${PORT}`);
});