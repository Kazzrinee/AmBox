import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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

function expectNoEvent(socket, event, timeoutMs = 180) {
  return new Promise(resolve => {
    const onEvent = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      resolve(true);
    }, timeoutMs);
    socket.once(event, onEvent);
  });
}

const port = await reservePort();
const dataDir = await mkdtemp(path.join(os.tmpdir(), 'ambox-room-capacity-'));
await writeFile(path.join(dataDir, 'ambox_profiles.json'), JSON.stringify({
  legacy: { username: 'Legacy', password: 'oldpass', code: 'AMB-LEGACY', money: 500, kills: 0, level: 1 }
}));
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

  const validCharacter = once(host, 'characterSet');
  host.emit('setCharacter', { character: 'runner' });
  assert.equal(await validCharacter, 'runner', 'server should accept a known character ID');
  const invalidCharacter = once(host, 'characterSet');
  host.emit('setCharacter', { character: '<script>alert(1)</script>' });
  assert.equal(await invalidCharacter, 'ghost', 'server should replace unknown character IDs with a safe default');
  const validCar = once(host, 'carModelSet');
  host.emit('setCarModel', { carModel: 'supra' });
  assert.equal(await validCar, 'supra', 'server should accept a known vehicle model ID');
  const invalidCar = once(host, 'carModelSet');
  host.emit('setCarModel', { carModel: '../unexpected-model' });
  assert.equal(await invalidCar, 'e30', 'server should replace unknown vehicle IDs with a safe default');

  const rttAcknowledgement = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for perfPing acknowledgement')), 5000);
    host.emit('perfPing', { clientTime: Date.now() }, acknowledgement => {
      clearTimeout(timer);
      resolve(acknowledgement);
    });
  });
  assert.equal(rttAcknowledgement?.ok, true, 'diagnostic RTT ping should receive an acknowledgement');
  assert.equal(Number.isFinite(rttAcknowledgement.serverTime), true, 'RTT acknowledgement should include server time');

  const legacyLoaded = once(host, 'profileLoaded');
  host.emit('loginProfile', { username: 'Legacy', password: 'oldpass' });
  assert.equal((await legacyLoaded).username, 'Legacy', 'existing plaintext accounts should remain able to log in');
  const sanitizedProfile = once(host, 'profileSaved');
  host.emit('saveProfile', {
    username: 'Legacy', money: 600, kills: 0, level: 1,
    unlockedCars: ['supra', '../invalid-model', 'supra'],
    character: '<script>alert(1)</script>',
    carModel: '../invalid-model'
  });
  const savedAvatar = await sanitizedProfile;
  assert.equal(savedAvatar.character, 'ghost', 'profile saves should reject unknown character IDs');
  assert.equal(savedAvatar.carModel, 'e30', 'profile saves should reject unknown vehicle model IDs');
  assert.deepEqual(savedAvatar.unlockedCars, ['supra'],
    'profile saves should keep only unique, known vehicle model IDs');

  const deniedSystemUpdate = once(host, 'worldError');
  host.emit('updateWorld', { code: 'HILL01', name: 'System World Takeover' });
  assert.match(await deniedSystemUpdate, /pemilik akun/i,
    'system worlds must not be editable by ordinary authenticated players');
  const systemWorldJoined = once(host, 'roomJoined');
  host.emit('joinWorld', { code: 'HILL01' });
  const systemWorld = await systemWorldJoined;
  assert.equal(systemWorld.name, 'Hillside Anime Town',
    'rejected system-world updates must not change saved world data');
  host.emit('leaveWorld');


  for (const username of ['constructor', '__proto__']) {
    const denied = once(host, 'profileError');
    host.emit('loginProfile', { username, password: '' });
    assert.match(await denied, /Akun atau password salah/, username + ' must reject an empty password');

    const registered = once(host, 'profileSaved');
    host.emit('registerProfile', { username, password: 'safe-pass-123' });
    assert.equal((await registered).username, username, username + ' should be storable as an ordinary account key');

    const authenticated = once(host, 'profileLoaded');
    host.emit('loginProfile', { username, password: 'safe-pass-123' });
    assert.equal((await authenticated).username, username, username + ' should authenticate with its real password');
  }
  const sessionRegistered = once(host, 'profileSaved');
  host.emit('registerProfile', { username: 'sessiontest', password: 'session-test-password' });
  const sessionProfile = await sessionRegistered;
  assert.match(sessionProfile.sessionToken, /^[A-Za-z0-9_-]{43}$/,
    'successful registration should issue a high-entropy resumable session token');

  const persistedSessionProfiles = JSON.parse(await readFile(path.join(dataDir, 'ambox_profiles.json'), 'utf8'));
  const persistedSession = persistedSessionProfiles.sessiontest.sessions?.find(session =>
    session.tokenHash && session.expiresAt > Date.now()
  );
  assert.ok(persistedSession, 'server should persist the session record');
  assert.match(persistedSession.tokenHash, /^[a-f0-9]{64}$/,
    'server should persist only a SHA-256 digest for each session token');
  assert.notEqual(persistedSession.tokenHash, sessionProfile.sessionToken,
    'raw session token must never be written to the profile store');
  assert.equal(Object.hasOwn(persistedSessionProfiles.sessiontest, 'sessionToken'), false,
    'session token must not become a public or persisted profile field');

  const sessionClient = await connect(url); sockets.push(sessionClient);
  const deniedBeforeLogin = once(sessionClient, 'profileError');
  sessionClient.emit('saveProfile', { username: 'sessiontest', money: 1 });
  assert.match(await deniedBeforeLogin, /Sesi akun tidak valid/,
    'profile saves should be denied before a new socket authenticates');

  const freshLoginEvent = once(sessionClient, 'profileLoaded');
  sessionClient.emit('loginProfile', { username: 'sessiontest', password: 'session-test-password' });
  const freshSession = await freshLoginEvent;
  assert.match(freshSession.sessionToken, /^[A-Za-z0-9_-]{43}$/,
    'a separate device login should receive its own session token');
  assert.notEqual(freshSession.sessionToken, sessionProfile.sessionToken,
    'independent logins should not share the same bearer token');

  const resumeClient = await connect(url); sockets.push(resumeClient);
  const resumedProfileEvent = once(resumeClient, 'profileLoaded');
  resumeClient.emit('resumeProfile', {
    username: 'sessiontest',
    sessionToken: sessionProfile.sessionToken
  });
  const resumedProfile = await resumedProfileEvent;
  assert.equal(resumedProfile.username, 'sessiontest',
    'a valid server-issued session should restore the authenticated profile');
  assert.equal(resumedProfile.sessionToken, sessionProfile.sessionToken,
    'session resume should return the existing token so the client can keep its session');

  const resumedSave = once(resumeClient, 'profileSaved');
  resumeClient.emit('saveProfile', { username: 'sessiontest', money: 777, kills: 2, level: 3 });
  assert.equal((await resumedSave).money, 777,
    'a resumed session should be allowed to persist its own profile');
  resumeClient.disconnect();
  sockets.splice(sockets.indexOf(resumeClient), 1);

  const logoutCompleted = once(sessionClient, 'logoutComplete');
  sessionClient.emit('logoutProfile', {});
  assert.equal((await logoutCompleted).ok, true, 'logout should revoke the current session');
  const revokedSession = once(sessionClient, 'profileError');
  sessionClient.emit('resumeProfile', {
    username: 'sessiontest',
    sessionToken: freshSession.sessionToken
  });
  assert.match(await revokedSession, /Sesi berakhir atau tidak valid/,
    'a logged-out token must not restore the account');
  const revokedWrite = once(sessionClient, 'profileError');
  sessionClient.emit('saveProfile', { username: 'sessiontest', money: 1 });
  assert.match(await revokedWrite, /Sesi akun tidak valid|Sesi akun berakhir/,
    'a revoked token must not keep writing through its existing socket');

  const created = once(host, 'worldCreated');
  const hostJoined = once(host, 'roomJoined');
  host.emit('createWorld', { name: 'Capacity Test', maxPlayers: 2, mode: 'explore' });
  const world = await created;
  await hostJoined;
  assert.equal(world.mode, 'explore', 'server should accept Explorer mode when creating a world');
  const createCooldown = once(host, 'worldError');
  host.emit('createWorld', { name: 'Spam World' });
  assert.match(await createCooldown, /15 detik/i, 'world creation should have a per-player cooldown');

  const ownerUpdated = once(host, 'worldUpdated');
  host.emit('updateWorld', { code: world.code, name: 'Capacity Test Updated', mode: 'storyline' });
  const updatedWorld = await ownerUpdated;
  assert.equal(updatedWorld.name, 'Capacity Test Updated',
    'the authenticated owner should still be able to edit their own world');
  assert.equal(updatedWorld.mode, 'storyline', 'server should accept valid mode changes on owned worlds');

  const guest = await connect(url); sockets.push(guest);
  const guestProfile = once(guest, 'profileLoaded');
  guest.emit('loginProfile', { username: 'constructor', password: 'safe-pass-123' });
  const inviteeProfile = await guestProfile;
  const watchedFriendStatus = once(host, 'friendStatus');
  host.emit('watchFriend', { code: inviteeProfile.code });
  const watchedStatus = await watchedFriendStatus;
  assert.equal(watchedStatus.code, inviteeProfile.code);
  assert.equal(watchedStatus.online, true, 'friend presence should be delivered to an authenticated watcher');
  assert.equal(watchedStatus.roomCode, null, 'friend presence should not invent a room before the friend joins one');
  const remainingSessionOnline = once(guest, 'friendStatus');
  guest.emit('watchFriend', { code: sessionProfile.code });
  const remainingSessionStatus = await remainingSessionOnline;
  assert.equal(remainingSessionStatus.online, true,
    'logging out one device session must not hide another active session for the same account');

  const friendInvite = once(guest, 'friendInvite');
  host.emit('inviteFriend', { code: inviteeProfile.code, roomCode: world.code });
  const invitePayload = await friendInvite;
  assert.equal(invitePayload.roomCode, world.code, 'friend invites should target the sender current room');
  assert.match(invitePayload.fromCode, /^[A-Z0-9-]{4,12}$/, 'invite should identify the authenticated sender');

  const wrongRoomInvite = expectNoEvent(guest, 'friendInvite');
  host.emit('inviteFriend', { code: inviteeProfile.code, roomCode: 'HILL01' });
  assert.equal(await wrongRoomInvite, true, 'players should only invite friends to their current room');
  const rateLimitedInvite = expectNoEvent(guest, 'friendInvite');
  host.emit('inviteFriend', { code: inviteeProfile.code, roomCode: world.code });
  assert.equal(await rateLimitedInvite, true, 'friend invites should be rate limited per sender');

  const fullGuest = await connect(url); sockets.push(fullGuest);
  const firstHostChat = once(host, 'roomChatMessage');
  host.emit('sendRoomMessage', { text: 'Welcome to this room' });
  const firstMessage = await firstHostChat;
  assert.equal(firstMessage.text, 'Welcome to this room');
  assert.match(firstMessage.senderCode, /^AMB-[A-Z0-9]{4}$/,
    'room messages should carry the authenticated sender code for local mute controls');

  const guestHistory = once(guest, 'roomChatHistory');
  const guestJoined = once(guest, 'roomJoined');
  guest.emit('joinWorld', { code: world.code });
  await guestJoined;
  const friendRoomStatus = once(host, 'friendStatus');
  const hostRoomRefresh = once(host, 'roomJoined');
  host.emit('joinWorld', { code: world.code });
  await hostRoomRefresh;
  assert.equal((await friendRoomStatus).roomCode, world.code,
    'watchers should receive the friend room after a room join');
  const history = await guestHistory;
  assert.equal(history.length, 1, 'new room members should receive the bounded room chat history');
  assert.equal(history[0].text, 'Welcome to this room');

  const isolatedMessage = expectNoEvent(fullGuest, 'roomChatMessage');
  const guestChat = once(host, 'roomChatMessage');
  guest.emit('sendRoomMessage', { text: '<img src=x onerror=alert(1)> room text' });
  const guestMessage = await guestChat;
  assert.equal(guestMessage.senderId, guest.id);
  assert.equal(guestMessage.text, '<img src=x onerror=alert(1)> room text',
    'chat should preserve plain text for safe textContent rendering, not interpret HTML');
  assert.equal(await isolatedMessage, true, 'room chat must never reach clients outside that room');

  const tooLongChat = once(guest, 'roomChatError');
  guest.emit('sendRoomMessage', { text: 'x'.repeat(181) });
  assert.match(await tooLongChat, /1–180/i, 'server should reject oversized chat messages');
  const chatCooldown = once(guest, 'roomChatError');
  guest.emit('sendRoomMessage', { text: 'rate test' });
  assert.match(await chatCooldown, /tunggu/i, 'room chat should enforce a per-player send cooldown');

  const joinCooldown = once(guest, 'joinError');
  guest.emit('joinWorld', { code: 'HILL01' });
  assert.match(await joinCooldown, /tunggu/i, 'rapid room switching should be rate limited');

  const validMove = once(host, 'playerMove');
  guest.emit('move', { x: 5, y: 0, z: 0, yaw: 0, inVehicle: false, carModel: 'e30' });
  const [movingPlayerId, validMovePayload] = await validMove;
  assert.equal(movingPlayerId, guest.id);
  assert.equal(validMovePayload.x, 5, 'server should relay a valid nearby player position');

  await new Promise(resolve => setTimeout(resolve, 40));
  const teleportRejected = expectNoEvent(host, 'playerMove');
  guest.emit('move', { x: 120, y: 0, z: 0, yaw: 0, inVehicle: false, carModel: 'e30' });
  assert.equal(await teleportRejected, true, 'server should reject implausible position jumps');

  const boundsRejected = expectNoEvent(host, 'playerMove');
  guest.emit('move', { x: 700, y: 0, z: 0, yaw: 0, inVehicle: false, carModel: 'e30' });
  assert.equal(await boundsRejected, true, 'server should reject positions outside world bounds');

  const recoveredMove = once(host, 'playerMove');
  guest.emit('move', { x: 7, y: 0, z: 0, yaw: Math.PI * 101, inVehicle: false });
  const [, recoveredPayload] = await recoveredMove;
  assert.equal(recoveredPayload.x, 7, 'valid movement should resume after rejected payloads');
  assert.equal(Math.abs(recoveredPayload.yaw) <= Math.PI, true, 'server should normalize large finite yaw values');

  const privacyNoLeak = expectNoEvent(fullGuest, 'friendStatus');
  const guestRoomRefresh = once(guest, 'roomJoined');
  guest.emit('joinWorld', { code: world.code });
  await guestRoomRefresh;
  assert.equal(await privacyNoLeak, true,
    'friend presence must not be broadcast to clients that do not watch the friend');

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

  const shotReceived = once(host, 'playerShoot');
  guest.emit('shoot', { x: 1, y: 2, z: 3, dx: 0, dy: 0, dz: -1, injected: 'ignored' });
  const [shooterId, shotPayload] = await shotReceived;
  assert.equal(shooterId, guest.id);
  assert.deepEqual(shotPayload, { x: 1, y: 2, z: 3, dx: 0, dy: 0, dz: -1 },
    'server should forward only validated shot coordinates');

  const abilityReceived = once(host, 'playerAbility');
  guest.emit('useAbility', { ability: 'jett', x: 4, y: 5, z: 6, injected: 'ignored' });
  const [abilityUserId, abilityPayload] = await abilityReceived;
  assert.equal(abilityUserId, guest.id);
  assert.deepEqual(abilityPayload, { ability: 'jett', x: 4, y: 5, z: 6 },
    'server should forward only validated ability fields');

  const deniedUpdate = once(fullGuest, 'worldError');
  fullGuest.emit('updateWorld', { code: world.code, name: 'Hijacked World' });
  assert.match(await deniedUpdate, /pemilik akun/i, 'unauthenticated clients must not edit worlds');
  const deniedDelete = once(fullGuest, 'worldError');
  fullGuest.emit('deleteWorld', { code: world.code });
  assert.match(await deniedDelete, /pemilik akun/i, 'unauthenticated clients must not delete worlds');

  const friendOffline = once(host, 'friendStatus');
  guest.disconnect();
  const offlineStatus = await friendOffline;
  assert.equal(offlineStatus.code, inviteeProfile.code);
  assert.equal(offlineStatus.online, false, 'watchers should receive a private offline status on disconnect');
  sockets.splice(sockets.indexOf(guest), 1);
  const replacement = await connect(url); sockets.push(replacement);
  const replacementJoined = once(replacement, 'roomJoined');
  replacement.emit('joinWorld', { code: world.code });
  await replacementJoined;

  const hostile = await connect(url); sockets.push(hostile);
  const payloadEvents = ['authenticateProfile', 'registerProfile', 'loginProfile', 'resumeProfile', 'logoutProfile',
    'fetchProfile', 'saveProfile', 'lookupFriend', 'watchFriend', 'inviteFriend', 'createWorld', 'updateWorld', 'deleteWorld', 'joinWorld',
    'sendRoomMessage', 'requestRoomChatHistory',
    'setCharacter', 'setCarModel', 'move', 'shoot', 'useAbility', 'hit'];
  const unprintable = { toString: null, valueOf: null };
  for (const event of payloadEvents) {
    hostile.emit(event);
    for (const payload of [null, 1, 'x', [], { code: unprintable, username: unprintable, name: unprintable }]) {
      hostile.emit(event, payload);
    }
  }
  hostile.emit('missionComplete');
  for (const payload of [null, 1, {}, []]) hostile.emit('missionComplete', payload);
  const noRoomChatError = once(hostile, 'roomChatError');
  hostile.emit('sendRoomMessage', { text: 'outside room' });
  assert.match(await noRoomChatError, /Masuk ke server/i,
    'players must join a room before sending chat messages');
  const stillServing = once(hostile, 'roomJoined');
  hostile.emit('joinWorld', { code: 'HILL01' });
  await stillServing;
  assert.equal(server.exitCode, null, 'malformed payloads must not stop the server');

  const corruptDir = await mkdtemp(path.join(os.tmpdir(), 'ambox-corrupt-profile-'));
  const corruptFile = path.join(corruptDir, 'ambox_profiles.json');
  const corruptContents = '{ invalid profile json; preserve this file';
  await writeFile(corruptFile, corruptContents, 'utf8');
  const corruptPort = await reservePort();
  const corruptServer = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve('..', 'server'),
    env: { ...process.env, PORT: String(corruptPort), AMBOX_DATA_DIR: corruptDir, NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const corruptLogs = [];
  corruptServer.stdout.on('data', chunk => corruptLogs.push(String(chunk)));
  corruptServer.stderr.on('data', chunk => corruptLogs.push(String(chunk)));
  let corruptSocket;
  try {
    const corruptUrl = 'http://127.0.0.1:' + corruptPort;
    let corruptReady = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      if (corruptServer.exitCode !== null) throw new Error('Corrupt-data backend exited: ' + corruptLogs.join(''));
      try {
        const response = await fetch(corruptUrl + '/health');
        if (response.ok) { corruptReady = true; break; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert.equal(corruptReady, true, 'backend should remain available when profile JSON is corrupt');
    corruptSocket = await connect(corruptUrl);
    const storageError = once(corruptSocket, 'profileError');
    corruptSocket.emit('registerProfile', { username: 'newaccount', password: 'valid-test-password' });
    assert.match(await storageError, /penyimpanan profil bermasalah/i);
    assert.equal(await readFile(corruptFile, 'utf8'), corruptContents,
      'corrupt profile file must remain byte-for-byte unchanged');
  } finally {
    corruptSocket?.disconnect();
    corruptServer.kill('SIGTERM');
    await new Promise(resolve => {
      if (corruptServer.exitCode !== null) return resolve();
      corruptServer.once('exit', resolve);
      setTimeout(resolve, 3000);
    });
    await rm(corruptDir, { recursive: true, force: true });
  }

  console.log('AmBox backend smoke tests passed: server sessions, profile auth, room capacity, slot recovery, and corrupt profile preservation.');
} finally {
  for (const socket of sockets) socket.disconnect();
  server.kill('SIGTERM');
  await new Promise(resolve => {
    if (server.exitCode !== null) return resolve();
    server.once('exit', resolve);
    setTimeout(resolve, 3000);
  });
  const savedProfiles = JSON.parse(await readFile(path.join(dataDir, 'ambox_profiles.json'), 'utf8'));
  assert.equal(Object.hasOwn(savedProfiles, 'constructor'), true, 'constructor account should persist as an own key');
  assert.equal(Object.hasOwn(savedProfiles, '__proto__'), true, '__proto__ account should persist as an own key');
  assert.equal(savedProfiles.legacy.username, 'Legacy', 'legacy profile data should remain present');
  await rm(dataDir, { recursive: true, force: true });
}
