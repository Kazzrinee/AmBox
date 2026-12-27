import * as THREE from 'three';

const BACKEND_URL = localStorage.getItem('ambox_backend') || 'ambox-production.up.railway.app';

const $ = (id) => document.getElementById(id);
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function mulberry32(a) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function showError(msg) {
  console.error('Ambox error:', msg);
  let el = $('error-overlay');
  if (!el) {
    el = document.createElement('div');
    el.id = 'error-overlay';
    el.style.cssText =
      'position:fixed;top:0;left:0;right:0;z-index:99999;background:rgba(180,0,0,.95);' +
      'color:#fff;padding:10px;font:11px monospace;white-space:pre-wrap;max-height:35vh;overflow:auto;';
    document.body.appendChild(el);
  }
  el.textContent = '⚠ ' + msg;
  el.style.display = 'block';
}
window.addEventListener('error', e => showError(e.error?.message || e.message || 'Error'));
window.addEventListener('unhandledrejection', e => showError(e.reason?.message || String(e.reason)));

// ================= TOAST & KILLFEED =================
function showToast(text, duration = 2200) {
  const box = $('toast-box');
  if (!box) return;
  const div = document.createElement('div');
  div.className = 'toast';
  div.textContent = text;
  box.appendChild(div);
  setTimeout(() => { div.style.opacity = '0'; setTimeout(() => div.remove(), 260); }, duration);
}
function addKillfeed(text) {
  const kf = $('killfeed');
  if (!kf) return;
  const row = document.createElement('div');
  row.className = 'kf-row';
  row.textContent = text;
  kf.prepend(row);
  while (kf.children.length > 5) kf.lastChild.remove();
  setTimeout(() => { row.style.opacity = '0'; setTimeout(() => row.remove(), 300); }, 4000);
}

// ================= STATE =================
let scene, camera, renderer, clock;
let localRig, localPlayer;
let remotePlayers = new Map();
let socket = null, socketConnecting = false;
let mode = 'local', gameMode = 'free'; // free | storyline | sandbox
let inRoomCode = 'GLOB', currentRoomInfo = null;
let gameStarted = false, gameLoopRunning = false;

let worldConfig = {
  seed: 1337,
  map: 'tokyo_hill', // tokyo_hill | tokyo_rail | sunset_city
  theme: 'day',
  density: 1,
  gravity: 22,
  pvp: true,
  cops: true,
  ragdoll: true,
  mode: 'free',
  name: 'Ambox World'
};

let selectedCarType = 'retro';   // retro | supra | muscle
let selectedCarColor = '#f2f2f2';

let rng = mulberry32(1337);
let money = 500, hp = 100, maxHp = 100, armor = 0, speedMultiplier = 1;
let kills = 0, level = 1, dead = false, deadTimer = 0, cameraRoll = 0;
let unlockedWeapons = ['pistol'], currentWeaponIdx = 0;
const WEAPONS = {
  pistol:  { name: 'Pistol',  magSize: 15, ammo: 15, reserve: 120, dmg: 35, rof: 0.22, spread: 0.008, recoil: 0.55, auto: false, pellets: 1 },
  smg:     { name: 'SMG',     magSize: 35, ammo: 35, reserve: 210, dmg: 22, rof: 0.075, spread: 0.018, recoil: 0.32, auto: true, pellets: 1 },
  shotgun: { name: 'Shotgun', magSize: 6,  ammo: 6,  reserve: 48,  dmg: 26, rof: 0.75, spread: 0.055, recoil: 1.25, auto: false, pellets: 7 }
};
let reloading = false, reloadTimer = 0, adsActive = false, lastShotTime = 0;

let currentMission = null, missionMarkers = [], storyIndex = 0;
let keys = {}, vehicles = [], nearVehicle = null, inVehicle = null;
let wantedLevel = 0, wantedTimer = 0, policeUnits = [], policeOfficers = [];
let npcs = [], barrels = [], pickups = [], tracers = [], particles = [], casings = [], ragdolls = [];
let yaw = 0, pitch = 0, lookDeltaX = 0, lookDeltaY = 0;
let mouseDown = false, touchShoot = false, joyVec = { x: 0, y: 0 };
let playerBob = 0, recoil = 0, reloadAnim = 0, isTouchDevice = false;

let minimapCtx, audioCtx, viewRoot, muzzleFlashMesh, muzzleLight, viewMag, gunGroup;
let envTex, worldGroup, sunLight, hemiLight, lightningTimer = 0;
let cloudGroup = null;

// ================= CHARACTERS (REFERENSI FOTO 6 + ROLE) =================
const CHARACTERS = {
  ghost: {
    id: 'ghost', name: 'Gale (Jett-Style)', icon: '🌪️', role: 'Assassin / Wind',
    desc: 'Rambut putih, rompi teal, kunai angin melayang',
    hp: 100, speed: 1.05, dmg: 1.15,
    ability: { name: 'Tailwind Dash', cd: 10, desc: 'Dash cepat + senyap 3.5s' },
    colors: { hair: 0xeef4f8, vest: 0x1b5e73, vestDark: 0x142434, pants: 0x1b2736, shoe: 0x16202a, glow: 0x33f0ff, skin: 0xf3c7a5 }
  },
  tank: {
    id: 'tank', name: 'Bastion Tank', icon: '🛡️', role: 'Vanguard',
    desc: 'Baju besi tebal, visor oranye, backpack reaktor',
    hp: 150, speed: 0.88, dmg: 1.0,
    ability: { name: 'Iron Skin', cd: 14, desc: 'Kurangi damage 70% (4s)' },
    colors: { hair: 0x1a1a1a, vest: 0x3b2b2b, vestDark: 0x201818, pants: 0x242424, shoe: 0x111111, glow: 0xff7b29, skin: 0xd9a679 }
  },
  runner: {
    id: 'runner', name: 'Blitz Runner', icon: '⚡', role: 'Speedster',
    desc: 'Jaket lari merah-hitam, kacamata kuning',
    hp: 85, speed: 1.35, dmg: 0.92,
    ability: { name: 'Overdrive', cd: 8, desc: 'Lari 2.4x + lompat tinggi (4s)' },
    colors: { hair: 0x222831, vest: 0xb81e2e, vestDark: 0x1b1d24, pants: 0x17191f, shoe: 0x101010, glow: 0xffe033, skin: 0xf0c19f }
  },
  medic: {
    id: 'medic', name: 'Seraph Medic', icon: '⚕️', role: 'Support',
    desc: 'Mantel putih hijau, drone penyembuh',
    hp: 115, speed: 1.0, dmg: 0.96,
    ability: { name: 'Nano Heal', cd: 16, desc: '+45 HP instan + regen' },
    colors: { hair: 0x7a4b2a, vest: 0xe9f5ee, vestDark: 0x2b6e4e, pants: 0x263238, shoe: 0x1d1d1d, glow: 0x38ff9c, skin: 0xffd2b0 }
  }
};
let selectedCharId = 'ghost';
let abilityCooldown = 0, abilityActiveTimer = 0, invulnTimer = 0, silentTimer = 0;

// ================= CARS (REFERENSI FOTO 1-3) =================
const CAR_MODELS = {
  retro:  { id: 'retro',  name: 'Retro 88 (E30)',   ref: 'Foto 1', desc: 'Kotak klasik, 4 lampu bulat, wing belakang', color: '#f2f2f2' },
  supra:  { id: 'supra',  name: 'Apex 94 (Supra)',  ref: 'Foto 2', desc: 'Ramping melengkung, lampu proyektor, wing tinggi', color: '#f4f4f4' },
  muscle: { id: 'muscle', name: 'Dread SRT (Hellcat)', ref: 'Foto 3', desc: 'Otot hitam doff, scoop kap, kaliper merah', color: '#181a1d' }
};

// ================= MAPS (REFERENSI FOTO 4-5 + LOGO) =================
const MAP_MODELS = {
  tokyo_hill: { id: 'tokyo_hill', name: 'Tokyo Hillside (Foto 4)', desc: 'Tangga railing merah, rumah lereng, awan cumulus' },
  tokyo_rail: { id: 'tokyo_rail', name: 'Railway Crossing (Foto 5)', desc: 'Palang kereta, apartemen pink, kabel listrik' },
  sunset_city:{ id: 'sunset_city', name: 'Sunset City (Logo)', desc: 'Kota grid saat matahari terbenam' }
};

// ================= AKUN & TEMAN =================
const STORAGE_KEYS = {
  ACCOUNTS: 'ambox_accounts_v5',
  CURRENT: 'ambox_current_user_v5',
  FRIENDS: 'ambox_friends_v5',
  WORLDS_LOCAL: 'ambox_local_worlds_v5'
};
let currentUser = null, friendsList = [], localWorlds = [];

function loadAccounts() { try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.ACCOUNTS) || '{}'); } catch { return {}; } }
function saveAccounts(obj) { localStorage.setItem(STORAGE_KEYS.ACCOUNTS, JSON.stringify(obj)); }
function saveCurrentUser() {
  if (currentUser) localStorage.setItem(STORAGE_KEYS.CURRENT, JSON.stringify(currentUser));
  else localStorage.removeItem(STORAGE_KEYS.CURRENT);
}
function loadCurrentUser() { try { currentUser = JSON.parse(localStorage.getItem(STORAGE_KEYS.CURRENT) || 'null'); } catch {} }
function loadFriendsStorage() { try { friendsList = JSON.parse(localStorage.getItem(STORAGE_KEYS.FRIENDS) || '[]'); } catch { friendsList = []; } }
function saveFriendsStorage() { localStorage.setItem(STORAGE_KEYS.FRIENDS, JSON.stringify(friendsList)); }
function loadLocalWorlds() { try { localWorlds = JSON.parse(localStorage.getItem(STORAGE_KEYS.WORLDS_LOCAL) || '[]'); } catch { localWorlds = []; } }
function saveLocalWorlds() { localStorage.setItem(STORAGE_KEYS.WORLDS_LOCAL, JSON.stringify(localWorlds)); }

function generateFriendCode(username) {
  let hash = 0;
  for (let i = 0; i < username.length; i++) { hash = ((hash << 5) - hash) + username.charCodeAt(i); hash |= 0; }
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '', n = Math.abs(hash) + 7919;
  for (let i = 0; i < 4; i++) { code += chars[n % chars.length]; n = Math.floor(n / chars.length) + 13; }
  return 'AMB-' + code;
}

function createAccount(username, password) {
  const uname = username.trim();
  if (uname.length < 3) return { ok: false, msg: 'Username minimal 3 karakter' };
  if (password.length < 3) return { ok: false, msg: 'Password minimal 3 karakter' };
  const accounts = loadAccounts();
  if (accounts[uname.toLowerCase()]) return { ok: false, msg: 'Username sudah dipakai' };
  const user = {
    username: uname, password: btoa(password), code: generateFriendCode(uname),
    money: 500, kills: 0, level: 1, unlockedWeapons: ['pistol'],
    character: selectedCharId, car: selectedCarType, speedMultiplier: 1, maxHp: 100
  };
  accounts[uname.toLowerCase()] = user;
  saveAccounts(accounts);
  currentUser = user; saveCurrentUser(); applyUserToGame();
  if (socket && socket.connected) socket.emit('registerProfile', { username: user.username, password, code: user.code });
  return { ok: true, msg: 'Akun dibuat! Kode profil: ' + user.code };
}

function loginAccount(username, password) {
  const uname = username.trim().toLowerCase();
  const accounts = loadAccounts();
  const user = accounts[uname];
  if (!user) return { ok: false, msg: 'Akun tidak ditemukan' };
  if (user.password !== btoa(password)) return { ok: false, msg: 'Password salah' };
  currentUser = user; saveCurrentUser(); applyUserToGame();
  if (socket && socket.connected) socket.emit('registerProfile', { username: user.username, password, code: user.code });
  return { ok: true, msg: 'Login berhasil sebagai ' + user.username };
}

function saveUserProgress() {
  if (!currentUser) return;
  currentUser.money = money;
  currentUser.kills = kills;
  currentUser.level = level;
  currentUser.unlockedWeapons = [...unlockedWeapons];
  currentUser.character = selectedCharId;
  currentUser.car = selectedCarType;
  currentUser.speedMultiplier = speedMultiplier;
  currentUser.maxHp = maxHp;
  const accounts = loadAccounts();
  accounts[currentUser.username.toLowerCase()] = currentUser;
  saveAccounts(accounts); saveCurrentUser();
  if (socket && socket.connected) {
    socket.emit('saveProfile', {
      username: currentUser.username, code: currentUser.code,
      money, kills, level, unlockedWeapons, character: selectedCharId,
      car: selectedCarType, speedMultiplier, maxHp
    });
  }
}

function applyUserToGame() {
  if (!currentUser) { money = 500; kills = 0; level = 1; maxHp = 100; hp = 100; unlockedWeapons = ['pistol']; speedMultiplier = 1; return; }
  money = currentUser.money ?? 500;
  kills = currentUser.kills ?? 0;
  level = currentUser.level ?? 1;
  maxHp = currentUser.maxHp ?? 100;
  hp = maxHp;
  unlockedWeapons = Array.isArray(currentUser.unlockedWeapons) && currentUser.unlockedWeapons.length ? [...currentUser.unlockedWeapons] : ['pistol'];
  speedMultiplier = currentUser.speedMultiplier ?? 1;
  selectedCharId = currentUser.character || 'ghost';
  selectedCarType = currentUser.car || 'retro';
  applyCharacterStats();
}

function applyCharacterStats() {
  const ch = CHARACTERS[selectedCharId] || CHARACTERS.ghost;
  maxHp = ch.hp;
  hp = Math.min(hp || maxHp, maxHp);
  localPlayer.speed = 9.5 * ch.speed;
  localPlayer.sprintSpeed = 14 * ch.speed;
}

function updateAccountUI() {
  const accBox = $('account-box'), profBox = $('profile-box');
  if (!accBox || !profBox) return;
  if (currentUser) {
    accBox.classList.add('hidden'); profBox.classList.remove('hidden');
    $('prof-name').textContent = currentUser.username;
    $('prof-code').textContent = currentUser.code;
    $('prof-money').textContent = money;
    $('prof-level').textContent = level;
    $('prof-kills').textContent = kills;
  } else { accBox.classList.remove('hidden'); profBox.classList.add('hidden'); }
  renderFriendsUI();
}

function renderFriendsUI() {
  const box = $('friends-list');
  if (!box) return;
  if (!friendsList.length) { box.innerHTML = '<div style="opacity:.6">Belum ada teman. Masukkan kode AMB-XXXX.</div>'; return; }
  box.innerHTML = friendsList.map(f => {
    const online = f.online ? '🟢 Online' : '⚪ Offline';
    const room = f.roomCode ? `Room: ${f.roomCode}` : '';
    return `<div class="list-row">
      <div><b>${f.username}</b> <small style="opacity:.7">${f.code}</small><br><small>${online} ${room}</small></div>
      <div style="display:flex;gap:4px">
        ${f.roomCode ? `<button class="btn-sm" data-join="${f.roomCode}">Gabung</button>` : ''}
        ${f.online ? `<button class="btn-sm alt" data-invite="${f.code}">Undang</button>` : ''}
      </div>
    </div>`;
  }).join('');
  box.querySelectorAll('[data-join]').forEach(b => b.addEventListener('click', () => window.__joinFriendRoom(b.dataset.join)));
  box.querySelectorAll('[data-invite]').forEach(b => b.addEventListener('click', () => window.__inviteFriend(b.dataset.invite)));
}

function addFriendByCode(input) {
  const code = input.trim().toUpperCase();
  if (!/^AMB-[A-Z0-9]{4}$/.test(code)) { showToast('Format kode salah (contoh: AMB-7K2M)'); return; }
  if (currentUser && code === currentUser.code) { showToast('Itu kode kamu sendiri'); return; }
  if (friendsList.some(f => f.code === code)) { showToast('Sudah ada di daftar teman'); return; }
  friendsList.push({ username: 'Mencari...', code, online: false, roomCode: null });
  saveFriendsStorage(); renderFriendsUI();
  if (socket && socket.connected) { socket.emit('lookupFriend', { code }); }
}

