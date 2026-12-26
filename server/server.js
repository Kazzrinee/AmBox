import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';

const app = express();
app.use(express.static('public'));

const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: '*' } });

const players = new Map();

io.on('connection', (socket) => {
  const name = 'Player' + Math.floor(Math.random() * 900 + 100);
  players.set(socket.id, {
    x: 0, y: 0, z: 0, rotY: 0, name, hp: 100,
    inVehicle: false, vehicleIdx: null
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

  socket.on('missionComplete', (missionId) => {
    io.emit('missionDone', { id: socket.id, missionId });
  });

  socket.on('disconnect', () => {
    players.delete(socket.id);
    io.emit('playerLeave', socket.id);
  });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => console.log(`Server: http://localhost:${PORT}`));