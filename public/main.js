import * as THREE from 'three';

// ================= KONFIGURASI BACKEND =================
// Ganti dengan URL Railway setelah deploy server:
// const BACKEND_URL = 'https://ambox-server.up.railway.app';
const BACKEND_URL = 'ambox-production.up.railway.app';

const $ = (id) => document.getElementById(id);

// ================= ERROR OVERLAY =================
function showError(msg) {
  console.error('Ambox error:', msg);
  let el = $('error-overlay');
  if (!el) {
    el = document.createElement('div');
    el.id = 'error-overlay';
    el.style.cssText =
      'position:fixed;top:0;left:0;right:0;z-index:9999;background:rgba(180,0,0,.95);' +
      'color:#fff;padding:10px;font:11px monospace;white-space:pre-wrap;max-height:35vh;overflow:auto;';
    document.body.appendChild(el);
  }
  el.textContent = '⚠ ' + msg;
  el.style.display = 'block';
}
window.addEventListener('error', e => showError(e.error?.message || e.message || 'Error'));
window.addEventListener('unhandledrejection', e => showError(e.reason?.message || String(e.reason)));

// ================= UTIL =================
function mulberry32(a) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);

function showToast(text, duration = 2200) {
  const box = $('toast-box');
  if (!box) return;
  const div = document.createElement('div');
  div.className = 'toast';
  div.textContent = text;
  box.appendChild(div);
  setTimeout(() => {
    div.style.opacity = '0';
    setTimeout(() => div.remove(), 260);
  }, duration);
}

function addKillfeed(text) {
  const kf = $('killfeed');
  if (!kf) return;
  const row = document.createElement('div');
  row.className = 'kf-row';
  row.textContent = text;
  kf.prepend(row);
  while (kf.children.length > 5) kf.lastChild.remove();
  setTimeout(() => {
    row.style.opacity = '0';
    setTimeout(() => row.remove(), 300);
  }, 4000);
}

function randomServerCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c = '';
  for (let i = 0; i < 6; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return c;
}

// ================= KARAKTER =================
const CHARACTERS = {
  ghost: {
    id: 'ghost', name: 'Ghost', icon: '👻',
    desc: 'Spesialis senyap', hp: 100, speedMul: 1.0, dmgMul: 1.15,
    ability: { name: 'Silent Step', cd: 12, duration: 3.5, desc: 'Tak terlihat NPC 3.5s' }
  },
  tank: {
    id: 'tank', name: 'Tank', icon: '🛡️',
    desc: 'Benteng hidup', hp: 150, speedMul: 0.85, dmgMul: 1.0,
    ability: { name: 'Iron Skin', cd: 15, duration: 5, desc: 'Kurangi damage 70% 5s' }
  },
  runner: {
    id: 'runner', name: 'Runner', icon: '⚡',
    desc: 'Kilat', hp: 80, speedMul: 1.35, dmgMul: 0.9,
    ability: { name: 'Sprint', cd: 8, duration: 2.5, desc: 'Kecepatan 2.2x selama 2.5s' }
  },
  medic: {
    id: 'medic', name: 'Medic', icon: '⚕️',
    desc: 'Penyembuh', hp: 110, speedMul: 1.0, dmgMul: 0.95,
    ability: { name: 'Self Heal', cd: 20, duration: 0, desc: '+40 HP instan' }
  }
};

// ================= STATE =================
let scene, camera, renderer, clock;
let localRig, localPlayer;
let remotePlayers = new Map();
let socket = null;
let socketConnecting = false;
let mode = 'local';
let gameMode = 'free'; // free | storyline | sandbox
let characterId = 'ghost';
let selectedModeCard = 'free';

let worldConfig = {
  code: randomServerCode(),
  name: 'Ambox World',
  seed: 1337,
  theme: 'sunset',
  density: 1,
  gravity: 22,
  pvp: true,
  cops: true,
  ragdoll: true,
  mode: 'free',
  maxPlayers: 16,
  creator: ''
};
let currentRoomInfo = null;
let rng = mulberry32(1337);
let gameStarted = false;
let gameLoopRunning = false;

let money = 500, hp = 100, maxHp = 100, armor = 0, speedMultiplier = 1, kills = 0, level = 1;
let dead = false, deadTimer = 0, cameraRoll = 0;
let storyPaused = false;

let unlockedWeapons = ['pistol'];
let currentWeaponIdx = 0;
const WEAPONS = {
  pistol:  { key: 'pistol',  name: 'Pistol',  magSize: 15, ammo: 15, reserve: 120, dmg: 35, rof: 0.22, spread: 0.008, recoil: 0.55, auto: false, pellets: 1 },
  smg:     { key: 'smg',     name: 'SMG',     magSize: 35, ammo: 35, reserve: 210, dmg: 22, rof: 0.075, spread: 0.018, recoil: 0.32, auto: true, pellets: 1 },
  shotgun: { key: 'shotgun', name: 'Shotgun', magSize: 6,  ammo: 6,  reserve: 48,  dmg: 26, rof: 0.75, spread: 0.055, recoil: 1.25, auto: false, pellets: 7 }
};
let reloading = false, reloadTimer = 0, adsActive = false, lastShotTime = 0;

let abilityCd = 0;
let abilityActive = 0;
let abilityBuff = {};

let currentMission = null;
let missionMarkers = [];
let keys = {};
let vehicles = [], nearVehicle = null, inVehicle = null;
let wantedLevel = 0, wantedTimer = 0, policeUnits = [], policeOfficers = [];
let npcs = [], barrels = [], pickups = [];
let tracers = [], particles = [], casings = [], ragdolls = [];

let yaw = 0, pitch = 0, lookDeltaX = 0, lookDeltaY = 0;
let mouseDown = false, touchShoot = false;
let joyVec = { x: 0, y: 0 };
let playerBob = 0, recoil = 0, reloadAnim = 0;
let isTouchDevice = false;
let minimapCtx, audioCtx;
let viewRoot, muzzleFlashMesh, muzzleLight, viewMag, gunGroup;
let envTex, worldGroup, sunLight, hemiLight, lightningTimer = 0;

// ================= STORAGE & AKUN =================
const STORAGE = {
  ACCOUNTS: 'ambox_accounts_v5',
  CURRENT: 'ambox_current_user_v5',
  FRIENDS: 'ambox_friends_v5',
  LOCAL_WORLDS: 'ambox_local_worlds_v5',
  CHAR: 'ambox_character_v5'
};

let currentUser = null;
let friendsList = [];
let localWorlds = [];
let onlinePresence = [];

function loadAccounts() { try { return JSON.parse(localStorage.getItem(STORAGE.ACCOUNTS) || '{}'); } catch { return {}; } }
function saveAccounts(a) { localStorage.setItem(STORAGE.ACCOUNTS, JSON.stringify(a)); }
function loadCurrentUser() { try { currentUser = JSON.parse(localStorage.getItem(STORAGE.CURRENT) || 'null'); } catch { currentUser = null; } }
function saveCurrentUser() {
  if (currentUser) localStorage.setItem(STORAGE.CURRENT, JSON.stringify(currentUser));
  else localStorage.removeItem(STORAGE.CURRENT);
}
function loadFriends() { try { friendsList = JSON.parse(localStorage.getItem(STORAGE.FRIENDS) || '[]'); } catch { friendsList = []; } }
function saveFriends() { localStorage.setItem(STORAGE.FRIENDS, JSON.stringify(friendsList)); }
function loadLocalWorlds() { try { localWorlds = JSON.parse(localStorage.getItem(STORAGE.LOCAL_WORLDS) || '[]'); } catch { localWorlds = []; } }
function saveLocalWorlds() { localStorage.setItem(STORAGE.LOCAL_WORLDS, JSON.stringify(localWorlds)); }
function loadCharacterChoice() {
  const c = localStorage.getItem(STORAGE.CHAR);
  if (c && CHARACTERS[c]) characterId = c;
}
function saveCharacterChoice() { localStorage.setItem(STORAGE.CHAR, characterId); }

function generateFriendCode(username) {
  let hash = 0;
  for (let i = 0; i < username.length; i++) {
    hash = ((hash << 5) - hash) + username.charCodeAt(i);
    hash |= 0;
  }
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let n = Math.abs(hash) + 7919;
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += chars[n % chars.length];
    n = Math.floor(n / chars.length) + 13;
  }
  return 'AMB-' + out;
}

function createAccount(username, password) {
  const uname = username.trim();
  if (uname.length < 3) return { ok: false, msg: 'Username minimal 3 karakter' };
  if (password.length < 3) return { ok: false, msg: 'Password minimal 3 karakter' };
  const accounts = loadAccounts();
  if (accounts[uname.toLowerCase()]) return { ok: false, msg: 'Username sudah dipakai' };
  const user = {
    username: uname,
    password: btoa(password),
    code: generateFriendCode(uname),
    money: 500, kills: 0, level: 1,
    unlockedWeapons: ['pistol'],
    character: characterId,
    speedMultiplier: 1,
    maxHp: CHARACTERS[characterId].hp
  };
  accounts[uname.toLowerCase()] = user;
  saveAccounts(accounts);
  currentUser = user;
  saveCurrentUser();
  applyUserToGame();
  if (socket && socket.connected) {
    socket.emit('registerProfile', { username: user.username, password, code: user.code });
  }
  return { ok: true, msg: 'Akun dibuat! Kode profil: ' + user.code };
}

function loginAccount(username, password) {
  const key = username.trim().toLowerCase();
  const accounts = loadAccounts();
  const user = accounts[key];
  if (!user) return { ok: false, msg: 'Akun tidak ditemukan' };
  if (user.password !== btoa(password)) return { ok: false, msg: 'Password salah' };
  currentUser = user;
  saveCurrentUser();
  applyUserToGame();
  if (socket && socket.connected) {
    socket.emit('registerProfile', { username: user.username, password, code: user.code });
  }
  return { ok: true, msg: 'Login berhasil sebagai ' + user.username };
}

function saveUserProgress() {
  if (!currentUser) return;
  currentUser.money = money;
  currentUser.kills = kills;
  currentUser.level = level;
  currentUser.unlockedWeapons = [...unlockedWeapons];
  currentUser.character = characterId;
  currentUser.speedMultiplier = speedMultiplier;
  currentUser.maxHp = maxHp;
  const accounts = loadAccounts();
  accounts[currentUser.username.toLowerCase()] = currentUser;
  saveAccounts(accounts);
  saveCurrentUser();
  if (socket && socket.connected) {
    socket.emit('saveProfile', {
      username: currentUser.username,
      code: currentUser.code,
      money, kills, level,
      unlockedWeapons, character: characterId,
      speedMultiplier, maxHp
    });
  }
}

function applyUserToGame() {
  if (!currentUser) {
    money = 500; kills = 0; level = 1;
    unlockedWeapons = ['pistol']; speedMultiplier = 1;
    currentWeaponIdx = 0;
    return;
  }
  money = currentUser.money ?? 500;
  kills = currentUser.kills ?? 0;
  level = currentUser.level ?? 1;
  unlockedWeapons = Array.isArray(currentUser.unlockedWeapons) && currentUser.unlockedWeapons.length
    ? [...currentUser.unlockedWeapons] : ['pistol'];
  if (currentUser.character && CHARACTERS[currentUser.character]) {
    characterId = currentUser.character;
  }
  speedMultiplier = currentUser.speedMultiplier ?? 1;
  currentWeaponIdx = 0;
}

function applyCharacterStats() {
  const ch = CHARACTERS[characterId] || CHARACTERS.ghost;
  maxHp = ch.hp;
  hp = maxHp;
  armor = 0;
  speedMultiplier = ch.speedMul;
  abilityCd = 0;
  abilityActive = 0;
  abilityBuff = {};
  if ($('character-badge')) $('character-badge').textContent = `${ch.icon} ${ch.name}`;
  if ($('selected-char-name')) $('selected-char-name').textContent = ch.name;
  document.querySelectorAll('.char-card').forEach(c => {
    c.classList.toggle('active', c.dataset.char === characterId);
  });
}

function updateAccountUI() {
  const accBox = $('account-box');
  const profBox = $('profile-box');
  if (accBox && profBox) {
    if (currentUser) {
      accBox.classList.add('hidden');
      profBox.classList.remove('hidden');
      $('prof-name').textContent = currentUser.username;
      $('prof-code').textContent = currentUser.code;
      $('prof-money').textContent = money;
      $('prof-level').textContent = level;
      $('prof-kills').textContent = kills;
    } else {
      accBox.classList.remove('hidden');
      profBox.classList.add('hidden');
    }
  }
  renderFriendsUI();
}

function renderFriendsUI() {
  const box = $('friends-list');
  if (!box) return;
  if (!friendsList.length) {
    box.innerHTML = '<div style="opacity:.6">Belum ada teman. Masukkan kode AMB-XXXX.</div>';
    return;
  }
  box.innerHTML = friendsList.map(f => {
    const online = f.online ? '🟢 Online' : '⚪ Offline';
    const room = f.roomCode ? `Room: ${f.roomCode}` : '';
    return `<div class="list-row">
      <div><b>${f.username}</b> <small style="opacity:.7">${f.code}</small><br><small>${online} ${room}</small></div>
      <div style="display:flex;gap:4px">
        ${f.roomCode ? `<button class="btn-sm" data-join-friend="${f.roomCode}">Gabung</button>` : ''}
        ${f.online ? `<button class="btn-sm alt" data-invite-friend="${f.code}">Undang</button>` : ''}
      </div>
    </div>`;
  }).join('');

  box.querySelectorAll('[data-join-friend]').forEach(btn => {
    btn.addEventListener('click', () => openCodeModalForServer(btn.dataset.joinFriend, 'Gabung Room Teman'));
  });
  box.querySelectorAll('[data-invite-friend]').forEach(btn => {
    btn.addEventListener('click', () => inviteFriend(btn.dataset.inviteFriend));
  });
}

function addFriendByCode(input) {
  const code = input.trim().toUpperCase();
  if (!/^AMB-[A-Z0-9]{4}$/.test(code)) {
    showToast('Format kode salah (contoh: AMB-7K2M)');
    return;
  }
  if (currentUser && code === currentUser.code) {
    showToast('Itu kode kamu sendiri');
    return;
  }
  if (friendsList.some(f => f.code === code)) {
    showToast('Sudah ada di daftar teman');
    return;
  }
  friendsList.push({ username: 'Mencari...', code, online: false, roomCode: null });
  saveFriends();
  renderFriendsUI();
  if (socket && socket.connected) {
    socket.emit('lookupFriend', { code });
  } else {
    showToast('Teman ditambahkan (offline)');
  }
}

function inviteFriend(code) {
  if (!currentRoomInfo) {
    showToast('Buat/join room dulu untuk mengundang');
    return;
  }
  if (socket && socket.connected) {
    socket.emit('inviteFriend', { code, roomCode: currentRoomInfo.code });
    showToast('📨 Undangan dikirim');
  } else {
    showToast('Belum terhubung ke server');
  }
}

