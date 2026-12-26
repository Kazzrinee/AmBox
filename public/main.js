import * as THREE from 'three';

// ================= KONFIGURASI BACKEND =================
const BACKEND_URL = localStorage.getItem('ambox_backend') || 'http://localhost:3000';

// ================= STATE GLOBAL =================
let scene, camera, renderer, clock;
let localRig, localPlayer;
let remotePlayers = new Map();
let socket = null;
let mode = 'local'; // local | online
let inRoomCode = null;
let currentRoomInfo = null;

let worldConfig = {
  seed: 1337,
  theme: 'sunset',
  density: 1,
  gravity: 22,
  pvp: true,
  cops: true,
  ragdoll: true,
  name: 'Ambox World'
};

let rng = mulberry32(1337);

let money = 0, hp = 100, maxHp = 100;
let armor = 0;
let speedMultiplier = 1;
let kills = 0, level = 1;

let unlockedWeapons = ['pistol'];
let currentWeaponIdx = 0;
const WEAPONS = {
  pistol:  { name: 'Pistol',  magSize: 15, ammo: 15, reserve: 120, dmg: 35, rof: 0.22, spread: 0.008, recoil: 0.55, auto: false, pellets: 1 },
  smg:     { name: 'SMG',     magSize: 35, ammo: 35, reserve: 210, dmg: 22, rof: 0.075, spread: 0.018, recoil: 0.32, auto: true, pellets: 1 },
  shotgun: { name: 'Shotgun', magSize: 6,  ammo: 6,  reserve: 48,  dmg: 26, rof: 0.75, spread: 0.055, recoil: 1.25, auto: false, pellets: 7 }
};
let reloading = false, reloadTimer = 0;
let adsActive = false;

let currentMission = null;
let missionMarkers = [];
let keys = {};
let vehicles = [], nearVehicle = null, inVehicle = null;
let wantedLevel = 0, wantedTimer = 0, policeUnits = [], policeOfficers = [];
let npcs = [];
let barrels = [];
let pickups = [];
let tracers = [], particles = [], casings = [], ragdolls = [];
let yaw = 0, pitch = 0;
let lookDeltaX = 0, lookDeltaY = 0;
let mouseDown = false;
let minimapCtx;
let audioCtx;
let viewRoot, muzzleFlashMesh, muzzleLight, viewMag;
let isTouchDevice = false;
let touchShoot = false;
let joyVec = { x: 0, y: 0 };
let playerBob = 0;
let recoil = 0, reloadAnim = 0;
let dead = false, deadTimer = 0;
let cameraRoll = 0;
let envTex;
let worldGroup;
let sunLight, hemiLight;
let lightningTimer = 0;
let lastShotTime = 0;
let localArmorMesh = null;

// ================= AKUN & TEMAN (LOCALSTORAGE + SERVER) =================
const STORAGE_KEYS = {
  ACCOUNTS: 'ambox_accounts_v4',
  CURRENT: 'ambox_current_user_v4',
  FRIENDS: 'ambox_friends_v4'
};

let currentUser = null;
let friendsList = [];

function loadAccounts() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.ACCOUNTS) || '{}'); }
  catch { return {}; }
}
function saveAccounts(obj) {
  localStorage.setItem(STORAGE_KEYS.ACCOUNTS, JSON.stringify(obj));
}
function saveCurrentUser() {
  if (currentUser) localStorage.setItem(STORAGE_KEYS.CURRENT, JSON.stringify(currentUser));
  else localStorage.removeItem(STORAGE_KEYS.CURRENT);
}
function loadCurrentUser() {
  try {
    const u = JSON.parse(localStorage.getItem(STORAGE_KEYS.CURRENT) || 'null');
    if (u) currentUser = u;
  } catch {}
}
function loadFriendsStorage() {
  try { friendsList = JSON.parse(localStorage.getItem(STORAGE_KEYS.FRIENDS) || '[]'); }
  catch { friendsList = []; }
}
function saveFriendsStorage() {
  localStorage.setItem(STORAGE_KEYS.FRIENDS, JSON.stringify(friendsList));
}

function generateFriendCode(username) {
  let hash = 0;
  for (let i = 0; i < username.length; i++) {
    hash = ((hash << 5) - hash) + username.charCodeAt(i);
    hash |= 0;
  }
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  let n = Math.abs(hash) + 7919;
  for (let i = 0; i < 4; i++) {
    code += chars[n % chars.length];
    n = Math.floor(n / chars.length) + 13;
  }
  return 'AMB-' + code;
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
    money: 500,
    kills: 0,
    level: 1,
    unlockedWeapons: ['pistol'],
    speedMultiplier: 1,
    maxHp: 100,
    savedWorld: { ...worldConfig }
  };
  accounts[uname.toLowerCase()] = user;
  saveAccounts(accounts);
  currentUser = user;
  saveCurrentUser();
  applyUserToGame();
  if (socket && socket.connected) socket.emit('registerUser', { username: user.username, code: user.code });
  return { ok: true, msg: 'Akun dibuat! Kode profil: ' + user.code };
}

function loginAccount(username, password) {
  const uname = username.trim().toLowerCase();
  const accounts = loadAccounts();
  const user = accounts[uname];
  if (!user) return { ok: false, msg: 'Akun tidak ditemukan' };
  if (user.password !== btoa(password)) return { ok: false, msg: 'Password salah' };
  currentUser = user;
  saveCurrentUser();
  applyUserToGame();
  if (socket && socket.connected) socket.emit('registerUser', { username: user.username, code: user.code });
  return { ok: true, msg: 'Login berhasil sebagai ' + user.username };
}

function saveUserProgress() {
  if (!currentUser) return;
  currentUser.money = money;
  currentUser.kills = kills;
  currentUser.level = level;
  currentUser.unlockedWeapons = [...unlockedWeapons];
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
      unlockedWeapons, speedMultiplier, maxHp
    });
  }
}

function applyUserToGame() {
  if (!currentUser) {
    money = 0; kills = 0; level = 1; maxHp = 100; hp = 100;
    unlockedWeapons = ['pistol']; speedMultiplier = 1;
    return;
  }
  money = currentUser.money || 0;
  kills = currentUser.kills || 0;
  level = currentUser.level || 1;
  maxHp = currentUser.maxHp || 100;
  hp = maxHp;
  unlockedWeapons = Array.isArray(currentUser.unlockedWeapons) && currentUser.unlockedWeapons.length
    ? [...currentUser.unlockedWeapons] : ['pistol'];
  speedMultiplier = currentUser.speedMultiplier || 1;
  currentWeaponIdx = 0;
}

function updateAccountUI() {
  const accBox = document.getElementById('account-box');
  const profBox = document.getElementById('profile-box');
  if (!accBox || !profBox) return;
  if (currentUser) {
    accBox.classList.add('hidden');
    profBox.classList.remove('hidden');
    document.getElementById('prof-name').textContent = currentUser.username;
    document.getElementById('prof-code').textContent = currentUser.code;
    document.getElementById('prof-money').textContent = money;
    document.getElementById('prof-level').textContent = level;
    document.getElementById('prof-kills').textContent = kills;
  } else {
    accBox.classList.remove('hidden');
    profBox.classList.add('hidden');
  }
  renderFriendsUI();
}

function renderFriendsUI() {
  const box = document.getElementById('friends-list');
  if (!box) return;
  if (!friendsList.length) {
    box.innerHTML = '<div style="opacity:.6">Belum ada teman. Masukkan kode AMB-XXXX.</div>';
    return;
  }
  box.innerHTML = friendsList.map(f => {
    const online = f.online ? '🟢 Online' : '⚪ Offline';
    const room = f.roomCode ? `Room: ${f.roomCode}` : '';
    return `<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0;border-bottom:1px solid rgba(255,255,255,.08)">
      <div><b>${f.username}</b> <small style="opacity:.7">${f.code}</small><br><small>${online} ${room}</small></div>
      <div style="display:flex;gap:4px">
        ${f.roomCode ? `<button class="btn-sm" onclick="window.__joinFriendRoom('${f.roomCode}')">Gabung</button>` : ''}
        ${f.online ? `<button class="btn-sm alt" onclick="window.__inviteFriend('${f.code}')">Undang</button>` : ''}
      </div>
    </div>`;
  }).join('');
}