// ================= AUDIO =================
function playSynth(type) {
  if (!audioCtx) return;
  try {
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
    if (type === 'shot') {
      osc.type = 'sawtooth'; osc.frequency.setValueAtTime(480, now);
      osc.frequency.exponentialRampToValueAtTime(55, now + 0.09);
      gain.gain.setValueAtTime(0.12, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    } else if (type === 'shotgun') {
      osc.type = 'square'; osc.frequency.setValueAtTime(240, now);
      osc.frequency.exponentialRampToValueAtTime(35, now + 0.2);
      gain.gain.setValueAtTime(0.22, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    } else if (type === 'reload') {
      osc.type = 'square'; osc.frequency.setValueAtTime(220, now);
      osc.frequency.setValueAtTime(150, now + 0.08);
      gain.gain.setValueAtTime(0.05, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    } else if (type === 'explosion') {
      osc.type = 'triangle'; osc.frequency.setValueAtTime(150, now);
      osc.frequency.exponentialRampToValueAtTime(24, now + 0.5);
      gain.gain.setValueAtTime(0.28, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
    } else if (type === 'horn') {
      osc.type = 'square'; osc.frequency.setValueAtTime(310, now);
      gain.gain.setValueAtTime(0.06, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    } else if (type === 'ability') {
      osc.type = 'sine'; osc.frequency.setValueAtTime(320, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.22);
      gain.gain.setValueAtTime(0.14, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    } else if (type === 'hit') {
      osc.type = 'sine'; osc.frequency.setValueAtTime(900, now);
      osc.frequency.exponentialRampToValueAtTime(400, now + 0.05);
      gain.gain.setValueAtTime(0.07, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    }
    osc.connect(gain); gain.connect(audioCtx.destination);
    osc.start(now); osc.stop(now + 0.55);
  } catch {}
}

// ================= SHARED MATERIALS =================
const shared = {
  skin: new THREE.MeshStandardMaterial({ color: 0xf3c7a5, roughness: 0.72 }),
  pants: new THREE.MeshStandardMaterial({ color: 0x1b2736, roughness: 0.85 }),
  shoe: new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.85 }),
  cyanGlow: new THREE.MeshStandardMaterial({ color: 0x33f0ff, emissive: 0x22d8ff, emissiveIntensity: 1.4, roughness: 0.3 }),
  metalDark: new THREE.MeshStandardMaterial({ color: 0x232830, roughness: 0.4, metalness: 0.7 }),
  metalLight: new THREE.MeshStandardMaterial({ color: 0xc8d2dc, roughness: 0.25, metalness: 0.85 }),
  gunBody: new THREE.MeshStandardMaterial({ color: 0x2f353d, roughness: 0.35, metalness: 0.65 }),
  gunGrip: new THREE.MeshStandardMaterial({ color: 0x191c20, roughness: 0.7, metalness: 0.2 }),
  sleeve: new THREE.MeshStandardMaterial({ color: 0x1e4254, roughness: 0.8 }),
  glove: new THREE.MeshStandardMaterial({ color: 0x181e26, roughness: 0.8 }),
  barrelRed: new THREE.MeshStandardMaterial({ color: 0xc0392b, roughness: 0.42, metalness: 0.35 }),
  barrelBand: new THREE.MeshStandardMaterial({ color: 0xe8c547, roughness: 0.5, metalness: 0.3 }),
  crate: new THREE.MeshStandardMaterial({ color: 0x8b6134, roughness: 0.85 }),
  whitePaint: new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.22, metalness: 0.25, envMapIntensity: 1.2 }),
  matteBlack: new THREE.MeshStandardMaterial({ color: 0x181a1d, roughness: 0.48, metalness: 0.35, envMapIntensity: 0.9 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x14202c, roughness: 0.08, metalness: 0.85, transparent: true, opacity: 0.88 }),
  tire: new THREE.MeshStandardMaterial({ color: 0x121212, roughness: 0.92 })
};

// ================= DETAILED CHARACTER RIG (FOTO 6 + ROLE) =================
function createDetailedCharacterRig(charId = 'ghost') {
  const ch = CHARACTERS[charId] || CHARACTERS.ghost;
  const C = ch.colors;
  const skinMat = new THREE.MeshStandardMaterial({ color: C.skin, roughness: 0.72 });
  const hairMat = new THREE.MeshStandardMaterial({ color: C.hair, roughness: 0.65 });
  const vestMat = new THREE.MeshStandardMaterial({ color: C.vest, roughness: 0.72 });
  const vestDarkMat = new THREE.MeshStandardMaterial({ color: C.vestDark, roughness: 0.78 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: C.pants, roughness: 0.82 });
  const glowMat = new THREE.MeshStandardMaterial({ color: C.glow, emissive: C.glow, emissiveIntensity: 1.6, roughness: 0.25 });

  const root = new THREE.Group();
  const pelvis = new THREE.Group(); pelvis.position.y = 0.88; root.add(pelvis);

  const pelvisMesh = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.2, 0.24), pantsMat);
  pelvisMesh.castShadow = true; pelvis.add(pelvisMesh);

  // Tactical belt + pouches + thigh holster (Foto 6)
  const belt = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.075, 0.27), shared.gunGrip);
  belt.position.y = 0.09; pelvis.add(belt);
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.03), shared.metalLight);
  buckle.position.set(0, 0.09, 0.14); pelvis.add(buckle);
  const pouchL = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, 0.08), shared.gunGrip);
  pouchL.position.set(-0.2, 0.03, 0.05); pelvis.add(pouchL);
  const holster = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.09), shared.gunGrip);
  holster.position.set(0.23, -0.14, 0.02); pelvis.add(holster);
  const holsterStrap = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.04, 0.23), shared.gunGrip);
  holsterStrap.position.set(0.11, -0.1, 0.0); pelvis.add(holsterStrap);
  // White cloth sash/tail (Foto 6)
  const sash = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.36, 0.04),
    new THREE.MeshStandardMaterial({ color: 0xe8eef2, roughness: 0.7, side: THREE.DoubleSide }));
  sash.position.set(-0.22, -0.18, -0.08); sash.rotation.z = 0.28; pelvis.add(sash);

  const torso = new THREE.Group(); torso.position.y = 0.1; pelvis.add(torso);
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.5, 0.26), vestMat);
  chest.position.y = 0.28; chest.castShadow = true; torso.add(chest);
  // Hood / scarf collar (Foto 6)
  const scarf = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.16, 0.32), vestDarkMat);
  scarf.position.set(0, 0.55, -0.02); torso.add(scarf);
  const hoodBack = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.2, 0.14), vestDarkMat);
  hoodBack.position.set(0, 0.56, -0.16); torso.add(hoodBack);
  // White shoulder armor pad (Foto 6)
  const shoulderPad = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.26),
    new THREE.MeshStandardMaterial({ color: 0xe6edf2, roughness: 0.45, metalness: 0.2 }));
  shoulderPad.position.set(-0.28, 0.52, 0); torso.add(shoulderPad);

  const head = new THREE.Group(); head.position.y = 0.6; torso.add(head);
  const headMesh = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.34, 0.33), skinMat);
  headMesh.position.y = 0.18; headMesh.castShadow = true; head.add(headMesh);
  // Eyes
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1a1a1a });
  const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.025, 0.02), eyeMat);
  eyeL.position.set(-0.075, 0.2, 0.165); head.add(eyeL);
  const eyeR = eyeL.clone(); eyeR.position.x = 0.075; head.add(eyeR);

  // White/silver ponytail hair (Foto 6 Jett style)
  const hairCap = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.36), hairMat);
  hairCap.position.set(0, 0.34, -0.02); head.add(hairCap);
  const bangL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 0.08), hairMat);
  bangL.position.set(-0.14, 0.26, 0.14); bangL.rotation.z = -0.25; head.add(bangL);
  const bangR = bangL.clone(); bangR.position.x = 0.14; bangR.rotation.z = 0.25; head.add(bangR);
  // High bun + ponytail sweeping back
  const bun = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), hairMat);
  bun.position.set(0, 0.44, -0.14); head.add(bun);
  const tail1 = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.36, 7), hairMat);
  tail1.position.set(0.03, 0.4, -0.34); tail1.rotation.x = -1.15; tail1.rotation.z = -0.2; head.add(tail1);
  const tail2 = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.26, 6), hairMat);
  tail2.position.set(0.08, 0.33, -0.52); tail2.rotation.x = -1.35; tail2.rotation.z = -0.3; head.add(tail2);

  function makeArm(side, isRight) {
    const g = new THREE.Group();
    g.position.set(side * 0.31, 0.5, 0);
    // Bare upper arm (sleeveless vest)
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.055, 0.34, 8), skinMat);
    upper.position.y = -0.17; upper.castShadow = true; g.add(upper);
    if (isRight) {
      // Shoulder pad on right too
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.11, 0.2),
        new THREE.MeshStandardMaterial({ color: 0x22303c, roughness: 0.6 }));
      pad.position.y = 0.02; g.add(pad);
    }
    // Forearm bracer + fingerless glove (Foto 6)
    const bracer = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.05, 0.28, 8), vestDarkMat);
    bracer.position.y = -0.46; g.add(bracer);
    const glowRing = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.014, 6, 12), glowMat);
    glowRing.rotation.x = Math.PI / 2; glowRing.position.y = -0.36; g.add(glowRing);
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.12, 0.12), shared.glove);
    hand.position.y = -0.64; g.add(hand);
    return g;
  }

  function makeLeg(side) {
    const g = new THREE.Group();
    g.position.set(side * 0.12, 0, 0);
    const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.42, 0.2), pantsMat);
    thigh.position.y = -0.21; thigh.castShadow = true; g.add(thigh);
    const kneeStrap = new THREE.Mesh(new THREE.BoxGeometry(0.195, 0.06, 0.215), shared.gunGrip);
    kneeStrap.position.y = -0.4; g.add(kneeStrap);
    const shin = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.36, 0.18), pantsMat);
    shin.position.y = -0.58; shin.castShadow = true; g.add(shin);
    // Black/cyan sneakers (Foto 6)
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.13, 0.3),
      new THREE.MeshStandardMaterial({ color: C.shoe, roughness: 0.75 }));
    shoe.position.set(0, -0.81, 0.05); g.add(shoe);
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.035, 0.32), glowMat);
    sole.position.set(0, -0.875, 0.05); g.add(sole);
    return g;
  }

  const armL = makeArm(-1, false), armR = makeArm(1, true);
  const legL = makeLeg(-1), legR = makeLeg(1);
  torso.add(armL, armR); pelvis.add(legL, legR);

  // Special accessories per role
  let kunaiGroup = null, kunaiSwirl = null;
  if (charId === 'ghost') {
    // Floating Kunai + Wind Swirl (Foto 6)
    kunaiGroup = new THREE.Group();
    const blade = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.26, 4), shared.metalLight);
    blade.position.y = 0.13; kunaiGroup.add(blade);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.01, 6, 10), shared.metalDark);
    ring.position.y = -0.03; kunaiGroup.add(ring);
    const gem = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), shared.cyanGlow);
    gem.position.y = -0.02; kunaiGroup.add(gem);
    kunaiGroup.position.set(0.55, 0.68, 0.15);
    root.add(kunaiGroup);

    kunaiSwirl = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const arc = new THREE.Mesh(
        new THREE.TorusGeometry(0.16 + i * 0.04, 0.014, 6, 16, Math.PI * 1.2),
        new THREE.MeshBasicMaterial({ color: 0xe6f7ff, transparent: true, opacity: 0.7, side: THREE.DoubleSide })
      );
      arc.rotation.x = Math.PI / 2 + i * 0.35;
      arc.rotation.z = i * 2.1;
      kunaiSwirl.add(arc);
    }
    kunaiSwirl.position.set(0.55, 0.52, 0.15);
    root.add(kunaiSwirl);
  } else if (charId === 'tank') {
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.4, 0.18), shared.metalDark);
    pack.position.set(0, 0.3, -0.24); torso.add(pack);
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.22, 8), glowMat);
    core.rotation.z = Math.PI / 2; core.position.set(0, 0.34, -0.34); torso.add(core);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.07, 0.05), glowMat);
    visor.position.set(0, 0.22, 0.16); head.add(visor);
  } else if (charId === 'runner') {
    const gogs = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.07, 0.05), glowMat);
    gogs.position.set(0, 0.23, 0.165); head.add(gogs);
  } else if (charId === 'medic') {
    const drone = new THREE.Mesh(new THREE.OctahedronGeometry(0.1), glowMat);
    drone.position.set(0.45, 0.85, 0.1); root.add(drone);
    kunaiGroup = drone; // animasi melayang
  }

  return {
    root, pelvis, torso, head, armL, armR, legL, legR,
    phase: Math.random() * Math.PI * 2, flinch: 0,
    isDetailed: true, charId, kunaiGroup, kunaiSwirl
  };
}

// Wrapper fallback untuk NPC / remote biasa
function createRig(opts = {}) {
  if (opts.charId) return createDetailedCharacterRig(opts.charId);
  const shirtColor = opts.shirt ?? 0x3b5998;
  const pantsColor = opts.pants ?? 0x232733;
  const skinColor = opts.skin ?? 0xffcc99;
  const shirtMat = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.8 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pantsColor, roughness: 0.85 });
  const skinMat = new THREE.MeshStandardMaterial({ color: skinColor, roughness: 0.75 });
  const root = new THREE.Group();
  const pelvis = new THREE.Group(); pelvis.position.y = 0.86; root.add(pelvis);
  const pelvisMesh = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.26), pantsMat);
  pelvisMesh.castShadow = true; pelvis.add(pelvisMesh);
  const torso = new THREE.Group(); torso.position.y = 0.11; pelvis.add(torso);
  const torsoMesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.58, 0.3), shirtMat);
  torsoMesh.position.y = 0.31; torsoMesh.castShadow = true; torso.add(torsoMesh);
  const head = new THREE.Group(); head.position.y = 0.62; torso.add(head);
  const headMesh = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.36), skinMat);
  headMesh.position.y = 0.19; headMesh.castShadow = true; head.add(headMesh);
  const hair = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.12, 0.38),
    new THREE.MeshStandardMaterial({ color: opts.hair ?? 0x222222, roughness: 0.9 }));
  hair.position.y = 0.37; head.add(hair);

  const makeArm = side => {
    const g = new THREE.Group(); g.position.set(side * 0.33, 0.52, 0);
    const u = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.58, 0.16), shirtMat);
    u.position.y = -0.29; u.castShadow = true; g.add(u);
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.15), skinMat);
    h.position.y = -0.63; g.add(h); return g;
  };
  const makeLeg = side => {
    const g = new THREE.Group(); g.position.set(side * 0.14, 0, 0);
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.74, 0.21), pantsMat);
    l.position.y = -0.37; l.castShadow = true; g.add(l);
    const s = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.28), shared.shoe);
    s.position.set(0, -0.76, 0.05); g.add(s); return g;
  };
  const armL = makeArm(-1), armR = makeArm(1), legL = makeLeg(-1), legR = makeLeg(1);
  torso.add(armL, armR); pelvis.add(legL, legR);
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
    rig.armL.rotation.z = 0.25; rig.armR.rotation.z = -0.25;
  } else {
    rig.armL.rotation.x = THREE.MathUtils.lerp(rig.armL.rotation.x, -swing * 0.75, 0.25);
    rig.armR.rotation.x = THREE.MathUtils.lerp(rig.armR.rotation.x, swing * 0.75, 0.25);
    rig.armL.rotation.z = 0; rig.armR.rotation.z = 0;
  }
  rig.torso.position.y = (rig.isDetailed ? 0.1 : 0.11) + (moving ? Math.abs(Math.sin(rig.phase * 2)) * 0.025 : 0);
  rig.torso.rotation.y = moving ? Math.sin(rig.phase) * 0.06 : 0;

  // Animasi kunai melayang (Foto 6)
  if (rig.kunaiGroup) {
    rig.kunaiGroup.position.y += Math.sin(performance.now() * 0.004) * 0.0015;
    rig.kunaiGroup.rotation.y += dt * 2.2;
  }
  if (rig.kunaiSwirl) rig.kunaiSwirl.rotation.y += dt * 3.5;

  if (rig.flinch > 0) {
    rig.flinch = Math.max(0, rig.flinch - dt * 4);
    rig.torso.rotation.x = -rig.flinch * 0.25;
    rig.head.rotation.x = rig.flinch * 0.3;
  } else {
    rig.torso.rotation.x *= 0.85; rig.head.rotation.x *= 0.85;
  }
}