// ================= AUDIO =================
function playSynth(type) {
  if (!audioCtx) return;
  try {
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    if (type === 'shot') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(480, now);
      osc.frequency.exponentialRampToValueAtTime(55, now + 0.09);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    } else if (type === 'shotgun') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(240, now);
      osc.frequency.exponentialRampToValueAtTime(35, now + 0.2);
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    } else if (type === 'reload') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.setValueAtTime(150, now + 0.08);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    } else if (type === 'explosion') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(150, now);
      osc.frequency.exponentialRampToValueAtTime(24, now + 0.5);
      gain.gain.setValueAtTime(0.28, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
    } else if (type === 'horn') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(310, now);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    } else if (type === 'hit') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(900, now);
      osc.frequency.exponentialRampToValueAtTime(400, now + 0.05);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    } else if (type === 'ability') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(1200, now + 0.25);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    }
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.6);
  } catch {}
}

// ================= MATERIALS & TEXTURES =================
const shared = {
  skin: new THREE.MeshStandardMaterial({ color: 0xffcc99, roughness: 0.75, metalness: 0.05 }),
  pants: new THREE.MeshStandardMaterial({ color: 0x232733, roughness: 0.85 }),
  shoe: new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.9 }),
  metalDark: new THREE.MeshStandardMaterial({ color: 0x2f343c, roughness: 0.4, metalness: 0.65 }),
  metalLight: new THREE.MeshStandardMaterial({ color: 0x9aa4b0, roughness: 0.35, metalness: 0.7 }),
  gunBody: new THREE.MeshStandardMaterial({ color: 0x343a42, roughness: 0.38, metalness: 0.55 }),
  gunGrip: new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.7, metalness: 0.2 }),
  sleeve: new THREE.MeshStandardMaterial({ color: 0x25365a, roughness: 0.8 }),
  glove: new THREE.MeshStandardMaterial({ color: 0x1b1b1f, roughness: 0.8 }),
  barrelRed: new THREE.MeshStandardMaterial({ color: 0xb82e2e, roughness: 0.45, metalness: 0.35 }),
  barrelBand: new THREE.MeshStandardMaterial({ color: 0xe8c547, roughness: 0.5, metalness: 0.3 }),
  crate: new THREE.MeshStandardMaterial({ color: 0x8b6134, roughness: 0.85 })
};

function applyTheme(themeName) {
  if (!scene) return;
  if (themeName === 'sunset') {
    scene.background = new THREE.Color(0x9b4d78);
    scene.fog = new THREE.Fog(0xf08a5d, 85, 420);
    if (sunLight) { sunLight.color.setHex(0xffc078); sunLight.intensity = 2.7; }
    if (hemiLight) { hemiLight.color.setHex(0xffb37a); hemiLight.groundColor.setHex(0x3a243b); hemiLight.intensity = 0.85; }
  } else if (themeName === 'night') {
    scene.background = new THREE.Color(0x070b1a);
    scene.fog = new THREE.Fog(0x0b1226, 60, 320);
    if (sunLight) { sunLight.color.setHex(0x88aaff); sunLight.intensity = 0.95; }
    if (hemiLight) { hemiLight.color.setHex(0x334477); hemiLight.groundColor.setHex(0x111122); hemiLight.intensity = 0.5; }
  } else if (themeName === 'storm') {
    scene.background = new THREE.Color(0x261b35);
    scene.fog = new THREE.Fog(0x3a2a50, 35, 220);
    if (sunLight) { sunLight.color.setHex(0xaa99cc); sunLight.intensity = 1.15; }
    if (hemiLight) { hemiLight.color.setHex(0x665588); hemiLight.groundColor.setHex(0x221a30); hemiLight.intensity = 0.6; }
  } else {
    scene.background = new THREE.Color(0x87ceeb);
    scene.fog = new THREE.Fog(0x9cc9e8, 100, 460);
    if (sunLight) { sunLight.color.setHex(0xfff5e0); sunLight.intensity = 2.6; }
    if (hemiLight) { hemiLight.color.setHex(0xbdd7ff); hemiLight.groundColor.setHex(0x3a5f2a); hemiLight.intensity = 0.95; }
  }
}

function buildEnvironmentMap() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(
    new THREE.SphereGeometry(20, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0x88aacc, side: THREE.BackSide })
  ));
  const top = new THREE.Mesh(new THREE.SphereGeometry(4, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  top.position.set(0, 10, 0);
  envScene.add(top);
  const gnd = new THREE.Mesh(new THREE.CircleGeometry(20, 16), new THREE.MeshBasicMaterial({ color: 0x4a6a3a }));
  gnd.rotation.x = -Math.PI / 2;
  gnd.position.y = -5;
  envScene.add(gnd);
  envTex = pmrem.fromScene(envScene, 0.04).texture;
  scene.environment = envTex;
  pmrem.dispose();
}

function makeBuildingTexture(baseColor, litRatio = 0.35) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, 128, 256);
  const rows = 14, cols = 6;
  const cw = 128 / cols, ch = 256 / rows;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const lit = rng() < litRatio;
      ctx.fillStyle = lit
        ? (rng() < 0.5 ? '#ffe9a8' : '#d6ecff')
        : (rng() < 0.5 ? '#22303c' : '#2c3c4c');
      ctx.fillRect(x * cw + 3, y * ch + 3, cw - 6, ch - 7);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ================= INIT THREE =================
function initThree() {
  rng = mulberry32(Number(worldConfig.seed) || 1337);

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.04, 1800);
  camera.rotation.order = 'YXZ';

  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setSize(innerWidth, innerHeight);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  document.body.appendChild(renderer.domElement);

  clock = new THREE.Clock();
  minimapCtx = $('minimap')?.getContext('2d');

  buildEnvironmentMap();

  hemiLight = new THREE.HemisphereLight(0xbdd7ff, 0x3a5f2a, 0.9);
  scene.add(hemiLight);

  sunLight = new THREE.DirectionalLight(0xfff2dd, 2.6);
  sunLight.position.set(70, 110, 50);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.left = -110;
  sunLight.shadow.camera.right = 110;
  sunLight.shadow.camera.top = 110;
  sunLight.shadow.camera.bottom = -110;
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 320;
  sunLight.shadow.bias = -0.0004;
  scene.add(sunLight);

  applyTheme(worldConfig.theme);

  worldGroup = new THREE.Group();
  scene.add(worldGroup);

  buildWorld();
  buildLocalPlayer();
  spawnVehicles();
  if (worldConfig.cops) spawnNPCs();
  spawnBarrelsAndProps();
  spawnPickups();
  buildViewmodel();
  scene.add(camera);

  window.addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  window.addEventListener('keydown', e => {
    if (!gameStarted) return;
    const k = e.key.toLowerCase();
    keys[k] = true;
    if (k === 'f') {
      if (inVehicle) exitVehicle();
      else if (nearVehicle) enterVehicle(nearVehicle);
    }
    if (k === 'r') startReload();
    if (k === 'q') triggerAbility();
    if (k === 't') addWanted(1);
    if (k === 'h' && inVehicle) playSynth('horn');
    if (k === '1') switchWeapon(0);
    if (k === '2' && unlockedWeapons.includes('smg')) switchWeapon(unlockedWeapons.indexOf('smg'));
    if (k === '3' && unlockedWeapons.includes('shotgun')) switchWeapon(unlockedWeapons.indexOf('shotgun'));
    if (k === 'b') openShop();
  });

  window.addEventListener('keyup', e => keys[e.key.toLowerCase()] = false);

  if (!isTouchDevice) {
    renderer.domElement.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'mouse') return;
      if (document.pointerLockElement === renderer.domElement) {
        if (e.button === 0) mouseDown = true;
        if (e.button === 2) { adsActive = true; updateHUD(); }
      } else {
        renderer.domElement.requestPointerLock?.();
      }
    });
    document.addEventListener('pointerup', e => {
      if (e.pointerType === 'mouse') {
        if (e.button === 0) mouseDown = false;
        if (e.button === 2) { adsActive = false; updateHUD(); }
      }
    });
    document.addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('mousemove', e => {
      if (document.pointerLockElement === renderer.domElement) {
        const dx = e.movementX, dy = e.movementY;
        const sens = adsActive ? 0.0014 : 0.0022;
        yaw -= dx * sens;
        pitch -= dy * sens;
        pitch = clamp(pitch, -1.5, 1.5);
        lookDeltaX += dx;
        lookDeltaY += dy;
      }
    });
  }

  try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch {}
}

// ================= WORLD =================
function buildWorld() {
  while (worldGroup.children.length) {
    const ch = worldGroup.children[0];
    worldGroup.remove(ch);
  }

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1000, 1000, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0x4b8b43, roughness: 0.95, metalness: 0.02 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  worldGroup.add(ground);

  const lakeX = -60 - Math.floor(rng() * 30);
  const lakeZ = -60 - Math.floor(rng() * 30);
  const lake = new THREE.Mesh(
    new THREE.CircleGeometry(20, 36),
    new THREE.MeshStandardMaterial({ color: 0x2d7fb8, roughness: 0.1, metalness: 0.4, transparent: true, opacity: 0.9 })
  );
  lake.rotation.x = -Math.PI / 2;
  lake.position.set(lakeX, 0.08, lakeZ);
  lake.receiveShadow = true;
  worldGroup.add(lake);

  const roadMat = new THREE.MeshStandardMaterial({ color: 0x27292e, roughness: 0.88 });
  const sideMat = new THREE.MeshStandardMaterial({ color: 0x8a8d92, roughness: 0.9 });
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xe8c84a, roughness: 0.7 });
  const whiteLineMat = new THREE.MeshStandardMaterial({ color: 0xd8d8d8, roughness: 0.8 });

  const ROAD_STEP = 40, ROAD_MAX = 200;
  for (let i = -ROAD_MAX; i <= ROAD_MAX; i += ROAD_STEP) {
    const rH = new THREE.Mesh(new THREE.BoxGeometry(600, 0.16, 10), roadMat);
    rH.position.set(0, 0.08, i); rH.receiveShadow = true; worldGroup.add(rH);

    const swH1 = new THREE.Mesh(new THREE.BoxGeometry(600, 0.24, 2.2), sideMat);
    swH1.position.set(0, 0.12, i + 6.1); swH1.receiveShadow = true; worldGroup.add(swH1);
    const swH2 = swH1.clone(); swH2.position.z = i - 6.1; worldGroup.add(swH2);

    for (let x = -280; x <= 280; x += 12) {
      if (Math.abs(x % ROAD_STEP) < 7) continue;
      const d = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.03, 0.28), lineMat);
      d.position.set(x, 0.17, i); worldGroup.add(d);
    }

    const rV = new THREE.Mesh(new THREE.BoxGeometry(10, 0.16, 600), roadMat);
    rV.position.set(i, 0.08, 0); rV.receiveShadow = true; worldGroup.add(rV);

    const swV1 = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.24, 600), sideMat);
    swV1.position.set(i + 6.1, 0.12, 0); swV1.receiveShadow = true; worldGroup.add(swV1);
    const swV2 = swV1.clone(); swV2.position.x = i - 6.1; worldGroup.add(swV2);

    for (let z = -280; z <= 280; z += 12) {
      if (Math.abs(z % ROAD_STEP) < 7) continue;
      const d = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.03, 4.5), lineMat);
      d.position.set(i, 0.17, z); worldGroup.add(d);
    }

    if (Math.abs(i) <= 80) {
      for (let k = -3; k <= 3; k += 1.5) {
        const cw = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.03, 8), whiteLineMat);
        cw.position.set(i + k, 0.18, 0); worldGroup.add(cw);
      }
    }
  }

  const buildingTextures = [
    makeBuildingTexture('#6f7b8a', 0.3),
    makeBuildingTexture('#8c6f5a', 0.25),
    makeBuildingTexture('#5a6a78', 0.35),
    makeBuildingTexture('#9a8b7c', 0.2),
    makeBuildingTexture('#4f5c68', 0.4)
  ];

  for (let bx = -160; bx <= 120; bx += ROAD_STEP) {
    for (let bz = -160; bz <= 120; bz += ROAD_STEP) {
      const centerX = bx + 20, centerZ = bz + 20;
      if (Math.hypot(centerX, centerZ) < 22) continue;
      if (Math.hypot(centerX - lakeX, centerZ - lakeZ) < 25) continue;
      if (rng() > 0.72 * worldConfig.density) continue;

      const sub = rng() < 0.55 ? 1 : 2;
      for (let s = 0; s < sub; s++) {
        const w = sub === 1 ? 16 + rng() * 4 : 8 + rng() * 2;
        const d = 14 + rng() * 4;
        const h = 12 + rng() * 42;
        const texIdx = Math.floor(rng() * buildingTextures.length);
        const mat = new THREE.MeshStandardMaterial({
          map: buildingTextures[texIdx], roughness: 0.78, metalness: 0.08
        });
        const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        const offset = sub === 1 ? 0 : (s === 0 ? -5.5 : 5.5);
        b.position.set(centerX + offset, h / 2, centerZ + (rng() - 0.5) * 2);
        b.castShadow = true; b.receiveShadow = true;
        worldGroup.add(b);

        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.6, 0.6, d + 0.6),
          new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.85 })
        );
        cap.position.set(b.position.x, h + 0.3, b.position.z);
        cap.castShadow = true;
        worldGroup.add(cap);
      }
    }
  }

  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5b3a1e, roughness: 0.9 });
  const leafMat1 = new THREE.MeshStandardMaterial({ color: 0x2f7d32, roughness: 0.85 });
  const leafMat2 = new THREE.MeshStandardMaterial({ color: 0x3c8f3f, roughness: 0.85 });
  for (let i = 0; i < 90; i++) {
    let x, z;
    if (i < 36) {
      const a = rng() * Math.PI * 2;
      const r = 24 + rng() * 45;
      x = lakeX + Math.cos(a) * r;
      z = lakeZ + Math.sin(a) * r;
    } else {
      const a = rng() * Math.PI * 2;
      const r = 190 + rng() * 180;
      x = Math.cos(a) * r;
      z = Math.sin(a) * r;
    }
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.4, 3, 6), trunkMat);
    trunk.position.y = 1.5; trunk.castShadow = true; g.add(trunk);
    const c1 = new THREE.Mesh(new THREE.ConeGeometry(1.9, 3.6, 7), rng() < 0.5 ? leafMat1 : leafMat2);
    c1.position.y = 4.2; c1.castShadow = true; g.add(c1);
    const c2 = new THREE.Mesh(new THREE.ConeGeometry(1.4, 2.5, 7), leafMat2);
    c2.position.y = 5.8; c2.castShadow = true; g.add(c2);
    g.position.set(x, 0, z);
    worldGroup.add(g);
  }

  const poleMat = new THREE.MeshStandardMaterial({ color: 0x2c3035, roughness: 0.5, metalness: 0.6 });
  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff2cc, emissive: 0xffdd88, emissiveIntensity: 1.2, roughness: 0.3
  });
  for (let i = -120; i <= 120; i += 40) {
    for (let j = -100; j <= 100; j += 50) {
      if (Math.abs(i) < 1 && Math.abs(j) < 1) continue;
      const lamp = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 6.5, 6), poleMat);
      pole.position.y = 3.25; pole.castShadow = true; lamp.add(pole);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.1, 0.12), poleMat);
      arm.position.set(0.6, 6.4, 0); lamp.add(arm);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), bulbMat);
      bulb.position.set(1.2, 6.25, 0); lamp.add(bulb);
      lamp.position.set(i + (rng() < 0.5 ? 6.2 : -6.2), 0, j);
      lamp.rotation.y = rng() < 0.5 ? 0 : Math.PI;
      worldGroup.add(lamp);
    }
  }
}