function addFriendByCode(codeInput) {
  const code = codeInput.trim().toUpperCase();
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
  const friend = { username: 'Mencari...', code, online: false, roomCode: null };
  friendsList.push(friend);
  saveFriendsStorage();
  renderFriendsUI();
  if (socket && socket.connected) {
    socket.emit('lookupFriend', { code });
  } else {
    showToast('Teman ditambahkan (offline lookup)');
  }
}

// ================= ERROR OVERLAY =================
function showError(msg) {
  console.error('Ambox error:', msg);
  let el = document.getElementById('error-overlay');
  if (!el) {
    el = document.createElement('div');
    el.id = 'error-overlay';
    el.style.cssText =
      'position:fixed;top:0;left:0;right:0;z-index:999;background:rgba(180,0,0,.95);' +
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
  return function() {
    let t = a += 0x6D2B79F5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function showToast(text, duration = 2200) {
  const box = document.getElementById('toast-box');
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
  const kf = document.getElementById('killfeed');
  if (!kf) return;
  const row = document.createElement('div');
  row.className = 'kf-row';
  row.textContent = text;
  kf.prepend(row);
  while (kf.children.length > 5) kf.lastChild.remove();
  setTimeout(() => { row.style.opacity = '0'; setTimeout(() => row.remove(), 300); }, 4000);
}

// ================= AUDIO SYNTH =================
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
    }
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.55);
  } catch {}
}

// ================= THEME & WORLD BUILD =================
function applyTheme(themeName) {
  if (!scene) return;
  if (themeName === 'sunset') {
    scene.background = new THREE.Color(0x9b4d78);
    scene.fog = new THREE.Fog(0xf08a5d, 85, 420);
    if (sunLight) { sunLight.color.setHex(0xffc078); sunLight.intensity = 2.7; }
    if (hemiLight) { hemiLight.color.setHex(0xffb37a); hemiLight.groundColor.setHex(0x3a243b); hemiLight.intensity = 0.8; }
  } else if (themeName === 'night') {
    scene.background = new THREE.Color(0x070b1a);
    scene.fog = new THREE.Fog(0x0b1226, 60, 320);
    if (sunLight) { sunLight.color.setHex(0x88aaff); sunLight.intensity = 0.9; }
    if (hemiLight) { hemiLight.color.setHex(0x334477); hemiLight.groundColor.setHex(0x111122); hemiLight.intensity = 0.45; }
  } else if (themeName === 'storm') {
    scene.background = new THREE.Color(0x261b35);
    scene.fog = new THREE.Fog(0x3a2a50, 35, 220);
    if (sunLight) { sunLight.color.setHex(0xaa99cc); sunLight.intensity = 1.1; }
    if (hemiLight) { hemiLight.color.setHex(0x665588); hemiLight.groundColor.setHex(0x221a30); hemiLight.intensity = 0.55; }
  } else {
    scene.background = new THREE.Color(0x87ceeb);
    scene.fog = new THREE.Fog(0x9cc9e8, 100, 460);
    if (sunLight) { sunLight.color.setHex(0xfff5e0); sunLight.intensity = 2.6; }
    if (hemiLight) { hemiLight.color.setHex(0xbdd7ff); hemiLight.groundColor.setHex(0x3a5f2a); hemiLight.intensity = 0.9; }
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

// ================= SHARED MATERIALS =================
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
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  document.body.appendChild(renderer.domElement);

  clock = new THREE.Clock();
  minimapCtx = document.getElementById('minimap').getContext('2d');

  buildEnvironmentMap();

  hemiLight = new THREE.HemisphereLight(0xbdd7ff, 0x3a5f2a, 0.85);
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
    const k = e.key.toLowerCase();
    keys[k] = true;
    if (k === 'f') {
      if (inVehicle) exitVehicle();
      else if (nearVehicle) enterVehicle(nearVehicle);
    }
    if (k === 'r') startReload();
    if (k === 't') addWanted(1);
    if (k === 'h' && inVehicle) playSynth('horn');
    if (k === '1') switchWeapon(0);
    if (k === '2' && unlockedWeapons.includes('smg')) switchWeapon(unlockedWeapons.indexOf('smg'));
    if (k === '3' && unlockedWeapons.includes('shotgun')) switchWeapon(unlockedWeapons.indexOf('shotgun'));
    if (k === 'b') openShop();
  });

  window.addEventListener('keyup', e => {
    keys[e.key.toLowerCase()] = false;
  });

  if (!isTouchDevice) {
    renderer.domElement.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'mouse') return;
      if (document.pointerLockElement === renderer.domElement) {
        if (e.button === 0) mouseDown = true;
        if (e.button === 2) adsActive = true;
      } else {
        renderer.domElement.requestPointerLock?.();
      }
    });
    document.addEventListener('pointerup', e => {
      if (e.pointerType === 'mouse') {
        if (e.button === 0) mouseDown = false;
        if (e.button === 2) adsActive = false;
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

// ================= WORLD GENERATION (SEEDED) =================
function buildWorld() {
  while (worldGroup.children.length) {
    const ch = worldGroup.children.pop();
    worldGroup.remove(ch);
  }

  // Ground
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1000, 1000, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0x4b8b43, roughness: 0.95, metalness: 0.02 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  worldGroup.add(ground);

  // Lake (seeded position offset)
  const lakeX = -60 - Math.floor(rng() * 30);
  const lakeZ = -60 - Math.floor(rng() * 30);
  const lake = new THREE.Mesh(
    new THREE.CircleGeometry(20, 36),
    new THREE.MeshStandardMaterial({ color: 0x2d7fb8, roughness: 0.12, metalness: 0.35, transparent: true, opacity: 0.9 })
  );
  lake.rotation.x = -Math.PI / 2;
  lake.position.set(lakeX, 0.08, lakeZ);
  lake.receiveShadow = true;
  worldGroup.add(lake);

  const roadMat = new THREE.MeshStandardMaterial({ color: 0x27292e, roughness: 0.88 });
  const sideMat = new THREE.MeshStandardMaterial({ color: 0x8a8d92, roughness: 0.9 });
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xe8c84a, roughness: 0.7 });
  const whiteLineMat = new THREE.MeshStandardMaterial({ color: 0xd8d8d8, roughness: 0.8 });

  const ROAD_STEP = 40;
  const ROAD_MAX = 200;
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

  // Buildings with textures seeded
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
          map: buildingTextures[texIdx],
          roughness: 0.78,
          metalness: 0.08
        });
        const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        const offset = sub === 1 ? 0 : (s === 0 ? -5.5 : 5.5);
        b.position.set(centerX + offset, h / 2, centerZ + (rng() - 0.5) * 2);
        b.castShadow = true;
        b.receiveShadow = true;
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

  // Trees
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

  // Lamps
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