// ================= RAGDOLL =================
function ragdollifyRig(rig, impulseDir, power = 8) {
  if (!worldConfig.ragdoll) { scene.remove(rig.root); return; }
  rig.root.updateMatrixWorld(true);
  const parts = [
    { obj: rig.head, r: 0.2 }, { obj: rig.armL, r: 0.22 }, { obj: rig.armR, r: 0.22 },
    { obj: rig.legL, r: 0.26 }, { obj: rig.legR, r: 0.26 }, { obj: rig.torso, r: 0.32 }, { obj: rig.pelvis, r: 0.26 }
  ];
  parts.forEach(p => scene.attach(p.obj));
  scene.remove(rig.root);
  const dir = impulseDir ? impulseDir.clone().normalize() : new THREE.Vector3(0, 1, 0);
  parts.forEach(p => {
    const r = 0.7 + Math.random() * 0.9;
    const v = dir.clone().multiplyScalar(power * r);
    v.y += 2.4 + Math.random() * 3; v.x += (Math.random() - 0.5) * 2.6; v.z += (Math.random() - 0.5) * 2.6;
    ragdolls.push({
      obj: p.obj, vel: v,
      angVel: new THREE.Vector3((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12),
      radius: p.r, life: 5 + Math.random() * 1.5, settled: false, sink: 0
    });
  });
}
function updateRagdolls(dt) {
  for (let i = ragdolls.length - 1; i >= 0; i--) {
    const r = ragdolls[i]; r.life -= dt;
    if (r.life <= 0) { scene.remove(r.obj); ragdolls.splice(i, 1); continue; }
    if (!r.settled) {
      r.vel.y -= worldConfig.gravity * dt;
      r.obj.position.addScaledVector(r.vel, dt);
      r.obj.rotation.x += r.angVel.x * dt; r.obj.rotation.y += r.angVel.y * dt; r.obj.rotation.z += r.angVel.z * dt;
      const floor = Math.max(0.12, r.radius * 0.55);
      if (r.obj.position.y < floor) {
        r.obj.position.y = floor;
        if (Math.abs(r.vel.y) > 1.2) { r.vel.y *= -0.32; r.vel.x *= 0.72; r.vel.z *= 0.72; r.angVel.multiplyScalar(0.55); }
        else { r.vel.set(0, 0, 0); r.angVel.set(0, 0, 0); r.settled = true; }
      }
      r.obj.position.x = clamp(r.obj.position.x, -490, 490);
      r.obj.position.z = clamp(r.obj.position.z, -490, 490);
    } else if (r.life < 1.3) {
      r.sink += dt * 0.55; r.obj.position.y -= dt * 0.55;
      if (r.sink > 1.3) { scene.remove(r.obj); ragdolls.splice(i, 1); }
    }
  }
}

// ================= DETAILED 3D CARS (FOTO 1, 2, 3) =================
function createDetailedCarModel(type = 'retro', colorHex = '#f2f2f2') {
  const group = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex), roughness: type === 'muscle' ? 0.48 : 0.22,
    metalness: type === 'muscle' ? 0.35 : 0.3, envMapIntensity: 1.15
  });
  const trimDark = shared.gunGrip;
  const chrome = shared.metalLight;

  if (type === 'retro') {
    // ===== FOTO 1: BMW E30 M3 WHITE BOXY =====
    const mainBody = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.56, 4.35), paint);
    mainBody.position.y = 0.62; mainBody.castShadow = true; group.add(mainBody);
    // Box flares (fender melebar kotak)
    [[-0.98, 1.35], [0.98, 1.35], [-0.98, -1.35], [0.98, -1.35]].forEach(([fx, fz]) => {
      const flare = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.42, 0.95), paint);
      flare.position.set(fx, 0.56, fz); group.add(flare);
    });
    // Hood datar
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.07, 1.25), paint);
    hood.position.set(0, 0.9, 1.45); hood.rotation.x = -0.03; group.add(hood);
    // Kabin kotak khas E30
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.52, 1.85), paint);
    cabin.position.set(0, 1.18, -0.22); cabin.castShadow = true; group.add(cabin);
    const glassFront = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.42, 0.08), shared.glass);
    glassFront.position.set(0, 1.18, 0.7); glassFront.rotation.x = -0.35; group.add(glassFront);
    const glassRear = glassFront.clone(); glassRear.position.set(0, 1.18, -1.14); glassRear.rotation.x = 0.35; group.add(glassRear);
    const glassL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.38, 1.4), shared.glass);
    glassL.position.set(-0.82, 1.18, -0.22); group.add(glassL);
    const glassR = glassL.clone(); glassR.position.x = 0.82; group.add(glassR);
    // Front grille kidney + 4 lampu bulat
    const kidneyL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.2, 0.06), trimDark);
    kidneyL.position.set(-0.11, 0.64, 2.19); group.add(kidneyL);
    const kidneyR = kidneyL.clone(); kidneyR.position.x = 0.11; group.add(kidneyR);
    const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffe0, emissive: 0xffe9a8, emissiveIntensity: 0.9 });
    [-0.68, -0.46, 0.46, 0.68].forEach(hx => {
      const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.07, 12), hlMat);
      hl.rotation.x = Math.PI / 2; hl.position.set(hx, 0.65, 2.19); group.add(hl);
    });
    // Bumper & splitter putih
    const bumpF = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.22, 0.18), paint);
    bumpF.position.set(0, 0.42, 2.18); group.add(bumpF);
    const splitter = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.06, 0.3), trimDark);
    splitter.position.set(0, 0.28, 2.22); group.add(splitter);
    // Lampu sein oranye
    const amberMat = new THREE.MeshStandardMaterial({ color: 0xff9900, emissive: 0xff6600, emissiveIntensity: 0.5 });
    const turnL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, 0.06), amberMat);
    turnL.position.set(-0.75, 0.42, 2.26); group.add(turnL);
    const turnR = turnL.clone(); turnR.position.x = 0.75; group.add(turnR);
    // Wing belakang E30
    const wingBase = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.08, 0.32), paint);
    wingBase.position.set(0, 1.18, -2.05); group.add(wingBase);
    const wingPostL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.18, 0.12), trimDark);
    wingPostL.position.set(-0.55, 1.08, -2.05); group.add(wingPostL);
    const wingPostR = wingPostL.clone(); wingPostR.position.x = 0.55; group.add(wingPostR);
  } else if (type === 'supra') {
    // ===== FOTO 2: TOYOTA SUPRA MK4 WHITE SLEEK =====
    const nose = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.42, 1.45), paint);
    nose.position.set(0, 0.55, 1.55); nose.castShadow = true; group.add(nose);
    const noseSlope = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.18, 1.3), paint);
    noseSlope.position.set(0, 0.78, 1.58); noseSlope.rotation.x = 0.14; group.add(noseSlope);
    // Bodi utama melengkung
    const midBody = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.62, 4.45), paint);
    midBody.position.set(0, 0.65, -0.05); midBody.castShadow = true; group.add(midBody);
    // Fender belakang lebar
    const rearHaunchL = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.52, 1.6), paint);
    rearHaunchL.position.set(-0.95, 0.68, -1.25); group.add(rearHaunchL);
    const rearHaunchR = rearHaunchL.clone(); rearHaunchR.position.x = 0.95; group.add(rearHaunchR);
    // Kabin kubah ramping
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.54, 0.52, 1.95), paint);
    cabin.position.set(0, 1.16, -0.18); cabin.castShadow = true; group.add(cabin);
    const roofCurve = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 1.38, 12, 1, false, 0, Math.PI), paint);
    roofCurve.rotation.z = Math.PI / 2; roofCurve.rotation.y = Math.PI / 2;
    roofCurve.scale.set(0.35, 1, 1); roofCurve.position.set(0, 1.18, -0.18); group.add(roofCurve);
    const windShield = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.46, 0.08), shared.glass);
    windShield.position.set(0, 1.18, 0.76); windShield.rotation.x = -0.58; group.add(windShield);
    const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.42, 0.08), shared.glass);
    rearGlass.position.set(0, 1.18, -1.12); rearGlass.rotation.x = 0.62; group.add(rearGlass);
    // Lampu proyektor oval dalam rumah gelap
    const hlHouseL = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.16, 0.12), trimDark);
    hlHouseL.position.set(-0.62, 0.68, 2.24); group.add(hlHouseL);
    const hlHouseR = hlHouseL.clone(); hlHouseR.position.x = 0.62; group.add(hlHouseR);
    const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xe8f4ff, emissiveIntensity: 1.0 });
    [-0.74, -0.52, 0.52, 0.74].forEach(hx => {
      const hl = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), hlMat);
      hl.position.set(hx, 0.68, 2.26); group.add(hl);
    });
    // Intake depan lebar hitam
    const intake = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.18, 0.1), trimDark);
    intake.position.set(0, 0.42, 2.27); group.add(intake);
    const lipF = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.08, 0.35), paint);
    lipF.position.set(0, 0.24, 2.25); group.add(lipF);
    // Side vent & sein oranye
    const amber = new THREE.MeshStandardMaterial({ color: 0xff8800, emissive: 0xff6600, emissiveIntensity: 0.6 });
    const sideMarkL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.16), amber);
    sideMarkL.position.set(-0.98, 0.65, 1.15); group.add(sideMarkL);
    const sideMarkR = sideMarkL.clone(); sideMarkR.position.x = 0.98; group.add(sideMarkR);
    const ventL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 0.35), trimDark);
    ventL.position.set(-0.98, 0.52, -1.1); group.add(ventL);
    const ventR = ventL.clone(); ventR.position.x = 0.98; group.add(ventR);
    // Sayap belakang tinggi Supra
    const wingBlade = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.09, 0.34), paint);
    wingBlade.position.set(0, 1.28, -2.12); group.add(wingBlade);
    const wingStandL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.26, 0.18), paint);
    wingStandL.position.set(-0.62, 1.12, -2.1); group.add(wingStandL);
    const wingStandR = wingStandL.clone(); wingStandR.position.x = 0.62; group.add(wingStandR);
  } else {
    // ===== FOTO 3: DODGE CHALLENGER HELLCAT MATTE BLACK =====
    const wideBody = new THREE.Mesh(new THREE.BoxGeometry(2.06, 0.72, 4.6), paint);
    wideBody.position.y = 0.66; wideBody.castShadow = true; group.add(wideBody);
    // Haunches otot belakang & depan
    const haunchR = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.58, 1.7), paint);
    haunchR.position.set(0.96, 0.66, -1.2); group.add(haunchR);
    const haunchL = haunchR.clone(); haunchL.position.x = -0.96; group.add(haunchL);
    // Hood scoop besar tengah
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.1, 1.55), paint);
    hood.position.set(0, 0.99, 1.42); group.add(hood);
    const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.14, 0.78), trimDark);
    scoop.position.set(0, 1.06, 1.4); group.add(scoop);
    const scoopLip = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.05, 0.12), paint);
    scoopLip.position.set(0, 1.12, 1.7); group.add(scoopLip);
    // Kabin coupe agresif
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.52, 1.85), paint);
    cabin.position.set(0, 1.24, -0.25); cabin.castShadow = true; group.add(cabin);
    const glassF = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.42, 0.08), shared.glass);
    glassF.position.set(0, 1.24, 0.68); glassF.rotation.x = -0.45; group.add(glassF);
    const glassR = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.4, 0.08), shared.glass);
    glassR.position.set(0, 1.24, -1.16); glassR.rotation.x = 0.45; group.add(glassR);
    // Grille hitam tengah + 4 lampu bulat
    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.24, 0.08), trimDark);
    grille.position.set(0, 0.68, 2.31); group.add(grille);
    const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xdff2ff, emissiveIntensity: 1.1 });
    [-0.72, -0.56, 0.56, 0.72].forEach(hx => {
      const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.08, 12), hlMat);
      hl.rotation.x = Math.PI / 2; hl.position.set(hx, 0.68, 2.35); group.add(hl);
    });
    // Chin spoiler bawah & lampu sein oranye
    const chin = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.08, 0.42), trimDark);
    chin.position.set(0, 0.26, 2.25); group.add(chin);
    const amber = new THREE.MeshStandardMaterial({ color: 0xff7700, emissive: 0xff5500, emissiveIntensity: 0.8 });
    const sideAmberL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 0.18), amber);
    sideAmberL.position.set(-1.03, 0.56, 2.05); group.add(sideAmberL);
    const sideAmberR = sideAmberL.clone(); sideAmberR.position.x = 1.03; group.add(sideAmberR);
    // Dual exhaust
    [-0.55, 0.55].forEach(ex => {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.15, 8), shared.metalLight);
      pipe.rotation.x = Math.PI / 2; pipe.position.set(ex, 0.34, -2.32); group.add(pipe);
    });
  }

  // Bumper / diffuser belakang + lampu rem merah
  const tailMat = new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xcc0000, emissiveIntensity: 0.9 });
  const tailL = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.14, 0.06), tailMat);
  tailL.position.set(-0.6, 0.72, -2.28); group.add(tailL);
  const tailR = tailL.clone(); tailR.position.x = 0.6; group.add(tailR);

  // Spion samping
  const mirrorL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.12), paint);
  mirrorL.position.set(-0.98, 0.98, 0.55); group.add(mirrorL);
  const mirrorR = mirrorL.clone(); mirrorR.position.x = 0.98; group.add(mirrorR);

  // Wheels detail + kaliper merah (Foto 3)
  const wheels = [];
  const wheelPos = [
    { x: -0.98, z: 1.42, front: true }, { x: 0.98, z: 1.42, front: true },
    { x: -0.98, z: -1.42, front: false }, { x: 0.98, z: -1.42, front: false }
  ];
  const caliperMat = new THREE.MeshStandardMaterial({ color: 0xe02020, roughness: 0.4, metalness: 0.4 });
  wheelPos.forEach(wd => {
    const pivot = new THREE.Group();
    pivot.position.set(wd.x, 0.36, wd.z);
    const rimMat = type === 'muscle' ? trimDark : shared.metalLight;
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.37, 0.27, 14), shared.tire);
    tire.rotation.z = Math.PI / 2; tire.castShadow = true; pivot.add(tire);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.285, 12), rimMat);
    rim.rotation.z = Math.PI / 2; pivot.add(rim);
    // Spokes
    const spokeCount = type === 'retro' ? 10 : 5;
    for (let s = 0; s < spokeCount; s++) {
      const sp = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.045, 0.05), rimMat);
      sp.rotation.x = (s / spokeCount) * Math.PI;
      pivot.add(sp);
    }
    if (type === 'muscle') {
      const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.08), caliperMat);
      caliper.position.set(0.06, 0.05, 0); pivot.add(caliper);
    }
    group.add(pivot);
    wheels.push({ pivot, mesh: tire, front: wd.front });
  });

  return {
    group, wheels, paintMat: paint,
    speed: 0, maxSpeed: type === 'muscle' ? 33 : (type === 'supra' ? 31 : 27),
    accel: type === 'muscle' ? 25 : 21, brake: 34, rotSpeed: 2.3,
    steer: 0, occupied: false, carType: type, driverName: null
  };
}

// ================= CITY MAPS (FOTO 4, FOTO 5, SUNSET) =================
function makeAnimeCloud(parent, x, y, z, scale) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, emissive: 0xddeeff, emissiveIntensity: 0.25 });
  const puffs = [
    [0, 0, 0, 4.2], [-4, -0.5, 0, 3.2], [4.2, -0.4, 0.5, 3.4],
    [-7.5, -0.8, -0.4, 2.4], [7.5, -0.7, -0.2, 2.6], [0, 2.2, -0.5, 3.0],
    [-2.5, 1.5, 0.8, 2.6], [2.6, 1.4, 0.7, 2.5], [1.5, -1.2, 1.0, 3.0]
  ];
  puffs.forEach(([px, py, pz, pr]) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(pr, 8, 7), mat);
    m.position.set(px, py, pz); m.scale.set(1.3, 0.78, 1.1); g.add(m);
  });
  g.position.set(x, y, z); g.scale.setScalar(scale);
  parent.add(g);
}

function addPowerLine(parent, x1, z1, x2, z2, y = 8.5) {
  const pts = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const x = THREE.MathUtils.lerp(x1, x2, t);
    const z = THREE.MathUtils.lerp(z1, z2, t);
    const sag = Math.sin(t * Math.PI) * 1.1;
    pts.push(new THREE.Vector3(x, y - sag, z));
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x15181e }));
  parent.add(line);
}

function buildTokyoHillMap(group) {
  // Foto 4: Hillside Tokyo anime style
  scene.background = new THREE.Color(0x2478d4);
  scene.fog = new THREE.Fog(0xaad8ff, 120, 520);
  if (sunLight) { sunLight.color.setHex(0xfff9e8); sunLight.intensity = 2.9; }
  if (hemiLight) { hemiLight.color.setHex(0xbce2ff); hemiLight.groundColor.setHex(0x5a6e48); hemiLight.intensity = 0.95; }

  // Cloud raksasa ala anime Foto 4
  cloudGroup = new THREE.Group();
  makeAnimeCloud(cloudGroup, 55, 95, -140, 3.6);
  makeAnimeCloud(cloudGroup, -90, 78, -170, 2.6);
  makeAnimeCloud(cloudGroup, 140, 85, -200, 3.0);
  makeAnimeCloud(cloudGroup, 0, 110, 160, 2.5);
  group.add(cloudGroup);

  // Lereng / teras atas & bawah
  const groundMat = new THREE.MeshStandardMaterial({ color: 0x5d8a55, roughness: 0.92 });
  const ground = new THREE.Mesh(new THREE.BoxGeometry(700, 2, 700), groundMat);
  ground.position.y = -1; ground.receiveShadow = true; group.add(ground);

  // Jalan aspal kota bawah
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x3b4048, roughness: 0.86 });
  const road = new THREE.Mesh(new THREE.BoxGeometry(36, 0.15, 460), roadMat);
  road.position.set(0, 0.08, -110); road.receiveShadow = true; group.add(road);

  // Tangga lebar + railing merah (Foto 4)
  const stairMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.85 });
  for (let i = 0; i < 14; i++) {
    const st = new THREE.Mesh(new THREE.BoxGeometry(16, 0.28, 1.2), stairMat);
    st.position.set(0, 0.14 + i * 0.24, 36 - i * 1.05);
    st.receiveShadow = true; group.add(st);
  }
  // Platform atas tempat spawn
  const topPlaza = new THREE.Mesh(new THREE.BoxGeometry(44, 3.4, 34), stairMat);
  topPlaza.position.set(0, 1.7, 53); topPlaza.receiveShadow = true; group.add(topPlaza);

  const railMat = new THREE.MeshStandardMaterial({ color: 0xc63b3b, roughness: 0.45, metalness: 0.3 });
  [-7.8, 7.8].forEach(rx => {
    const topRail = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 20, 8), railMat);
    topRail.rotation.x = Math.PI / 2 - 0.22; topRail.position.set(rx, 3.2, 27); group.add(topRail);
    for (let p = 0; p < 5; p++) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 2.1, 6), railMat);
      post.position.set(rx, 1.9 + p * 0.45, 35 - p * 3.6); group.add(post);
    }
  });
  // Tiang lampu kiri + pohon (Foto 4)
  const lampPole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 9, 8), shared.metalLight);
  lampPole.position.set(-9, 5.5, 42); group.add(lampPole);
  const lampArm = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.18, 0.2), shared.metalLight);
  lampArm.position.set(-7.5, 9.6, 42); lampArm.rotation.z = 0.2; group.add(lampArm);

  // Pohon rindang dekat tangga
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5b3a1e, roughness: 0.9 });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x3f8f3b, roughness: 0.85 });
  [[-15, 44, 1.5], [16, 46, 1.3], [-13, 16, 1.2], [14, 12, 1.1]].forEach(([tx, tz, ts]) => {
    const tr = new THREE.Group();
    const tk = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.48, 4.2, 7), trunkMat);
    tk.position.y = 2.1; tr.add(tk);
    [[0, 5.2, 0, 2.9], [-1.8, 4.5, 0.5, 2.2], [1.9, 4.7, -0.4, 2.3], [0.4, 6.6, 0.3, 2.1]].forEach(([ox, oy, oz, or]) => {
      const cl = new THREE.Mesh(new THREE.SphereGeometry(or, 8, 7), leafMat);
      cl.position.set(ox, oy, oz); tr.add(cl);
    });
    tr.position.set(tx, 0, tz); tr.scale.setScalar(ts); group.add(tr);
  });

  // Deretan rumah Jepang di lereng & bawah (Foto 4)
  const wallColors = [0xe9eef5, 0xd8dfe8, 0xf2e8dc, 0xcfd8e3, 0xe6d8cc, 0xbfd0e0];
  const roofColors = [0x3b5c85, 0x4a4f59, 0x7a3e38, 0x2c4a70];
  for (let side = -1; side <= 1; side += 2) {
    for (let z = 22; z >= -230; z -= 18) {
      const w = 11 + rng() * 5;
      const d = 13 + rng() * 5;
      const h = 10 + rng() * 24 + (z < -90 ? 10 : 0);
      const bx = side * (16 + w / 2 + rng() * 6);
      const b = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        new THREE.MeshStandardMaterial({ color: wallColors[Math.floor(rng() * wallColors.length)], roughness: 0.8 })
      );
      b.position.set(bx, h / 2, z); b.castShadow = true; b.receiveShadow = true; group.add(b);

      // Balkon & atap
      const roof = new THREE.Mesh(
        new THREE.BoxGeometry(w + 0.8, 0.6, d + 0.8),
        new THREE.MeshStandardMaterial({ color: roofColors[Math.floor(rng() * roofColors.length)], roughness: 0.7 })
      );
      roof.position.set(bx, h + 0.3, z); group.add(roof);

      // Jendela menyala / biru
      for (let wy = 3; wy < h - 2; wy += 3.2) {
        const win = new THREE.Mesh(
          new THREE.BoxGeometry(2.2, 1.4, 0.1),
          new THREE.MeshStandardMaterial({ color: 0x9fd4ff, emissive: 0x4a90d9, emissiveIntensity: 0.35, roughness: 0.2 })
        );
        win.position.set(bx - side * (w / 2 + 0.02), wy, z);
        win.rotation.y = Math.PI / 2; group.add(win);
      }
    }
  }

  // Skyline gedung tinggi di kejauhan (Foto 4)
  for (let i = 0; i < 16; i++) {
    const tx = (rng() - 0.5) * 260;
    const tz = -260 - rng() * 90;
    const th = 55 + rng() * 80;
    const tw = 16 + rng() * 14;
    const tower = new THREE.Mesh(
      new THREE.BoxGeometry(tw, th, tw),
      new THREE.MeshStandardMaterial({ color: 0x9dc6e8, roughness: 0.5, metalness: 0.2 })
    );
    tower.position.set(tx, th / 2, tz); group.add(tower);
  }
}