// ================= RIG & ANIMASI & RAGDOLL =================
function createRig(opts = {}) {
  const shirtColor = opts.shirt ?? 0x3b5998;
  const pantsColor = opts.pants ?? 0x232733;
  const skinColor = opts.skin ?? 0xffcc99;

  const shirtMat = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.8 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pantsColor, roughness: 0.85 });
  const skinMat = new THREE.MeshStandardMaterial({ color: skinColor, roughness: 0.75 });

  const root = new THREE.Group();
  const pelvis = new THREE.Group();
  pelvis.position.y = 0.86;
  root.add(pelvis);

  const pelvisMesh = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.26), pantsMat);
  pelvisMesh.castShadow = true; pelvis.add(pelvisMesh);

  const torso = new THREE.Group();
  torso.position.y = 0.11;
  pelvis.add(torso);

  const torsoMesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.58, 0.3), shirtMat);
  torsoMesh.position.y = 0.31; torsoMesh.castShadow = true; torso.add(torsoMesh);

  const head = new THREE.Group();
  head.position.y = 0.62; torso.add(head);
  const headMesh = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.36), skinMat);
  headMesh.position.y = 0.19; headMesh.castShadow = true; head.add(headMesh);

  const hair = new THREE.Mesh(
    new THREE.BoxGeometry(0.38, 0.12, 0.38),
    new THREE.MeshStandardMaterial({ color: opts.hair ?? 0x222222, roughness: 0.9 })
  );
  hair.position.y = 0.37; head.add(hair);

  function makeArm(side) {
    const g = new THREE.Group();
    g.position.set(side * 0.33, 0.52, 0);
    const upper = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.58, 0.16), shirtMat);
    upper.position.y = -0.29; upper.castShadow = true; g.add(upper);
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.15), skinMat);
    hand.position.y = -0.63; g.add(hand);
    return g;
  }
  function makeLeg(side) {
    const g = new THREE.Group();
    g.position.set(side * 0.14, 0, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.74, 0.21), pantsMat);
    leg.position.y = -0.37; leg.castShadow = true; g.add(leg);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.28), shared.shoe);
    shoe.position.set(0, -0.76, 0.05); g.add(shoe);
    return g;
  }

  const armL = makeArm(-1), armR = makeArm(1);
  const legL = makeLeg(-1), legR = makeLeg(1);
  torso.add(armL); torso.add(armR);
  pelvis.add(legL); pelvis.add(legR);

  return { root, pelvis, torso, head, armL, armR, legL, legR, phase: Math.random() * Math.PI * 2, flinch: 0 };
}

function animateRigWalk(rig, dt, speed, aiming = false) {
  const moving = speed > 0.1;
  if (moving) rig.phase += dt * (4 + speed * 1.15);
  const swing = moving ? Math.sin(rig.phase) * Math.min(0.9, speed * 0.27) : 0;

  rig.legL.rotation.x = THREE.MathUtils.lerp(rig.legL.rotation.x, swing, 0.25);
  rig.legR.rotation.x = THREE.MathUtils.lerp(rig.legR.rotation.x, -swing, 0.25);

  if (aiming) {
    rig.armL.rotation.x = THREE.MathUtils.lerp(rig.armL.rotation.x, -1.25, 0.25);
    rig.armR.rotation.x = THREE.MathUtils.lerp(rig.armR.rotation.x, -1.25, 0.25);
    rig.armL.rotation.z = 0.25;
    rig.armR.rotation.z = -0.25;
  } else {
    rig.armL.rotation.x = THREE.MathUtils.lerp(rig.armL.rotation.x, -swing * 0.75, 0.25);
    rig.armR.rotation.x = THREE.MathUtils.lerp(rig.armR.rotation.x, swing * 0.75, 0.25);
    rig.armL.rotation.z = 0;
    rig.armR.rotation.z = 0;
  }

  rig.torso.position.y = 0.11 + (moving ? Math.abs(Math.sin(rig.phase * 2)) * 0.025 : 0);
  rig.torso.rotation.y = moving ? Math.sin(rig.phase) * 0.06 : 0;

  if (rig.flinch > 0) {
    rig.flinch = Math.max(0, rig.flinch - dt * 4);
    rig.torso.rotation.x = -rig.flinch * 0.25;
    rig.head.rotation.x = rig.flinch * 0.3;
  } else {
    rig.torso.rotation.x *= 0.85;
    rig.head.rotation.x *= 0.85;
  }
}

function ragdollifyRig(rig, impulseDir, power = 8) {
  if (!worldConfig.ragdoll) {
    scene.remove(rig.root);
    return;
  }
  rig.root.updateMatrixWorld(true);
  const parts = [
    { obj: rig.head, r: 0.2 },
    { obj: rig.armL, r: 0.22 },
    { obj: rig.armR, r: 0.22 },
    { obj: rig.legL, r: 0.26 },
    { obj: rig.legR, r: 0.26 },
    { obj: rig.torso, r: 0.32 },
    { obj: rig.pelvis, r: 0.26 }
  ];
  parts.forEach(p => scene.attach(p.obj));
  scene.remove(rig.root);

  const dir = impulseDir ? impulseDir.clone().normalize() : new THREE.Vector3(0, 1, 0);
  parts.forEach(p => {
    const r = 0.7 + Math.random() * 0.9;
    const v = dir.clone().multiplyScalar(power * r);
    v.y += 2.4 + Math.random() * 3;
    v.x += (Math.random() - 0.5) * 2.6;
    v.z += (Math.random() - 0.5) * 2.6;
    ragdolls.push({
      obj: p.obj, vel: v,
      angVel: new THREE.Vector3((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12),
      radius: p.r, life: 5 + Math.random() * 1.5, settled: false, sink: 0
    });
  });
}

function updateRagdolls(dt) {
  for (let i = ragdolls.length - 1; i >= 0; i--) {
    const r = ragdolls[i];
    r.life -= dt;
    if (r.life <= 0) { scene.remove(r.obj); ragdolls.splice(i, 1); continue; }

    if (!r.settled) {
      r.vel.y -= worldConfig.gravity * dt;
      r.obj.position.addScaledVector(r.vel, dt);
      r.obj.rotation.x += r.angVel.x * dt;
      r.obj.rotation.y += r.angVel.y * dt;
      r.obj.rotation.z += r.angVel.z * dt;

      const floor = Math.max(0.12, r.radius * 0.55);
      if (r.obj.position.y < floor) {
        r.obj.position.y = floor;
        if (Math.abs(r.vel.y) > 1.2) {
          r.vel.y *= -0.32; r.vel.x *= 0.72; r.vel.z *= 0.72;
          r.angVel.multiplyScalar(0.55);
        } else {
          r.vel.set(0, 0, 0); r.angVel.set(0, 0, 0); r.settled = true;
        }
      }
      r.obj.position.x = clamp(r.obj.position.x, -490, 490);
      r.obj.position.z = clamp(r.obj.position.z, -490, 490);
    } else if (r.life < 1.3) {
      r.sink += dt * 0.55;
      r.obj.position.y -= dt * 0.55;
      if (r.sink > 1.3) { scene.remove(r.obj); ragdolls.splice(i, 1); }
    }
  }
}

// ================= PLAYER & VIEWMODEL =================
function buildLocalPlayer() {
  const shirtColors = { ghost: 0x2a3a4d, tank: 0x4a3a2a, runner: 0x2a4d3a, medic: 0xdddddd };
  localRig = createRig({ shirt: shirtColors[characterId] || 0x274690, pants: 0x1f232d, hair: 0x1b1b1b });
  localRig.root.visible = false;
  scene.add(localRig.root);

  localPlayer = {
    velocity: new THREE.Vector3(),
    speed: 9.5,
    sprintSpeed: 14,
    onGround: true,
    shootCooldown: 0
  };
}

function buildViewmodel() {
  viewRoot = new THREE.Group();
  viewRoot.position.set(0.17, -0.17, -0.34);
  viewRoot.rotation.y = 0.08;
  camera.add(viewRoot);

  gunGroup = new THREE.Group();
  viewRoot.add(gunGroup);

  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.068, 0.25), shared.gunBody);
  receiver.position.set(0, 0, -0.06); gunGroup.add(receiver);

  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.016, 0.22), shared.metalDark);
  rail.position.set(0, 0.043, -0.06); gunGroup.add(rail);

  const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.048, 0.15), shared.gunGrip);
  handguard.position.set(0, 0.006, -0.245); gunGroup.add(handguard);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.2, 8), shared.metalLight);
  barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.012, -0.385); gunGroup.add(barrel);

  const brake = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.055, 8), shared.metalDark);
  brake.rotation.x = Math.PI / 2; brake.position.set(0, 0.012, -0.47); gunGroup.add(brake);

  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.062, 0.14), shared.gunGrip);
  stock.position.set(0, -0.008, 0.13); gunGroup.add(stock);

  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.085, 0.042), shared.gunGrip);
  grip.position.set(0, -0.068, 0.045); grip.rotation.x = 0.26; gunGroup.add(grip);

  viewMag = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.13, 0.052), shared.metalDark);
  viewMag.position.set(0, -0.092, -0.075); viewMag.rotation.x = -0.12; gunGroup.add(viewMag);

  const sightBase = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.018, 0.05), shared.metalDark);
  sightBase.position.set(0, 0.058, -0.04); gunGroup.add(sightBase);

  const sightDot = new THREE.Mesh(
    new THREE.SphereGeometry(0.004, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xff3344 })
  );
  sightDot.position.set(0, 0.066, -0.02); gunGroup.add(sightDot);

  const rightHand = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.06, 0.065), shared.glove);
  rightHand.position.set(0.005, -0.075, 0.05); rightHand.rotation.x = 0.25; gunGroup.add(rightHand);

  const rightArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.26, 4, 8), shared.sleeve);
  rightArm.position.set(0.045, -0.16, 0.19); rightArm.rotation.x = 0.85; rightArm.rotation.z = -0.35;
  gunGroup.add(rightArm);

  const leftHand = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.052, 0.075), shared.glove);
  leftHand.position.set(-0.005, -0.028, -0.235); gunGroup.add(leftHand);

  const leftArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.28, 4, 8), shared.sleeve);
  leftArm.position.set(-0.085, -0.115, -0.08); leftArm.rotation.x = 1.05; leftArm.rotation.z = 0.55;
  gunGroup.add(leftArm);

  muzzleFlashMesh = new THREE.Group();
  const flashMat = new THREE.MeshBasicMaterial({
    color: 0xffd166, transparent: true, opacity: 0, depthTest: false, blending: THREE.AdditiveBlending
  });
  const f1 = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.14, 6), flashMat);
  f1.rotation.x = -Math.PI / 2; f1.position.z = -0.06; muzzleFlashMesh.add(f1);
  const f2 = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 6), flashMat);
  muzzleFlashMesh.add(f2);
  muzzleFlashMesh.position.set(0, 0.012, -0.51);
  muzzleFlashMesh.userData.mat = flashMat;
  gunGroup.add(muzzleFlashMesh);

  muzzleLight = new THREE.PointLight(0xffbb55, 0, 8, 2);
  muzzleLight.position.set(0, 0.012, -0.52);
  gunGroup.add(muzzleLight);
}

function getCurrentWeaponKey() { return unlockedWeapons[currentWeaponIdx] || 'pistol'; }
function getCurrentWeapon() { return WEAPONS[getCurrentWeaponKey()]; }
function switchWeapon(idx) {
  if (idx < 0 || idx >= unlockedWeapons.length || reloading) return;
  currentWeaponIdx = idx;
  updateHUD();
  showToast('Senjata: ' + getCurrentWeapon().name);
}

function updateViewmodel(dt) {
  if (!viewRoot) return;
  viewRoot.visible = !inVehicle && !dead;

  recoil = Math.max(0, recoil - dt * 9);
  lookDeltaX *= 0.85;
  lookDeltaY *= 0.85;

  if (reloading) {
    reloadTimer -= dt;
    const total = 1.15;
    const p = 1 - reloadTimer / total;
    reloadAnim = Math.sin(clamp(p, 0, 1) * Math.PI);
    if (reloadTimer <= 0) {
      const w = getCurrentWeapon();
      const need = w.magSize - w.ammo;
      const take = Math.min(need, w.reserve);
      w.ammo += take; w.reserve -= take;
      reloading = false; reloadAnim = 0;
      updateHUD();
    }
  }

  const bobX = Math.sin(playerBob) * 0.0045;
  const bobY = Math.abs(Math.sin(playerBob * 2)) * 0.0045;
  let baseX = 0.17, baseY = -0.17, baseZ = -0.34;
  if (adsActive && !inVehicle) { baseX = 0.0; baseY = -0.115; baseZ = -0.23; }

  const targetX = baseX + bobX - clamp(lookDeltaX * 0.00012, -0.03, 0.03);
  const targetY = baseY - bobY + clamp(lookDeltaY * 0.00012, -0.03, 0.03) - reloadAnim * 0.11;
  const targetZ = baseZ + recoil * 0.028;

  const smooth = dt > 0 ? Math.min(1, dt * 14) : 1;
  viewRoot.position.x += (targetX - viewRoot.position.x) * smooth;
  viewRoot.position.y += (targetY - viewRoot.position.y) * smooth;
  viewRoot.position.z += (targetZ - viewRoot.position.z) * smooth;

  viewRoot.rotation.x = recoil * 0.09 + reloadAnim * 0.45;
  viewRoot.rotation.z = reloadAnim * 0.32;
  viewRoot.rotation.y = (adsActive ? 0 : 0.08) - clamp(lookDeltaX * 0.00015, -0.04, 0.04);

  if (viewMag) {
    viewMag.position.y = -0.092 - reloadAnim * 0.12;
    viewMag.rotation.z = reloadAnim * 0.4;
  }

  if (muzzleFlashMesh) {
    const m = muzzleFlashMesh.userData.mat;
    m.opacity = Math.max(0, m.opacity - dt * 16);
    muzzleLight.intensity = Math.max(0, muzzleLight.intensity - dt * 40);
  }

  const ch = $('crosshair');
  if (ch) ch.classList.toggle('fire', recoil > 0.35);
}

// ================= ABILITY =================
function triggerAbility() {
  if (dead || inVehicle || storyPaused) return;
  const ch = CHARACTERS[characterId] || CHARACTERS.ghost;
  if (abilityCd > 0) {
    showToast(`⏳ Ability cooldown ${Math.ceil(abilityCd)}s`);
    return;
  }
  playSynth('ability');
  abilityCd = ch.ability.cd;
  abilityActive = ch.ability.duration || 0;
  abilityBuff = {};

  if (characterId === 'ghost') {
    abilityBuff.stealth = true;
    if (localRig?.root) {
      localRig.root.traverse(o => {
        if (o.isMesh) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.35; }
      });
    }
    showToast('👻 Silent Step aktif!');
  } else if (characterId === 'tank') {
    abilityBuff.ironSkin = true;
    showToast('🛡️ Iron Skin aktif!');
  } else if (characterId === 'runner') {
    abilityBuff.sprint = true;
    showToast('⚡ Sprint aktif!');
  } else if (characterId === 'medic') {
    hp = Math.min(maxHp, hp + 40);
    showToast('⚕️ +40 HP!');
  }
  updateHUD();
}