// ================= HUMANOID RIG & ANIMASI =================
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
  pelvisMesh.castShadow = true;
  pelvis.add(pelvisMesh);

  const torso = new THREE.Group();
  torso.position.y = 0.11;
  pelvis.add(torso);

  const torsoMesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.58, 0.3), shirtMat);
  torsoMesh.position.y = 0.31;
  torsoMesh.castShadow = true;
  torso.add(torsoMesh);

  const head = new THREE.Group();
  head.position.y = 0.62;
  torso.add(head);
  const headMesh = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.36), skinMat);
  headMesh.position.y = 0.19;
  headMesh.castShadow = true;
  head.add(headMesh);

  const hair = new THREE.Mesh(
    new THREE.BoxGeometry(0.38, 0.12, 0.38),
    new THREE.MeshStandardMaterial({ color: opts.hair ?? 0x222222, roughness: 0.9 })
  );
  hair.position.y = 0.37;
  head.add(hair);

  function makeArm(side) {
    const g = new THREE.Group();
    g.position.set(side * 0.33, 0.52, 0);
    const upper = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.58, 0.16), shirtMat);
    upper.position.y = -0.29;
    upper.castShadow = true;
    g.add(upper);
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.15), skinMat);
    hand.position.y = -0.63;
    g.add(hand);
    return g;
  }

  function makeLeg(side) {
    const g = new THREE.Group();
    g.position.set(side * 0.14, 0, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.74, 0.21), pantsMat);
    leg.position.y = -0.37;
    leg.castShadow = true;
    g.add(leg);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.28), shared.shoe);
    shoe.position.set(0, -0.76, 0.05);
    g.add(shoe);
    return g;
  }

  const armL = makeArm(-1);
  const armR = makeArm(1);
  const legL = makeLeg(-1);
  const legR = makeLeg(1);

  torso.add(armL);
  torso.add(armR);
  pelvis.add(legL);
  pelvis.add(legR);

  return {
    root, pelvis, torso, head, armL, armR, legL, legR,
    phase: rng() * Math.PI * 2,
    flinch: 0
  };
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

// ================= RAGDOLL =================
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
      obj: p.obj,
      vel: v,
      angVel: new THREE.Vector3(
        (Math.random() - 0.5) * 12,
        (Math.random() - 0.5) * 12,
        (Math.random() - 0.5) * 12
      ),
      radius: p.r,
      life: 5 + Math.random() * 1.5,
      settled: false,
      sink: 0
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
          r.vel.y *= -0.32;
          r.vel.x *= 0.72;
          r.vel.z *= 0.72;
          r.angVel.multiplyScalar(0.55);
        } else {
          r.vel.set(0, 0, 0);
          r.angVel.set(0, 0, 0);
          r.settled = true;
        }
      }
      r.obj.position.x = clamp(r.obj.position.x, -490, 490);
      r.obj.position.z = clamp(r.obj.position.z, -490, 490);
    } else if (r.life < 1.3) {
      r.sink += dt * 0.55;
      r.obj.position.y -= dt * 0.55;
      if (r.sink > 1.3) {
        scene.remove(r.obj);
        ragdolls.splice(i, 1);
      }
    }
  }
}

// ================= LOCAL PLAYER & VIEWMODEL =================
function buildLocalPlayer() {
  localRig = createRig({ shirt: 0x274690, pants: 0x1f232d, hair: 0x1b1b1b });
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

  const gun = new THREE.Group();
  viewRoot.add(gun);

  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.068, 0.25), shared.gunBody);
  receiver.position.set(0, 0, -0.06);
  gun.add(receiver);

  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.016, 0.22), shared.metalDark);
  rail.position.set(0, 0.043, -0.06);
  gun.add(rail);

  const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.048, 0.15), shared.gunGrip);
  handguard.position.set(0, 0.006, -0.245);
  gun.add(handguard);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.2, 8), shared.metalLight);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.012, -0.385);
  gun.add(barrel);

  const brake = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.055, 8), shared.metalDark);
  brake.rotation.x = Math.PI / 2;
  brake.position.set(0, 0.012, -0.47);
  gun.add(brake);

  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.062, 0.14), shared.gunGrip);
  stock.position.set(0, -0.008, 0.13);
  gun.add(stock);

  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.085, 0.042), shared.gunGrip);
  grip.position.set(0, -0.068, 0.045);
  grip.rotation.x = 0.26;
  gun.add(grip);

  viewMag = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.13, 0.052), shared.metalDark);
  viewMag.position.set(0, -0.092, -0.075);
  viewMag.rotation.x = -0.12;
  gun.add(viewMag);

  const sightBase = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.018, 0.05), shared.metalDark);
  sightBase.position.set(0, 0.058, -0.04);
  gun.add(sightBase);

  const sightDot = new THREE.Mesh(
    new THREE.SphereGeometry(0.004, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xff3344 })
  );
  sightDot.position.set(0, 0.066, -0.02);
  gun.add(sightDot);

  const rightHand = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.06, 0.065), shared.glove);
  rightHand.position.set(0.005, -0.075, 0.05);
  rightHand.rotation.x = 0.25;
  gun.add(rightHand);

  const rightArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.26, 4, 8), shared.sleeve);
  rightArm.position.set(0.045, -0.16, 0.19);
  rightArm.rotation.x = 0.85;
  rightArm.rotation.z = -0.35;
  gun.add(rightArm);

  const leftHand = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.052, 0.075), shared.glove);
  leftHand.position.set(-0.005, -0.028, -0.235);
  gun.add(leftHand);

  const leftArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.28, 4, 8), shared.sleeve);
  leftArm.position.set(-0.085, -0.115, -0.08);
  leftArm.rotation.x = 1.05;
  leftArm.rotation.z = 0.55;
  gun.add(leftArm);

  muzzleFlashMesh = new THREE.Group();
  const flashMat = new THREE.MeshBasicMaterial({
    color: 0xffd166, transparent: true, opacity: 0, depthTest: false, blending: THREE.AdditiveBlending
  });
  const f1 = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.14, 6), flashMat);
  f1.rotation.x = -Math.PI / 2;
  f1.position.z = -0.06;
  muzzleFlashMesh.add(f1);
  const f2 = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 6), flashMat);
  muzzleFlashMesh.add(f2);
  muzzleFlashMesh.position.set(0, 0.012, -0.51);
  muzzleFlashMesh.userData.mat = flashMat;
  gun.add(muzzleFlashMesh);

  muzzleLight = new THREE.PointLight(0xffbb55, 0, 8, 2);
  muzzleLight.position.set(0, 0.012, -0.52);
  gun.add(muzzleLight);

  updateViewmodel(0);
}

function getCurrentWeaponKey() {
  return unlockedWeapons[currentWeaponIdx] || 'pistol';
}
function getCurrentWeapon() {
  return WEAPONS[getCurrentWeaponKey()];
}
function switchWeapon(idx) {
  if (idx < 0 || idx >= unlockedWeapons.length) return;
  if (reloading) return;
  currentWeaponIdx = idx;
  const w = getCurrentWeapon();
  updateHUD();
  showToast('Senjata: ' + w.name);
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
      w.ammo += take;
      w.reserve -= take;
      reloading = false;
      reloadAnim = 0;
      updateHUD();
    }
  }

  const bobX = Math.sin(playerBob) * 0.0045;
  const bobY = Math.abs(Math.sin(playerBob * 2)) * 0.0045;

  let baseX = 0.17, baseY = -0.17, baseZ = -0.34;
  if (adsActive && !inVehicle) {
    baseX = 0.0; baseY = -0.115; baseZ = -0.23;
  }

  const targetX = baseX + bobX - clamp(lookDeltaX * 0.00012, -0.03, 0.03);
  const targetY = baseY - bobY + clamp(lookDeltaY * 0.00012, -0.03, 0.03) - reloadAnim * 0.11;
  const targetZ = baseZ + recoil * 0.028;

  viewRoot.position.x += (targetX - viewRoot.position.x) * Math.min(1, dt * 14 || 1);
  viewRoot.position.y += (targetY - viewRoot.position.y) * Math.min(1, dt * 14 || 1);
  viewRoot.position.z += (targetZ - viewRoot.position.z) * Math.min(1, dt * 20 || 1);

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

  const ch = document.getElementById('crosshair');
  if (ch) ch.classList.toggle('fire', recoil > 0.35);
}