function buildTokyoRailMap(group) {
  // Foto 5: Railway Crossing Town anime style
  scene.background = new THREE.Color(0x1e82e0);
  scene.fog = new THREE.Fog(0xcce6ff, 130, 520);
  if (sunLight) { sunLight.color.setHex(0xfff8eb); sunLight.intensity = 2.85; }
  if (hemiLight) { hemiLight.color.setHex(0xbce2ff); hemiLight.groundColor.setHex(0x5b6978); hemiLight.intensity = 0.95; }

  cloudGroup = new THREE.Group();
  makeAnimeCloud(cloudGroup, 20, 90, -160, 3.5);
  makeAnimeCloud(cloudGroup, -110, 82, -190, 2.6);
  makeAnimeCloud(cloudGroup, 120, 76, 90, 2.3);
  group.add(cloudGroup);

  const ground = new THREE.Mesh(new THREE.BoxGeometry(700, 2, 700),
    new THREE.MeshStandardMaterial({ color: 0x58626e, roughness: 0.9 }));
  ground.position.y = -1; ground.receiveShadow = true; group.add(ground);

  // Jalan utama menanjak + marka berlian & zebra cross (Foto 5)
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x4a5568, roughness: 0.85 });
  const road = new THREE.Mesh(new THREE.BoxGeometry(22, 0.16, 520), roadMat);
  road.position.set(0, 0.08, -60); road.receiveShadow = true; group.add(road);

  // Trotoar
  const walkMat = new THREE.MeshStandardMaterial({ color: 0x9aa2ac, roughness: 0.88 });
  [-12.2, 12.2].forEach(wx => {
    const sw = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.3, 520), walkMat);
    sw.position.set(wx, 0.15, -60); sw.receiveShadow = true; group.add(sw);
  });

  // Zebra cross depan spawn (Foto 5)
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xeef4fa, roughness: 0.75 });
  for (let k = -8; k <= 8; k += 2.2) {
    const zc = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.03, 5.5), whiteMat);
    zc.position.set(k, 0.18, 12); group.add(zc);
  }
  // Marka berlian ◇ di jalan
  const diamond1 = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.03, 3.8), whiteMat);
  diamond1.position.set(0, 0.18, -2); diamond1.rotation.y = Math.PI / 4; group.add(diamond1);
  const diamond2 = diamond1.clone(); diamond2.rotation.y = -Math.PI / 4; group.add(diamond2);

  // Rel kereta melintang + palang pintu kuning-hitam + lampu merah (Foto 5)
  const railMat = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.4, metalness: 0.75 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x5c4633, roughness: 0.9 });
  [-18, 18].forEach(rz => {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(500, 0.14, 0.35), railMat);
    rail.position.set(0, 0.22, rz); group.add(rail);
  });
  for (let x = -120; x <= 120; x += 2.4) {
    const sleeper = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 3.4), woodMat);
    sleeper.position.set(x, 0.14, -18); group.add(sleeper);
  }

  // Palang pintu kereta (kuning-hitam) + lampu merah
  const ybMat = new THREE.MeshStandardMaterial({ color: 0xf1c40f, roughness: 0.5 });
  const redLampMat = new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff0000, emissiveIntensity: 1.5 });
  [-10.5, 10.5].forEach(px => {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 4.6, 8), shared.metalLight);
    post.position.set(px, 2.3, -14.5); group.add(post);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.24, 0.16), ybMat);
    arm.position.set(px > 0 ? px - 4.6 : px + 4.6, 3.4, -14.5); group.add(arm);
    // X crossbuck
    const x1 = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.18, 0.1), ybMat);
    x1.position.set(px, 4.5, -14.3); x1.rotation.z = Math.PI / 4; group.add(x1);
    const x2 = x1.clone(); x2.rotation.z = -Math.PI / 4; group.add(x2);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), redLampMat);
    lamp.position.set(px, 3.85, -14.3); group.add(lamp);
  });

  // Tiang listrik + kabel melintang (Foto 5)
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x525860, roughness: 0.7 });
  for (let z = 24; z >= -180; z -= 36) {
    [-13.2, 13.2].forEach(px => {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 11, 8), poleMat);
      pole.position.set(px, 5.5, z); group.add(pole);
      const cross = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.14, 0.14), poleMat);
      cross.position.set(px, 9.8, z); group.add(cross);
    });
    addPowerLine(group, -13, z, 13, z, 9.6);
    addPowerLine(group, -13, z, -13, z - 36, 9.8);
    addPowerLine(group, 13, z, 13, z - 36, 9.8);
  }

  // Gedung apartemen pink salmon kiri (Foto 5)
  const pinkMat = new THREE.MeshStandardMaterial({ color: 0xd87a7a, roughness: 0.78 });
  const creamMat = new THREE.MeshStandardMaterial({ color: 0xe8dfd0, roughness: 0.82 });
  const blueGreyMat = new THREE.MeshStandardMaterial({ color: 0x8fa3b5, roughness: 0.78 });
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xebd88b, roughness: 0.78 });

  const apt = new THREE.Mesh(new THREE.BoxGeometry(18, 44, 32), pinkMat);
  apt.position.set(-24, 22, -48); apt.castShadow = true; group.add(apt);
  // Balkon apartemen pink
  for (let fy = 6; fy < 40; fy += 4.2) {
    const balc = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.8, 28), creamMat);
    balc.position.set(-14.2, fy, -48); group.add(balc);
  }

  // Gedung kanan & belakang
  const rightB1 = new THREE.Mesh(new THREE.BoxGeometry(16, 24, 26), creamMat);
  rightB1.position.set(24, 12, 8); rightB1.castShadow = true; group.add(rightB1);
  const rightB2 = new THREE.Mesh(new THREE.BoxGeometry(18, 36, 30), blueGreyMat);
  rightB2.position.set(26, 18, -52); group.add(rightB2);

  // Gedung kuning/krem di tengah belakang (Foto 5)
  const yellowB = new THREE.Mesh(new THREE.BoxGeometry(22, 32, 20), yellowMat);
  yellowB.position.set(0, 16, -110); group.add(yellowB);
  const tallBack = new THREE.Mesh(new THREE.BoxGeometry(26, 48, 24), creamMat);
  tallBack.position.set(-4, 24, -150); group.add(tallBack);

  // Mobil hitam terparkir di kanan (Foto 5)
  const parked = createDetailedCarModel('muscle', '#16181c');
  parked.group.position.set(10.4, 0, -8);
  parked.group.rotation.y = Math.PI;
  group.add(parked.group);
}

function buildSunsetCityMap(group) {
  // Original Sunset City matching Logo Foto 1
  scene.background = new THREE.Color(0x9b4d78);
  scene.fog = new THREE.Fog(0xf08a5d, 85, 420);
  if (sunLight) { sunLight.color.setHex(0xffc078); sunLight.intensity = 2.7; }
  if (hemiLight) { hemiLight.color.setHex(0xffb37a); hemiLight.groundColor.setHex(0x3a243b); hemiLight.intensity = 0.8; }

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1000, 1000),
    new THREE.MeshStandardMaterial({ color: 0x4b8b43, roughness: 0.95 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; group.add(ground);

  const roadMat = new THREE.MeshStandardMaterial({ color: 0x27292e, roughness: 0.88 });
  for (let i = -200; i <= 200; i += 40) {
    const rH = new THREE.Mesh(new THREE.BoxGeometry(600, 0.16, 10), roadMat);
    rH.position.set(0, 0.08, i); rH.receiveShadow = true; group.add(rH);
    const rV = new THREE.Mesh(new THREE.BoxGeometry(10, 0.16, 600), roadMat);
    rV.position.set(i, 0.08, 0); rV.receiveShadow = true; group.add(rV);
  }

  const colors = [0x8b4513, 0x6b6b6b, 0xa0522d, 0x7a8a99, 0xcd853f, 0x996633];
  for (let bx = -120; bx <= 120; bx += 40) {
    for (let bz = -120; bz <= 120; bz += 40) {
      const cx = bx + 20, cz = bz + 20;
      if (Math.hypot(cx, cz) < 24) continue;
      if (rng() > 0.75 * worldConfig.density) continue;
      const w = 12 + rng() * 6, d = 12 + rng() * 6, h = 14 + rng() * 34;
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d),
        new THREE.MeshStandardMaterial({ color: colors[Math.floor(rng() * colors.length)], roughness: 0.78 }));
      b.position.set(cx, h / 2, cz); b.castShadow = true; b.receiveShadow = true; group.add(b);
    }
  }
}

function buildWorld() {
  while (worldGroup.children.length) {
    const ch = worldGroup.children[0];
    worldGroup.remove(ch);
  }
  cloudGroup = null;
  const mapId = worldConfig.map || 'tokyo_hill';
  if (mapId === 'tokyo_hill') buildTokyoHillMap(worldGroup);
  else if (mapId === 'tokyo_rail') buildTokyoRailMap(worldGroup);
  else buildSunsetCityMap(worldGroup);
}

// ================= LOCAL PLAYER & VIEWMODEL =================
function buildLocalPlayer() {
  localRig = createDetailedCharacterRig(selectedCharId);
  localRig.root.visible = false;
  localRig.root.position.set(0, 3.2, 50);
  scene.add(localRig.root);
  localPlayer = { velocity: new THREE.Vector3(), speed: 9.5, sprintSpeed: 14, onGround: true, shootCooldown: 0 };
  applyCharacterStats();
}

function buildViewmodel() {
  if (viewRoot) camera.remove(viewRoot);
  viewRoot = new THREE.Group();
  viewRoot.position.set(0.17, -0.17, -0.34);
  viewRoot.rotation.y = 0.08;
  camera.add(viewRoot);
  gunGroup = new THREE.Group(); viewRoot.add(gunGroup);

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

  const rightHand = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.06, 0.065), shared.glove);
  rightHand.position.set(0.005, -0.075, 0.05); rightHand.rotation.x = 0.25; gunGroup.add(rightHand);
  const rightArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.26, 4, 8), shared.sleeve);
  rightArm.position.set(0.045, -0.16, 0.19); rightArm.rotation.x = 0.85; rightArm.rotation.z = -0.35; gunGroup.add(rightArm);
  const leftHand = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.052, 0.075), shared.glove);
  leftHand.position.set(-0.005, -0.028, -0.235); gunGroup.add(leftHand);
  const leftArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.28, 4, 8), shared.sleeve);
  leftArm.position.set(-0.085, -0.115, -0.08); leftArm.rotation.x = 1.05; leftArm.rotation.z = 0.55; gunGroup.add(leftArm);

  muzzleFlashMesh = new THREE.Group();
  const flashMat = new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0, depthTest: false, blending: THREE.AdditiveBlending });
  const f1 = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.14, 6), flashMat);
  f1.rotation.x = -Math.PI / 2; f1.position.z = -0.06; muzzleFlashMesh.add(f1);
  muzzleFlashMesh.add(new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 6), flashMat));
  muzzleFlashMesh.position.set(0, 0.012, -0.51); muzzleFlashMesh.userData.mat = flashMat; gunGroup.add(muzzleFlashMesh);
  muzzleLight = new THREE.PointLight(0xffbb55, 0, 8, 2);
  muzzleLight.position.set(0, 0.012, -0.52); gunGroup.add(muzzleLight);
}

function getCurrentWeaponKey() { return unlockedWeapons[currentWeaponIdx] || 'pistol'; }
function getCurrentWeapon() { return WEAPONS[getCurrentWeaponKey()]; }
function switchWeapon(idx) {
  if (idx < 0 || idx >= unlockedWeapons.length || reloading) return;
  currentWeaponIdx = idx; updateHUD();
  showToast('Senjata: ' + getCurrentWeapon().name);
}

function updateViewmodel(dt) {
  if (!viewRoot) return;
  viewRoot.visible = !inVehicle && !dead;
  recoil = Math.max(0, recoil - dt * 9);
  lookDeltaX *= 0.85; lookDeltaY *= 0.85;

  if (reloading) {
    reloadTimer -= dt;
    const p = 1 - reloadTimer / 1.15;
    reloadAnim = Math.sin(clamp(p, 0, 1) * Math.PI);
    if (reloadTimer <= 0) {
      const w = getCurrentWeapon();
      const take = Math.min(w.magSize - w.ammo, w.reserve);
      w.ammo += take; w.reserve -= take;
      reloading = false; reloadAnim = 0; updateHUD();
    }
  }
  const bobX = Math.sin(playerBob) * 0.0045, bobY = Math.abs(Math.sin(playerBob * 2)) * 0.0045;
  let baseX = 0.17, baseY = -0.17, baseZ = -0.34;
  if (adsActive && !inVehicle) { baseX = 0; baseY = -0.115; baseZ = -0.23; }
  const tx = baseX + bobX - clamp(lookDeltaX * 0.00012, -0.03, 0.03);
  const ty = baseY - bobY + clamp(lookDeltaY * 0.00012, -0.03, 0.03) - reloadAnim * 0.11;
  const tz = baseZ + recoil * 0.028;
  const sm = dt > 0 ? Math.min(1, dt * 14) : 1;
  viewRoot.position.x += (tx - viewRoot.position.x) * sm;
  viewRoot.position.y += (ty - viewRoot.position.y) * sm;
  viewRoot.position.z += (tz - viewRoot.position.z) * sm;
  viewRoot.rotation.x = recoil * 0.09 + reloadAnim * 0.45;
  viewRoot.rotation.z = reloadAnim * 0.32;
  viewRoot.rotation.y = (adsActive ? 0 : 0.08) - clamp(lookDeltaX * 0.00015, -0.04, 0.04);
  if (viewMag) { viewMag.position.y = -0.092 - reloadAnim * 0.12; viewMag.rotation.z = reloadAnim * 0.4; }
  if (muzzleFlashMesh) {
    const m = muzzleFlashMesh.userData.mat;
    m.opacity = Math.max(0, m.opacity - dt * 16);
    muzzleLight.intensity = Math.max(0, muzzleLight.intensity - dt * 40);
  }
  $('crosshair')?.classList.toggle('fire', recoil > 0.35);
}

// ================= VEHICLES IN WORLD =================
function spawnVehicles() {
  vehicles = [];
  const mapId = worldConfig.map || 'tokyo_hill';
  const defs = mapId === 'tokyo_hill' ? [
    ['retro', '#f2f2f2', -4, 14, 0],
    ['supra', '#f4f4f4', 5, 14, 0],
    ['muscle', '#181a1d', -12, -25, Math.PI],
    ['retro', '#22252a', 12, -25, Math.PI],
    ['supra', '#d63b3b', -4, -65, 0]
  ] : mapId === 'tokyo_rail' ? [
    ['muscle', '#181a1d', -5, 4, 0],
    ['supra', '#f4f4f4', 5, 4, 0],
    ['retro', '#f2f2f2', -6, -38, 0],
    ['muscle', '#2a2d33', 6, -38, Math.PI]
  ] : [
    ['retro', '#f2f2f2', 14, 16, Math.PI],
    ['supra', '#f4f4f4', -15, 26, 0],
    ['muscle', '#181a1d', 26, -18, Math.PI / 2],
    ['retro', '#d63b3b', -26, -22, -Math.PI / 2]
  ];

  defs.forEach(([type, col, x, z, ry]) => {
    const v = createDetailedCarModel(type, col);
    v.group.position.set(x, 0, z);
    v.group.rotation.y = ry;
    scene.add(v.group);
    vehicles.push(v);
  });

  // Spawn mobil pilihan pemain di dekat spawn
  const spawnZ = mapId === 'tokyo_hill' ? 42 : 2;
  const myCar = createDetailedCarModel(selectedCarType, selectedCarColor);
  myCar.group.position.set(3.5, 0, spawnZ);
  myCar.group.rotation.y = Math.PI;
  scene.add(myCar.group);
  vehicles.unshift(myCar);
}

function findNearVehicle() {
  if (!localRig) return null;
  let closest = null, minDist = 4.5;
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
  const v = inVehicle; v.occupied = false; v.speed = 0;
  const exitPos = v.group.position.clone();
  const side = new THREE.Vector3(2.8, 0, 0).applyQuaternion(v.group.quaternion);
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
  v.group.position.x = clamp(v.group.position.x, -240, 240);
  v.group.position.z = clamp(v.group.position.z, -240, 120);

  v.wheels.forEach(w => {
    if (w.front) w.pivot.rotation.y = v.steer * 0.45;
    w.mesh.rotation.x += (v.speed * dt) / 0.37;
  });

  localRig.root.position.copy(v.group.position);
  localRig.root.rotation.y = v.group.rotation.y;

  const seatOffset = new THREE.Vector3(0.32, 1.28, -0.1).applyQuaternion(v.group.quaternion);
  camera.position.copy(v.group.position).add(seatOffset);
  camera.rotation.order = 'YXZ';
  camera.rotation.y = v.group.rotation.y + yaw;
  camera.rotation.x = pitch;

  const targetFov = 75 + Math.min(10, Math.abs(v.speed) * 0.35);
  camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 5);
  camera.updateProjectionMatrix();

  if (mode === 'online' && socket && socket.connected) {
    socket.emit('move', {
      x: v.group.position.x, y: v.group.position.y, z: v.group.position.z,
      yaw: v.group.rotation.y + yaw, inVehicle: true, carType: v.carType
    });
  }
}

