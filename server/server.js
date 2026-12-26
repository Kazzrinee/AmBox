import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import fs from 'fs';
import crypto from 'crypto';

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

const DB_FILE = './ambox-db.json';
let db = { users: {}, codes: {}, servers: {} };

function loadDB() {
  try {
    if (fs.existsSync(DB_FILE)) {
      db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      if (!db.users) db.users = {};
      if (!db.codes) db.codes = {};
      if (!db.servers) db.servers = {};
    }
  } catch (e) { console.error('DB load error', e); }
}
function saveDB() {
  try { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); } catch (e) {}
}
loadDB();

function hashPass(p) {
  return crypto.createHash('sha256').update(String(p) + '::ambox').digest('hex');
}
function makeFriendCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    let s = '';
    for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
    code = 'AMB-' + s;
  } while (db.codes[code]);
  return code;
}
function publicUser(u) {
  return {
    username: u.username,
    friendCode: u.friendCode,
    friends: u.friends || [],
    money: u.money || 0,
    kills: u.kills || 0,
    missions: u.missions || 0,
    rank: u.rank || 'Pemula',
    project: u.project || {
      worldName: 'Basis Ambox Senja',
      seed: 1337,
      time: 'sunset',
      density: 70,
      baseX: 0,
      baseZ: -20
    }
  };
}

// ===== REST API =====
app.get('/', (req, res) => res.send('Ambox v4 Server Aktif'));

app.post('/api/register', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || username.length < 3) return res.status(400).json({ error: 'Username minimal 3 huruf' });
  if (!password || password.length < 3) return res.status(400).json({ error: 'Password minimal 3 huruf' });
  const key = username.toLowerCase();
  if (db.users[key]) return res.status(400).json({ error: 'Username sudah dipakai' });
  const friendCode = makeFriendCode();
  const user = {
    username,
    pass: hashPass(password),
    friendCode,
    friends: [],
    money: 0,
    kills: 0,
    missions: 0,
    rank: 'Pemula',
    project: {
      worldName: 'Basis ' + username,
      seed: Math.floor(Math.random() * 90000 + 1000),
      time: 'sunset',
      density: 70,
      baseX: 0,
      baseZ: -20
    }
  };
  db.users[key] = user;
  db.codes[friendCode] = key;
  saveDB();
  res.json({ user: publicUser(user) });
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const key = String(username || '').toLowerCase();
  const user = db.users[key];
  if (!user || user.pass !== hashPass(password)) {
    return res.status(400).json({ error: 'Username atau password salah' });
  }
  res.json({ user: publicUser(user) });
});

app.post('/api/save', (req, res) => {
  const { friendCode, project, money, kills, missions } = req.body || {};
  const key = db.codes[friendCode];
  if (!key || !db.users[key]) return res.status(404).json({ error: 'User tidak ditemukan' });
  const u = db.users[key];
  if (project) u.project = { ...u.project, ...project };
  if (typeof money === 'number') u.money = money;
  if (typeof kills === 'number') u.kills = kills;
  if (typeof missions === 'number') u.missions = missions;
  u.rank = u.missions >= 5 ? 'Legenda Ambox' : u.missions >= 2 ? 'Veteran' : u.kills >= 10 ? 'Pejuang' : 'Pemula';
  saveDB();
  res.json({ user: publicUser(u) });
});

app.post('/api/friends/add', (req, res) => {
  const { myCode, targetCode } = req.body || {};
  const myKey = db.codes[myCode];
  const targetKey = db.codes[String(targetCode || '').toUpperCase().trim()];
  if (!myKey) return res.status(400).json({ error: 'Login dulu' });
  if (!targetKey) return res.status(404).json({ error: 'Kode teman tidak ditemukan' });
  if (myKey === targetKey) return res.status(400).json({ error: 'Tidak bisa tambah diri sendiri' });
  const me = db.users[myKey];
  const target = db.users[targetKey];
  if (!me.friends.includes(target.friendCode)) me.friends.push(target.friendCode);
  if (!target.friends.includes(me.friendCode)) target.friends.push(me.friendCode);
  saveDB();
  res.json({ user: publicUser(me), added: publicUser(target) });
});

app.get('/api/friends/:code', (req, res) => {
  const code = req.params.code;
  const key = db.codes[code];
  if (!key || !db.users[key]) return res.status(404).json({ error: 'Tidak ada' });
  const u = db.users[key];
  const list = (u.friends || []).map(fc => {
    const fk = db.codes[fc];
    const fu = fk ? db.users[fk] : null;
    return fu ? {
      username: fu.username,
      friendCode: fu.friendCode,
      online: io.sockets.sockets.has(fu.socketId || ''),
      serverId: fu.serverId || null
    } : null;
  }).filter(Boolean);
  res.json({ friends: list });
});

app.get('/api/servers', (req, res) => {
  const list = Object.values(db.servers || {}).map(s => ({
    id: s.id, name: s.name, hostName: s.hostName, hostCode: s.hostCode,
    world: s.world, players: Object.keys(s.players || {}).length,
    hasPass: !!s.password, createdAt: s.createdAt
  }));
  res.json({ servers: list });
});