// ================= VEHICLES =================
function createVehicle(x, z, color, yawRot = 0) {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.28, metalness: 0.55 });
  const darkMat = shared.gunGrip;

  const body = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.72, 4.4), bodyMat);
  body.position.y = 0.72;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(1.75, 0.62, 2.0),
    new THREE.MeshStandardMaterial({ color: 0x1b222a, roughness: 0.12, metalness: 0.75 })
  );
  cabin.position.set(0, 1.35, -0.15);
  cabin.castShadow = true;
  group.add(cabin);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.08, 1.7), bodyMat);
  roof.position.set(0, 1.68, -0.15);
  group.add(roof);

  const bumperF = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.2, 0.22), darkMat);
  bumperF.position.set(0, 0.48, 2.28);
  group.add(bumperF);
  const bumperR = bumperF.clone();
  bumperR.position.z = -2.28;
  group.add(bumperR);

  const lightMat = new THREE.MeshStandardMaterial({
    color: 0xffffdd, emissive: 0xffeeaa, emissiveIntensity: 1.0
  });
  const hlL = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.16, 0.08), lightMat);
  hlL.position.set(-0.65, 0.78, 2.22);
  group.add(hlL);
  const hlR = hlL.clone();
  hlR.position.x = 0.65;
  group.add(hlR);

  const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.28, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheels = [];
  const wheelDefs = [
    { x: -1.05, z: 1.45, front: true },
    { x: 1.05, z: 1.45, front: true },
    { x: -1.05, z: -1.45, front: false },
    { x: 1.05, z: -1.45, front: false }
  ];
  wheelDefs.forEach(d => {
    const pivot = new THREE.Group();
    pivot.position.set(d.x, 0.38, d.z);
    const w = new THREE.Mesh(wheelGeo, new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 }));
    w.castShadow = true;
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.3, 8), shared.metalLight);
    hub.rotation.z = Math.PI / 2;
    w.add(hub);
    pivot.add(w);
    group.add(pivot);
    wheels.push({ pivot, mesh: w, front: d.front });
  });

  group.position.set(x, 0, z);
  group.rotation.y = yawRot;
  scene.add(group);

  const v = {
    group, wheels, bodyMat,
    speed: 0, maxSpeed: 28, accel: 21, brake: 34, rotSpeed: 2.3,
    steer: 0, occupied: false
  };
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
  inVehicle = v;
  v.occupied = true;
  localRig.root.visible = false;
  if (viewRoot) viewRoot.visible = false;
}

function exitVehicle() {
  if (!inVehicle) return;
  const v = inVehicle;
  v.occupied = false;
  v.speed = 0;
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
  let fwd = joyVec.y;
  let steerIn = joyVec.x;
  if (!isTouchDevice) {
    if (keys['w']) fwd = 1;
    else if (keys['s']) fwd = -1;
    if (keys['d']) steerIn = 1;
    else if (keys['a']) steerIn = -1;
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

  const accelVisual = fwd * 0.04;
  v.group.children[0].rotation.x = THREE.MathUtils.lerp(
    v.group.children[0].rotation.x, -accelVisual, Math.min(1, dt * 8)
  );
  v.group.children[0].rotation.z = THREE.MathUtils.lerp(
    v.group.children[0].rotation.z, -v.steer * Math.min(0.08, Math.abs(v.speed) * 0.004), Math.min(1, dt * 8)
  );

  localRig.root.position.copy(v.group.position);
  localRig.root.rotation.y = v.group.rotation.y;

  const seatOffset = new THREE.Vector3(0.32, 1.38, 0.15).applyQuaternion(v.group.quaternion);
  camera.position.copy(v.group.position).add(seatOffset);
  camera.rotation.order = 'YXZ';
  camera.rotation.y = yaw;
  camera.rotation.x = pitch;
  camera.rotation.z = 0;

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
      pants: 0x232733,
      hair: rng() < 0.5 ? 0x1a1a1a : 0x4a3520
    });
    rig.root.position.set(
      (Math.floor(rng() * 12) - 6) * 40 + (rng() < 0.5 ? 6.2 : -6.2),
      0,
      (rng() * 2 - 1) * 140
    );
    rig.root.rotation.y = rng() * Math.PI * 2;
    scene.add(rig.root);
    npcs.push({
      rig, hp: 60, alive: true,
      speed: 2.2 + rng() * 2.4,
      dir: rng() < 0.5 ? 1 : -1,
      moveAxis: rng() < 0.5 ? 'z' : 'x',
      home: rig.root.position.clone(),
      range: 35 + rng() * 40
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
    const b1 = new THREE.Mesh(bandGeo, shared.barrelBand);
    b1.position.y = 0.82; g.add(b1);
    const b2 = new THREE.Mesh(bandGeo, shared.barrelBand);
    b2.position.y = 0.32; g.add(b2);
    g.position.set(x, 0, z);
    scene.add(g);
    barrels.push({ group: g, hp: 45, exploding: false });
  });

  const crateGeo = new THREE.BoxGeometry(1.2, 1.2, 1.2);
  for (let i = 0; i < 22; i++) {
    const x = (Math.floor(rng() * 10) - 5) * 40 + (rng() - 0.5) * 14;
    const z = (Math.floor(rng() * 10) - 5) * 40 + (rng() - 0.5) * 14;
    if (Math.hypot(x, z) < 10) continue;
    const c = new THREE.Mesh(crateGeo, shared.crate);
    c.position.set(x, 0.6, z);
    c.rotation.y = rng() * Math.PI;
    c.castShadow = true;
    c.receiveShadow = true;
    scene.add(c);
    if (rng() < 0.3) {
      const c2 = c.clone();
      c2.position.y = 1.8;
      c2.rotation.y += 0.4;
      scene.add(c2);
    }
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
      life: 0.7 + Math.random() * 0.5,
      spin: 6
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
    base.position.y = 0.5;
    g.add(base);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.5, 0.06, 8, 20),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7 })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.2;
    g.add(ring);
    g.position.set(x, 0, z);
    scene.add(g);
    pickups.push({ group: g, kind, active: true, respawn: 0, x, z });
  });
}

function updatePickups(dt) {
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
      if (p.kind === 'health' && hp >= maxHp) return;
      if (p.kind === 'ammo' && getCurrentWeapon().reserve >= 300) return;
      if (p.kind === 'health') {
        hp = Math.min(maxHp, hp + 50);
        showToast('❤️ +50 HP');
      } else {
        const w = getCurrentWeapon();
        w.reserve = Math.min(300, w.reserve + 60);
        showToast('📦 +60 Ammo');
      }
      p.active = false;
      p.group.visible = false;
      p.respawn = 18;
      updateHUD();
    }
  });
}

// ================= SHOOTING & WEAPON LOGIC =================
function startReload() {
  const w = getCurrentWeapon();
  if (reloading || w.ammo >= w.magSize || w.reserve <= 0 || dead || inVehicle) return;
  reloading = true;
  reloadTimer = 1.15;
  playSynth('reload');
  updateHUD();
}