// ================= NPC, POLICE, BARRELS, PICKUPS =================
function spawnNPCs() {
  npcs.forEach(n => scene.remove(n.rig.root)); npcs = [];
  if (!worldConfig.cops) return;
  const charIds = ['ghost', 'tank', 'runner', 'medic'];
  for (let i = 0; i < 12; i++) {
    const rig = createRig({ shirt: [0xcc5555, 0x5588cc, 0x55aa66][i % 3], pants: 0x232733 });
    const x = (Math.floor(rng() * 6) - 3) * 14;
    const z = 10 - rng() * 110;
    rig.root.position.set(x, 0, z);
    scene.add(rig.root);
    npcs.push({
      rig, hp: 60, alive: true, speed: 2.1 + rng() * 2, dir: rng() < 0.5 ? 1 : -1,
      moveAxis: 'z', home: rig.root.position.clone(), range: 24 + rng() * 20
    });
  }
}
function updateNPCs(dt) {
  for (const n of npcs) {
    if (!n.alive) continue;
    const pos = n.rig.root.position;
    pos.z += n.dir * n.speed * dt;
    if (Math.abs(pos.z - n.home.z) > n.range) n.dir *= -1;
    n.rig.root.rotation.y = n.dir > 0 ? 0 : Math.PI;
    animateRigWalk(n.rig, dt, n.speed, false);
  }
}

function spawnBarrelsAndProps() {
  barrels.forEach(b => scene.remove(b.group)); barrels = [];
  const barrelGeo = new THREE.CylinderGeometry(0.42, 0.42, 1.15, 12);
  const bandGeo = new THREE.CylinderGeometry(0.435, 0.435, 0.14, 12);
  [[-6, 24], [-5, 24.6], [6, -4], [-6, -45], [8, -64]].forEach(([x, z]) => {
    const g = new THREE.Group();
    const m = new THREE.Mesh(barrelGeo, shared.barrelRed); m.position.y = 0.58; m.castShadow = true; g.add(m);
    const b1 = new THREE.Mesh(bandGeo, shared.barrelBand); b1.position.y = 0.82; g.add(b1);
    const b2 = new THREE.Mesh(bandGeo, shared.barrelBand); b2.position.y = 0.32; g.add(b2);
    g.position.set(x, 0, z); scene.add(g);
    barrels.push({ group: g, hp: 45, exploding: false });
  });
}

function explodeBarrel(barrel) {
  if (barrel.exploding) return;
  barrel.exploding = true; playSynth('explosion');
  const pos = barrel.group.position.clone();
  scene.remove(barrel.group);
  const idx = barrels.indexOf(barrel); if (idx >= 0) barrels.splice(idx, 1);
  spawnExplosionFX(pos);
  const light = new THREE.PointLight(0xff8833, 8, 22, 2);
  light.position.copy(pos).add(new THREE.Vector3(0, 1.2, 0));
  scene.add(light); setTimeout(() => scene.remove(light), 180);

  npcs.forEach(n => {
    if (!n.alive) return;
    if (n.rig.root.position.distanceTo(pos) < 12) {
      n.hp -= 120; if (n.hp <= 0) killNPC(n, pos.clone().sub(n.rig.root.position).normalize(), 11);
    }
  });
  policeOfficers.forEach(o => {
    if (!o.alive) return;
    if (o.rig.root.position.distanceTo(pos) < 12) { o.hp -= 120; if (o.hp <= 0) killOfficer(o, 11); }
  });
  const pd = localRig.root.position.distanceTo(pos);
  if (pd < 9 && !dead) damageLocalPlayer((1 - pd / 9) * 55, pos.clone().sub(localRig.root.position).normalize());
  barrels.slice().forEach(b => {
    if (!b.exploding && b.group.position.distanceTo(pos) < 9) setTimeout(() => explodeBarrel(b), 120);
  });
  if (currentMission && currentMission.type === 'barrels') {
    currentMission.barrelCount = (currentMission.barrelCount || 0) + 1;
    if (currentMission.barrelCount >= currentMission.count) completeMission();
  }
}
function spawnExplosionFX(pos) {
  for (let i = 0; i < 22; i++) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 0.22),
      new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0xffaa33 : 0xff4422 }));
    mesh.position.copy(pos).add(new THREE.Vector3((Math.random() - 0.5) * 0.8, 0.6 + Math.random() * 0.8, (Math.random() - 0.5) * 0.8));
    scene.add(mesh);
    particles.push({ mesh, vel: new THREE.Vector3((Math.random() - 0.5) * 12, 4 + Math.random() * 10, (Math.random() - 0.5) * 12), life: 0.7 + Math.random() * 0.5, spin: 6 });
  }
}

function spawnPickups() {
  pickups.forEach(p => scene.remove(p.group)); pickups = [];
  [[-4, 26, 'health'], [4, 26, 'ammo'], [0, -22, 'health'], [-6, -60, 'ammo']].forEach(([x, z, kind]) => {
    const color = kind === 'health' ? 0x38d96c : 0x3fa9f5;
    const g = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.32, 0.7),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.4 }));
    base.position.y = 0.5; g.add(base);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.06, 8, 20),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7 }));
    ring.rotation.x = Math.PI / 2; ring.position.y = 0.2; g.add(ring);
    g.position.set(x, 0, z); scene.add(g);
    pickups.push({ group: g, kind, active: true, respawn: 0, x, z });
  });
}
function updatePickups(dt) {
  if (!localRig) return;
  const pPos = localRig.root.position;
  pickups.forEach(p => {
    if (!p.active) { p.respawn -= dt; if (p.respawn <= 0) { p.active = true; p.group.visible = true; } return; }
    p.group.rotation.y += dt * 1.5;
    p.group.position.y = Math.sin(performance.now() * 0.003 + p.x) * 0.08;
    if (!dead && !inVehicle && pPos.distanceTo(p.group.position) < 1.7) {
      const w = getCurrentWeapon();
      if (p.kind === 'health' && hp >= maxHp) return;
      if (p.kind === 'ammo' && w.reserve >= 300) return;
      if (p.kind === 'health') { hp = Math.min(maxHp, hp + 50); showToast('❤️ +50 HP'); }
      else { w.reserve = Math.min(300, w.reserve + 60); showToast('📦 +60 Ammo'); }
      p.active = false; p.group.visible = false; p.respawn = 18; updateHUD();
    }
  });
}

// ================= SHOOTING & ABILITIES =================
function startReload() {
  const w = getCurrentWeapon();
  if (reloading || w.ammo >= w.magSize || w.reserve <= 0 || dead || inVehicle) return;
  reloading = true; reloadTimer = 1.15; playSynth('reload'); updateHUD();
}
function showHitmarker() {
  const hm = $('hitmarker'); if (!hm) return;
  hm.style.opacity = '1'; hm.style.transform = 'translate(-50%, -50%) scale(1.35)';
  clearTimeout(hm._timer);
  hm._timer = setTimeout(() => { hm.style.opacity = '0'; hm.style.transform = 'translate(-50%, -50%) scale(1)'; }, 110);
}
function spawnHitFX(pos) {
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.045, 4, 4), new THREE.MeshBasicMaterial({ color: 0xffcc66 }));
    m.position.copy(pos); scene.add(m);
    particles.push({ mesh: m, vel: new THREE.Vector3((Math.random() - 0.5) * 4, Math.random() * 3, (Math.random() - 0.5) * 4), life: 0.25 + Math.random() * 0.2, spin: 2 });
  }
}

function activateAbility() {
  if (dead || abilityCooldown > 0 || inVehicle) return;
  const ch = CHARACTERS[selectedCharId];
  abilityCooldown = ch.ability.cd;
  abilityActiveTimer = 4.0;
  playSynth('ability');
  showToast(`✨ ${ch.ability.name}!`);
  if (selectedCharId === 'ghost') {
    silentTimer = 3.5;
    const fwd = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    localRig.root.position.addScaledVector(fwd, 7.5);
  } else if (selectedCharId === 'tank') {
    invulnTimer = 4.0; armor = Math.min(100, armor + 50);
  } else if (selectedCharId === 'runner') {
    localPlayer.velocity.y = 11.5; localPlayer.onGround = false;
  } else if (selectedCharId === 'medic') {
    hp = Math.min(maxHp, hp + 45);
  }
  updateHUD();
}

function shoot() {
  const w = getCurrentWeapon();
  if (dead || reloading || localPlayer.shootCooldown > 0 || inVehicle) return;
  if (!w.auto && mouseDown && performance.now() - lastShotTime < 120) return;
  if (w.ammo <= 0) { startReload(); return; }

  w.ammo--;
  lastShotTime = performance.now();
  localPlayer.shootCooldown = w.rof;
  recoil = Math.min(1.5, recoil + w.recoil);
  pitch = Math.min(1.5, pitch + 0.012 * w.recoil);
  playSynth(getCurrentWeaponKey() === 'shotgun' ? 'shotgun' : 'shot');

  if (muzzleFlashMesh) { muzzleFlashMesh.userData.mat.opacity = 1; muzzleFlashMesh.rotation.z = Math.random() * Math.PI; muzzleLight.intensity = 4.5; }

  const casing = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.045, 6),
    new THREE.MeshStandardMaterial({ color: 0xd9b038, metalness: 0.8, roughness: 0.3 }));
  casing.position.copy(camera.position).add(new THREE.Vector3(0.1, -0.08, -0.3));
  scene.add(casing);
  casings.push({ mesh: casing, vel: new THREE.Vector3((Math.random() - 0.5) * 2 + 1.5, 2 + Math.random() * 1.5, (Math.random() - 0.5) * 2), rot: new THREE.Vector3(Math.random() * 10, Math.random() * 10, Math.random() * 10), life: 2.0 });

  const forward = new THREE.Vector3(); camera.getWorldDirection(forward);
  const start = camera.position.clone();
  const spread = adsActive ? w.spread * 0.4 : w.spread;
  const charDmgMul = (CHARACTERS[selectedCharId]?.dmg || 1);
  const finalDmg = w.dmg * charDmgMul;

  for (let p = 0; p < w.pellets; p++) {
    const aimDir = forward.clone();
    aimDir.x += (Math.random() - 0.5) * spread * (p === 0 ? 1 : 2.2);
    aimDir.y += (Math.random() - 0.5) * spread * (p === 0 ? 1 : 2.2);
    aimDir.z += (Math.random() - 0.5) * spread * (p === 0 ? 1 : 2.2);
    aimDir.normalize();

    const tracer = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.8, 5),
      new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.85 }));
    tracer.position.copy(start).addScaledVector(aimDir, 1.0);
    tracer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), aimDir);
    scene.add(tracer);
    tracers.push({ mesh: tracer, life: 0.06 });

    let bestTarget = null, bestDist = 85, bestType = null;
    const check = (pos, headY, type, ref) => {
      const tp = pos.clone(); tp.y += headY;
      const to = tp.sub(start); const dist = to.length();
      if (dist > bestDist) return;
      const dot = to.normalize().dot(aimDir);
      if (dot > Math.max(0.90, 1 - 1.3 / Math.max(3, dist))) { bestDist = dist; bestTarget = ref; bestType = type; }
    };
    npcs.forEach(n => { if (n.alive) check(n.rig.root.position, 1.15, 'npc', n); });
    policeOfficers.forEach(o => { if (o.alive) check(o.rig.root.position, 1.15, 'officer', o); });
    barrels.forEach(b => check(b.group.position, 0.6, 'barrel', b));
    remotePlayers.forEach((rp, id) => check(rp.group.position, 1.1, 'remote', { id, rp }));

    const impact = bestTarget ? start.clone().addScaledVector(aimDir, bestDist) : start.clone().addScaledVector(aimDir, 65);
    if (bestType === 'npc') {
      const n = bestTarget; n.rig.flinch = 1; n.hp -= finalDmg; spawnHitFX(impact); showHitmarker(); playSynth('hit');
      if (n.hp <= 0) killNPC(n, aimDir, 8 + w.recoil * 3);
    } else if (bestType === 'officer') {
      const o = bestTarget; o.rig.flinch = 1; o.hp -= finalDmg; spawnHitFX(impact); showHitmarker(); playSynth('hit');
      if (o.hp <= 0) killOfficer(o, 8 + w.recoil * 3);
    } else if (bestType === 'barrel') {
      bestTarget.hp -= finalDmg; spawnHitFX(impact); showHitmarker();
      if (bestTarget.hp <= 0) explodeBarrel(bestTarget);
    } else if (bestType === 'remote') {
      spawnHitFX(impact); showHitmarker(); playSynth('hit');
      if (mode === 'online' && socket && socket.connected && worldConfig.pvp) socket.emit('hit', { targetId: bestTarget.id, damage: finalDmg });
    } else spawnHitFX(impact);
  }

  if (mode === 'online' && socket && socket.connected) {
    socket.emit('shoot', { x: start.x, y: start.y, z: start.z, dx: forward.x, dy: forward.y, dz: forward.z });
  }
  updateHUD();
}

function updateTracersAndParticles(dt) {
  for (let i = tracers.length - 1; i >= 0; i--) { tracers[i].life -= dt; if (tracers[i].life <= 0) { scene.remove(tracers[i].mesh); tracers.splice(i, 1); } }
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i]; p.life -= dt; p.vel.y -= 12 * dt;
    p.mesh.position.addScaledVector(p.vel, dt); p.mesh.rotation.x += p.spin * dt;
    if (p.life <= 0) { scene.remove(p.mesh); particles.splice(i, 1); }
  }
  for (let i = casings.length - 1; i >= 0; i--) {
    const c = casings[i]; c.life -= dt; c.vel.y -= 15 * dt;
    c.mesh.position.addScaledVector(c.vel, dt);
    c.mesh.rotation.x += c.rot.x * dt; c.mesh.rotation.y += c.rot.y * dt;
    if (c.mesh.position.y < 0.03) { c.mesh.position.y = 0.03; c.vel.set(0, 0, 0); }
    if (c.life <= 0) { scene.remove(c.mesh); casings.splice(i, 1); }
  }
  if (localPlayer && localPlayer.shootCooldown > 0) localPlayer.shootCooldown -= dt;
}

// ================= KILL / DEATH / WANTED =================
function killNPC(n, dir, power) {
  n.alive = false; ragdollifyRig(n.rig, dir, power);
  money += 60; kills++; level = 1 + Math.floor(kills / 5); hp = Math.min(maxHp, hp + 5);
  showToast('💀 NPC +$60'); addKillfeed('Anda ➤ NPC'); saveUserProgress(); checkKillMission(); updateHUD();
}
function killOfficer(o, power) {
  o.alive = false; ragdollifyRig(o.rig, new THREE.Vector3(0, 1, 0), power);
  money += 80; kills++;
  showToast('💀 Polisi +$80'); addKillfeed('Anda ➤ Polisi'); saveUserProgress(); checkKillMission(); updateHUD();
}
function damageLocalPlayer(dmg, dir) {
  if (dead || invulnTimer > 0) return;
  if (selectedCharId === 'tank' && invulnTimer > 0) dmg *= 0.3;
  if (armor > 0) { const abs = Math.min(armor, dmg * 0.6); armor -= abs; dmg -= abs; }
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
  cameraRoll = 1.25; camera.position.y = 0.45; playSynth('explosion'); addKillfeed('Anda tertembak');
}
function respawnLocal() {
  dead = false; hp = maxHp; armor = 0;
  money = worldConfig.mode === 'sandbox' ? money : Math.max(0, money - 100);
  wantedLevel = 0; wantedTimer = 0;
  policeUnits.forEach(p => scene.remove(p.group)); policeUnits = [];
  policeOfficers.forEach(o => { if (o.alive) ragdollifyRig(o.rig, new THREE.Vector3(0, 1, 0), 5); }); policeOfficers = [];
  const mapId = worldConfig.map || 'tokyo_hill';
  localRig.root.position.set(0, mapId === 'tokyo_hill' ? 3.2 : 0.2, mapId === 'tokyo_hill' ? 50 : 0);
  cameraRoll = 0; $('death-overlay')?.classList.add('hidden');
  if (viewRoot) viewRoot.visible = true;
  showToast('Respawn!'); updateHUD(); saveUserProgress();
}

function addWanted(stars) {
  if (!worldConfig.cops || worldConfig.mode === 'sandbox') return;
  wantedLevel = Math.min(5, wantedLevel + stars);
  wantedTimer = 28; updateHUD(); spawnPolice();
}
function spawnPolice() {
  policeUnits.forEach(p => scene.remove(p.group)); policeUnits = [];
  for (let i = 0; i < wantedLevel; i++) {
    const angle = (i / Math.max(1, wantedLevel)) * Math.PI * 2;
    const dist = 55;
    const basePos = inVehicle ? inVehicle.group.position : localRig.root.position;
    const px = clamp(basePos.x + Math.cos(angle) * dist, -90, 90);
    const pz = clamp(basePos.z + Math.sin(angle) * dist, -110, 60);
    const group = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.72, 4.3),
      new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.35, metalness: 0.55 }));
    body.position.y = 0.72; group.add(body);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.42, 2.0),
      new THREE.MeshStandardMaterial({ color: 0xf0f0f0, roughness: 0.5 }));
    stripe.position.y = 0.8; group.add(stripe);
    const sirenL = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.15, 0.3), new THREE.MeshBasicMaterial({ color: 0xff0000 }));
    sirenL.position.set(-0.38, 1.45, -0.1); group.add(sirenL);
    const sirenR = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.15, 0.3), new THREE.MeshBasicMaterial({ color: 0x0055ff }));
    sirenR.position.set(0.38, 1.45, -0.1); group.add(sirenR);
    group.position.set(px, 0, pz); scene.add(group);
    policeUnits.push({ group, speed: 19, sirenL, sirenR, flashTimer: Math.random() * 0.4 });

    const oRig = createRig({ shirt: 0x1f3a6e, pants: 0x111622, hair: 0x111111 });
    oRig.root.position.set(px + 2.1, 0, pz); scene.add(oRig.root);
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
      policeOfficers = []; showToast('✅ Wanted hilang'); updateHUD();
    } else { spawnPolice(); updateHUD(); }
  }
  const playerPos = inVehicle ? inVehicle.group.position : localRig.root.position;
  policeUnits.forEach(p => {
    p.flashTimer += dt;
    if (p.flashTimer > 0.25) { p.flashTimer = 0; const tmp = p.sirenL.material.color.getHex(); p.sirenL.material.color.setHex(p.sirenR.material.color.getHex()); p.sirenR.material.color.setHex(tmp); }
    const dir = new THREE.Vector3().subVectors(playerPos, p.group.position); dir.y = 0;
    const dist = dir.length();
    if (dist > 4) { dir.normalize(); p.group.position.addScaledVector(dir, p.speed * dt); p.group.rotation.y = Math.atan2(dir.x, dir.z); }
    if (dist < 4.2 && !dead) damageLocalPlayer(14 * dt, dir.clone().normalize());
  });
  policeOfficers.forEach(o => {
    if (!o.alive) return;
    const dir = new THREE.Vector3().subVectors(playerPos, o.rig.root.position); dir.y = 0;
    const dist = dir.length();
    if (dist > 15) { dir.normalize(); o.rig.root.position.addScaledVector(dir, 5.2 * dt); o.rig.root.rotation.y = Math.atan2(dir.x, dir.z); animateRigWalk(o.rig, dt, 5.2, false); }
    else {
      o.rig.root.rotation.y = Math.atan2(dir.x, dir.z); animateRigWalk(o.rig, dt, 0, true);
      o.shootTimer -= dt;
      if (o.shootTimer <= 0 && !dead) {
        o.shootTimer = 1.1 + Math.random() * 0.7;
        const start = o.rig.root.position.clone().add(new THREE.Vector3(0, 1.3, 0));
        const hit = playerPos.clone().add(new THREE.Vector3(0, 1.4, 0));
        const shotDir = hit.clone().sub(start).normalize();
        const tracer = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.9, 5),
          new THREE.MeshBasicMaterial({ color: 0xff5533, transparent: true, opacity: 0.8 }));
        tracer.position.copy(start).addScaledVector(shotDir, 0.5);
        tracer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), shotDir);
        scene.add(tracer); tracers.push({ mesh: tracer, life: 0.07 });
        damageLocalPlayer(8, shotDir.clone().negate());
      }
    }
  });
}