function updateAbility(dt) {
  if (abilityCd > 0) abilityCd = Math.max(0, abilityCd - dt);
  if (abilityActive > 0) {
    abilityActive -= dt;
    if (abilityActive <= 0) {
      abilityBuff = {};
      if (localRig?.root) {
        localRig.root.traverse(o => { if (o.isMesh && o.material.transparent) o.material.opacity = 1; });
      }
    }
  }
  const badge = $('ability-badge');
  if (badge) {
    const ch = CHARACTERS[characterId] || CHARACTERS.ghost;
    if (abilityCd > 0) {
      badge.textContent = `⏳ ${ch.ability.name} ${Math.ceil(abilityCd)}s`;
      badge.className = 'cooldown';
    } else if (abilityActive > 0) {
      badge.textContent = `🔥 ${ch.ability.name} aktif`;
      badge.className = 'active';
    } else {
      badge.textContent = `✨ ${ch.ability.name} (Q)`;
      badge.className = '';
    }
  }
}

// ================= VEHICLES =================
function createVehicle(x, z, color, yawRot = 0) {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.28, metalness: 0.55 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.72, 4.4), bodyMat);
  body.position.y = 0.72; body.castShadow = true; body.receiveShadow = true; group.add(body);

  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(1.75, 0.62, 2.0),
    new THREE.MeshStandardMaterial({ color: 0x1b222a, roughness: 0.12, metalness: 0.75 })
  );
  cabin.position.set(0, 1.35, -0.15); cabin.castShadow = true; group.add(cabin);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.08, 1.7), bodyMat);
  roof.position.set(0, 1.68, -0.15); group.add(roof);

  const bumperF = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.2, 0.22), shared.gunGrip);
  bumperF.position.set(0, 0.48, 2.28); group.add(bumperF);
  const bumperR = bumperF.clone(); bumperR.position.z = -2.28; group.add(bumperR);

  const lightMat = new THREE.MeshStandardMaterial({ color: 0xffffdd, emissive: 0xffeeaa, emissiveIntensity: 1.0 });
  const hlL = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.16, 0.08), lightMat);
  hlL.position.set(-0.65, 0.78, 2.22); group.add(hlL);
  const hlR = hlL.clone(); hlR.position.x = 0.65; group.add(hlR);

  const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.28, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheels = [];
  [[-1.05, 1.45, true], [1.05, 1.45, true], [-1.05, -1.45, false], [1.05, -1.45, false]].forEach(([wx, wz, front]) => {
    const pivot = new THREE.Group();
    pivot.position.set(wx, 0.38, wz);
    const w = new THREE.Mesh(wheelGeo, new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 }));
    w.castShadow = true;
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.3, 8), shared.metalLight);
    hub.rotation.z = Math.PI / 2; w.add(hub);
    pivot.add(w); group.add(pivot);
    wheels.push({ pivot, mesh: w, front });
  });

  group.position.set(x, 0, z);
  group.rotation.y = yawRot;
  scene.add(group);

  const v = { group, wheels, bodyMat, speed: 0, maxSpeed: 28, accel: 21, brake: 34, rotSpeed: 2.3, steer: 0, occupied: false };
  vehicles.push(v);
  return v;
}

function spawnVehicles() {
  const defs = [
    [14, 16, 0xd63b3b, Math.PI], [-15, 26, 0x2f6fd6, 0], [26, -18, 0x35b55a, Math.PI / 2],
    [-26, -22, 0xe0a82e, -Math.PI / 2], [58, 14, 0x8c3fd6, Math.PI], [-58, 16, 0x26b5b5, 0]
  ];
  defs.forEach(([x, z, c, r]) => createVehicle(x, z, c, r));
}

function findNearVehicle() {
  if (!localRig) return null;
  let closest = null, minDist = 4.2;
  const pos = localRig.root.position;
  for (const v of vehicles) {
    if (v.occupied) continue;
    const d = pos.distanceTo(v.group.position);
    if (d < minDist) { minDist = d; closest = v; }
  }
  return closest;
}

function enterVehicle(v) {
  inVehicle = v; v.occupied = true;
  localRig.root.visible = false;
  if (viewRoot) viewRoot.visible = false;
}

function exitVehicle() {
  if (!inVehicle) return;
  const v = inVehicle;
  v.occupied = false; v.speed = 0;
  const exitPos = v.group.position.clone();
  const side = new THREE.Vector3(2.7, 0, 0).applyQuaternion(v.group.quaternion);
  exitPos.add(side);
  localRig.root.position.set(exitPos.x, 0, exitPos.z);
  localRig.root.visible = false;
  if (viewRoot) viewRoot.visible = true;
  inVehicle = null;
}

function updateVehicle(dt) {
  const v = inVehicle;
  let fwd = joyVec.y, steerIn = joyVec.x;
  if (!isTouchDevice) {
    if (keys['w']) fwd = 1; else if (keys['s']) fwd = -1;
    if (keys['d']) steerIn = 1; else if (keys['a']) steerIn = -1;
  }
  if (fwd > 0.05) v.speed += v.accel * dt * fwd;
  else if (fwd < -0.05) v.speed += v.brake * dt * fwd;
  else v.speed *= Math.pow(0.965, dt * 60);
  v.speed = clamp(v.speed, -v.maxSpeed * 0.45, v.maxSpeed);

  v.steer = THREE.MathUtils.lerp(v.steer, steerIn, Math.min(1, dt * 10));
  if (Math.abs(v.speed) > 0.4) {
    const dir = v.speed > 0 ? 1 : -1;
    v.group.rotation.y -= v.steer * v.rotSpeed * dt * dir * Math.min(1, Math.abs(v.speed) / 6);
  }

  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(v.group.quaternion);
  v.group.position.addScaledVector(forward, v.speed * dt);
  v.group.position.x = clamp(v.group.position.x, -480, 480);
  v.group.position.z = clamp(v.group.position.z, -480, 480);

  v.wheels.forEach(w => {
    if (w.front) w.pivot.rotation.y = v.steer * 0.45;
    w.mesh.rotation.x += (v.speed * dt) / 0.38;
  });

  localRig.root.position.copy(v.group.position);
  localRig.root.rotation.y = v.group.rotation.y;

  const seatOffset = new THREE.Vector3(0.32, 1.38, 0.15).applyQuaternion(v.group.quaternion);
  camera.position.copy(v.group.position).add(seatOffset);
  camera.rotation.order = 'YXZ';
  camera.rotation.y = yaw; camera.rotation.x = pitch; camera.rotation.z = 0;

  const targetFov = 75 + Math.min(10, Math.abs(v.speed) * 0.35);
  camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 5);
  camera.updateProjectionMatrix();

  if (mode === 'online' && socket && socket.connected) {
    socket.emit('move', {
      x: v.group.position.x, y: v.group.position.y, z: v.group.position.z,
      yaw: v.group.rotation.y + yaw, inVehicle: true
    });
  }
}

// ================= NPC / POLICE / BARRELS / PICKUPS =================
function spawnNPCs() {
  const shirtColors = [0xcc5555, 0x5588cc, 0x55aa66, 0xddaa44, 0x9a66cc, 0xdd8844, 0x777788];
  for (let i = 0; i < 16; i++) {
    const rig = createRig({
      shirt: shirtColors[i % shirtColors.length],
      pants: 0x232733, hair: rng() < 0.5 ? 0x1a1a1a : 0x4a3520
    });
    rig.root.position.set(
      (Math.floor(rng() * 12) - 6) * 40 + (rng() < 0.5 ? 6.2 : -6.2),
      0, (rng() * 2 - 1) * 140
    );
    rig.root.rotation.y = rng() * Math.PI * 2;
    scene.add(rig.root);
    npcs.push({
      rig, hp: 60, alive: true, speed: 2.2 + rng() * 2.4,
      dir: rng() < 0.5 ? 1 : -1, moveAxis: rng() < 0.5 ? 'z' : 'x',
      home: rig.root.position.clone(), range: 35 + rng() * 40
    });
  }
}

function updateNPCs(dt) {
  for (const n of npcs) {
    if (!n.alive) continue;
    const pos = n.rig.root.position;
    if (n.moveAxis === 'z') {
      pos.z += n.dir * n.speed * dt;
      if (Math.abs(pos.z - n.home.z) > n.range) n.dir *= -1;
      n.rig.root.rotation.y = n.dir > 0 ? 0 : Math.PI;
    } else {
      pos.x += n.dir * n.speed * dt;
      if (Math.abs(pos.x - n.home.x) > n.range) n.dir *= -1;
      n.rig.root.rotation.y = n.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    }
    animateRigWalk(n.rig, dt, n.speed, false);
  }
}

function spawnBarrelsAndProps() {
  const barrelGeo = new THREE.CylinderGeometry(0.42, 0.42, 1.15, 12);
  const bandGeo = new THREE.CylinderGeometry(0.435, 0.435, 0.14, 12);
  const positions = [
    [18, 14], [19.3, 14.4], [-18, 20], [50, -16], [-52, -18],
    [12, 58], [-12, -56], [34, 34], [-34, 36], [70, 18], [-70, -24]
  ];
  positions.forEach(([x, z]) => {
    const g = new THREE.Group();
    const m = new THREE.Mesh(barrelGeo, shared.barrelRed);
    m.position.y = 0.58; m.castShadow = true; g.add(m);
    const b1 = new THREE.Mesh(bandGeo, shared.barrelBand); b1.position.y = 0.82; g.add(b1);
    const b2 = new THREE.Mesh(bandGeo, shared.barrelBand); b2.position.y = 0.32; g.add(b2);
    g.position.set(x, 0, z); scene.add(g);
    barrels.push({ group: g, hp: 45, exploding: false });
  });

  const crateGeo = new THREE.BoxGeometry(1.2, 1.2, 1.2);
  for (let i = 0; i < 22; i++) {
    const x = (Math.floor(rng() * 10) - 5) * 40 + (rng() - 0.5) * 14;
    const z = (Math.floor(rng() * 10) - 5) * 40 + (rng() - 0.5) * 14;
    if (Math.hypot(x, z) < 10) continue;
    const c = new THREE.Mesh(crateGeo, shared.crate);
    c.position.set(x, 0.6, z); c.rotation.y = rng() * Math.PI;
    c.castShadow = true; c.receiveShadow = true; scene.add(c);
    if (rng() < 0.3) { const c2 = c.clone(); c2.position.y = 1.8; c2.rotation.y += 0.4; scene.add(c2); }
  }
}

function explodeBarrel(barrel) {
  if (barrel.exploding) return;
  barrel.exploding = true;
  playSynth('explosion');

  const pos = barrel.group.position.clone();
  scene.remove(barrel.group);
  const idx = barrels.indexOf(barrel);
  if (idx >= 0) barrels.splice(idx, 1);

  spawnExplosionFX(pos);
  const light = new THREE.PointLight(0xff8833, 8, 22, 2);
  light.position.copy(pos).add(new THREE.Vector3(0, 1.2, 0));
  scene.add(light);
  setTimeout(() => scene.remove(light), 180);

  npcs.forEach(n => {
    if (!n.alive) return;
    if (n.rig.root.position.distanceTo(pos) < 14) {
      n.hp -= 120;
      if (n.hp <= 0) killNPC(n, pos.clone().sub(n.rig.root.position).normalize(), 11);
    }
  });
  policeOfficers.forEach(o => {
    if (!o.alive) return;
    if (o.rig.root.position.distanceTo(pos) < 14) {
      o.hp -= 120;
      if (o.hp <= 0) killOfficer(o, 11);
    }
  });
  remotePlayers.forEach((rp, id) => {
    if (rp.group.position.distanceTo(pos) < 12 && mode === 'online' && socket) {
      socket.emit('hit', { targetId: id, damage: 80 });
    }
  });

  const pd = localRig.root.position.distanceTo(pos);
  if (pd < 9 && !dead) {
    damageLocalPlayer((1 - pd / 9) * 55, pos.clone().sub(localRig.root.position).normalize());
  }

  barrels.slice().forEach(b => {
    if (!b.exploding && b.group.position.distanceTo(pos) < 9) {
      setTimeout(() => explodeBarrel(b), 120 + Math.random() * 150);
    }
  });

  if (currentMission && currentMission.type === 'barrels') {
    currentMission.barrelCount = (currentMission.barrelCount || 0) + 1;
    if (currentMission.barrelCount >= currentMission.count) completeMission();
  }
}

function spawnExplosionFX(pos) {
  for (let i = 0; i < 22; i++) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.22, 0.22),
      new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0xffaa33 : 0xff4422 })
    );
    mesh.position.copy(pos).add(new THREE.Vector3(
      (Math.random() - 0.5) * 0.8, 0.6 + Math.random() * 0.8, (Math.random() - 0.5) * 0.8
    ));
    scene.add(mesh);
    particles.push({
      mesh,
      vel: new THREE.Vector3((Math.random() - 0.5) * 12, 4 + Math.random() * 10, (Math.random() - 0.5) * 12),
      life: 0.7 + Math.random() * 0.5, spin: 6
    });
  }
}

function spawnPickups() {
  const defs = [
    [10, 10, 'health'], [-10, -10, 'ammo'], [40, 8, 'health'],
    [-40, 20, 'ammo'], [8, -42, 'ammo'], [-8, 44, 'health']
  ];
  defs.forEach(([x, z, kind]) => {
    const color = kind === 'health' ? 0x38d96c : 0x3fa9f5;
    const g = new THREE.Group();
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(0.7, 0.32, 0.7),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.4 })
    );
    base.position.y = 0.5; g.add(base);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.5, 0.06, 8, 20),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7 })
    );
    ring.rotation.x = Math.PI / 2; ring.position.y = 0.2; g.add(ring);
    g.position.set(x, 0, z); scene.add(g);
    pickups.push({ group: g, kind, active: true, respawn: 0, x, z });
  });
}

function updatePickups(dt) {
  if (!localRig) return;
  const pPos = localRig.root.position;
  pickups.forEach(p => {
    if (!p.active) {
      p.respawn -= dt;
      if (p.respawn <= 0) { p.active = true; p.group.visible = true; }
      return;
    }
    p.group.rotation.y += dt * 1.5;
    p.group.position.y = Math.sin(performance.now() * 0.003 + p.x) * 0.08;
    if (!dead && !inVehicle && pPos.distanceTo(p.group.position) < 1.6) {
      const w = getCurrentWeapon();
      if (p.kind === 'health' && hp >= maxHp) return;
      if (p.kind === 'ammo' && w.reserve >= 300) return;
      if (p.kind === 'health') { hp = Math.min(maxHp, hp + 50); showToast('❤️ +50 HP'); }
      else { w.reserve = Math.min(300, w.reserve + 60); showToast('📦 +60 Ammo'); }
      p.active = false; p.group.visible = false; p.respawn = 18;
      updateHUD();
    }
  });
}

// ================= SHOOTING =================
function startReload() {
  const w = getCurrentWeapon();
  if (reloading || w.ammo >= w.magSize || w.reserve <= 0 || dead || inVehicle) return;
  reloading = true; reloadTimer = 1.15;
  playSynth('reload');
  updateHUD();
}