app.post('/api/servers/create', (req, res) => {
  const { name, hostName, hostCode, password, world } = req.body || {};
  const id = 'SRV-' + Math.random().toString(36).slice(2, 7).toUpperCase();
  const server = {
    id,
    name: (name || 'Server Ambox').slice(0, 24),
    hostName: hostName || 'Host',
    hostCode: hostCode || 'GUEST',
    password: password || '',
    world: world || { worldName: 'Kota Senja', seed: 1337, time: 'sunset', density: 70, baseX: 0, baseZ: -20 },
    players: {},
    createdAt: Date.now()
  };
  db.servers[id] = server;
  saveDB();
  res.json({ server });
});

// ===== SOCKET.IO =====
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: '*' } });

const livePlayers = new Map();

io.on('connection', (socket) => {
  console.log('Socket connected', socket.id);

  socket.on('auth', (data) => {
    const code = data?.friendCode || 'GUEST';
    const key = db.codes[code];
    const u = key ? db.users[key] : null;
    if (u) u.socketId = socket.id;
    socket.data.friendCode = code;
    socket.data.username = u ? u.username : (data?.name || 'Player');
  });

  socket.on('joinServer', ({ serverId, playerName, friendCode }) => {
    let srv = db.servers[serverId];
    if (!srv) {
      // auto-create default room
      const id = serverId || 'MAIN';
      srv = {
        id, name: 'Kota Utama Ambox', hostName: 'System', hostCode: 'SYS',
        password: '', world: { worldName: 'Kota Senja', seed: 1337, time: 'sunset', density: 70, baseX: 0, baseZ: -20 },
        players: {}, createdAt: Date.now()
      };
      db.servers[id] = srv;
      saveDB();
    }

    socket.join(srv.id);
    socket.data.serverId = srv.id;
    socket.data.username = playerName || socket.data.username || 'Player';
    socket.data.friendCode = friendCode || socket.data.friendCode || 'GUEST';

    const pData = {
      id: socket.id,
      name: socket.data.username,
      friendCode: socket.data.friendCode,
      x: srv.world.baseX || 0,
      y: 0,
      z: (srv.world.baseZ || -20) + 3,
      yaw: 0, hp: 100, inVehicle: false, anim: 0
    };
    srv.players[socket.id] = pData;
    livePlayers.set(socket.id, pData);

    socket.emit('serverJoined', {
      server: { id: srv.id, name: srv.name, world: srv.world, hostCode: srv.hostCode },
      selfId: socket.id,
      players: Object.values(srv.players)
    });
    socket.to(srv.id).emit('playerJoin', pData);
    saveDB();
  });

  socket.on('move', (data) => {
    const sid = socket.data.serverId;
    if (!sid || !db.servers[sid]) return;
    const p = db.servers[sid].players[socket.id];
    if (!p) return;
    p.x = data.x; p.y = data.y; p.z = data.z;
    p.yaw = data.yaw || 0;
    p.inVehicle = !!data.inVehicle;
    p.anim = data.anim || 0;
    socket.to(sid).emit('playerMove', data);
  });

  socket.on('shoot', (data) => {
    const sid = socket.data.serverId;
    if (!sid) return;
    socket.to(sid).emit('playerShoot', { id: socket.id, ...data });
  });

  socket.on('hit', ({ targetId, damage, dir }) => {
    const sid = socket.data.serverId;
    if (!sid || !db.servers[sid]) return;
    const target = db.servers[sid].players[targetId];
    if (!target) return;
    target.hp -= damage;
    io.to(targetId).emit('takeDamage', { from: socket.id, hp: target.hp });
    if (target.hp <= 0) {
      target.hp = 100;
      io.to(sid).emit('playerDied', {
        id: targetId,
        killer: socket.id,
        dir: dir || { x: 0, y: 1, z: 0 }
      });
    }
  });

  socket.on('spawnRagdoll', ({ x, y, z, dir, shirtColor, name }) => {
    const sid = socket.data.serverId;
    if (sid) socket.to(sid).emit('remoteRagdoll', { x, y, z, dir, shirtColor, name });
  });

  socket.on('explosion', ({ x, y, z }) => {
    const sid = socket.data.serverId;
    if (sid) socket.to(sid).emit('remoteExplosion', { x, y, z });
  });

  socket.on('chat', (msg) => {
    const sid = socket.data.serverId;
    if (!sid || !msg) return;
    io.to(sid).emit('chatMsg', {
      name: socket.data.username || 'Player',
      text: String(msg).slice(0, 90)
    });
  });

  socket.on('friendNotify', ({ targetCode, text }) => {
    const tk = db.codes[targetCode];
    if (!tk) return;
    const tu = db.users[tk];
    if (tu?.socketId) io.to(tu.socketId).emit('friendNotify', { text });
  });

  socket.on('disconnect', () => {
    const sid = socket.data.serverId;
    if (sid && db.servers[sid]) {
      delete db.servers[sid].players[socket.id];
      socket.to(sid).emit('playerLeave', socket.id);
      saveDB();
    }
    livePlayers.delete(socket.id);
  });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => console.log(`Ambox Server v4: http://localhost:${PORT}`));