function shoot() {
  const w = getCurrentWeapon();
  if (dead || reloading || localPlayer.shootCooldown > 0 || inVehicle) return;
  if (!w.auto && mouseDown && performance.now() - lastShotTime < 120) return;

  if (w.ammo <= 0) {
    startReload();
    return;
  }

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

  // Shell casing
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

  for (let p = 0; p < w.pellets; p++) {
    const aimDir = forward.clone();
    aimDir.x += (Math.random() - 0.5) * spread * (p === 0 ? 1 : 2.2);
    aimDir.y += (Math.random() - 0.5) * spread * (p === 0 ? 1 : 2.2);
    aimDir.z += (Math.random() - 0.5) * spread * (p === 0 ? 1 : 2.2);
    aimDir.normalize();

    // Tracer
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
      if (dot > thr) {
        bestDist = dist; bestTarget = ref; bestType = type;
      }
    };

    npcs.forEach(n => { if (n.alive) check(n.rig.root.position, 1.15, 'npc', n); });
    policeOfficers.forEach(o => { if (o.alive) check(o.rig.root.position, 1.15, 'officer', o); });
    barrels.forEach(b => check(b.group.position, 0.6, 'barrel', b));
    remotePlayers.forEach((rp, id) => check(rp.group.position, 1.1, 'remote', { id, rp }));

    const impact = bestTarget
      ? start.clone().addScaledVector(aimDir, bestDist)
      : start.clone().addScaledVector(aimDir, 60);

    if (bestType === 'npc') {
      const n = bestTarget;
      n.rig.flinch = 1;
      n.hp -= w.dmg;
      spawnHitFX(impact);
      showHitmarker();
      playSynth('hit');
      if (n.hp <= 0) killNPC(n, aimDir, 8 + w.recoil * 3);
    } else if (bestType === 'officer') {
      const o = bestTarget;
      o.rig.flinch = 1;
      o.hp -= w.dmg;
      spawnHitFX(impact);
      showHitmarker();
      playSynth('hit');
      if (o.hp <= 0) killOfficer(o, 8 + w.recoil * 3);
    } else if (bestType === 'barrel') {
      bestTarget.hp -= w.dmg;
      spawnHitFX(impact);
      showHitmarker();
      if (bestTarget.hp <= 0) explodeBarrel(bestTarget);
    } else if (bestType === 'remote') {
      spawnHitFX(impact);
      showHitmarker();
      playSynth('hit');
      if (mode === 'online' && socket && socket.connected && worldConfig.pvp) {
        socket.emit('hit', { targetId: bestTarget.id, damage: w.dmg });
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

function showHitmarker() {
  const hm = document.getElementById('hitmarker');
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
    m.position.copy(pos);
    scene.add(m);
    particles.push({
      mesh: m,
      vel: new THREE.Vector3((Math.random() - 0.5) * 4, Math.random() * 3, (Math.random() - 0.5) * 4),
      life: 0.25 + Math.random() * 0.2,
      spin: 2
    });
  }
}

function updateTracersAndParticles(dt) {
  for (let i = tracers.length - 1; i >= 0; i--) {
    tracers[i].life -= dt;
    if (tracers[i].life <= 0) { scene.remove(tracers[i].mesh); tracers.splice(i, 1); }
  }
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    p.vel.y -= 12 * dt;
    p.mesh.position.addScaledVector(p.vel, dt);
    p.mesh.rotation.x += p.spin * dt;
    if (p.life <= 0) { scene.remove(p.mesh); particles.splice(i, 1); }
  }
  for (let i = casings.length - 1; i >= 0; i--) {
    const c = casings[i];
    c.life -= dt;
    c.vel.y -= 15 * dt;
    c.mesh.position.addScaledVector(c.vel, dt);
    c.mesh.rotation.x += c.rot.x * dt;
    c.mesh.rotation.y += c.rot.y * dt;
    if (c.mesh.position.y < 0.03) {
      c.mesh.position.y = 0.03;
      c.vel.set(0, 0, 0);
    }
    if (c.life <= 0) { scene.remove(c.mesh); casings.splice(i, 1); }
  }
  if (localPlayer && localPlayer.shootCooldown > 0) localPlayer.shootCooldown -= dt;
}

// ================= KILL / DEATH =================
function killNPC(n, dir, power) {
  n.alive = false;
  ragdollifyRig(n.rig, dir, power);
  money += 60;
  kills++;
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
  money += 80;
  kills++;
  showToast('💀 Polisi +$80');
  addKillfeed('Anda ➤ Polisi');
  saveUserProgress();
  checkKillMission();
  updateHUD();
}

function damageLocalPlayer(dmg, dir) {
  if (dead) return;
  if (armor > 0) {
    const absorbed = Math.min(armor, dmg * 0.6);
    armor -= absorbed;
    dmg -= absorbed;
  }
  hp -= dmg;
  const vig = document.getElementById('damage-vignette');
  if (vig) {
    vig.classList.add('hit');
    setTimeout(() => vig.classList.remove('hit'), 180);
  }
  if (hp <= 0) {
    hp = 0;
    localDeath(dir);
  }
  updateHUD();
}

function localDeath(dir) {
  if (dead) return;
  dead = true;
  deadTimer = 2.4;
  if (inVehicle) exitVehicle();
  if (viewRoot) viewRoot.visible = false;
  const ov = document.getElementById('death-overlay');
  if (ov) ov.classList.remove('hidden');
  cameraRoll = 1.25;
  camera.position.y = 0.45;
  playSynth('explosion');
  addKillfeed('Anda tertembak');
}

function respawnLocal() {
  dead = false;
  hp = maxHp;
  armor = 0;
  money = Math.max(0, money - 100);
  wantedLevel = 0;
  wantedTimer = 0;
  policeUnits.forEach(p => scene.remove(p.group));
  policeUnits = [];
  policeOfficers.forEach(o => { if (o.alive) ragdollifyRig(o.rig, new THREE.Vector3(0, 1, 0), 5); });
  policeOfficers = [];
  localRig.root.position.set(0, 0, 0);
  cameraRoll = 0;
  const ov = document.getElementById('death-overlay');
  if (ov) ov.classList.add('hidden');
  if (viewRoot) viewRoot.visible = true;
  showToast('Respawn! -$100');
  updateHUD();
  saveUserProgress();
}

// ================= WANTED & POLISI =================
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

    const sirenL = new THREE.Mesh(
      new THREE.BoxGeometry(0.3, 0.15, 0.3),
      new THREE.MeshBasicMaterial({ color: 0xff0000 })
    );
    sirenL.position.set(-0.38, 1.45, -0.1); group.add(sirenL);

    const sirenR = new THREE.Mesh(
      new THREE.BoxGeometry(0.3, 0.15, 0.3),
      new THREE.MeshBasicMaterial({ color: 0x0055ff })
    );
    sirenR.position.set(0.38, 1.45, -0.1); group.add(sirenR);

    group.position.set(px, 0, pz);
    scene.add(group);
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
    wantedLevel--;
    wantedTimer = 25;
    if (wantedLevel === 0) {
      policeUnits.forEach(p => scene.remove(p.group));
      policeUnits = [];
      policeOfficers.forEach(o => { if (o.alive) { ragdollifyRig(o.rig, new THREE.Vector3(0, 1, 0), 4); o.alive = false; } });
      policeOfficers = [];
      showToast('✅ Wanted hilang');
      updateHUD();
    } else {
      spawnPolice();
      updateHUD();
    }
  }

  const playerPos = inVehicle ? inVehicle.group.position : localRig.root.position;

  policeUnits.forEach(p => {
    p.flashTimer += dt;
    if (p.flashTimer > 0.25) {
      p.flashTimer = 0;
      const tmp = p.sirenL.material.color.getHex();
      p.sirenL.material.color.setHex(p.sirenR.material.color.getHex());
      p.sirenR.material.color.setHex(tmp);
    }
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

// ================= MISSIONS =================
const MISSIONS = [
  { id: 'm1', name: 'Antar Paket ke Titik Hijau', type: 'reach', target: new THREE.Vector3(60, 0, 20), reward: 500, radius: 5 },
  { id: 'm2', name: 'Capai Checkpoint Park', type: 'reach', target: new THREE.Vector3(-70, 0, -30), reward: 800, radius: 6 },
  { id: 'm3', name: 'Ke Zona Aman Utara', type: 'reach', target: new THREE.Vector3(20, 0, 140), reward: 1000, radius: 7 },
  { id: 'm4', name: 'Buru 4 NPC (Ragdoll)', type: 'kill', count: 4, reward: 1500 },
  { id: 'm5', name: 'Ledakkan 3 Barrel Merah', type: 'barrels', count: 3, reward: 1800 },
  { id: 'm6', name: 'Zona Akhir', type: 'reach', target: new THREE.Vector3(-120, 0, 100), reward: 2500, radius: 8 }
];

function startMission(index = 0) {
  clearMissionMarkers();
  if (index >= MISSIONS.length) {
    currentMission = null;
    showToast('👑 Semua misi selesai!');
    return;
  }
  currentMission = { ...MISSIONS[index], index };
  if (currentMission.type === 'kill') currentMission.kills = 0;
  if (currentMission.type === 'barrels') currentMission.barrelCount = 0;

  if (currentMission.target) {
    const ring = new THREE.Mesh(
      new THREE.CylinderGeometry(currentMission.radius, currentMission.radius, 0.35, 36),
      new THREE.MeshBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.55 })
    );
    ring.position.copy(currentMission.target);
    ring.position.y = 0.25;
    scene.add(ring);

    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 0.55, 45, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.28, side: THREE.DoubleSide })
    );
    beam.position.copy(currentMission.target);
    beam.position.y = 22;
    scene.add(beam);
    missionMarkers.push(ring, beam);
  }
  updateHUD();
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
  if (!currentMission) return;
  if (currentMission.type === 'reach') {
    const playerPos = inVehicle ? inVehicle.group.position : localRig.root.position;
    if (playerPos.distanceTo(currentMission.target) < currentMission.radius) completeMission();
  }
}