function showHitmarker() {
  const hm = $('hitmarker');
  if (!hm) return;
  hm.style.opacity = '1';
  hm.style.transform = 'translate(-50%, -50%) scale(1.35)';
  clearTimeout(hm._timer);
  hm._timer = setTimeout(() => {
    hm.style.opacity = '0';
    hm.style.transform = 'translate(-50%, -50%) scale(1)';
  }, 110);
}

function spawnHitFX(pos) {
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 4, 4),
      new THREE.MeshBasicMaterial({ color: 0xffcc66 })
    );
    m.position.copy(pos); scene.add(m);
    particles.push({
      mesh: m,
      vel: new THREE.Vector3((Math.random() - 0.5) * 4, Math.random() * 3, (Math.random() - 0.5) * 4),
      life: 0.25 + Math.random() * 0.2, spin: 2
    });
  }
}

function shoot() {
  const w = getCurrentWeapon();
  if (dead || reloading || storyPaused || localPlayer.shootCooldown > 0 || inVehicle) return;
  if (!w.auto && mouseDown && performance.now() - lastShotTime < 120) return;

  if (w.ammo <= 0) { startReload(); return; }

  w.ammo--;
  lastShotTime = performance.now();
  localPlayer.shootCooldown = w.rof;
  recoil = Math.min(1.5, recoil + w.recoil);
  pitch = Math.min(1.5, pitch + 0.012 * w.recoil);
  playSynth(getCurrentWeaponKey() === 'shotgun' ? 'shotgun' : 'shot');

  if (muzzleFlashMesh) {
    muzzleFlashMesh.userData.mat.opacity = 1;
    muzzleFlashMesh.rotation.z = Math.random() * Math.PI;
    muzzleLight.intensity = 4.5;
  }

  const casing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.012, 0.045, 6),
    new THREE.MeshStandardMaterial({ color: 0xd9b038, metalness: 0.8, roughness: 0.3 })
  );
  casing.position.copy(camera.position).add(new THREE.Vector3(0.1, -0.08, -0.3));
  scene.add(casing);
  casings.push({
    mesh: casing,
    vel: new THREE.Vector3((Math.random() - 0.5) * 2 + 1.5, 2 + Math.random() * 1.5, (Math.random() - 0.5) * 2),
    rot: new THREE.Vector3(Math.random() * 10, Math.random() * 10, Math.random() * 10),
    life: 2.0
  });

  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward);
  const start = camera.position.clone();
  const spread = adsActive ? w.spread * 0.4 : w.spread;
  const chDmgMul = (CHARACTERS[characterId] || CHARACTERS.ghost).dmgMul;

  for (let p = 0; p < w.pellets; p++) {
    const aimDir = forward.clone();
    aimDir.x += (Math.random() - 0.5) * spread * (p === 0 ? 1 : 2.2);
    aimDir.y += (Math.random() - 0.5) * spread * (p === 0 ? 1 : 2.2);
    aimDir.z += (Math.random() - 0.5) * spread * (p === 0 ? 1 : 2.2);
    aimDir.normalize();

    const tracer = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.012, 0.8, 5),
      new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.85 })
    );
    tracer.position.copy(start).addScaledVector(aimDir, 1.0);
    tracer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), aimDir);
    scene.add(tracer);
    tracers.push({ mesh: tracer, life: 0.06 });

    let bestTarget = null, bestDist = 80, bestType = null;
    const check = (pos, headY, type, ref) => {
      const tp = pos.clone(); tp.y += headY;
      const to = tp.sub(start);
      const dist = to.length();
      if (dist > bestDist) return;
      const dot = to.normalize().dot(aimDir);
      const thr = Math.max(0.91, 1 - 1.2 / Math.max(3, dist));
      if (dot > thr) { bestDist = dist; bestTarget = ref; bestType = type; }
    };

    npcs.forEach(n => { if (n.alive) check(n.rig.root.position, 1.15, 'npc', n); });
    policeOfficers.forEach(o => { if (o.alive) check(o.rig.root.position, 1.15, 'officer', o); });
    barrels.forEach(b => check(b.group.position, 0.6, 'barrel', b));
    remotePlayers.forEach((rp, id) => check(rp.group.position, 1.1, 'remote', { id, rp }));

    const impact = bestTarget
      ? start.clone().addScaledVector(aimDir, bestDist)
      : start.clone().addScaledVector(aimDir, 60);
    const dmg = w.dmg * chDmgMul;

    if (bestType === 'npc') {
      const n = bestTarget;
      n.rig.flinch = 1; n.hp -= dmg;
      spawnHitFX(impact); showHitmarker(); playSynth('hit');
      if (n.hp <= 0) killNPC(n, aimDir, 8 + w.recoil * 3);
    } else if (bestType === 'officer') {
      const o = bestTarget;
      o.rig.flinch = 1; o.hp -= dmg;
      spawnHitFX(impact); showHitmarker(); playSynth('hit');
      if (o.hp <= 0) killOfficer(o, 8 + w.recoil * 3);
    } else if (bestType === 'barrel') {
      bestTarget.hp -= dmg;
      spawnHitFX(impact); showHitmarker();
      if (bestTarget.hp <= 0) explodeBarrel(bestTarget);
    } else if (bestType === 'remote') {
      spawnHitFX(impact); showHitmarker(); playSynth('hit');
      if (mode === 'online' && socket && socket.connected && worldConfig.pvp) {
        socket.emit('hit', { targetId: bestTarget.id, damage: dmg });
      }
    } else {
      spawnHitFX(impact);
    }
  }

  if (mode === 'online' && socket && socket.connected) {
    socket.emit('shoot', {
      x: start.x, y: start.y, z: start.z,
      dx: forward.x, dy: forward.y, dz: forward.z
    });
  }
  updateHUD();
}

function updateTracersAndParticles(dt) {
  for (let i = tracers.length - 1; i >= 0; i--) {
    tracers[i].life -= dt;
    if (tracers[i].life <= 0) { scene.remove(tracers[i].mesh); tracers.splice(i, 1); }
  }
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt; p.vel.y -= 12 * dt;
    p.mesh.position.addScaledVector(p.vel, dt);
    p.mesh.rotation.x += p.spin * dt;
    if (p.life <= 0) { scene.remove(p.mesh); particles.splice(i, 1); }
  }
  for (let i = casings.length - 1; i >= 0; i--) {
    const c = casings[i];
    c.life -= dt; c.vel.y -= 15 * dt;
    c.mesh.position.addScaledVector(c.vel, dt);
    c.mesh.rotation.x += c.rot.x * dt;
    c.mesh.rotation.y += c.rot.y * dt;
    if (c.mesh.position.y < 0.03) { c.mesh.position.y = 0.03; c.vel.set(0, 0, 0); }
    if (c.life <= 0) { scene.remove(c.mesh); casings.splice(i, 1); }
  }
  if (localPlayer && localPlayer.shootCooldown > 0) localPlayer.shootCooldown -= dt;
}

// ================= KILL / DEATH =================
function killNPC(n, dir, power) {
  n.alive = false;
  ragdollifyRig(n.rig, dir, power);
  money += 60; kills++;
  level = 1 + Math.floor(kills / 5);
  hp = Math.min(maxHp, hp + 5);
  showToast('💀 NPC +$60');
  addKillfeed('Anda ➤ NPC');
  saveUserProgress();
  checkKillMission();
  updateHUD();
}

function killOfficer(o, power) {
  o.alive = false;
  ragdollifyRig(o.rig, new THREE.Vector3(0, 1, 0), power);
  money += 80; kills++;
  showToast('💀 Polisi +$80');
  addKillfeed('Anda ➤ Polisi');
  saveUserProgress();
  checkKillMission();
  updateHUD();
}

function damageLocalPlayer(dmg, dir) {
  if (dead) return;
  if (abilityBuff.ironSkin) dmg *= 0.3;
  if (armor > 0) {
    const absorbed = Math.min(armor, dmg * 0.6);
    armor -= absorbed; dmg -= absorbed;
  }
  hp -= dmg;
  const vig = $('damage-vignette');
  if (vig) { vig.classList.add('hit'); setTimeout(() => vig.classList.remove('hit'), 180); }
  if (hp <= 0) { hp = 0; localDeath(dir); }
  updateHUD();
}

function localDeath(dir) {
  if (dead) return;
  dead = true; deadTimer = 2.4;
  if (inVehicle) exitVehicle();
  if (viewRoot) viewRoot.visible = false;
  $('death-overlay')?.classList.remove('hidden');
  cameraRoll = 1.25;
  camera.position.y = 0.45;
  playSynth('explosion');
  addKillfeed('Anda tertembak');
}

function respawnLocal() {
  dead = false;
  hp = maxHp; armor = 0;
  money = Math.max(0, money - 100);
  wantedLevel = 0; wantedTimer = 0;
  policeUnits.forEach(p => scene.remove(p.group)); policeUnits = [];
  policeOfficers.forEach(o => { if (o.alive) ragdollifyRig(o.rig, new THREE.Vector3(0, 1, 0), 5); });
  policeOfficers = [];
  localRig.root.position.set(0, 0, 0);
  cameraRoll = 0;
  $('death-overlay')?.classList.add('hidden');
  if (viewRoot) viewRoot.visible = true;
  showToast('Respawn! -$100');
  updateHUD();
  saveUserProgress();
}

// ================= WANTED =================
function addWanted(stars) {
  if (!worldConfig.cops) return;
  wantedLevel = Math.min(5, wantedLevel + stars);
  wantedTimer = 28;
  updateHUD();
  spawnPolice();
}

function spawnPolice() {
  policeUnits.forEach(p => scene.remove(p.group));
  policeUnits = [];

  for (let i = 0; i < wantedLevel; i++) {
    const angle = (i / Math.max(1, wantedLevel)) * Math.PI * 2;
    const dist = 65;
    const basePos = inVehicle ? inVehicle.group.position : localRig.root.position;
    const px = clamp(basePos.x + Math.cos(angle) * dist, -180, 180);
    const pz = clamp(basePos.z + Math.sin(angle) * dist, -180, 180);

    const group = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(2.1, 0.72, 4.4),
      new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.35, metalness: 0.55 })
    );
    body.position.y = 0.72; body.castShadow = true; group.add(body);

    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(2.13, 0.45, 2.1),
      new THREE.MeshStandardMaterial({ color: 0xf0f0f0, roughness: 0.5 })
    );
    stripe.position.y = 0.82; group.add(stripe);

    const sirenL = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.15, 0.3), new THREE.MeshBasicMaterial({ color: 0xff0000 }));
    sirenL.position.set(-0.38, 1.45, -0.1); group.add(sirenL);
    const sirenR = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.15, 0.3), new THREE.MeshBasicMaterial({ color: 0x0055ff }));
    sirenR.position.set(0.38, 1.45, -0.1); group.add(sirenR);

    group.position.set(px, 0, pz); scene.add(group);
    policeUnits.push({ group, speed: 19, sirenL, sirenR, flashTimer: Math.random() * 0.4 });

    const oRig = createRig({ shirt: 0x1f3a6e, pants: 0x111622, hair: 0x111111 });
    oRig.root.position.set(px + 2.2, 0, pz);
    scene.add(oRig.root);
    policeOfficers.push({ rig: oRig, hp: 70, alive: true, shootTimer: 1 + Math.random() });
  }
}

function updateWanted(dt) {
  if (wantedLevel === 0) return;
  wantedTimer -= dt;
  if (wantedTimer <= 0) {
    wantedLevel--; wantedTimer = 25;
    if (wantedLevel === 0) {
      policeUnits.forEach(p => scene.remove(p.group)); policeUnits = [];
      policeOfficers.forEach(o => { if (o.alive) { ragdollifyRig(o.rig, new THREE.Vector3(0, 1, 0), 4); o.alive = false; } });
      policeOfficers = [];
      showToast('✅ Wanted hilang');
      updateHUD();
    } else {
      spawnPolice(); updateHUD();
    }
  }

  const playerPos = inVehicle ? inVehicle.group.position : localRig.root.position;
  const stealth = !!abilityBuff.stealth;

  policeUnits.forEach(p => {
    p.flashTimer += dt;
    if (p.flashTimer > 0.25) {
      p.flashTimer = 0;
      const tmp = p.sirenL.material.color.getHex();
      p.sirenL.material.color.setHex(p.sirenR.material.color.getHex());
      p.sirenR.material.color.setHex(tmp);
    }
    if (stealth) return;
    const dir = new THREE.Vector3().subVectors(playerPos, p.group.position);
    dir.y = 0;
    const dist = dir.length();
    if (dist > 4) {
      dir.normalize();
      p.group.position.addScaledVector(dir, p.speed * dt);
      p.group.rotation.y = Math.atan2(dir.x, dir.z);
    }
    if (dist < 4.2 && !dead) damageLocalPlayer(14 * dt, dir.clone().normalize());
  });

  policeOfficers.forEach(o => {
    if (!o.alive) return;
    const dir = new THREE.Vector3().subVectors(playerPos, o.rig.root.position);
    dir.y = 0;
    const dist = dir.length();
    if (dist > 16) {
      dir.normalize();
      o.rig.root.position.addScaledVector(dir, 5.2 * dt);
      o.rig.root.rotation.y = Math.atan2(dir.x, dir.z);
      animateRigWalk(o.rig, dt, 5.2, false);
    } else {
      o.rig.root.rotation.y = Math.atan2(dir.x, dir.z);
      animateRigWalk(o.rig, dt, 0, true);
      if (stealth) return;
      o.shootTimer -= dt;
      if (o.shootTimer <= 0 && !dead) {
        o.shootTimer = 1.0 + Math.random() * 0.7;
        const start = o.rig.root.position.clone().add(new THREE.Vector3(0, 1.3, 0));
        const hit = playerPos.clone().add(new THREE.Vector3(0, 1.4, 0));
        const shotDir = hit.clone().sub(start).normalize();
        const tracer = new THREE.Mesh(
          new THREE.CylinderGeometry(0.015, 0.015, 0.9, 5),
          new THREE.MeshBasicMaterial({ color: 0xff5533, transparent: true, opacity: 0.8 })
        );
        tracer.position.copy(start).addScaledVector(shotDir, 0.5);
        tracer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), shotDir);
        scene.add(tracer);
        tracers.push({ mesh: tracer, life: 0.07 });
        damageLocalPlayer(8, shotDir.clone().negate());
      }
    }
  });
}

// ================= MISSIONS & STORYLINE =================
const FREE_MISSIONS = [
  { id: 'f1', name: 'Antar Paket ke Titik Hijau', type: 'reach', target: new THREE.Vector3(60, 0, 20), reward: 500, radius: 5 },
  { id: 'f2', name: 'Capai Checkpoint Park', type: 'reach', target: new THREE.Vector3(-70, 0, -30), reward: 800, radius: 6 },
  { id: 'f3', name: 'Ke Zona Aman Utara', type: 'reach', target: new THREE.Vector3(20, 0, 140), reward: 1000, radius: 7 },
  { id: 'f4', name: 'Buru 4 NPC', type: 'kill', count: 4, reward: 1500 },
  { id: 'f5', name: 'Ledakkan 3 Barrel', type: 'barrels', count: 3, reward: 1800 },
  { id: 'f6', name: 'Zona Akhir', type: 'reach', target: new THREE.Vector3(-120, 0, 100), reward: 2500, radius: 8 }
];

