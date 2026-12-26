import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';

const app = express();
app.get('/', (req, res) => res.send('Ambox server aktif'));

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

const players = new Map();

io.on('connection', (socket) => {
  const name = 'Player' + Math.floor(Math.random() * 900 + 100);
  players.set(socket.id, {
    x: 0, y: 0, z: 0, rotY: 0, name, hp: 100,
    inVehicle: false, vehicleIdx: null, wanted: 0
  });

  socket.emit('init', { id: socket.id, players: [...players.entries()] });
  socket.broadcast.emit('playerJoin', [socket.id, players.get(socket.id)]);

  socket.on('move', (data) => {
    const p = players.get(socket.id);
    if (!p) return;
    p.x = data.x; p.y = data.y; p.z = data.z;
    p.rotY = data.rotY || 0;
    p.inVehicle = !!data.inVehicle;
    p.vehicleIdx = data.vehicleIdx ?? null;
    socket.broadcast.emit('playerMove', [socket.id, data]);
  });

  socket.on('shoot', (data) => {
    socket.broadcast.emit('playerShoot', [socket.id, data]);
  });

  socket.on('hit', (data) => {
    // data: { targetId, damage }
    const target = players.get(data.targetId);
    if (target) {
      target.hp -= data.damage;
      io.to(data.targetId).emit('takeDamage', {
        from: socket.id, damage: data.damage, hp: target.hp
      });
      if (target.hp <= 0) {
        target.hp = 100;
        target.x = 0; target.y = 0; target.z = 0;
        io.emit('playerDied', { id: data.targetId, killer: socket.id });
      }
    }
  });

  socket.on('missionComplete', (missionId) => {
    io.emit('missionDone', { id: socket.id, missionId });
  });

  socket.on('disconnect', () => {
    players.delete(socket.id);
    io.emit('playerLeave', socket.id);
  });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => console.log(`Ambox server: http://localhost:${PORT}`));