// ================= HUD & MINIMAP =================
function updateHUD() {
  const w = getCurrentWeapon();
  const moneyEl = document.getElementById('money');
  if (moneyEl) moneyEl.textContent = '$' + money;
  const hpText = document.getElementById('hp-text');
  const hpFill = document.getElementById('hp-fill');
  if (hpText) hpText.textContent = `HP ${Math.max(0, Math.round(hp))}/${maxHp}`;
  if (hpFill) hpFill.style.width = `${Math.max(0, (hp / maxHp) * 100)}%`;

  const ammoEl = document.getElementById('ammo');
  if (ammoEl) ammoEl.textContent = reloading ? '↻ Reload...' : `🔫 ${w.ammo} / ${w.reserve}`;

  const wantedEl = document.getElementById('wanted');
  if (wantedEl) wantedEl.textContent = '⭐ ' + wantedLevel;

  const wName = document.getElementById('weapon-name');
  if (wName) wName.textContent = w.name + (adsActive ? ' [ADS]' : '');

  const playersEl = document.getElementById('players');
  if (playersEl) playersEl.textContent = 'Pemain: ' + (1 + remotePlayers.size);

  const roomEl = document.getElementById('hud-room-info');
  if (roomEl) {
    if (currentRoomInfo) {
      roomEl.textContent = `🏠 ${currentRoomInfo.name} [${currentRoomInfo.code}] • ${worldConfig.theme.toUpperCase()}`;
    } else {
      roomEl.textContent = mode === 'online' ? '🌐 Global Online' : '🎮 Offline Mode';
    }
  }

  const missionBar = document.getElementById('mission-bar');
  if (missionBar) {
    if (currentMission) {
      let extra = '';
      if (currentMission.type === 'kill') extra = ` (${currentMission.kills || 0}/${currentMission.count})`;
      if (currentMission.type === 'barrels') extra = ` (${currentMission.barrelCount || 0}/${currentMission.count})`;
      missionBar.textContent = `🎯 ${currentMission.name}${extra} (+$${currentMission.reward})`;
    } else {
      missionBar.textContent = '✅ Semua misi selesai!';
    }
  }

  const hint = document.getElementById('hint');
  if (hint) {
    if (isTouchDevice) {
      hint.textContent = inVehicle
        ? 'Joystick gas/setir | 🚗 keluar'
        : nearVehicle ? '🚗 untuk naik mobil | 🔫 tembak | ↻ reload | 🎯 ADS'
        : 'Geser layar lihat | 🔫 tembak | 🎯 ADS | ↻ reload';
    } else {
      hint.textContent = inVehicle
        ? 'W/S gas/rem | A/D setir | F keluar | H klakson'
        : nearVehicle ? 'F masuk kendaraan | Klik tembak | RMB ADS | R reload | 1/2/3 senjata | B toko'
        : 'WASD gerak | Shift lari | Mouse lihat | Klik tembak | RMB ADS | R reload | F mobil | B toko';
    }
  }
}