const STORY_MISSIONS = [
  {
    id: 's1', name: 'Bab 1: Kebangkitan di Kota Senja', type: 'reach',
    target: new THREE.Vector3(45, 0, 15), reward: 600, radius: 5,
    storyTitle: 'Bab 1 — Kebangkitan',
    storyText: 'Kota senja ini penuh rahasia. Kamu baru saja terbangun tanpa ingatan. Ikuti sinyal menara di utara untuk mencari petunjuk pertama.'
  },
  {
    id: 's2', name: 'Bab 2: Panggilan Gelap', type: 'kill',
    count: 3, reward: 900,
    storyTitle: 'Bab 2 — Panggilan Gelap',
    storyText: 'Geng jalanan menghalangi jalurmu. Habisi 3 target untuk membuka jalan menuju pelabuhan tua.'
  },
  {
    id: 's3', name: 'Bab 3: Bisnis Kotor', type: 'barrels',
    count: 3, reward: 1400,
    storyTitle: 'Bab 3 — Bisnis Kotor',
    storyText: 'Barrel bahan peledak ditinggalkan di area pabrik. Ledakkan 3 barrel untuk memutus pasokan musuh.'
  },
  {
    id: 's4', name: 'Bab 4: Polisi Kota', type: 'reach',
    target: new THREE.Vector3(-90, 0, 60), reward: 1800, radius: 7,
    storyTitle: 'Bab 4 — Polisi Kota',
    storyText: 'Wanted kamu naik setelah ledakan. Lari ke safehouse barat dan hindari kejaran polisi!'
  },
  {
    id: 's5', name: 'Bab 5: Balas Dendam', type: 'kill',
    count: 5, reward: 2500,
    storyTitle: 'Bab 5 — Balas Dendam',
    storyText: 'Saatnya melawan balik. Kalahkan 5 musuh yang mengejarmu.'
  },
  {
    id: 's6', name: 'Bab 6: Kebebasan', type: 'reach',
    target: new THREE.Vector3(120, 0, -120), reward: 4000, radius: 8,
    storyTitle: 'Bab 6 — Kebebasan',
    storyText: 'Titik evakuasi sudah dekat. Capai zona akhir di timur laut untuk menyelesaikan cerita.'
  }
];

function showStoryOverlay(title, text, onContinue) {
  const ov = $('story-overlay');
  if (!ov) { onContinue?.(); return; }
  storyPaused = true;
  ov.innerHTML = `<div class="story-box">
    <h2>${title}</h2>
    <p>${text}</p>
    <button id="btn-story-next" class="btn-main">Lanjut ▶</button>
  </div>`;
  ov.classList.remove('hidden');
  if (document.pointerLockElement) document.exitPointerLock?.();
  $('btn-story-next')?.addEventListener('click', () => {
    ov.classList.add('hidden');
    storyPaused = false;
    onContinue?.();
  });
}

function getMissionPool() {
  if (gameMode === 'storyline') return STORY_MISSIONS;
  if (gameMode === 'sandbox') return [];
  return FREE_MISSIONS;
}

function startMission(index = 0) {
  clearMissionMarkers();
  const pool = getMissionPool();
  if (gameMode === 'sandbox') {
    currentMission = null;
    updateHUD();
    return;
  }
  if (index >= pool.length) {
    currentMission = null;
    if (gameMode === 'storyline') {
      showStoryOverlay('🎉 Tamat!', 'Kamu berhasil menyelesaikan seluruh cerita Ambox! Sekarang jelajahi dunia bebas.', () => {});
    } else {
      showToast('👑 Semua misi selesai!');
    }
    updateHUD();
    return;
  }

  const next = { ...pool[index], index };
  if (next.type === 'kill') next.kills = 0;
  if (next.type === 'barrels') next.barrelCount = 0;
  currentMission = next;

  if (gameMode === 'storyline' && next.storyTitle) {
    showStoryOverlay(next.storyTitle, next.storyText, () => {
      if (next.id === 's4') addWanted(2);
      spawnMissionMarker();
    });
  } else {
    spawnMissionMarker();
  }
  updateHUD();
}

function spawnMissionMarker() {
  if (!currentMission || !currentMission.target) return;
  const ring = new THREE.Mesh(
    new THREE.CylinderGeometry(currentMission.radius, currentMission.radius, 0.35, 36),
    new THREE.MeshBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.55 })
  );
  ring.position.copy(currentMission.target); ring.position.y = 0.25;
  scene.add(ring);

  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.55, 0.55, 45, 16, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.28, side: THREE.DoubleSide })
  );
  beam.position.copy(currentMission.target); beam.position.y = 22;
  scene.add(beam);
  missionMarkers.push(ring, beam);
}

function clearMissionMarkers() {
  missionMarkers.forEach(m => scene.remove(m));
  missionMarkers = [];
}

function completeMission() {
  if (!currentMission) return;
  money += currentMission.reward;
  showToast(`✅ Misi selesai! +$${currentMission.reward}`);
  if (mode === 'online' && socket && socket.connected) {
    socket.emit('missionComplete', currentMission.id);
  }
  saveUserProgress();
  const nextIndex = currentMission.index + 1;
  clearMissionMarkers();
  currentMission = null;
  setTimeout(() => startMission(nextIndex), 1400);
  updateHUD();
}

function checkKillMission() {
  if (currentMission && currentMission.type === 'kill') {
    currentMission.kills = (currentMission.kills || 0) + 1;
    if (currentMission.kills >= currentMission.count) completeMission();
  }
}

function checkMission() {
  if (!currentMission || currentMission.type !== 'reach') return;
  const playerPos = inVehicle ? inVehicle.group.position : localRig.root.position;
  if (playerPos.distanceTo(currentMission.target) < currentMission.radius) completeMission();
}

// ================= HUD & MINIMAP =================
function updateHUD() {
  const w = getCurrentWeapon();
  if ($('money')) $('money').textContent = '$' + money;
  if ($('hp-text')) $('hp-text').textContent = `HP ${Math.max(0, Math.round(hp))}/${maxHp}`;
  if ($('hp-fill')) $('hp-fill').style.width = `${Math.max(0, (hp / maxHp) * 100)}%`;
  if ($('ammo')) $('ammo').textContent = reloading ? '↻ Reload...' : `🔫 ${w.ammo} / ${w.reserve}`;
  if ($('wanted')) $('wanted').textContent = '⭐ ' + wantedLevel;
  if ($('weapon-name')) $('weapon-name').textContent = w.name + (adsActive ? ' [ADS]' : '');
  if ($('players')) $('players').textContent = 'Pemain: ' + (1 + remotePlayers.size);

  const roomEl = $('hud-room-info');
  if (roomEl) {
    if (currentRoomInfo) {
      roomEl.textContent = `🏠 ${currentRoomInfo.name} [${currentRoomInfo.code}] • ${gameMode.toUpperCase()}`;
    } else {
      roomEl.textContent = mode === 'online' ? '🌐 Online' : `🎮 Offline • ${gameMode.toUpperCase()}`;
    }
  }

  const missionBar = $('mission-bar');
  if (missionBar) {
    if (gameMode === 'sandbox') {
      missionBar.textContent = '🧪 Sandbox Mode — Bebas tanpa misi';
    } else if (currentMission) {
      let extra = '';
      if (currentMission.type === 'kill') extra = ` (${currentMission.kills || 0}/${currentMission.count})`;
      if (currentMission.type === 'barrels') extra = ` (${currentMission.barrelCount || 0}/${currentMission.count})`;
      missionBar.textContent = `🎯 ${currentMission.name}${extra} (+$${currentMission.reward})`;
    } else {
      missionBar.textContent = '✅ Semua misi selesai!';
    }
  }

  const hint = $('hint');
  if (hint) {
    if (isTouchDevice) {
      hint.textContent = inVehicle
        ? 'Joystick gas/setir | 🚗 keluar'
        : nearVehicle ? '🚗 naik mobil | 🔫 tembak | ✨ ability'
        : 'Geser layar lihat | 🔫 tembak | ✨ ability | ↻ reload';
    } else {
      hint.textContent = inVehicle
        ? 'W/S gas/rem | A/D setir | F keluar | H klakson'
        : nearVehicle ? 'F masuk | Klik tembak | RMB ADS | R reload | Q ability | B toko'
        : 'WASD gerak | Mouse lihat | Klik tembak | RMB ADS | R reload | Q ability | F mobil | B toko';
    }
  }
}