// ================= MISSIONS & MODES (FREE / STORYLINE / SANDBOX) =================
const MISSIONS_FREE = [
  { id: 'f1', name: 'Capai Titik Hijau', type: 'reach', target: new THREE.Vector3(0, 0, -20), reward: 500, radius: 6 },
  { id: 'f2', name: 'Buru 3 NPC', type: 'kill', count: 3, reward: 900 },
  { id: 'f3', name: 'Ledakkan 2 Barrel', type: 'barrels', count: 2, reward: 1200 }
];
const MISSIONS_STORY = [
  { id: 's1', chapter: 'Bab 1: Kedatangan di Tokyo', story: 'Gale tiba di lereng Tokyo. Sebuah paket rahasia menunggu di ujung jalan.', name: 'Turuni Tangga & Capai Marker', type: 'reach', target: new THREE.Vector3(0, 0, -8), reward: 500, radius: 6 },
  { id: 's2', chapter: 'Bab 2: Patroli Musuh', story: 'Sindikat bayangan menguasai blok kota. Amankan 3 target.', name: 'Hilangkan 3 NPC Musuh', type: 'kill', count: 3, reward: 1000 },
  { id: 's3', chapter: 'Bab 3: Ledakan Stok', story: 'Barrel bahan peledak harus dimusnahkan sebelum fajar.', name: 'Ledakkan 3 Barrel', type: 'barrels', count: 3, reward: 1500 },
  { id: 's4', chapter: 'Bab 4: Pelarian Akhir', story: 'Polisi mengepung! Lari ke titik evakuasi di ujung utara.', name: 'Ke Zona Evakuasi', type: 'reach', target: new THREE.Vector3(0, 0, -75), reward: 3000, radius: 8 }
];

function showStoryModal(chapter, text, onNext) {
  const ov = $('story-overlay'); if (!ov) { onNext(); return; }
  ov.innerHTML = `<div class="story-box">
    <h2>📖 ${chapter}</h2>
    <p>${text}</p>
    <button class="btn-main" id="story-next-btn">Lanjutkan Misi ▶</button>
  </div>`;
  ov.classList.remove('hidden');
  $('story-next-btn').onclick = () => { ov.classList.add('hidden'); onNext(); };
}

function startMission(index = 0) {
  clearMissionMarkers();
  if (gameMode === 'sandbox') {
    currentMission = null; updateHUD(); return;
  }
  const list = gameMode === 'storyline' ? MISSIONS_STORY : MISSIONS_FREE;
  if (index >= list.length) {
    currentMission = null;
    showToast(gameMode === 'storyline' ? '🏆 Tamat! Semua bab selesai!' : '👑 Semua misi selesai!');
    updateHUD(); return;
  }
  currentMission = { ...list[index], index };
  if (currentMission.type === 'kill') currentMission.kills = 0;
  if (currentMission.type === 'barrels') currentMission.barrelCount = 0;

  const activate = () => {
    if (currentMission?.target) {
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(currentMission.radius, currentMission.radius, 0.35, 32),
        new THREE.MeshBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.55 }));
      ring.position.copy(currentMission.target); ring.position.y = 0.25; scene.add(ring);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 42, 16, 1, true),
        new THREE.MeshBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.28, side: THREE.DoubleSide }));
      beam.position.copy(currentMission.target); beam.position.y = 21; scene.add(beam);
      missionMarkers.push(ring, beam);
    }
    updateHUD();
  };
  if (gameMode === 'storyline' && currentMission.chapter) {
    showStoryModal(currentMission.chapter, currentMission.story, activate);
  } else activate();
}
function clearMissionMarkers() { missionMarkers.forEach(m => scene.remove(m)); missionMarkers = []; }
function completeMission() {
  if (!currentMission) return;
  money += currentMission.reward;
  showToast(`✅ Misi selesai! +$${currentMission.reward}`);
  if (mode === 'online' && socket && socket.connected) socket.emit('missionComplete', currentMission.id);
  saveUserProgress();
  const nextIndex = currentMission.index + 1;
  clearMissionMarkers(); currentMission = null;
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
  const ch = CHARACTERS[selectedCharId];
  const mEl = $('money'); if (mEl) mEl.textContent = '$' + money;
  const hpText = $('hp-text'), hpFill = $('hp-fill');
  if (hpText) hpText.textContent = `HP ${Math.max(0, Math.round(hp))}/${maxHp}`;
  if (hpFill) hpFill.style.width = `${Math.max(0, (hp / maxHp) * 100)}%`;
  const ammoEl = $('ammo');
  if (ammoEl) ammoEl.textContent = reloading ? '↻ Reload...' : `🔫 ${w.ammo} / ${w.reserve}`;
  const wEl = $('wanted'); if (wEl) wEl.textContent = '⭐ ' + wantedLevel;
  const wName = $('weapon-name'); if (wName) wName.textContent = w.name + (adsActive ? ' [ADS]' : '');
  const cBadge = $('character-badge'); if (cBadge) cBadge.textContent = `${ch.icon} ${ch.name}`;
  const aBadge = $('ability-badge');
  if (aBadge) {
    if (abilityCooldown > 0) { aBadge.textContent = `✨ ${ch.ability.name} (${Math.ceil(abilityCooldown)}s)`; aBadge.className = 'cooldown'; }
    else { aBadge.textContent = `✨ [Q] ${ch.ability.name}`; aBadge.className = ''; }
  }
  const playersEl = $('players'); if (playersEl) playersEl.textContent = 'Pemain: ' + (1 + remotePlayers.size);
  const roomEl = $('hud-room-info');
  if (roomEl) {
    if (currentRoomInfo) roomEl.textContent = `🏠 ${currentRoomInfo.name} [${currentRoomInfo.code}] • ${(worldConfig.mode || 'free').toUpperCase()} • ${(worldConfig.map || '').toUpperCase()}`;
    else roomEl.textContent = `${mode === 'online' ? '🌐 Online' : '🎮 Offline'} • ${gameMode.toUpperCase()}`;
  }
  const missionBar = $('mission-bar');
  if (missionBar) {
    if (gameMode === 'sandbox') missionBar.textContent = '🧪 SANDBOX — Semua Terbuka, Bebas Main';
    else if (currentMission) {
      let extra = '';
      if (currentMission.type === 'kill') extra = ` (${currentMission.kills || 0}/${currentMission.count})`;
      if (currentMission.type === 'barrels') extra = ` (${currentMission.barrelCount || 0}/${currentMission.count})`;
      missionBar.textContent = `🎯 ${currentMission.name}${extra} (+$${currentMission.reward})`;
    } else missionBar.textContent = '✅ Semua misi selesai!';
  }
  const hint = $('hint');
  if (hint) {
    if (isTouchDevice) hint.textContent = inVehicle ? 'Joystick gas/setir | 🚗 keluar' : nearVehicle ? '🚗 naik mobil | 🔫 tembak | ✨ ability' : 'Geser layar lihat | 🔫 tembak | ✨ ability';
    else hint.textContent = inVehicle ? 'W/S gas/rem | A/D setir | F keluar | H klakson' : nearVehicle ? 'F masuk mobil | Klik tembak | RMB ADS | Q ability | R reload' : 'WASD gerak | Shift lari | Klik tembak | Q ability | F mobil | B toko';
  }
}

function drawMinimap() {
  if (!minimapCtx || !localRig) return;
  const ctx = minimapCtx, w = 150, h = 150;
  ctx.clearRect(0, 0, w, h);
  const center = inVehicle ? inVehicle.group.position : localRig.root.position;
  const range = 120, scale = w / (range * 2);

  ctx.fillStyle = worldConfig.map === 'tokyo_hill' ? 'rgba(34, 86, 48, 0.88)' : 'rgba(45, 62, 80, 0.88)';
  ctx.fillRect(0, 0, w, h);

  // Jalan
  ctx.strokeStyle = 'rgba(160, 170, 185, 0.45)'; ctx.lineWidth = 4;
  const rx = w / 2 + (0 - center.x) * scale;
  ctx.beginPath(); ctx.moveTo(rx, 0); ctx.lineTo(rx, h); ctx.stroke();

  ctx.fillStyle = '#ff5544';
  barrels.forEach(b => {
    const x = w / 2 + (b.group.position.x - center.x) * scale, y = h / 2 + (b.group.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) ctx.fillRect(x - 2, y - 2, 4, 4);
  });
  ctx.fillStyle = '#ff9933';
  npcs.forEach(n => {
    if (!n.alive) return;
    const x = w / 2 + (n.rig.root.position.x - center.x) * scale, y = h / 2 + (n.rig.root.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) { ctx.beginPath(); ctx.arc(x, y, 2.4, 0, Math.PI * 2); ctx.fill(); }
  });
  ctx.fillStyle = '#ff2222';
  policeUnits.forEach(p => {
    const x = w / 2 + (p.group.position.x - center.x) * scale, y = h / 2 + (p.group.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) { ctx.beginPath(); ctx.arc(x, y, 3.4, 0, Math.PI * 2); ctx.fill(); }
  });
  ctx.fillStyle = '#ffd166';
  vehicles.forEach(v => {
    const x = w / 2 + (v.group.position.x - center.x) * scale, y = h / 2 + (v.group.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
  });
  ctx.fillStyle = '#00ccff';
  remotePlayers.forEach(rp => {
    const x = w / 2 + (rp.group.position.x - center.x) * scale, y = h / 2 + (rp.group.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) { ctx.beginPath(); ctx.arc(x, y, 3.2, 0, Math.PI * 2); ctx.fill(); }
  });
  if (currentMission && currentMission.target) {
    ctx.fillStyle = '#00ff88';
    const x = w / 2 + (currentMission.target.x - center.x) * scale, y = h / 2 + (currentMission.target.z - center.z) * scale;
    if (x >= 7 && x <= w - 7 && y >= 7 && y <= h - 7) { ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill(); }
  }
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(w / 2, h / 2);
  ctx.lineTo(w / 2 - Math.sin(yaw) * 13, h / 2 - Math.cos(yaw) * 13); ctx.stroke();
  ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(w / 2, h / 2, 3.8, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#000'; ctx.lineWidth = 1.4; ctx.stroke();
}

// ================= MULTIPLAYER (6-CHAR SERVER CODE + WORLD PERSISTENCE) =================
function renderServerList(list) {
  const el = $('servers-list'); if (!el) return;
  if (!list || !list.length) { el.innerHTML = '<div style="opacity:.7">Belum ada server aktif. Buat di tab Dunia!</div>'; return; }
  el.innerHTML = list.map(r => `
    <div class="list-row">
      <div><b>${r.name}</b> <small style="opacity:.75">[${r.code}] • ${r.players}/${r.maxPlayers} • ${(r.mode || 'free').toUpperCase()} • ${r.theme}</small></div>
      <button class="btn-sm" data-srv="${r.code}" data-srvname="${r.name}">Join</button>
    </div>
  `).join('');
  el.querySelectorAll('[data-srv]').forEach(btn => {
    btn.addEventListener('click', () => {
      // Sesuai permintaan: saat klik server, pemain diminta memasukkan kode server 6 kata/karakter
      openServerCodeModal(btn.dataset.srv, btn.dataset.srvname);
    });
  });
}

function renderWorldsList(list) {
  const el = $('worlds-list'); if (!el) return;
  const merged = [...list];
  localWorlds.forEach(lw => { if (!merged.some(m => m.code === lw.code)) merged.push(lw); });
  if (!merged.length) { el.innerHTML = '<div style="opacity:.7">Belum ada dunia tersimpan.</div>'; return; }
  el.innerHTML = merged.map(w => `
    <div class="list-row">
      <div><b>${w.name}</b> <small style="opacity:.75">[${w.code}] • ${(w.mode || 'free').toUpperCase()} • ${(w.map || 'tokyo_hill').toUpperCase()}</small></div>
      <div style="display:flex;gap:4px">
        <button class="btn-sm alt" data-loadw="${w.code}">Muat</button>
        <button class="btn-sm" data-playw="${w.code}">Main</button>
      </div>
    </div>
  `).join('');
  el.querySelectorAll('[data-loadw]').forEach(b => b.addEventListener('click', () => loadWorldToForm(b.dataset.loadw, merged)));
  el.querySelectorAll('[data-playw]').forEach(b => b.addEventListener('click', async () => {
    const w = merged.find(x => x.code === b.dataset.playw);
    if (!w) return;
    Object.assign(worldConfig, w);
    gameMode = w.mode || 'free';
    const s = await connectSocket();
    if (s && s.connected) { s.emit('joinWorld', { code: w.code }); startGame('online'); }
    else { syncWorldAndRestart(); }
  }));
}

function loadWorldToForm(code, list) {
  const w = list.find(x => x.code === code); if (!w) return;
  if ($('w-name')) $('w-name').value = w.name || 'Ambox World';
  if ($('w-code')) $('w-code').value = w.code || '';
  if ($('w-seed')) $('w-seed').value = w.seed || 1337;
  if ($('w-theme')) $('w-theme').value = w.theme || 'day';
  if ($('w-mode')) $('w-mode').value = w.mode || 'free';
  if ($('w-density')) $('w-density').value = w.density || 1;
  if ($('w-grav')) $('w-grav').value = w.grav || 22;
  showToast('Dunia dimuat ke form');
}

function openServerCodeModal(suggestedCode, serverName) {
  const modal = $('server-code-modal'); if (!modal) return;
  modal.innerHTML = `<div class="modal-box">
    <h3>🔑 Masukkan Kode Server (6 Karakter)</h3>
    <p>Server: <b>${serverName || suggestedCode}</b></p>
    <input id="modal-srv-code" class="code-input-big" maxlength="6" placeholder="XXXXXX" value="">
    <div class="row" style="margin-top:8px">
      <button class="btn-main" id="modal-srv-ok">Gabung Server</button>
      <button class="btn-sm alt" id="modal-srv-cancel">Batal</button>
    </div>
  </div>`;
  modal.classList.remove('hidden');
  const inp = $('modal-srv-code'); inp.focus();
  $('modal-srv-cancel').onclick = () => modal.classList.add('hidden');
  $('modal-srv-ok').onclick = async () => {
    const code = (inp.value || '').trim().toUpperCase();
    if (code.length !== 6) { showToast('Kode server harus 6 karakter!'); return; }
    modal.classList.add('hidden');
    const s = await connectSocket();
    if (!s || !s.connected) { showToast('Backend offline — main lokal'); startGame('local'); return; }
    s.emit('joinWorld', { code });
    startGame('online');
  };
}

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
    const guestName = localStorage.getItem('ambox_guest_name') || ('Guest' + Math.floor(Math.random() * 900 + 100));
    localStorage.setItem('ambox_guest_name', guestName);
    socket = io(BACKEND_URL, {
      transports: ['websocket', 'polling'],
      query: { name: currentUser ? currentUser.username : guestName, code: currentUser ? currentUser.code : '' }
    });

    socket.on('connect', () => {
      socketConnecting = false;
      if (statusEl) { statusEl.textContent = '✅ Terhubung ke server online'; setTimeout(() => statusEl.textContent = '', 1600); }
      if (currentUser) socket.emit('registerProfile', { username: currentUser.username, code: currentUser.code });
      friendsList.forEach(f => socket.emit('lookupFriend', { code: f.code }));
    });
    socket.on('connect_error', err => {
      socketConnecting = false;
      if (statusEl) statusEl.textContent = '⚠ Backend belum tersambung (' + err.message + ') — Mode Lokal aktif';
      showToast('Backend offline, pakai Mode Lokal');
    });

    socket.on('roomsList', list => renderServerList(list));
    socket.on('worldsList', list => renderWorldsList(list));

    socket.on('worldCreated', w => {
      if (!localWorlds.some(x => x.code === w.code)) { localWorlds.push(w); saveLocalWorlds(); }
      const modal = $('server-code-modal');
      if (modal) {
        modal.innerHTML = `<div class="modal-box"><h2>🚀 Server Dunia Dibuat!</h2>
          <p>Bagikan kode 6 karakter ini ke temanmu:</p>
          <div style="text-align:center;font:900 28px monospace;letter-spacing:6px;color:#ffd166;padding:10px;background:rgba(0,0,0,.4);border-radius:10px">${w.code}</div>
          <button class="btn-main" onclick="document.getElementById('server-code-modal').classList.add('hidden')">Mengerti</button></div>`;
        modal.classList.remove('hidden');
      }
    });

    socket.on('joinError', msg => showToast('❌ ' + msg));

    socket.on('roomJoined', room => {
      currentRoomInfo = room;
      inRoomCode = room.code;
      worldConfig = {
        seed: room.seed ?? 1337,
        map: room.map || 'tokyo_hill',
        theme: room.theme || 'day',
        density: room.density ?? 1,
        gravity: room.grav ?? 22,
        pvp: room.pvp !== false,
        cops: room.cops !== false,
        ragdoll: room.ragdoll !== false,
        mode: room.mode || 'free',
        name: room.name || 'Ambox Room'
      };
      gameMode = worldConfig.mode;
      showToast(`🏠 Masuk server ${room.name} [${room.code}]`);
      if (gameStarted) syncWorldAndRestart(); else updateHUD();
    });

    socket.on('init', ({ players }) => {
      remotePlayers.forEach(rp => scene.remove(rp.rig.root));
      remotePlayers.clear();
      players.forEach(([pid, data]) => { if (pid !== socket.id) createRemotePlayer(pid, data); });
      updateHUD();
    });
    socket.on('playerJoin', ([id, data]) => { if (id !== socket.id) createRemotePlayer(id, data); updateHUD(); });
    socket.on('playerMove', ([id, data]) => {
      const rp = remotePlayers.get(id); if (!rp) return;
      rp.target.set(data.x, data.y, data.z); rp.targetYaw = data.yaw || 0;
    });
    socket.on('playerLeave', id => {
      const rp = remotePlayers.get(id); if (rp) { scene.remove(rp.rig.root); remotePlayers.delete(id); }
      updateHUD();
    });
    socket.on('playerShoot', ([id, data]) => {
      const tracer = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.8, 5),
        new THREE.MeshBasicMaterial({ color: 0xff8844, transparent: true, opacity: 0.85 }));
      const dir = new THREE.Vector3(data.dx, data.dy, data.dz).normalize();
      tracer.position.set(data.x, data.y, data.z).addScaledVector(dir, 0.8);
      tracer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      scene.add(tracer); tracers.push({ mesh: tracer, life: 0.07 });
    });
    socket.on('takeDamage', ({ hp: newHp }) => {
      hp = newHp; const vig = $('damage-vignette');
      if (vig) { vig.classList.add('hit'); setTimeout(() => vig.classList.remove('hit'), 180); }
      if (hp <= 0) { hp = maxHp; localRig.root.position.set(0, 0, 0); }
      updateHUD();
    });
    socket.on('playerDied', ({ id, killerName, dir }) => {
      if (id === socket.id) localDeath(new THREE.Vector3(dir?.x || 0, 1, dir?.z || 0));
      else {
        const rp = remotePlayers.get(id);
        if (rp) { ragdollifyRig(rp.rig, new THREE.Vector3(dir?.x || 0, 1, dir?.z || 0), 8); remotePlayers.delete(id); addKillfeed(`${killerName || 'Player'} ➤ Player`); updateHUD(); }
      }
    });
    socket.on('playerRespawn', ([id, data]) => { if (id !== socket.id) createRemotePlayer(id, data); });

    socket.on('friendLookupResult', ({ code, username, online, roomCode }) => {
      const f = friendsList.find(x => x.code === code);
      if (f) { f.username = username || f.username; f.online = !!online; f.roomCode = roomCode || null; saveFriendsStorage(); renderFriendsUI(); }
    });
    socket.on('presence', list => {
      friendsList.forEach(f => {
        const hit = list.find(o => o.code === f.code);
        f.online = !!hit;
        if (hit) { f.username = hit.name; f.roomCode = hit.roomCode; }
        saveFriendsStorage();
      });
      renderFriendsUI();
    });
    socket.on('friendInvite', ({ fromName, fromCode, roomCode }) => {
      showToast(`📨 ${fromName} (${fromCode}) mengundang ke Room [${roomCode}]`, 4500);
      const modal = $('invite-modal');
      if (modal) {
        modal.innerHTML = `<div class="modal-box"><h3>📨 Undangan Server</h3>
          <p><b>${fromName}</b> (${fromCode}) mengajak masuk server <b>${roomCode}</b></p>
          <div class="row" style="margin-top:10px">
            <button class="btn-main" id="inv-accept">Gabung</button>
            <button class="btn-sm alt" id="inv-decline">Tolak</button>
          </div></div>`;
        modal.classList.remove('hidden');
        $('inv-accept').onclick = () => { modal.classList.add('hidden'); window.__joinFriendRoom(roomCode); };
        $('inv-decline').onclick = () => modal.classList.add('hidden');
      }
    });
    return socket;
  } catch (err) {
    socketConnecting = false;
    if (statusEl) statusEl.textContent = '⚠ ' + err.message + ' — Mode Lokal aktif';
    return null;
  }
}