function drawMinimap() {
  if (!minimapCtx) return;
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

// ================= MULTIPLAYER & CUSTOM ROOM =================
async function connectSocket() {
  const statusEl = document.getElementById('menu-status');
  try {
    if (!socket) {
      if (statusEl) statusEl.textContent = 'Memuat socket.io...';
      const mod = await import('https://cdn.socket.io/4.7.5/socket.io.esm.min.js');
      const io = mod.io;
      if (!io) throw new Error('io tidak ditemukan');
      socket = io(BACKEND_URL, {
        transports: ['websocket'],
        query: {
          name: currentUser ? currentUser.username : (localStorage.getItem('ambox_guest_name') || 'Player'),
          code: currentUser ? currentUser.code : ''
        }
      });

      socket.on('connect', () => {
        if (statusEl) {
          statusEl.textContent = '✅ Terhubung ke server online';
          setTimeout(() => statusEl.textContent = '', 1600);
        }
        if (currentUser) socket.emit('registerUser', { username: currentUser.username, code: currentUser.code });
        friendsList.forEach(f => socket.emit('watchFriend', { code: f.code }));
      });

      socket.on('connect_error', err => {
        if (statusEl) statusEl.textContent = '❌ ' + err.message + ' — pakai Mode Lokal';
      });

      socket.on('roomsList', rooms => {
        const el = document.getElementById('server-list');
        if (!el) return;
        if (!rooms || !rooms.length) {
          el.innerHTML = '<div style="opacity:.6">Belum ada server aktif. Buat server pertama!</div>';
          return;
        }
        el.innerHTML = rooms.map(r => `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0;border-bottom:1px solid rgba(255,255,255,.08)">
            <div><b>${r.name}</b> <small style="opacity:.7">[${r.code}] • ${r.players}/${r.maxPlayers || 12} • ${r.theme}</small></div>
            <button class="btn-sm" onclick="window.__joinFriendRoom('${r.code}')">Join</button>
          </div>
        `).join('');
      });

      socket.on('friendLookupResult', ({ code, username, online, roomCode }) => {
        const f = friendsList.find(x => x.code === code);
        if (f) {
          f.username = username || f.username;
          f.online = !!online;
          f.roomCode = roomCode || null;
          saveFriendsStorage();
          renderFriendsUI();
        }
      });

      socket.on('friendStatus', ({ code, username, online, roomCode }) => {
        const f = friendsList.find(x => x.code === code);
        if (f) {
          f.username = username || f.username;
          f.online = !!online;
          f.roomCode = roomCode || null;
          saveFriendsStorage();
          renderFriendsUI();
        }
      });

      socket.on('friendInvite', ({ fromName, fromCode, roomCode }) => {
        showToast(`📨 ${fromName} (${fromCode}) mengundang ke Room [${roomCode}]`, 4500);
        const modal = document.getElementById('invite-modal');
        if (modal) {
          modal.innerHTML = `<div class="modal-box"><h3>📨 Undangan Server</h3>
            <p><b>${fromName}</b> (${fromCode}) mengajak masuk room <b>${roomCode}</b></p>
            <div class="row" style="margin-top:10px">
              <button class="btn-main" onclick="window.__joinFriendRoom('${roomCode}');document.getElementById('invite-modal').classList.add('hidden')">Gabung</button>
              <button class="btn-sm alt" onclick="document.getElementById('invite-modal').classList.add('hidden')">Tolak</button>
            </div></div>`;
          modal.classList.remove('hidden');
        }
      });

      socket.on('roomJoined', room => {
        currentRoomInfo = room;
        inRoomCode = room.code;
        worldConfig = {
          seed: room.seed ?? 1337,
          theme: room.theme ?? 'sunset',
          density: room.density ?? 1,
          gravity: room.grav ?? 22,
          pvp: room.pvp !== false,
          cops: room.cops !== false,
          ragdoll: room.ragdoll !== false,
          name: room.name || 'Ambox Room'
        };
        applyTheme(worldConfig.theme);
        showToast(`🏠 Masuk room ${room.name} [${room.code}]`);
        updateHUD();
      });

      socket.on('init', ({ id, players }) => {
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
        const vig = document.getElementById('damage-vignette');
        if (vig) { vig.classList.add('hit'); setTimeout(() => vig.classList.remove('hit'), 180); }
        if (hp <= 0) { hp = maxHp; localRig.root.position.set(0, 0, 0); }
        updateHUD(`💥 Kena tembak! HP ${Math.round(hp)}`);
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
    }
    return socket;
  } catch (err) {
    if (statusEl) statusEl.textContent = '❌ ' + err.message + ' — pakai Mode Lokal';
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
  ctx.fillStyle = 'rgba(0,0,0,0.7)';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 30px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(data.name || id.slice(0, 6), 128, 42);
  const label = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), depthTest: false })
  );
  label.position.y = 2.25;
  label.scale.set(3.4, 0.85, 1);
  rig.root.add(label);

  remotePlayers.set(id, {
    rig,
    group: rig.root,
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

// ================= UI HANDLERS (AKUN, TEMAN, ROOM, TOKO) =================
function openShop() {
  const modal = document.getElementById('shop-modal');
  if (!modal) return;
  document.getElementById('shop-money').textContent = '$' + money;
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
  document.getElementById('shop-money').textContent = '$' + money;
  updateAccountUI();
}

function readWorldConfigFromUI() {
  const val = id => document.getElementById(id)?.value;
  const chk = id => !!document.getElementById(id)?.checked;
  worldConfig = {
    name: (val('srv-name') || 'Ambox World').slice(0, 20),
    seed: Number(val('srv-seed')) || 1337,
    theme: val('srv-theme') || 'sunset',
    density: Number(val('srv-density')) || 1,
    gravity: clamp(Number(val('srv-grav')) || 22, 5, 25),
    pvp: chk('srv-pvp'),
    cops: chk('srv-cops'),
    ragdoll: chk('srv-ragdoll')
  };
}

function setupUIListeners() {
  loadCurrentUser();
  loadFriendsStorage();
  applyUserToGame();
  updateAccountUI();

  document.getElementById('btn-register')?.addEventListener('click', () => {
    const u = document.getElementById('inp-user').value;
    const p = document.getElementById('inp-pass').value;
    const res = createAccount(u, p);
    showToast(res.msg);
    updateAccountUI();
  });

  document.getElementById('btn-login')?.addEventListener('click', () => {
    const u = document.getElementById('inp-user').value;
    const p = document.getElementById('inp-pass').value;
    const res = loginAccount(u, p);
    showToast(res.msg);
    updateAccountUI();
  });

  document.getElementById('btn-logout')?.addEventListener('click', () => {
    saveUserProgress();
    currentUser = null;
    saveCurrentUser();
    updateAccountUI();
    showToast('Logout berhasil');
  });

  document.getElementById('btn-copy-code')?.addEventListener('click', () => {
    if (!currentUser) return;
    navigator.clipboard?.writeText(currentUser.code);
    showToast('Kode profil disalin: ' + currentUser.code);
  });

  document.getElementById('btn-add-friend')?.addEventListener('click', () => {
    const inp = document.getElementById('inp-friend-code');
    addFriendByCode(inp.value);
    inp.value = '';
  });

  document.getElementById('btn-host-server')?.addEventListener('click', async () => {
    readWorldConfigFromUI();
    const code = (document.getElementById('srv-code')?.value || 'AMBO').toUpperCase().slice(0, 4);
    const s = await connectSocket();
    if (!s) return;
    s.emit('createRoom', {
      name: worldConfig.name,
      code,
      seed: worldConfig.seed,
      theme: worldConfig.theme,
      density: worldConfig.density,
      grav: worldConfig.gravity,
      pvp: worldConfig.pvp,
      cops: worldConfig.cops,
      ragdoll: worldConfig.ragdoll
    });
    startGame('online');
  });

  document.getElementById('btn-join-room')?.addEventListener('click', async () => {
    const code = (document.getElementById('inp-join-code')?.value || '').toUpperCase().trim();
    if (code.length < 4) { showToast('Masukkan kode room 4 karakter'); return; }
    const s = await connectSocket();
    if (!s) return;
    s.emit('joinRoom', { code });
    startGame('online');
  });

  document.getElementById('btn-global-online')?.addEventListener('click', async () => {
    readWorldConfigFromUI();
    const s = await connectSocket();
    if (!s) return;
    startGame('online');
  });

  document.getElementById('btn-solo')?.addEventListener('click', () => {
    readWorldConfigFromUI();
    startGame('local');
  });

  document.getElementById('btn-shop')?.addEventListener('click', openShop);
  document.getElementById('btn-wanted-test')?.addEventListener('click', () => addWanted(1));
  document.getElementById('btn-close-shop')?.addEventListener('click', () => {
    document.getElementById('shop-modal')?.classList.add('hidden');
  });
  document.querySelectorAll('.shop-item').forEach(btn => {
    btn.addEventListener('click', () => buyShopItem(btn.dataset.item));
  });

  document.getElementById('btn-invite-friend')?.addEventListener('click', () => {
    if (!currentRoomInfo) { showToast('Buat/join room dulu untuk mengundang'); return; }
    const onlineFriends = friendsList.filter(f => f.online);
    if (!onlineFriends.length) { showToast('Belum ada teman yang online'); return; }
    if (socket && socket.connected) {
      onlineFriends.forEach(f => socket.emit('inviteFriend', { code: f.code, roomCode: currentRoomInfo.code }));
      showToast('📨 Undangan dikirim ke ' + onlineFriends.length + ' teman');
    }
  });

  window.__joinFriendRoom = async (code) => {
    const s = await connectSocket();
    if (!s) return;
    s.emit('joinRoom', { code });
    const modal = document.getElementById('invite-modal');
    if (modal) modal.classList.add('hidden');
    if (!scene) startGame('online');
  };

  window.__inviteFriend = (code) => {
    if (!currentRoomInfo) { showToast('Belum di dalam room'); return; }
    if (socket && socket.connected) {
      socket.emit('inviteFriend', { code, roomCode: currentRoomInfo.code });
      showToast('📨 Undangan dikirim');
    }
  };
}

// ================= TOUCH CONTROLS =================
function setupTouchControls() {
  document.getElementById('touch-controls')?.classList.remove('hidden');
  const joyBase = document.getElementById('joystick-base');
  const joyKnob = document.getElementById('joystick-knob');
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
    e.preventDefault();
    joyId = e.pointerId;
    joyBase.setPointerCapture(e.pointerId);
    const r = joyBase.getBoundingClientRect();
    cx = r.left + r.width / 2;
    cy = r.top + r.height / 2;
    updateJoy(e.clientX, e.clientY);
  });
  joyBase.addEventListener('pointermove', e => {
    if (e.pointerId !== joyId) return;
    e.preventDefault();
    updateJoy(e.clientX, e.clientY);
  });
  const resetJoy = e => {
    if (e.pointerId !== joyId) return;
    joyId = null; joyVec.x = 0; joyVec.y = 0;
    joyKnob.style.transform = 'translate(-50%, -50%)';
  };
  joyBase.addEventListener('pointerup', resetJoy);
  joyBase.addEventListener('pointercancel', resetJoy);

  const btnShoot = document.getElementById('btn-shoot');
  btnShoot?.addEventListener('pointerdown', e => { e.preventDefault(); touchShoot = true; });
  btnShoot?.addEventListener('pointerup', () => touchShoot = false);
  btnShoot?.addEventListener('pointercancel', () => touchShoot = false);

  document.getElementById('btn-vehicle')?.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (inVehicle) exitVehicle();
    else if (nearVehicle) enterVehicle(nearVehicle);
  });
  document.getElementById('btn-jump')?.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (localPlayer && localPlayer.onGround && !inVehicle && !dead) {
      localPlayer.velocity.y = 7.8;
      localPlayer.onGround = false;
    }
  });
  document.getElementById('btn-reload')?.addEventListener('pointerdown', e => {
    e.preventDefault();
    startReload();
  });
  const btnAds = document.getElementById('btn-ads');
  btnAds?.addEventListener('pointerdown', e => { e.preventDefault(); adsActive = true; updateHUD(); });
  btnAds?.addEventListener('pointerup', () => { adsActive = false; updateHUD(); });
  btnAds?.addEventListener('pointercancel', () => { adsActive = false; updateHUD(); });

  let lookId = null, lx = 0, ly = 0;
  renderer.domElement.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    e.preventDefault();
    lookId = e.pointerId; lx = e.clientX; ly = e.clientY;
    renderer.domElement.setPointerCapture(e.pointerId);
  });
  renderer.domElement.addEventListener('pointermove', e => {
    if (e.pointerId !== lookId) return;
    e.preventDefault();
    const dx = e.clientX - lx, dy = e.clientY - ly;
    lx = e.clientX; ly = e.clientY;
    const sens = adsActive ? 0.003 : 0.0045;
    yaw -= dx * sens;
    pitch -= dy * sens;
    pitch = clamp(pitch, -1.5, 1.5);
    lookDeltaX += dx;
    lookDeltaY += dy;
  });
  const endLook = e => { if (e.pointerId === lookId) lookId = null; };
  renderer.domElement.addEventListener('pointerup', endLook);
  renderer.domElement.addEventListener('pointercancel', endLook);
}

