import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { io as createSocket } from 'socket.io-client';

async function reservePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

function once(socket, event, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error('Timed out waiting for ' + event));
    }, timeoutMs);
    const onEvent = (...args) => {
      clearTimeout(timer);
      resolve(...args);
    };
    socket.once(event, onEvent);
  });
}

async function connect(url) {
  const socket = createSocket(url, { transports: ['websocket'], reconnection: false, timeout: 5000 });
  await once(socket, 'connect');
  return socket;
}

const port = await reservePort();
const dataDir = await mkdtemp(path.join(os.tmpdir(), 'ambox-room-capacity-'));
const server = spawn(process.execPath, ['server.js'], {
  cwd: path.resolve('..', 'server'),
  env: { ...process.env, PORT: String(port), AMBOX_DATA_DIR: dataDir, NODE_ENV: 'test' },
  stdio: ['ignore', 'pipe', 'pipe']
});
const logs = [];
server.stdout.on('data', chunk => logs.push(String(chunk)));
server.stderr.on('data', chunk => logs.push(String(chunk)));
const url = 'http://127.0.0.1:' + port;
const sockets = [];

try {
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    if (server.exitCode !== null) throw new Error('Backend exited early: ' + logs.join(''));
    try {
      const response = await fetch(url + '/health');
      if (response.ok) { ready = true; break; }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.equal(ready, true, 'backend should become healthy');

  const host = await connect(url); sockets.push(host);
  const created = once(host, 'worldCreated');
  const hostJoined = once(host, 'roomJoined');
  host.emit('createWorld', { name: 'Capacity Test', maxPlayers: 2 });
  const world = await created;
  await hostJoined;

  const guest = await connect(url); sockets.push(guest);
  const guestJoined = once(guest, 'roomJoined');
  guest.emit('joinWorld', { code: world.code });
  await guestJoined;

  const invalidAbility = once(guest, 'gameplayError');
  guest.emit('useAbility', { ability: 'admin_override', extra: 'ignored' });
  // Invalid ability payloads are rejected silently and are not relayed to peers.
  const abilityRejected = await Promise.race([
    invalidAbility.then(() => true),
    new Promise(resolve => setTimeout(() => resolve(false), 150))
  ]);
  assert.equal(abilityRejected, false, 'invalid ability names must not produce an accepted gameplay event');

  const invalidShotSeen = new Promise(resolve => {
    const onShot = () => { host.off('playerShoot', onShot); resolve(true); };
    host.on('playerShoot', onShot);
    guest.emit('shoot', { x: 0, y: 0, z: 0, dx: 99, dy: 0, dz: 0 });
    setTimeout(() => { host.off('playerShoot', onShot); resolve(false); }, 150);
  });
  assert.equal(await invalidShotSeen, false, 'malformed shot direction must not be broadcast');

  const validShot = once(host, 'playerShoot');
  guest.emit('shoot', { x: 0, y: 0, z: 0, dx: 1, dy: 0, dz: 0, extra: 'discarded' });
  const shotPayload = await validShot;
  assert.deepEqual(shotPayload[1], { x: 0, y: 0, z: 0, dx: 1, dy: 0, dz: 0 },
    'valid shot should be relayed using only validated fields');

  const fullGuest = await connect(url); sockets.push(fullGuest);
  const fullError = once(fullGuest, 'joinError');
  fullGuest.emit('joinWorld', { code: world.code });
  assert.equal(await fullError, 'Server penuh', 'server should reject joins after reaching maxPlayers');

  const roomList = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for roomsList')), 5000);
    host.once('roomsList', rooms => {
      clearTimeout(timer);
      resolve(rooms);
    });
    host.emit('joinWorld', { code: world.code });
  });
  assert.equal(roomList.find(room => room.code === world.code)?.players, 2,
    'full room should never exceed its configured player count');

  const deniedUpdate = once(fullGuest, 'worldError');
  fullGuest.emit('updateWorld', { code: world.code, name: 'Hijacked World' });
  assert.match(await deniedUpdate, /pemilik akun/i, 'unauthenticated clients must not edit worlds');
  const deniedDelete = once(fullGuest, 'worldError');
  fullGuest.emit('deleteWorld', { code: world.code });
  assert.match(await deniedDelete, /pemilik akun/i, 'unauthenticated clients must not delete worlds');

  guest.disconnect();
  sockets.splice(sockets.indexOf(guest), 1);
  const replacement = await connect(url); sockets.push(replacement);
  const replacementJoined = once(replacement, 'roomJoined');
  replacement.emit('joinWorld', { code: world.code });
  await replacementJoined;

  console.log('AmBox backend smoke tests passed: room capacity and slot recovery.');
} finally {
  for (const socket of sockets) socket.disconnect();
  server.kill('SIGTERM');
  await new Promise(resolve => {
    if (server.exitCode !== null) return resolve();
    server.once('exit', resolve);
    setTimeout(resolve, 3000);
  });
  await rm(dataDir, { recursive: true, force: true });
}