function createRemotePlayer(id, data) {
  const existing = remotePlayers.get(id);
  if (existing) scene.remove(existing.rig.root);
  const rig = createDetailedCharacterRig(data.character || 'ghost');
  rig.root.position.set(data.x || 0, data.y || 0, data.z || 0);
  rig.root.rotation.y = data.yaw || 0;
  scene.add(rig.root);
  const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 28px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(data.name || id.slice(0, 6), 128, 42);
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), depthTest: false }));
  label.position.y = 2.3; label.scale.set(3.4, 0.85, 1); rig.root.add(label);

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

// ================= 360° PREVIEW ENGINE (KARAKTER, MOBIL, MAP) =================
let pvRenderer, pvScene, pvCamera, pvModelRoot, pvAnimId = null, pvMode = 'character';
let pvAutoRotate = true, pvYaw = 0.6, pvDragging = false, pvLastX = 0;

function ensurePreviewCanvas() {
  let wrap = $('preview360-wrap');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'preview360-wrap';
    wrap.style.cssText = 'position:relative;width:min(340px,90vw);height:220px;margin:6px auto;border-radius:14px;overflow:hidden;border:1px solid rgba(255,255,255,.22);background:radial-gradient(circle,#2b1c44,#0e0818);touch-action:none;';
    wrap.innerHTML = `<canvas id="preview360-canvas" width="340" height="220" style="width:100%;height:100%;display:block"></canvas>
      <div style="position:absolute;bottom:6px;left:50%;transform:translateX(-50%);font-size:10px;background:rgba(0,0,0,.6);padding:2px 10px;border-radius:10px;pointer-events:none">🔄 Geser / putar 360°</div>`;
    const targetTab = $('tab-character');
    if (targetTab) targetTab.insertBefore(wrap, targetTab.firstChild);
  }
  const canvas = $('preview360-canvas');
  if (!pvRenderer) {
    pvRenderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    pvRenderer.setSize(340, 220, false);
    pvRenderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    pvScene = new THREE.Scene();
    pvCamera = new THREE.PerspectiveCamera(42, 340 / 220, 0.1, 100);
    pvCamera.position.set(0, 1.3, 3.6);
    pvCamera.lookAt(0, 0.95, 0);
    pvScene.add(new THREE.HemisphereLight(0xddeeff, 0x332244, 1.4));
    const dl = new THREE.DirectionalLight(0xffffff, 2.2); dl.position.set(3, 5, 4); pvScene.add(dl);
    const dl2 = new THREE.DirectionalLight(0x88ccff, 1.2); dl2.position.set(-3, 2, -3); pvScene.add(dl2);
    pvModelRoot = new THREE.Group(); pvScene.add(pvModelRoot);

    canvas.addEventListener('pointerdown', e => { pvDragging = true; pvLastX = e.clientX; pvAutoRotate = false; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', e => { if (!pvDragging) return; pvYaw += (e.clientX - pvLastX) * 0.012; pvLastX = e.clientX; });
    canvas.addEventListener('pointerup', () => { pvDragging = false; setTimeout(() => pvAutoRotate = true, 1800); });
  }
  return wrap;
}

function updatePreview360Model(kind, id, carColor) {
  if (!pvRenderer) return;
  while (pvModelRoot.children.length) pvModelRoot.remove(pvModelRoot.children[0]);
  pvMode = kind;

  if (kind === 'character') {
    const rig = createDetailedCharacterRig(id);
    rig.root.position.y = -0.9;
    pvModelRoot.add(rig.root);
    pvCamera.position.set(0, 0.35, 3.2);
    pvCamera.lookAt(0, 0.1, 0);
  } else if (kind === 'car') {
    const car = createDetailedCarModel(id, carColor || selectedCarColor);
    car.group.position.y = -0.45;
    pvModelRoot.add(car.group);
    pvCamera.position.set(2.8, 1.5, 3.4);
    pvCamera.lookAt(0, 0.35, 0);
  } else if (kind === 'map') {
    const g = new THREE.Group();
    if (id === 'tokyo_hill') {
      const bg = new THREE.Mesh(new THREE.SphereGeometry(12, 16, 12), new THREE.MeshBasicMaterial({ color: 0x2478d4, side: THREE.BackSide }));
      pvModelRoot.add(bg);
      const hill = new THREE.Mesh(new THREE.BoxGeometry(8, 0.5, 8), new THREE.MeshStandardMaterial({ color: 0x5d8a55 }));
      hill.position.y = -1.4; g.add(hill);
      for (let i = 0; i < 5; i++) {
        const step = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.25, 0.8), new THREE.MeshStandardMaterial({ color: 0x9aa0a8 }));
        step.position.set(0, -1.2 + i * 0.22, 2.2 - i * 0.65); g.add(step);
      }
      [-1.3, 1.3].forEach(rx => {
        const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 4.2, 6), new THREE.MeshStandardMaterial({ color: 0xc63b3b }));
        rail.rotation.x = Math.PI / 2 - 0.28; rail.position.set(rx, 0.15, 0.5); g.add(rail);
      });
      // Bangunan & pohon mini
      [[-2.4, -0.3, 0, 0xe9eef5], [2.3, 0.1, -0.8, 0xd8dfe8], [-1.8, -0.8, -2, 0xcfd8e3]].forEach(([x, y, z, c]) => {
        const b = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.2, 1.1), new THREE.MeshStandardMaterial({ color: c }));
        b.position.set(x, y - 0.2, z); g.add(b);
      });
      const tr = new THREE.Mesh(new THREE.SphereGeometry(0.7, 8, 8), new THREE.MeshStandardMaterial({ color: 0x3f8f3b }));
      tr.position.set(2.2, 0.8, 1.4); g.add(tr);
      // Awan cumulus
      const cl = new THREE.Mesh(new THREE.SphereGeometry(1.3, 8, 7), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      cl.position.set(2.5, 3.1, -2.5); cl.scale.set(1.4, 0.8, 1); g.add(cl);
    } else if (id === 'tokyo_rail') {
      const bg = new THREE.Mesh(new THREE.SphereGeometry(12, 16, 12), new THREE.MeshBasicMaterial({ color: 0x1e82e0, side: THREE.BackSide }));
      pvModelRoot.add(bg);
      const road = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.15, 10), new THREE.MeshStandardMaterial({ color: 0x4a5568 }));
      road.position.y = -1.5; g.add(road);
      // Rel & palang
      const rail = new THREE.Mesh(new THREE.BoxGeometry(8, 0.12, 0.25), new THREE.MeshStandardMaterial({ color: 0x30343a, metalness: 0.7 }));
      rail.position.set(0, -1.35, 0); g.add(rail);
      [-1.6, 1.6].forEach(px => {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 2.4, 6), new THREE.MeshStandardMaterial({ color: 0xcccccc }));
        post.position.set(px, -0.3, 0.2); g.add(post);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.14, 0.1), new THREE.MeshStandardMaterial({ color: 0xf1c40f }));
        arm.position.set(px > 0 ? px - 1.1 : px + 1.1, 0.55, 0.2); g.add(arm);
      });
      // Apartemen pink & gedung kuning
      const pink = new THREE.Mesh(new THREE.BoxGeometry(1.8, 4.2, 3.2), new THREE.MeshStandardMaterial({ color: 0xd87a7a }));
      pink.position.set(-2.5, 0.6, -1.5); g.add(pink);
      const yellow = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.8, 1.6), new THREE.MeshStandardMaterial({ color: 0xebd88b }));
      yellow.position.set(2.3, 0.1, -2.6); g.add(yellow);
    } else {
      const bg = new THREE.Mesh(new THREE.SphereGeometry(12, 16, 12), new THREE.MeshBasicMaterial({ color: 0x9b4d78, side: THREE.BackSide }));
      pvModelRoot.add(bg);
      const gnd = new THREE.Mesh(new THREE.BoxGeometry(9, 0.2, 9), new THREE.MeshStandardMaterial({ color: 0x4b8b43 }));
      gnd.position.y = -1.5; g.add(gnd);
      const sunBall = new THREE.Mesh(new THREE.SphereGeometry(1.2, 12, 10), new THREE.MeshBasicMaterial({ color: 0xffd166 }));
      sunBall.position.set(0, 1.2, -4); g.add(sunBall);
      [[-2, 0, 0, 0x6b6b6b], [2, -0.5, -1.5, 0x8b4513], [0, -0.2, 1.8, 0x7a8a99]].forEach(([x, y, z, c]) => {
        const b = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.6, 1.2), new THREE.MeshStandardMaterial({ color: c }));
        b.position.set(x, y + 0.1, z); g.add(b);
      });
    }
    pvModelRoot.add(g);
    pvCamera.position.set(4.2, 2.2, 5.0);
    pvCamera.lookAt(0, -0.2, 0);
  }

  if (!pvAnimId) {
    const loop = () => {
      pvAnimId = requestAnimationFrame(loop);
      if (!$('menu')?.classList.contains('hidden')) {
        if (pvAutoRotate) pvYaw += 0.012;
        pvModelRoot.rotation.y = pvYaw;
        pvRenderer.render(pvScene, pvCamera);
      }
    };
    loop();
  }
}

// ================= 3D WORLD REBUILD / SYNC =================
function syncWorldAndRestart() {
  buildWorld();
  vehicles.forEach(v => scene.remove(v.group)); vehicles = [];
  spawnVehicles();
  spawnNPCs();
  spawnBarrelsAndProps();
  spawnPickups();
  const mapId = worldConfig.map || 'tokyo_hill';
  localRig.root.position.set(0, mapId === 'tokyo_hill' ? 3.2 : 0.2, mapId === 'tokyo_hill' ? 50 : 0);
  localPlayer.velocity.set(0, 0, 0);
  startMission(0);
  updateHUD();
}

// ================= UI ENHANCEMENT (INJEKSI SELEKTOR MOBIL & MAP) =================
function injectExtraSelectors() {
  // Tambah pilihan Mobil di tab Play
  const playTab = $('tab-play');
  if (playTab && !$('car-selector-card')) {
    const card = document.createElement('div');
    card.className = 'card'; card.id = 'car-selector-card';
    card.innerHTML = `<h3>🚗 Pilih Mobil 3D (Referensi Foto 1–3)</h3>
      <div class="mode-grid" id="car-cards">
        <button class="mode-card active" data-car="retro"><div class="mode-icon">🏁</div><h4>Retro 88 (E30)</h4><p>Putih kotak, 4 lampu bulat</p></button>
        <button class="mode-card" data-car="supra"><div class="mode-icon">💨</div><h4>Apex 94 (Supra)</h4><p>Putih ramping, wing tinggi</p></button>
        <button class="mode-card" data-car="muscle"><div class="mode-icon">🔥</div><h4>Dread SRT (Hellcat)</h4><p>Hitam doff, scoop kap, rem merah</p></button>
      </div>
      <div class="row" style="margin-top:6px">
        <label style="flex:1">Warna Cat Mobil <input type="color" id="car-color-picker" value="#f2f2f2" style="height:32px;padding:2px"></label>
        <button class="btn-sm" id="btn-car-white">⚪ Putih</button>
        <button class="btn-sm alt" id="btn-car-black">⚫ Hitam</button>
      </div>`;
    playTab.appendChild(card);
  }

  // Tambah pilihan Map di tab Dunia
  const worldsTab = $('tab-worlds');
  if (worldsTab && !$('map-selector-card')) {
    const card = document.createElement('div');
    card.className = 'card'; card.id = 'map-selector-card';
    card.innerHTML = `<h3>🏙️ Pilih Map Kota 3D (Referensi Foto 4–5)</h3>
      <div class="mode-grid" id="map-cards">
        <button class="mode-card active" data-map="tokyo_hill"><div class="mode-icon">⛩️</div><h4>Tokyo Hillside</h4><p>Foto 4: Tangga merah, awan anime</p></button>
        <button class="mode-card" data-map="tokyo_rail"><div class="mode-icon">🚂</div><h4>Railway Crossing</h4><p>Foto 5: Palang kereta, apartemen pink</p></button>
        <button class="mode-card" data-map="sunset_city"><div class="mode-icon">🌅</div><h4>Sunset City</h4><p>Logo: Kota senja oranye-ungu</p></button>
      </div>`;
    const firstCard = worldsTab.querySelector('.card');
    if (firstCard) worldsTab.insertBefore(card, firstCard); else worldsTab.appendChild(card);
  }

  // Hubungkan event mobil
  document.querySelectorAll('#car-cards .mode-card').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#car-cards .mode-card').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      selectedCarType = btn.dataset.car;
      if (selectedCarType === 'muscle') {
        selectedCarColor = '#181a1d';
        if ($('car-color-picker')) $('car-color-picker').value = '#181a1d';
      } else {
        selectedCarColor = '#f2f2f2';
        if ($('car-color-picker')) $('car-color-picker').value = '#f2f2f2';
      }
      ensurePreviewCanvas();
      updatePreview360Model('car', selectedCarType, selectedCarColor);
      showToast('Mobil dipilih: ' + CAR_MODELS[selectedCarType].name);
    });
  });
  $('car-color-picker')?.addEventListener('input', e => {
    selectedCarColor = e.target.value;
    ensurePreviewCanvas();
    updatePreview360Model('car', selectedCarType, selectedCarColor);
  });
  $('btn-car-white')?.addEventListener('click', () => {
    selectedCarColor = '#f2f2f2';
    if ($('car-color-picker')) $('car-color-picker').value = '#f2f2f2';
    ensurePreviewCanvas(); updatePreview360Model('car', selectedCarType, selectedCarColor);
  });
  $('btn-car-black')?.addEventListener('click', () => {
    selectedCarColor = '#181a1d';
    if ($('car-color-picker')) $('car-color-picker').value = '#181a1d';
    ensurePreviewCanvas(); updatePreview360Model('car', selectedCarType, selectedCarColor);
  });

  // Hubungkan event map
  document.querySelectorAll('#map-cards .mode-card').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#map-cards .mode-card').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      worldConfig.map = btn.dataset.map;
      if ($('w-theme')) $('w-theme').value = worldConfig.map === 'sunset_city' ? 'sunset' : (worldConfig.map === 'tokyo_hill' ? 'day' : 'day');
      ensurePreviewCanvas();
      updatePreview360Model('map', worldConfig.map);
      showToast('Map dipilih: ' + MAP_MODELS[worldConfig.map].name);
    });
  });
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
  renderer.toneMappingExposure = 1.06;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  document.body.appendChild(renderer.domElement);

  clock = new THREE.Clock();
  minimapCtx = $('minimap')?.getContext('2d');

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(20, 16, 12), new THREE.MeshBasicMaterial({ color: 0x88bbdd, side: THREE.BackSide })));
  const topL = new THREE.Mesh(new THREE.SphereGeometry(4, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  topL.position.set(0, 10, 0); envScene.add(topL);
  envTex = pmrem.fromScene(envScene, 0.04).texture;
  scene.environment = envTex; pmrem.dispose();

  hemiLight = new THREE.HemisphereLight(0xbdd7ff, 0x3a5f2a, 0.9);
  scene.add(hemiLight);
  sunLight = new THREE.DirectionalLight(0xfff2dd, 2.7);
  sunLight.position.set(70, 110, 50);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.left = -110; sunLight.shadow.camera.right = 110;
  sunLight.shadow.camera.top = 110; sunLight.shadow.camera.bottom = -110;
  sunLight.shadow.camera.near = 1; sunLight.shadow.camera.far = 340;
  sunLight.shadow.bias = -0.0004;
  scene.add(sunLight);

  worldGroup = new THREE.Group();
  scene.add(worldGroup);

  buildWorld();
  buildLocalPlayer();
  spawnVehicles();
  spawnNPCs();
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
    if (k === 'f') { if (inVehicle) exitVehicle(); else if (nearVehicle) enterVehicle(nearVehicle); }
    if (k === 'r') startReload();
    if (k === 'q') activateAbility();
    if (k === 't') addWanted(1);
    if (k === 'h' && inVehicle) playSynth('horn');
    if (k === '1') switchWeapon(0);
    if (k === '2' && unlockedWeapons.includes('smg')) switchWeapon(unlockedWeapons.indexOf('smg'));
    if (k === '3' && unlockedWeapons.includes('shotgun')) switchWeapon(unlockedWeapons.indexOf('shotgun'));
    if (k === 'b') openShop();
  });
  window.addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });

  if (!isTouchDevice) {
    renderer.domElement.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'mouse') return;
      if (document.pointerLockElement === renderer.domElement) {
        if (e.button === 0) mouseDown = true;
        if (e.button === 2) { adsActive = true; updateHUD(); }
      } else renderer.domElement.requestPointerLock?.();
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
        yaw -= dx * sens; pitch -= dy * sens;
        pitch = clamp(pitch, -1.5, 1.5);
        lookDeltaX += dx; lookDeltaY += dy;
      }
    });
  }
  try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch {}
}

