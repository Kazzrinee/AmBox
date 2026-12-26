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
  const name = (socket.handshake.query.name || 'Player').slice(0, 16);
  players.set(socket.id, {
    x: 0, y: 0, z: 0, yaw: 0, name, hp: 100, inVehicle: false
  });

  socket.emit('init', { id: socket.id, players: [...players.entries()] });
  socket.broadcast.emit('playerJoin', [socket.id, players.get(socket.id)]);

  socket.on('move', data => {
    const p = players.get(socket.id);
    if (!p) return;
    p.x = data.x; p.y = data.y; p.z = data.z;
    p.yaw = data.yaw || 0;
    p.inVehicle = !!data.inVehicle;
    socket.broadcast.emit('playerMove', [socket.id, data]);
  });

  socket.on('shoot', data => {
    socket.broadcast.emit('playerShoot', [socket.id, data]);
  });

  socket.on('hit', data => {
    const target = players.get(data.targetId);
    if (!target) return;
    target.hp -= data.damage;
    io.to(data.targetId).emit('takeDamage', {
      from: socket.id, damage: data.damage, hp: target.hp
    });
    if (target.hp <= 0) {
      const killer = players.get(socket.id);
      const dir = killer
        ? { x: target.x - killer.x, y: 0, z: target.z - killer.z }
        : { x: 0, y: 0, z: 1 };
      io.emit('playerDied', { id: data.targetId, killer: socket.id, dir });
      target.hp = 100;
      target.x = 0; target.y = 0; target.z = 0;
      setTimeout(() => {
        if (players.has(data.targetId)) {
          io.emit('playerRespawn', [data.targetId, { ...target }]);
        }
      }, 2200);
    }
  });

  socket.on('missionComplete', missionId => {
    io.emit('missionDone', { id: socket.id, missionId });
  });

  socket.on('disconnect', () => {
    players.delete(socket.id);
    io.emit('playerLeave', socket.id);
  });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => console.log(`Ambox server: http://localhost:${PORT}`));