// ================= UPDATE PLAYER (FP) =================
function updatePlayer(dt) {
  if (dead) {
    deadTimer -= dt;
    camera.position.y = Math.max(0.35, camera.position.y - dt * 2.2);
    camera.rotation.z = THREE.MathUtils.lerp(camera.rotation.z, cameraRoll, Math.min(1, dt * 6));
    if (deadTimer <= 0) respawnLocal();
    return;
  }

  let fwd = joyVec.y;
  let strafe = joyVec.x;
  if (!isTouchDevice) {
    if (keys['w']) fwd = 1;
    else if (keys['s']) fwd = -1;
    if (keys['d']) strafe = 1;
    else if (keys['a']) strafe = -1;
  }

  const sprint = !isTouchDevice && keys['shift'] && fwd > 0.2;
  const maxSpd = adsActive ? 5.2 : (sprint ? localPlayer.sprintSpeed : localPlayer.speed);

  const mag = Math.min(1, Math.hypot(fwd, strafe));
  if (mag > 0.01) {
    const nF = fwd / Math.hypot(fwd, strafe || 0.001);
    const nS = strafe / Math.hypot(fwd || 0.001, strafe);
    const spd = maxSpd * mag * dt;
    const fX = -Math.sin(yaw), fZ = -Math.cos(yaw);
    const rX = Math.cos(yaw), rZ = -Math.sin(yaw);
    localRig.root.position.x += (fX * nF + rX * nS) * spd;
    localRig.root.position.z += (fZ * nF + rZ * nS) * spd;
    playerBob += dt * (adsActive ? 4.5 : (sprint ? 12 : 9)) * mag;
    walkSpeedSmooth = THREE.MathUtils.lerp(walkSpeedSmooth, maxSpd * mag, Math.min(1, dt * 10));
  } else {
    playerBob *= Math.pow(0.84, dt * 60);
    walkSpeedSmooth = THREE.MathUtils.lerp(walkSpeedSmooth, 0, Math.min(1, dt * 10));
  }

  localRig.root.rotation.y = yaw;

  if ((keys[' '] || keys['arrowup']) && localPlayer.onGround) {
    localPlayer.velocity.y = 7.8;
    localPlayer.onGround = false;
  }

  localPlayer.velocity.y -= 24 * dt;
  localRig.root.position.y += localPlayer.velocity.y * dt;
  if (localRig.root.position.y <= 0) {
    localRig.root.position.y = 0;
    localPlayer.velocity.y = 0;
    localPlayer.onGround = true;
  }

  localRig.root.position.x = THREE.MathUtils.clamp(localRig.root.position.x, -490, 490);
  localRig.root.position.z = THREE.MathUtils.clamp(localRig.root.position.z, -490, 490);

  const bobY = Math.abs(Math.sin(playerBob)) * (adsActive ? 0.02 : 0.045);
  camera.position.set(
    localRig.root.position.x,
    localRig.root.position.y + 1.64 + bobY,
    localRig.root.position.z
  );
  camera.rotation.order = 'YXZ';
  camera.rotation.y = yaw;
  camera.rotation.x = pitch;
  camera.rotation.z = Math.sin(playerBob * 0.5) * 0.004 * (1 - adsLerp);

  if (mouseDown || touchShoot) shoot();

  if (mode === 'online' && socket && socket.connected) {
    socket.emit('move', {
      x: localRig.root.position.x,
      y: localRig.root.position.y,
      z: localRig.root.position.z,
      yaw,
      inVehicle: false
    });
  }
}

// ================= ANIMATE =================
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);

  // FPS counter
  fpsAccum += dt;
  fpsFrames++;
  if (fpsAccum >= 0.5) {
    const fps = Math.round(fpsFrames / fpsAccum);
    if (fpsEl) fpsEl.textContent = fps + ' FPS';
    fpsAccum = 0;
    fpsFrames = 0;
  }

  // Animate lake ripple
  if (lakeMesh) {
    lakeMesh.rotation.z = Math.sin(performance.now() * 0.0005) * 0.02;
    lakeMesh.position.y = 0.09 + Math.sin(performance.now() * 0.0018) * 0.015;
  }

  if (inVehicle) updateVehicle(dt);
  else { updatePlayer(dt); nearVehicle = findNearVehicle(); }

  updateViewmodel(dt);
  updateRemotePlayers(dt);
  updateNPCs(dt);
  updateWanted(dt);
  updateTracersAndParticles(dt);
  updateRagdolls(dt);
  updatePickups(dt);
  checkMission();
  drawMinimap();
  updateHUD();

  renderer.render(scene, camera);
}

// ================= BOOT =================
function startGame(onlineMode) {
  isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;

  document.getElementById('menu').classList.add('hidden');
  document.getElementById('hud').classList.remove('hidden');
  document.getElementById('top-buttons').classList.remove('hidden');
  document.getElementById('mission-bar').classList.remove('hidden');
  document.getElementById('notif-area').classList.remove('hidden');
  document.getElementById('minimap').classList.remove('hidden');
  document.getElementById('hint').classList.remove('hidden');
  document.getElementById('crosshair').classList.remove('hidden');

  document.getElementById('btn-wanted-test').addEventListener('click', () => addWanted(1));
  document.getElementById('btn-ads-toggle').addEventListener('click', () => {
    adsRequested = !adsRequested;
    updateHUD();
  });

  mode = onlineMode ? 'online' : 'local';
  initThree();
  startMission(0);

  if (isTouchDevice) setupTouchControls();

  const m = MISSIONS[0].target;
  const d = Math.hypot(m.x, m.z);
  yaw = Math.atan2(-m.x / d, -m.z / d);
  pitch = -0.04;

  if (onlineMode) {
    const name = document.getElementById('playerName').value || 'Player';
    connectOnline(name);
  }
  updateHUD();
  animate();
}

// Logo fallback
const logoImg = document.getElementById('game-logo');
if (logoImg) {
  logoImg.addEventListener('error', () => {
    logoImg.style.display = 'none';
    const fb = document.getElementById('logo-fallback');
    if (fb) fb.style.display = 'block';
  });
}

document.getElementById('btnLocal').addEventListener('click', () => startGame(false));
document.getElementById('btnOnline').addEventListener('click', () => startGame(true));