// ================= TOUCH CONTROLS =================
function setupTouchControls() {
  $('touch-controls')?.classList.remove('hidden');
  const joyBase = $('joystick-base'), joyKnob = $('joystick-knob');
  if (!joyBase || !joyKnob) return;
  let joyId = null, cx = 0, cy = 0;
  function updateJoy(x, y) {
    let dx = x - cx, dy = y - cy;
    const maxR = 42, dist = Math.hypot(dx, dy);
    if (dist > maxR) { dx = dx / dist * maxR; dy = dy / dist * maxR; }
    joyVec.x = dx / maxR; joyVec.y = -dy / maxR;
    joyKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  }
  joyBase.addEventListener('pointerdown', e => {
    e.preventDefault(); joyId = e.pointerId; joyBase.setPointerCapture(e.pointerId);
    const r = joyBase.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2;
    updateJoy(e.clientX, e.clientY);
  });
  joyBase.addEventListener('pointermove', e => { if (e.pointerId !== joyId) return; e.preventDefault(); updateJoy(e.clientX, e.clientY); });
  const resetJoy = e => { if (e.pointerId !== joyId) return; joyId = null; joyVec.x = 0; joyVec.y = 0; joyKnob.style.transform = 'translate(-50%, -50%)'; };
  joyBase.addEventListener('pointerup', resetJoy);
  joyBase.addEventListener('pointercancel', resetJoy);

  const btnShoot = $('btn-shoot');
  btnShoot?.addEventListener('pointerdown', e => { e.preventDefault(); touchShoot = true; });
  btnShoot?.addEventListener('pointerup', () => touchShoot = false);
  btnShoot?.addEventListener('pointercancel', () => touchShoot = false);

  $('btn-ability')?.addEventListener('pointerdown', e => { e.preventDefault(); activateAbility(); });
  $('btn-vehicle')?.addEventListener('pointerdown', e => { e.preventDefault(); if (inVehicle) exitVehicle(); else if (nearVehicle) enterVehicle(nearVehicle); });
  $('btn-jump')?.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (localPlayer && localPlayer.onGround && !inVehicle && !dead) { localPlayer.velocity.y = 7.8; localPlayer.onGround = false; }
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
    const dx = e.clientX - lx, dy = e.clientY - ly; lx = e.clientX; ly = e.clientY;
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

  if (abilityCooldown > 0) abilityCooldown = Math.max(0, abilityCooldown - dt);
  if (abilityActiveTimer > 0) abilityActiveTimer -= dt;
  if (invulnTimer > 0) invulnTimer -= dt;
  if (silentTimer > 0) silentTimer -= dt;

  let fwd = joyVec.y, strafe = joyVec.x;
  if (!isTouchDevice) {
    if (keys['w']) fwd = 1; else if (keys['s']) fwd = -1;
    if (keys['d']) strafe = 1; else if (keys['a']) strafe = -1;
  }

  const sprintBoost = (selectedCharId === 'runner' && abilityActiveTimer > 0) ? 1.8 : 1.0;
  const sprint = !isTouchDevice && keys['shift'] && fwd > 0.2;
  const maxSpd = (sprint ? localPlayer.sprintSpeed : localPlayer.speed) * speedMultiplier * sprintBoost;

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
  } else playerBob *= Math.pow(0.85, dt * 60);

  localRig.root.rotation.y = yaw;

  if ((keys[' '] || keys['arrowup']) && localPlayer.onGround) {
    localPlayer.velocity.y = 7.8; localPlayer.onGround = false;
  }
  localPlayer.velocity.y -= worldConfig.gravity * dt;
  localRig.root.position.y += localPlayer.velocity.y * dt;
  const floorY = worldConfig.map === 'tokyo_hill' ? 3.4 : 0;
  if (localRig.root.position.y <= floorY) {
    localRig.root.position.y = floorY;
    localPlayer.velocity.y = 0;
    localPlayer.onGround = true;
  }

  localRig.root.position.x = clamp(localRig.root.position.x, -150, 150);
  localRig.root.position.z = clamp(localRig.root.position.z, -220, 65);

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
      x: localRig.root.position.x, y: localRig.root.position.y, z: localRig.root.position.z,
      yaw, inVehicle: false, character: selectedCharId, carType: selectedCarType
    });
  }
}

function updateWeatherFX(dt) {
  if (cloudGroup) cloudGroup.position.x = Math.sin(performance.now() * 0.00015) * 12;
  if (worldConfig.theme !== 'storm') return;
  lightningTimer -= dt;
  if (lightningTimer <= 0) {
    lightningTimer = 3 + Math.random() * 6;
    if (sunLight) sunLight.intensity = 6.5;
    setTimeout(() => { if (sunLight) sunLight.intensity = 2.6; }, 90);
  }
}

// ================= ANIMATE =================
function animate() {
  if (!gameLoopRunning) return;
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  if (inVehicle) updateVehicle(dt);
  else { updatePlayer(dt); nearVehicle = findNearVehicle(); }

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

  if (!gameStarted) {
    gameStarted = true;
    initThree();
    startMission(0);
    if (isTouchDevice) setupTouchControls();
    const mapId = worldConfig.map || 'tokyo_hill';
    yaw = mapId === 'tokyo_hill' ? 0 : 0;
    pitch = -0.05;
    gameLoopRunning = true;
    animate();
  } else {
    syncWorldAndRestart();
  }
  updateHUD();
  updateAccountUI();
}

// ================= SHOP & WORLD FORM =================
function openShop() {
  const modal = $('shop-modal'); if (!modal) return;
  $('shop-money').textContent = '$' + money;
  modal.classList.remove('hidden');
  if (document.pointerLockElement) document.exitPointerLock?.();
}
function buyShopItem(item) {
  const prices = { medkit: 100, ammo: 150, smg: 600, shotgun: 900, armor: 400, speed: 500 };
  const cost = prices[item]; if (!cost) return;
  if (money < cost) { showToast('Uang tidak cukup!'); return; }
  if ((item === 'smg' || item === 'shotgun') && unlockedWeapons.includes(item)) { showToast('Sudah punya senjata ini'); return; }
  money -= cost;
  if (item === 'medkit') { hp = maxHp; showToast('❤️ HP penuh'); }
  if (item === 'ammo') { Object.keys(WEAPONS).forEach(k => WEAPONS[k].reserve = Math.min(300, WEAPONS[k].reserve + 120)); showToast('📦 Ammo +120'); }
  if (item === 'smg') { unlockedWeapons.push('smg'); showToast('🔫 SMG terbuka! Tekan 2'); }
  if (item === 'shotgun') { unlockedWeapons.push('shotgun'); showToast('💥 Shotgun terbuka! Tekan 3'); }
  if (item === 'armor') { armor = Math.min(100, armor + 50); showToast('🛡️ Armor +50'); }
  if (item === 'speed') { speedMultiplier += 0.15; showToast('👟 Speed +15%'); }
  saveUserProgress(); updateHUD();
  $('shop-money').textContent = '$' + money; updateAccountUI();
}

function readWorldConfigFromUI() {
  const val = id => $(id)?.value, chk = id => !!$(id)?.checked;
  worldConfig = {
    name: (val('w-name') || 'Ambox World').slice(0, 24),
    seed: Number(val('w-seed')) || 1337,
    map: worldConfig.map || 'tokyo_hill',
    theme: val('w-theme') || (worldConfig.map === 'sunset_city' ? 'sunset' : 'day'),
    density: Number(val('w-density')) || 1,
    gravity: clamp(Number(val('w-grav')) || 22, 5, 25),
    pvp: chk('w-pvp'),
    cops: chk('w-cops'),
    ragdoll: chk('w-ragdoll'),
    mode: val('w-mode') || gameMode || 'free'
  };
  gameMode = worldConfig.mode;
}

// ================= SETUP UI & TABS =================
function setupUIListeners() {
  loadCurrentUser(); loadFriendsStorage(); loadLocalWorlds();
  applyUserToGame(); updateAccountUI();
  injectExtraSelectors();
  ensurePreviewCanvas();

  // Tab switching
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      document.querySelectorAll('.tab-content').forEach(tc => tc.classList.add('hidden'));
      $(`tab-${btn.dataset.tab}`)?.classList.remove('hidden');
    });
  });

  // Mode cards Free / Storyline / Sandbox
  const modeDescs = {
    free: 'Mode Free: Main bebas, 3 misi ringan, semua fitur tersedia.',
    storyline: 'Mode Storyline: 4 bab cerita berurutan dengan dialog & misi khusus.',
    sandbox: 'Mode Sandbox: Semua senjata & uang terbuka, tanpa wanted, bebas bereksperimen.'
  };
  document.querySelectorAll('.mode-card[data-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-card[data-mode]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      gameMode = btn.dataset.mode;
      worldConfig.mode = gameMode;
      if ($('w-mode')) $('w-mode').value = gameMode;
      if ($('mode-desc')) $('mode-desc').textContent = modeDescs[gameMode] || '';
      if (gameMode === 'sandbox') {
        unlockedWeapons = ['pistol', 'smg', 'shotgun'];
        money = Math.max(money, 99999);
        showToast('🧪 Sandbox: SMG & Shotgun langsung terbuka!');
      } else if (!currentUser) {
        unlockedWeapons = ['pistol'];
      } else {
        unlockedWeapons = [...(currentUser.unlockedWeapons || ['pistol'])];
      }
      updateHUD();
    });
  });

  // Karakter cards
  document.querySelectorAll('.char-card').forEach(card => {
    card.addEventListener('click', () => {
      document.querySelectorAll('.char-card').forEach(c => c.classList.remove('active'));
      card.classList.add('active');
      selectedCharId = card.dataset.char;
      if ($('selected-char-name')) $('selected-char-name').textContent = CHARACTERS[selectedCharId].name;
      applyCharacterStats();
      if (gameStarted && localRig) {
        scene.remove(localRig.root);
        localRig = createDetailedCharacterRig(selectedCharId);
        localRig.root.visible = false;
        scene.add(localRig.root);
      }
      ensurePreviewCanvas();
      updatePreview360Model('character', selectedCharId);
      saveUserProgress();
    });
  });
  document.querySelector('.char-card[data-char="ghost"]')?.classList.add('active');

  // Akun
  $('btn-register')?.addEventListener('click', () => {
    const res = createAccount($('inp-user').value, $('inp-pass').value);
    showToast(res.msg); updateAccountUI();
  });
  $('btn-login')?.addEventListener('click', () => {
    const res = loginAccount($('inp-user').value, $('inp-pass').value);
    showToast(res.msg); updateAccountUI();
  });
  $('btn-logout')?.addEventListener('click', () => {
    saveUserProgress(); currentUser = null; saveCurrentUser(); updateAccountUI(); showToast('Logout berhasil');
  });
  const copyCode = () => { if (currentUser) { navigator.clipboard?.writeText(currentUser.code); showToast('Kode disalin: ' + currentUser.code); } };
  $('btn-copy-code')?.addEventListener('click', copyCode);
  $('prof-code')?.addEventListener('click', copyCode);

  // Teman
  $('btn-add-friend')?.addEventListener('click', () => {
    const inp = $('inp-friend-code'); addFriendByCode(inp.value); inp.value = '';
  });

  // Buat dunia / server (kode 6 karakter)
  $('btn-host-server')?.addEventListener('click', async () => {
    readWorldConfigFromUI();
    let code = ($('w-code')?.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      code = ''; for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
      if ($('w-code')) $('w-code').value = code;
    }
    const worldObj = { ...worldConfig, code, creator: currentUser ? currentUser.username : 'LocalHost', savedAt: Date.now() };
    const idx = localWorlds.findIndex(x => x.code === code);
    if (idx >= 0) localWorlds[idx] = worldObj; else localWorlds.push(worldObj);
    saveLocalWorlds(); renderWorldsList([]);

    const s = await connectSocket();
    if (s && s.connected) {
      s.emit('createWorld', worldObj);
      startGame('online');
    } else {
      showToast('Server lokal dibuat! Kode: ' + code);
      startGame('local');
    }
  });

  $('btn-save-world')?.addEventListener('click', async () => {
    readWorldConfigFromUI();
    let code = ($('w-code')?.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) { showToast('Isi kode dunia 6 karakter dulu'); return; }
    const worldObj = { ...worldConfig, code, creator: currentUser ? currentUser.username : 'LocalHost', savedAt: Date.now() };
    const idx = localWorlds.findIndex(x => x.code === code);
    if (idx >= 0) localWorlds[idx] = worldObj; else localWorlds.push(worldObj);
    saveLocalWorlds(); renderWorldsList([]);
    if (socket && socket.connected) socket.emit('updateWorld', worldObj);
    showToast('💾 Dunia disimpan: ' + code);
  });

  $('btn-delete-world')?.addEventListener('click', () => {
    const code = ($('w-code')?.value || '').toUpperCase();
    localWorlds = localWorlds.filter(w => w.code !== code);
    saveLocalWorlds(); renderWorldsList([]);
    if (socket && socket.connected) socket.emit('deleteWorld', { code });
    showToast('🗑️ Dunia dihapus');
  });

  // Join Room via kode 6 karakter
  $('btn-join-room')?.addEventListener('click', async () => {
    const code = ($('inp-join-code')?.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) { showToast('Kode server harus 6 karakter!'); return; }
    const s = await connectSocket();
    if (!s || !s.connected) { showToast('Backend belum tersambung — main lokal'); startGame('local'); return; }
    s.emit('joinWorld', { code });
    startGame('online');
  });

  $('btn-global-online')?.addEventListener('click', async () => {
    readWorldConfigFromUI();
    const s = await connectSocket();
    if (!s || !s.connected) { startGame('local'); return; }
    startGame('online');
  });

  $('btn-solo')?.addEventListener('click', () => {
    readWorldConfigFromUI();
    startGame('local');
  });

  $('btn-shop')?.addEventListener('click', openShop);
  $('btn-wanted-test')?.addEventListener('click', () => addWanted(1));
  $('btn-close-shop')?.addEventListener('click', () => $('shop-modal')?.classList.add('hidden'));
  document.querySelectorAll('.shop-item').forEach(btn => btn.addEventListener('click', () => buyShopItem(btn.dataset.item)));

  $('btn-invite-friend')?.addEventListener('click', () => {
    if (!currentRoomInfo) { showToast('Buat/join server dulu'); return; }
    const onlineFriends = friendsList.filter(f => f.online);
    if (!onlineFriends.length) { showToast('Belum ada teman online'); return; }
    if (socket && socket.connected) {
      onlineFriends.forEach(f => socket.emit('inviteFriend', { code: f.code, roomCode: currentRoomInfo.code }));
      showToast('📨 Undangan dikirim ke ' + onlineFriends.length + ' teman');
    }
  });

  window.__joinFriendRoom = async (code) => {
    const c = String(code || '').toUpperCase().slice(0, 6);
    const s = await connectSocket();
    if (s && s.connected) s.emit('joinWorld', { code: c });
    $('invite-modal')?.classList.add('hidden');
    if (!gameStarted) startGame('online');
  };
  window.__inviteFriend = (code) => {
    if (!currentRoomInfo) { showToast('Belum di dalam server'); return; }
    if (socket && socket.connected) { socket.emit('inviteFriend', { code, roomCode: currentRoomInfo.code }); showToast('📨 Undangan dikirim'); }
  };

  // Tampilkan awal preview karakter & render list default
  updatePreview360Model('character', selectedCharId);
  renderWorldsList([]);
  renderServerList([]);
}

setupUIListeners();
console.log('Ambox v5.1 — All 3D assets (Cars/Map/Characters) loaded ✅');