function drawMinimap() {
  if (!minimapCtx || !localRig) return;
  const ctx = minimapCtx;
  const w = 150, h = 150;
  ctx.clearRect(0, 0, w, h);

  const center = inVehicle ? inVehicle.group.position : localRig.root.position;
  const range = 140;
  const scale = w / (range * 2);

  ctx.fillStyle = 'rgba(26, 74, 34, 0.88)';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(70, 72, 78, 0.9)';
  ctx.lineWidth = 3;
  for (let i = -200; i <= 200; i += 40) {
    const x = w / 2 + (i - center.x) * scale;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    const y = h / 2 + (i - center.z) * scale;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }

  ctx.fillStyle = '#ff5544';
  barrels.forEach(b => {
    const x = w / 2 + (b.group.position.x - center.x) * scale;
    const y = h / 2 + (b.group.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) ctx.fillRect(x - 2, y - 2, 4, 4);
  });

  ctx.fillStyle = '#ff9933';
  npcs.forEach(n => {
    if (!n.alive) return;
    const x = w / 2 + (n.rig.root.position.x - center.x) * scale;
    const y = h / 2 + (n.rig.root.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) {
      ctx.beginPath(); ctx.arc(x, y, 2.4, 0, Math.PI * 2); ctx.fill();
    }
  });

  ctx.fillStyle = '#ff2222';
  policeUnits.forEach(p => {
    const x = w / 2 + (p.group.position.x - center.x) * scale;
    const y = h / 2 + (p.group.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) {
      ctx.beginPath(); ctx.arc(x, y, 3.4, 0, Math.PI * 2); ctx.fill();
    }
  });
  policeOfficers.forEach(o => {
    if (!o.alive) return;
    const x = w / 2 + (o.rig.root.position.x - center.x) * scale;
    const y = h / 2 + (o.rig.root.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) {
      ctx.beginPath(); ctx.arc(x, y, 2.8, 0, Math.PI * 2); ctx.fill();
    }
  });

  ctx.fillStyle = '#ffd166';
  vehicles.forEach(v => {
    const x = w / 2 + (v.group.position.x - center.x) * scale;
    const y = h / 2 + (v.group.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
  });

  ctx.fillStyle = '#00ccff';
  remotePlayers.forEach(rp => {
    const x = w / 2 + (rp.group.position.x - center.x) * scale;
    const y = h / 2 + (rp.group.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) {
      ctx.beginPath(); ctx.arc(x, y, 3.2, 0, Math.PI * 2); ctx.fill();
    }
  });

  pickups.forEach(p => {
    if (!p.active) return;
    ctx.fillStyle = p.kind === 'health' ? '#38d96c' : '#3fa9f5';
    const x = w / 2 + (p.group.position.x - center.x) * scale;
    const y = h / 2 + (p.group.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) {
      ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fill();
    }
  });

  if (currentMission && currentMission.target) {
    ctx.fillStyle = '#00ff88';
    const x = w / 2 + (currentMission.target.x - center.x) * scale;
    const y = h / 2 + (currentMission.target.z - center.z) * scale;
    if (x >= 7 && x <= w - 7 && y >= 7 && y <= h - 7) {
      ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill();
    } else {
      const dx = x - w / 2, dy = y - h / 2;
      const len = Math.hypot(dx, dy) || 1;
      const ex = w / 2 + (dx / len) * (w / 2 - 9);
      const ey = h / 2 + (dy / len) * (h / 2 - 9);
      ctx.beginPath(); ctx.arc(ex, ey, 4.2, 0, Math.PI * 2); ctx.fill();
    }
  }

  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(w / 2, h / 2);
  ctx.lineTo(w / 2 - Math.sin(yaw - 0.4) * 22, h / 2 - Math.cos(yaw - 0.4) * 22);
  ctx.moveTo(w / 2, h / 2);
  ctx.lineTo(w / 2 - Math.sin(yaw + 0.4) * 22, h / 2 - Math.cos(yaw + 0.4) * 22);
  ctx.stroke();

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(w / 2, h / 2);
  ctx.lineTo(w / 2 - Math.sin(yaw) * 13, h / 2 - Math.cos(yaw) * 13);
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(w / 2, h / 2, 3.8, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#000'; ctx.lineWidth = 1.4; ctx.stroke();
}

// ================= UI: SERVER LIST & MODALS =================
function renderServersList(list) {
  const el = $('servers-list');
  if (!el) return;
  if (!list || !list.length) {
    el.innerHTML = '<div style="opacity:.7">Belum ada server aktif. Buat dunia baru di tab 🌍 Dunia.</div>';
    return;
  }
  el.innerHTML = list.map(s => `
    <div class="list-row">
      <div>
        <b>${s.name}</b> <small style="opacity:.75">[${s.code}]</small><br>
        <small>${s.players || 0}/${s.maxPlayers || 16} pemain • ${s.theme} • ${(s.mode || 'free').toUpperCase()}</small>
      </div>
      <button class="btn-sm" data-join-server="${s.code}" data-server-name="${s.name}">Masuk</button>
    </div>
  `).join('');

  el.querySelectorAll('[data-join-server]').forEach(btn => {
    btn.addEventListener('click', () => {
      openCodeModalForServer(btn.dataset.joinServer, btn.dataset.serverName);
    });
  });
}

function renderWorldsList(list) {
  const el = $('worlds-list');
  if (!el) return;
  if (!list || !list.length) {
    el.innerHTML = '<div style="opacity:.7">Belum ada dunia tersimpan.</div>';
    return;
  }
  el.innerHTML = list.map(w => `
    <div class="list-row">
      <div>
        <b>${w.name}</b> <small style="opacity:.75">[${w.code}]</small><br>
        <small>Mode: ${(w.mode || 'free').toUpperCase()} • Tema: ${w.theme} • Seed: ${w.seed} • Host: ${w.creator || '-'}</small>
      </div>
      <div style="display:flex;gap:4px;">
        <button class="btn-sm" data-join-server="${w.code}" data-server-name="${w.name}">Masuk</button>
      </div>
    </div>
  `).join('');

  el.querySelectorAll('[data-join-server]').forEach(btn => {
    btn.addEventListener('click', () => {
      openCodeModalForServer(btn.dataset.joinServer, btn.dataset.serverName);
    });
  });
}

function openCodeModalForServer(code, serverName) {
  const modal = $('server-code-modal');
  if (!modal) {
    directJoinByCode(code);
    return;
  }
  modal.innerHTML = `<div class="modal-box">
    <h2>🔑 Masukkan Kode Server</h2>
    <p>Server: <b>${serverName || 'Ambox Server'}</b><br>Ketik kode server 6 karakter untuk masuk:</p>
    <input id="modal-code-input" class="code-input-big" maxlength="6" placeholder="XXXXXX" value="">
    <div class="row" style="margin-top:8px;">
      <button id="modal-join-btn" class="btn-main">Gabung Server</button>
      <button id="modal-cancel-btn" class="btn-sm alt">Batal</button>
    </div>
  </div>`;
  modal.classList.remove('hidden');
  const inp = $('modal-code-input');
  inp.focus();

  $('modal-cancel-btn')?.addEventListener('click', () => modal.classList.add('hidden'));
  $('modal-join-btn')?.addEventListener('click', () => {
    const val = inp.value.trim().toUpperCase();
    if (val.length !== 6) {
      showToast('Kode server harus 6 karakter!');
      return;
    }
    modal.classList.add('hidden');
    directJoinByCode(val);
  });
}

async function directJoinByCode(code) {
  const c = code.trim().toUpperCase();
  if (c.length !== 6) { showToast('Kode server harus 6 karakter'); return; }
  const s = await connectSocket();
  if (!s) {
    // offline fallback: search local worlds
    const found = localWorlds.find(w => w.code === c);
    if (found) {
      worldConfig = { ...found };
      gameMode = worldConfig.mode || 'free';
      startGame('local');
    } else {
      showToast('Backend offline & kode tidak ditemukan lokal');
    }
    return;
  }
  s.emit('joinWorld', { code: c });
  startGame('online');
}

function showServerCodeShare(code, name) {
  const modal = $('server-code-modal');
  if (!modal) { showToast(`Kode server: ${code}`); return; }
  modal.innerHTML = `<div class="modal-box">
    <h2>🚀 Server Berhasil Dibuat!</h2>
    <p>Bagikan kode 6 karakter ini ke temanmu:</p>
    <div class="code-input-big" style="background:rgba(240,138,93,.22);border:1px solid #f08a5d;border-radius:10px;padding:14px;">${code}</div>
    <p>Nama Dunia: <b>${name}</b></p>
    <div class="row" style="margin-top:8px;">
      <button id="modal-copy-code" class="btn-main">📋 Copy Kode</button>
      <button id="modal-close-code" class="btn-sm alt">Tutup</button>
    </div>
  </div>`;
  modal.classList.remove('hidden');
  $('modal-copy-code')?.addEventListener('click', () => {
    navigator.clipboard?.writeText(code);
    showToast('Kode disalin: ' + code);
  });
  $('modal-close-code')?.addEventListener('click', () => modal.classList.add('hidden'));
}

// ================= MULTIPLAYER SOCKET =================
async function connectSocket() {
  const statusEl = $('menu-status');
  if (socket && socket.connected) return socket;
  if (socketConnecting) return null;
  socketConnecting = true;

  try {
    if (statusEl) statusEl.textContent = 'Memuat socket.io...';
    const mod = await import('https://cdn.socket.io/4.7.5/socket.io.esm.min.js');
    const io = mod.io;
    if (!io) throw new Error('io tidak ditemukan');

    if (statusEl) statusEl.textContent = 'Menghubungkan...';
    const guestName = localStorage.getItem('ambox_guest_name') || 'Player';
    socket = io(BACKEND_URL, {
      transports: ['websocket', 'polling'],
      query: {
        name: currentUser ? currentUser.username : guestName,
        code: currentUser ? currentUser.code : ''
      }
    });

    socket.on('connect', () => {
      socketConnecting = false;
      if (statusEl) {
        statusEl.textContent = '✅ Terhubung ke server online';
        setTimeout(() => statusEl.textContent = '', 1600);
      }
      if (currentUser) {
        socket.emit('registerProfile', {
          username: currentUser.username,
          password: '',
          code: currentUser.code
        });
      }
      friendsList.forEach(f => socket.emit('lookupFriend', { code: f.code }));
    });

    socket.on('connect_error', err => {
      socketConnecting = false;
      if (statusEl) statusEl.textContent = '❌ ' + err.message + ' — pakai Mode Offline';
    });

    socket.on('roomsList', list => renderServersList(list));
    socket.on('worldsList', list => {
      renderServersList(list);
      renderWorldsList(list);
    });

    socket.on('worldCreated', w => {
      currentRoomInfo = w;
      worldConfig = {
        code: w.code, name: w.name, seed: w.seed, theme: w.theme,
        density: w.density, gravity: w.grav, pvp: w.pvp, cops: w.cops,
        ragdoll: w.ragdoll, mode: w.mode, maxPlayers: w.maxPlayers, creator: w.creator
      };
      gameMode = w.mode || 'free';
      if (scene) applyTheme(w.theme);
      showServerCodeShare(w.code, w.name);
    });

    socket.on('roomJoined', room => {
      currentRoomInfo = room;
      worldConfig = {
        code: room.code, name: room.name, seed: room.seed, theme: room.theme,
        density: room.density, gravity: room.grav, pvp: room.pvp, cops: room.cops,
        ragdoll: room.ragdoll, mode: room.mode, maxPlayers: room.maxPlayers,
        creator: room.creator || ''
      };
      gameMode = room.mode || 'free';
      if (scene) applyTheme(worldConfig.theme);
      showToast(`🏠 Masuk room ${room.name} [${room.code}]`);
      updateHUD();
    });

    socket.on('joinError', msg => {
      showToast('❌ ' + msg, 3000);
    });

    socket.on('presence', list => {
      onlinePresence = list || [];
      friendsList.forEach(f => {
        const p = onlinePresence.find(o => o.code === f.code);
        if (p) {
          f.username = p.name;
          f.online = true;
          f.roomCode = p.roomCode;
        } else {
          f.online = false;
          f.roomCode = null;
        }
      });
      saveFriends();
      renderFriendsUI();
    });

    socket.on('friendLookupResult', ({ code, username, online, roomCode }) => {
      const f = friendsList.find(x => x.code === code);
      if (f) {
        f.username = username || f.username;
        f.online = !!online;
        f.roomCode = roomCode || null;
        saveFriends();
        renderFriendsUI();
      }
    });

    socket.on('friendInvite', ({ fromName, fromCode, roomCode }) => {
      showToast(`📨 ${fromName} (${fromCode}) mengundang ke Room [${roomCode}]`, 4500);
      const modal = $('invite-modal');
      if (modal) {
        modal.innerHTML = `<div class="modal-box"><h3>📨 Undangan Server</h3>
          <p><b>${fromName}</b> (${fromCode}) mengajak masuk room <b>${roomCode}</b></p>
          <div class="row" style="margin-top:10px">
            <button class="btn-main" id="inv-accept">Gabung</button>
            <button class="btn-sm alt" id="inv-decline">Tolak</button>
          </div></div>`;
        modal.classList.remove('hidden');
        $('inv-accept')?.addEventListener('click', () => {
          modal.classList.add('hidden');
          openCodeModalForServer(roomCode, `Room ${roomCode}`);
        });
        $('inv-decline')?.addEventListener('click', () => modal.classList.add('hidden'));
      }
    });

    socket.on('init', ({ id, players }) => {
      remotePlayers.forEach(rp => scene.remove(rp.rig.root));
      remotePlayers.clear();
      players.forEach(([pid, data]) => {
        if (pid !== socket.id) createRemotePlayer(pid, data);
      });
      updateHUD();
    });

    socket.on('playerJoin', ([id, data]) => {
      if (id !== socket.id) createRemotePlayer(id, data);
      updateHUD();
    });

    socket.on('playerMove', ([id, data]) => {
      const rp = remotePlayers.get(id);
      if (!rp) return;
      rp.target.set(data.x, data.y, data.z);
      rp.targetYaw = data.yaw || 0;
    });

    socket.on('playerLeave', id => {
      const rp = remotePlayers.get(id);
      if (rp) { scene.remove(rp.rig.root); remotePlayers.delete(id); }
      updateHUD();
    });

    socket.on('playerShoot', ([id, data]) => {
      const tracer = new THREE.Mesh(
        new THREE.CylinderGeometry(0.014, 0.014, 0.8, 5),
        new THREE.MeshBasicMaterial({ color: 0xff8844, transparent: true, opacity: 0.85 })
      );
      const dir = new THREE.Vector3(data.dx, data.dy, data.dz).normalize();
      tracer.position.set(data.x, data.y, data.z).addScaledVector(dir, 0.8);
      tracer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      scene.add(tracer);
      tracers.push({ mesh: tracer, life: 0.07 });
    });

    socket.on('takeDamage', ({ hp: newHp }) => {
      hp = newHp;
      const vig = $('damage-vignette');
      if (vig) { vig.classList.add('hit'); setTimeout(() => vig.classList.remove('hit'), 180); }
      if (hp <= 0) { hp = maxHp; localRig.root.position.set(0, 0, 0); }
      updateHUD();
    });

    socket.on('playerDied', ({ id, killerName, dir }) => {
      if (id === socket.id) {
        localDeath(new THREE.Vector3(dir?.x || 0, 1, dir?.z || 0));
      } else {
        const rp = remotePlayers.get(id);
        if (rp) {
          ragdollifyRig(rp.rig, new THREE.Vector3(dir?.x || 0, 1, dir?.z || 0), 8);
          remotePlayers.delete(id);
          addKillfeed(`${killerName || 'Player'} ➤ Player`);
          updateHUD();
        }
      }
    });

    socket.on('playerRespawn', ([id, data]) => {
      if (id !== socket.id) createRemotePlayer(id, data);
    });

    return socket;
  } catch (err) {
    socketConnecting = false;
    if (statusEl) statusEl.textContent = '❌ ' + err.message + ' — pakai Mode Offline';
    return null;
  }
}

function createRemotePlayer(id, data) {
  const existing = remotePlayers.get(id);
  if (existing) scene.remove(existing.rig.root);

  const hue = (id.charCodeAt(0) * 137) % 360;
  const color = new THREE.Color(`hsl(${hue}, 70%, 50%)`).getHex();
  const rig = createRig({ shirt: color, pants: 0x232733 });
  rig.root.position.set(data.x || 0, data.y || 0, data.z || 0);
  rig.root.rotation.y = data.yaw || 0;
  scene.add(rig.root);

  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 28px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(data.name || id.slice(0, 6), 128, 42);
  const label = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), depthTest: false })
  );
  label.position.y = 2.25; label.scale.set(3.4, 0.85, 1); rig.root.add(label);

  remotePlayers.set(id, {
    rig, group: rig.root,
    current: rig.root.position.clone(),
    target: new THREE.Vector3(data.x || 0, data.y || 0, data.z || 0),
    targetYaw: data.yaw || 0
  });
}

function updateRemotePlayers(dt) {
  remotePlayers.forEach(rp => {
    const before = rp.current.clone();
    rp.current.lerp(rp.target, Math.min(1, dt * 12));
    rp.rig.root.position.copy(rp.current);
    rp.rig.root.rotation.y = rp.targetYaw;
    const speed = before.distanceTo(rp.current) / Math.max(0.001, dt);
    animateRigWalk(rp.rig, dt, speed, false);
  });
}

// ================= SHOP =================
function openShop() {
  const modal = $('shop-modal');
  if (!modal) return;
  if ($('shop-money')) $('shop-money').textContent = '$' + money;
  modal.classList.remove('hidden');
  if (document.pointerLockElement) document.exitPointerLock?.();
}

function buyShopItem(item) {
  const prices = { medkit: 100, ammo: 150, smg: 600, shotgun: 900, armor: 400, speed: 500 };
  const cost = prices[item];
  if (!cost) return;
  if (money < cost) { showToast('Uang tidak cukup!'); return; }
  if ((item === 'smg' || item === 'shotgun') && unlockedWeapons.includes(item)) {
    showToast('Sudah punya senjata ini'); return;
  }
  money -= cost;
  if (item === 'medkit') { hp = maxHp; showToast('❤️ HP penuh'); }
  if (item === 'ammo') {
    Object.keys(WEAPONS).forEach(k => { WEAPONS[k].reserve = Math.min(300, WEAPONS[k].reserve + 120); });
    showToast('📦 Ammo +120');
  }
  if (item === 'smg') { unlockedWeapons.push('smg'); showToast('🔫 SMG terbuka! Tekan 2'); }
  if (item === 'shotgun') { unlockedWeapons.push('shotgun'); showToast('💥 Shotgun terbuka! Tekan 3'); }
  if (item === 'armor') { armor = Math.min(100, armor + 50); showToast('🛡️ Armor +50'); }
  if (item === 'speed') { speedMultiplier += 0.15; showToast('👟 Speed +15%'); }
  saveUserProgress();
  updateHUD();
  if ($('shop-money')) $('shop-money').textContent = '$' + money;
  updateAccountUI();
}

// ================= READ WORLD CONFIG FROM UI =================
function readWorldConfigFromUI() {
  const val = id => $(id)?.value;
  const chk = id => !!$(id)?.checked;
  let code = String(val('w-code') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 6) code = randomServerCode();
  worldConfig = {
    code,
    name: (val('w-name') || 'Ambox World').slice(0, 24),
    seed: Number(val('w-seed')) || 1337,
    theme: val('w-theme') || 'sunset',
    density: Number(val('w-density')) || 1,
    gravity: clamp(Number(val('w-grav')) || 22, 5, 25),
    pvp: chk('w-pvp'),
    cops: chk('w-cops'),
    ragdoll: chk('w-ragdoll'),
    mode: val('w-mode') || selectedModeCard || 'free',
    maxPlayers: Number(val('w-max')) || 16,
    creator: currentUser ? currentUser.username : 'LocalHost'
  };
  gameMode = worldConfig.mode;
}

function saveWorldLocally(cfg) {
  const idx = localWorlds.findIndex(w => w.code === cfg.code);
  const entry = { ...cfg, savedAt: Date.now() };
  if (idx >= 0) localWorlds[idx] = entry;
  else localWorlds.push(entry);
  saveLocalWorlds();
  renderWorldsList(localWorlds);
}

// ================= TOUCH CONTROLS =================
function setupTouchControls() {
  $('touch-controls')?.classList.remove('hidden');
  const joyBase = $('joystick-base');
  const joyKnob = $('joystick-knob');
  if (!joyBase || !joyKnob) return;

  let joyId = null, cx = 0, cy = 0;
  function updateJoy(x, y) {
    let dx = x - cx, dy = y - cy;
    const maxR = 42, dist = Math.hypot(dx, dy);
    if (dist > maxR) { dx = dx / dist * maxR; dy = dy / dist * maxR; }
    joyVec.x = dx / maxR;
    joyVec.y = -dy / maxR;
    joyKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  }
  joyBase.addEventListener('pointerdown', e => {
    e.preventDefault(); joyId = e.pointerId; joyBase.setPointerCapture(e.pointerId);
    const r = joyBase.getBoundingClientRect();
    cx = r.left + r.width / 2; cy = r.top + r.height / 2;
    updateJoy(e.clientX, e.clientY);
  });
  joyBase.addEventListener('pointermove', e => {
    if (e.pointerId !== joyId) return;
    e.preventDefault(); updateJoy(e.clientX, e.clientY);
  });
  const resetJoy = e => {
    if (e.pointerId !== joyId) return;
    joyId = null; joyVec.x = 0; joyVec.y = 0;
    joyKnob.style.transform = 'translate(-50%, -50%)';
  };
  joyBase.addEventListener('pointerup', resetJoy);
  joyBase.addEventListener('pointercancel', resetJoy);

  const btnShoot = $('btn-shoot');
  btnShoot?.addEventListener('pointerdown', e => { e.preventDefault(); touchShoot = true; });
  btnShoot?.addEventListener('pointerup', () => touchShoot = false);
  btnShoot?.addEventListener('pointercancel', () => touchShoot = false);

  $('btn-ability')?.addEventListener('pointerdown', e => { e.preventDefault(); triggerAbility(); });
  $('btn-vehicle')?.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (inVehicle) exitVehicle(); else if (nearVehicle) enterVehicle(nearVehicle);
  });
  $('btn-jump')?.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (localPlayer && localPlayer.onGround && !inVehicle && !dead && !storyPaused) {
      localPlayer.velocity.y = 7.8; localPlayer.onGround = false;
    }
  });
  $('btn-reload')?.addEventListener('pointerdown', e => { e.preventDefault(); startReload(); });

  const btnAds = $('btn-ads');
  btnAds?.addEventListener('pointerdown', e => { e.preventDefault(); adsActive = true; updateHUD(); });
  btnAds?.addEventListener('pointerup', () => { adsActive = false; updateHUD(); });
  btnAds?.addEventListener('pointercancel', () => { adsActive = false; updateHUD(); });

  let lookId = null, lx = 0, ly = 0;
  renderer.domElement.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    e.preventDefault(); lookId = e.pointerId; lx = e.clientX; ly = e.clientY;
    renderer.domElement.setPointerCapture(e.pointerId);
  });
  renderer.domElement.addEventListener('pointermove', e => {
    if (e.pointerId !== lookId) return;
    e.preventDefault();
    const dx = e.clientX - lx, dy = e.clientY - ly;
    lx = e.clientX; ly = e.clientY;
    const sens = adsActive ? 0.003 : 0.0045;
    yaw -= dx * sens; pitch -= dy * sens;
    pitch = clamp(pitch, -1.5, 1.5);
    lookDeltaX += dx; lookDeltaY += dy;
  });
  const endLook = e => { if (e.pointerId === lookId) lookId = null; };
  renderer.domElement.addEventListener('pointerup', endLook);
  renderer.domElement.addEventListener('pointercancel', endLook);
}

// ================= UPDATE PLAYER =================
function updatePlayer(dt) {
  if (dead) {
    deadTimer -= dt;
    camera.position.y = Math.max(0.35, camera.position.y - dt * 2.2);
    camera.rotation.z = THREE.MathUtils.lerp(camera.rotation.z, cameraRoll, Math.min(1, dt * 6));
    if (deadTimer <= 0) respawnLocal();
    return;
  }
  if (storyPaused) {
    camera.position.set(localRig.root.position.x, localRig.root.position.y + 1.64, localRig.root.position.z);
    camera.rotation.y = yaw; camera.rotation.x = pitch; camera.rotation.z = 0;
    return;
  }

  let fwd = joyVec.y, strafe = joyVec.x;
  if (!isTouchDevice) {
    if (keys['w']) fwd = 1; else if (keys['s']) fwd = -1;
    if (keys['d']) strafe = 1; else if (keys['a']) strafe = -1;
  }

  const sprint = !isTouchDevice && keys['shift'] && fwd > 0.2;
  const ch = CHARACTERS[characterId] || CHARACTERS.ghost;
  let maxSpd = (sprint ? localPlayer.sprintSpeed : localPlayer.speed) * speedMultiplier * ch.speedMul;
  if (abilityBuff.sprint) maxSpd *= 2.2;

  const mag = Math.min(1, Math.hypot(fwd, strafe));
  if (mag > 0.01) {
    const len = Math.hypot(fwd, strafe) || 1;
    const nF = fwd / len, nS = strafe / len;
    const spd = maxSpd * mag * dt;
    const fX = -Math.sin(yaw), fZ = -Math.cos(yaw);
    const rX = Math.cos(yaw), rZ = -Math.sin(yaw);
    localRig.root.position.x += (fX * nF + rX * nS) * spd;
    localRig.root.position.z += (fZ * nF + rZ * nS) * spd;
    playerBob += dt * (sprint ? 12 : 9) * mag;
  } else {
    playerBob *= Math.pow(0.85, dt * 60);
  }
  localRig.root.rotation.y = yaw;

  if ((keys[' '] || keys['arrowup']) && localPlayer.onGround) {
    localPlayer.velocity.y = 7.8; localPlayer.onGround = false;
  }
  localPlayer.velocity.y -= worldConfig.gravity * dt;
  localRig.root.position.y += localPlayer.velocity.y * dt;
  if (localRig.root.position.y <= 0) {
    localRig.root.position.y = 0; localPlayer.velocity.y = 0; localPlayer.onGround = true;
  }
  localRig.root.position.x = clamp(localRig.root.position.x, -490, 490);
  localRig.root.position.z = clamp(localRig.root.position.z, -490, 490);

  const bobY = Math.abs(Math.sin(playerBob)) * (isTouchDevice ? 0.035 : 0.045);
  camera.position.set(
    localRig.root.position.x,
    localRig.root.position.y + (adsActive ? 1.58 : 1.64) + bobY,
    localRig.root.position.z
  );
  camera.rotation.order = 'YXZ';
  camera.rotation.y = yaw; camera.rotation.x = pitch;
  camera.rotation.z = Math.sin(playerBob * 0.5) * 0.004;

  const targetFov = adsActive ? 55 : 75;
  if (Math.abs(camera.fov - targetFov) > 0.1) {
    camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 12);
    camera.updateProjectionMatrix();
  }

  if ((mouseDown || touchShoot) && !inVehicle) {
    const w = getCurrentWeapon();
    if (w.auto || mouseDown) shoot();
  }

  if (mode === 'online' && socket && socket.connected) {
    socket.emit('move', {
      x: localRig.root.position.x,
      y: localRig.root.position.y,
      z: localRig.root.position.z,
      yaw, inVehicle: false
    });
  }
}

function updateWeatherFX(dt) {
  if (worldConfig.theme !== 'storm') return;
  lightningTimer -= dt;
  if (lightningTimer <= 0) {
    lightningTimer = 3 + Math.random() * 6;
    if (sunLight) sunLight.intensity = 6;
    setTimeout(() => applyTheme('storm'), 90);
  }
}

// ================= ANIMATE =================
function animate() {
  if (!gameLoopRunning) return;
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);

  if (inVehicle) updateVehicle(dt);
  else { updatePlayer(dt); nearVehicle = findNearVehicle(); }

  updateAbility(dt);
  updateViewmodel(dt);
  updateRemotePlayers(dt);
  updateNPCs(dt);
  updateWanted(dt);
  updateTracersAndParticles(dt);
  updateRagdolls(dt);
  updatePickups(dt);
  updateWeatherFX(dt);
  checkMission();
  drawMinimap();
  updateHUD();

  renderer.render(scene, camera);
}

// ================= START GAME =================
function startGame(selectedMode) {
  isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  mode = selectedMode || 'local';

  $('menu')?.classList.add('hidden');
  $('hud')?.classList.remove('hidden');
  $('quick-buttons')?.classList.remove('hidden');
  $('mission-bar')?.classList.remove('hidden');
  $('minimap')?.classList.remove('hidden');
  $('hint')?.classList.remove('hidden');
  $('crosshair')?.classList.remove('hidden');
  $('killfeed')?.classList.remove('hidden');
  document.body.classList.add('in-game');

  applyCharacterStats();

  if (!gameStarted) {
    gameStarted = true;
    initThree();
    startMission(0);
    if (isTouchDevice) setupTouchControls();

    const m = (getMissionPool()[0]?.target) || new THREE.Vector3(60, 0, 20);
    const d = Math.hypot(m.x, m.z) || 1;
    yaw = Math.atan2(-m.x / d, -m.z / d);
    pitch = -0.05;

    gameLoopRunning = true;
    animate();
  } else {
    applyTheme(worldConfig.theme);
  }

  if (!currentUser) {
    if (!localStorage.getItem('ambox_guest_name')) {
      localStorage.setItem('ambox_guest_name', 'Guest' + Math.floor(Math.random() * 900 + 100));
    }
  }

  if (mode === 'online' && socket && socket.connected) {
    socket.emit('setCharacter', { character: characterId });
  }

  updateHUD();
  updateAccountUI();
}

// ================= TABS & UI LISTENERS =================
function setupTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      document.querySelectorAll('.tab-content').forEach(c => c.classList.add('hidden'));
      const target = $('tab-' + btn.dataset.tab);
      if (target) target.classList.remove('hidden');
    });
  });
}

function setupModeCards() {
  const desc = {
    free: 'Mode Free: Main bebas, 3 misi ringan, semua fitur tersedia.',
    storyline: 'Storyline: 6 bab cerita berseri dengan dialog & misi khusus.',
    sandbox: 'Sandbox: Bebas tanpa misi, semua senjata & aksi terbuka.'
  };
  document.querySelectorAll('.mode-card').forEach(card => {
    card.addEventListener('click', () => {
      document.querySelectorAll('.mode-card').forEach(c => c.classList.remove('active'));
      card.classList.add('active');
      selectedModeCard = card.dataset.mode;
      if ($('mode-desc')) $('mode-desc').textContent = desc[selectedModeCard] || '';
      const wMode = $('w-mode');
      if (wMode) wMode.value = selectedModeCard;
    });
  });
}

function setupCharacterCards() {
  document.querySelectorAll('.char-card').forEach(card => {
    card.addEventListener('click', () => {
      const cid = card.dataset.char;
      if (!CHARACTERS[cid]) return;
      characterId = cid;
      saveCharacterChoice();
      applyCharacterStats();
      showToast(`Karakter dipilih: ${CHARACTERS[cid].name}`);
      if (mode === 'online' && socket && socket.connected) {
        socket.emit('setCharacter', { character: characterId });
      }
    });
  });
}

function setupUIListeners() {
  loadCurrentUser();
  loadFriends();
  loadLocalWorlds();
  loadCharacterChoice();
  applyUserToGame();
  applyCharacterStats();
  updateAccountUI();
  renderWorldsList(localWorlds);
  setupTabs();
  setupModeCards();
  setupCharacterCards();

  // Profil
  $('btn-register')?.addEventListener('click', () => {
    const res = createAccount($('inp-user').value, $('inp-pass').value);
    showToast(res.msg); updateAccountUI();
  });
  $('btn-login')?.addEventListener('click', () => {
    const res = loginAccount($('inp-user').value, $('inp-pass').value);
    showToast(res.msg); updateAccountUI();
  });
  $('btn-logout')?.addEventListener('click', () => {
    saveUserProgress();
    currentUser = null; saveCurrentUser();
    updateAccountUI(); showToast('Logout berhasil');
  });
  $('btn-copy-code')?.addEventListener('click', () => {
    if (!currentUser) return;
    navigator.clipboard?.writeText(currentUser.code);
    showToast('Kode profil disalin: ' + currentUser.code);
  });
  $('prof-code')?.addEventListener('click', () => {
    if (!currentUser) return;
    navigator.clipboard?.writeText(currentUser.code);
    showToast('Kode profil disalin: ' + currentUser.code);
  });

  // Teman
  $('btn-add-friend')?.addEventListener('click', () => {
    const inp = $('inp-friend-code');
    addFriendByCode(inp.value);
    inp.value = '';
  });

  // Play offline / online
  $('btn-solo')?.addEventListener('click', () => {
    readWorldConfigFromUI();
    gameMode = selectedModeCard || worldConfig.mode;
    worldConfig.mode = gameMode;
    saveWorldLocally(worldConfig);
    startGame('local');
  });

  $('btn-global-online')?.addEventListener('click', async () => {
    readWorldConfigFromUI();
    gameMode = selectedModeCard || worldConfig.mode;
    worldConfig.mode = gameMode;
    const s = await connectSocket();
    if (!s) {
      showToast('Backend offline — mulai mode lokal');
      startGame('local');
      return;
    }
    s.emit('createWorld', {
      name: worldConfig.name || 'Global World',
      code: worldConfig.code,
      seed: worldConfig.seed,
      theme: worldConfig.theme,
      density: worldConfig.density,
      grav: worldConfig.gravity,
      pvp: worldConfig.pvp,
      cops: worldConfig.cops,
      ragdoll: worldConfig.ragdoll,
      mode: gameMode,
      maxPlayers: worldConfig.maxPlayers
    });
    startGame('online');
  });

  // World tab
  $('btn-host-server')?.addEventListener('click', async () => {
    readWorldConfigFromUI();
    gameMode = worldConfig.mode;
    saveWorldLocally(worldConfig);
    const s = await connectSocket();
    if (!s) {
      showToast('Backend offline — dunia disimpan lokal & dimainkan offline');
      startGame('local');
      return;
    }
    s.emit('createWorld', {
      name: worldConfig.name,
      code: worldConfig.code,
      seed: worldConfig.seed,
      theme: worldConfig.theme,
      density: worldConfig.density,
      grav: worldConfig.gravity,
      pvp: worldConfig.pvp,
      cops: worldConfig.cops,
      ragdoll: worldConfig.ragdoll,
      mode: gameMode,
      maxPlayers: worldConfig.maxPlayers
    });
    startGame('online');
  });

  $('btn-save-world')?.addEventListener('click', () => {
    readWorldConfigFromUI();
    saveWorldLocally(worldConfig);
    if (socket && socket.connected && currentRoomInfo) {
      socket.emit('updateWorld', {
        code: currentRoomInfo.code,
        name: worldConfig.name,
        seed: worldConfig.seed,
        theme: worldConfig.theme,
        density: worldConfig.density,
        grav: worldConfig.gravity,
        pvp: worldConfig.pvp,
        cops: worldConfig.cops,
        ragdoll: worldConfig.ragdoll,
        mode: worldConfig.mode
      });
    }
    showToast('💾 Dunia disimpan');
  });

  $('btn-delete-world')?.addEventListener('click', () => {
    readWorldConfigFromUI();
    if (currentRoomInfo && socket && socket.connected) {
      socket.emit('deleteWorld', { code: currentRoomInfo.code });
    }
    localWorlds = localWorlds.filter(w => w.code !== worldConfig.code);
    saveLocalWorlds();
    renderWorldsList(localWorlds);
    showToast('🗑️ Dunia dihapus');
  });

  // Join room by code (tab servers)
  $('btn-join-room')?.addEventListener('click', () => {
    const code = ($('inp-join-code')?.value || '').toUpperCase().trim();
    if (code.length !== 6) { showToast('Kode server harus 6 karakter'); return; }
    directJoinByCode(code);
  });

  // Quick buttons in-game
  $('btn-shop')?.addEventListener('click', openShop);
  $('btn-wanted-test')?.addEventListener('click', () => addWanted(1));
  $('btn-invite-friend')?.addEventListener('click', () => {
    if (!currentRoomInfo) { showToast('Buat/join room dulu untuk mengundang'); return; }
    const onlineFriends = friendsList.filter(f => f.online);
    if (!onlineFriends.length) { showToast('Belum ada teman yang online'); return; }
    onlineFriends.forEach(f => inviteFriend(f.code));
  });

  $('btn-close-shop')?.addEventListener('click', () => $('shop-modal')?.classList.add('hidden'));
  document.querySelectorAll('.shop-item').forEach(btn => {
    btn.addEventListener('click', () => buyShopItem(btn.dataset.item));
  });

  window.__joinFriendRoom = (code) => openCodeModalForServer(code, `Room ${code}`);
  window.__inviteFriend = (code) => inviteFriend(code);
}

setupUIListeners();
console.log('Ambox v5 main.js loaded ✅');