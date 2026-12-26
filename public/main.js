import * as THREE from 'three';

const BACKEND_URL = 'http://localhost:3000';

// ===== STATE =====
let scene, camera, renderer, clock;
let localPlayerModel, localPlayer;
let remotePlayers = new Map();
let socket = null;
let mode = 'local';
let money = 0, hp = 100;
let currentMission = null;
let missionMarkers = [];
let keys = {};
let vehicles = [], nearVehicle = null, inVehicle = null;
let wantedLevel = 0, wantedTimer = 0, policeUnits = [];
let npcs = [], bullets = [];
let yaw = 0, pitch = 0;
let mouseDown = false;
let minimapCtx;
let audioCtx;
let gunGroup, muzzleMesh;
let isTouchDevice = false;
let touchShoot = false;
let joyVec = { x: 0, y: 0 };
let playerBob = 0;

// ===== ERROR HANDLING =====
function showError(msg) {
  console.error('Ambox error:', msg);
  let el = document.getElementById('error-overlay');
  if (!el) {
    el = document.createElement('div');
    el.id = 'error-overlay';
    el.style.cssText =
      'position:fixed;top:0;left:0;right:0;z-index:999;background:rgba(180,0,0,0.95);' +
      'color:#fff;padding:12px;font:11px monospace;white-space:pre-wrap;';
    document.body.appendChild(el);
  }
  el.textContent = '⚠ ' + msg;
  el.style.display = 'block';
}
window.addEventListener('error', e => showError(e.error?.message || e.message || 'Error'));
window.addEventListener('unhandledrejection', e => showError(e.reason?.message || String(e.reason)));

// ===== INIT =====
function initThree() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87ceeb);
  scene.fog = new THREE.Fog(0x87ceeb, 100, 450);

  camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.1, 2000);
  camera.rotation.order = 'YXZ';

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(innerWidth, innerHeight);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  document.body.appendChild(renderer.domElement);

  clock = new THREE.Clock();
  minimapCtx = document.getElementById('minimap').getContext('2d');

  const sun = new THREE.DirectionalLight(0xfff5e0, 2.5);
  sun.position.set(80, 120, 60);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -120;
  sun.shadow.camera.right = 120;
  sun.shadow.camera.top = 120;
  sun.shadow.camera.bottom = -120;
  sun.shadow.camera.far = 500;
  scene.add(sun);
  scene.add(new THREE.HemisphereLight(0x87ceeb, 0x3a5f0b, 0.9));

  buildWorld();
  buildLocalPlayer();
  spawnVehicles();
  spawnNPCs();
  buildGun();

  localPlayerModel.visible = false;
  scene.add(camera);

  window.addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  window.addEventListener('keydown', e => {
    keys[e.key.toLowerCase()] = true;
    if (e.key.toLowerCase() === 'f') {
      if (inVehicle) exitVehicle();
      else if (nearVehicle) enterVehicle(nearVehicle);
    }
    if (e.key.toLowerCase() === 'r') addWanted(1);
  });
  window.addEventListener('keyup', e => keys[e.key.toLowerCase()] = false);

  if (!isTouchDevice) {
    renderer.domElement.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'mouse') return;
      if (document.pointerLockElement === renderer.domElement) {
        if (e.button === 0) mouseDown = true;
      } else {
        renderer.domElement.requestPointerLock?.();
      }
    });
    document.addEventListener('pointerup', e => {
      if (e.pointerType === 'mouse' && e.button === 0) mouseDown = false;
    });
    document.addEventListener('mousemove', e => {
      if (document.pointerLockElement === renderer.domElement) {
        yaw -= e.movementX * 0.002;
        pitch -= e.movementY * 0.002;
        pitch = Math.max(-1.55, Math.min(1.55, pitch));
      }
    });
  }

  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  } catch (e) {}
}

function playShot() {
  if (!audioCtx) return;
  try {
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.frequency.setValueAtTime(500, now);
    osc.frequency.exponentialRampToValueAtTime(60, now + 0.09);
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain); gain.connect(audioCtx.destination);
    osc.start(now); osc.stop(now + 0.12);
  } catch (e) {}
}

// ===== WORLD =====
function buildWorld() {
  const groundGeo = new THREE.PlaneGeometry(1000, 1000, 100, 100);
  groundGeo.rotateX(-Math.PI / 2);
  const pos = groundGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    pos.setY(i, Math.sin(x * 0.05) * Math.cos(z * 0.05) * 2.5);
  }
  groundGeo.computeVertexNormals();
  const ground = new THREE.Mesh(
    groundGeo,
    new THREE.MeshStandardMaterial({ color: 0x4a9e4a, roughness: 0.95 })
  );
  ground.receiveShadow = true;
  scene.add(ground);

  const roadMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.85 });
  for (let i = -200; i <= 200; i += 40) {
    const r1 = new THREE.Mesh(new THREE.BoxGeometry(600, 0.2, 8), roadMat);
    r1.position.set(0, 0.15, i); r1.receiveShadow = true; scene.add(r1);
    const r2 = new THREE.Mesh(new THREE.BoxGeometry(8, 0.2, 600), roadMat);
    r2.position.set(i, 0.15, 0); r2.receiveShadow = true; scene.add(r2);
  }

  const colors = [0x8b4513, 0x6b6b6b, 0xa0522d, 0x7a8a99, 0xcd853f, 0x996633];
  for (let i = 0; i < 80; i++) {
    const w = 8 + Math.random() * 10;
    const h = 10 + Math.random() * 40;
    const d = 8 + Math.random() * 10;
    const b = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({
        color: colors[Math.floor(Math.random() * colors.length)],
        roughness: 0.75
      })
    );
    b.position.set(
      (Math.floor(Math.random() * 10) - 5) * 40 + (Math.random() - 0.5) * 20,
      h / 2,
      (Math.floor(Math.random() * 10) - 5) * 40 + (Math.random() - 0.5) * 20
    );
    b.castShadow = true; b.receiveShadow = true; scene.add(b);
  }

  for (let i = 0; i < 120; i++) {
    const x = (Math.random() - 0.5) * 800;
    const z = (Math.random() - 0.5) * 800;
    if (Math.abs(x % 40) < 12 || Math.abs(z % 40) < 12) continue;
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.3, 0.4, 3, 6),
      new THREE.MeshStandardMaterial({ color: 0x5c3317 })
    );
    trunk.position.set(x, 1.5, z); trunk.castShadow = true; scene.add(trunk);
    const leaves = new THREE.Mesh(
      new THREE.ConeGeometry(2, 4, 8),
      new THREE.MeshStandardMaterial({ color: 0x2d7a2d })
    );
    leaves.position.set(x, 4.5, z); leaves.castShadow = true; scene.add(leaves);
  }
}

// ===== PLAYER =====
function buildLocalPlayer() {
  const group = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.8, 1.2, 0.5),
    new THREE.MeshStandardMaterial({ color: 0x2244aa })
  );
  body.position.y = 1.2; body.castShadow = true; group.add(body);
  const head = new THREE.Mesh(
    new THREE.BoxGeometry(0.6, 0.6, 0.6),
    new THREE.MeshStandardMaterial({ color: 0xffcc99 })
  );
  head.position.y = 2.1; head.castShadow = true; group.add(head);
  const legMat = new THREE.MeshStandardMaterial({ color: 0x222222 });
  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.8, 0.3), legMat);
  legL.position.set(-0.2, 0.4, 0); legL.castShadow = true; group.add(legL);
  const legR = legL.clone(); legR.position.x = 0.2; group.add(legR);

  scene.add(group);
  localPlayerModel = group;
  localPlayer = { velocity: new THREE.Vector3(), speed: 10, onGround: true, shootCooldown: 0 };
}

// ===== GUN VIEWMODEL =====
function buildGun() {
  gunGroup = new THREE.Group();
  const gunMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.5, metalness: 0.85 });
  const gripMat = new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.7, metalness: 0.3 });

  const slide = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.08, 0.42), gunMat);
  slide.position.set(0.24, -0.22, -0.55);
  gunGroup.add(slide);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.35, 8), gunMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0.24, -0.23, -0.68);
  gunGroup.add(barrel);

  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.19, 0.09), gripMat);
  grip.position.set(0.24, -0.35, -0.42);
  grip.rotation.x = 0.25;
  gunGroup.add(grip);

  muzzleMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.09, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xffcc00, transparent: true, opacity: 0, depthTest: false })
  );
  muzzleMesh.position.set(0.24, -0.23, -0.85);
  gunGroup.add(muzzleMesh);
  camera.add(gunGroup);
}

function flashMuzzle() {
  if (!muzzleMesh) return;
  muzzleMesh.material.opacity = 1;
  setTimeout(() => { if (muzzleMesh) muzzleMesh.material.opacity = 0; }, 60);
}

// ===== REMOTE PLAYER =====
function createRemotePlayer(id, data) {
  const group = new THREE.Group();
  const hue = (id.charCodeAt(0) * 137) % 360;
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.8, 1.2, 0.5),
    new THREE.MeshStandardMaterial({ color: new THREE.Color(`hsl(${hue},70%,50%)`) })
  );
  body.position.y = 1.2; body.castShadow = true; group.add(body);
  const head = new THREE.Mesh(
    new THREE.BoxGeometry(0.6, 0.6, 0.6),
    new THREE.MeshStandardMaterial({ color: 0xffcc99 })
  );
  head.position.y = 2.1; head.castShadow = true; group.add(head);
  const legMat = new THREE.MeshStandardMaterial({ color: 0x222222 });
  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.8, 0.3), legMat);
  legL.position.set(-0.2, 0.4, 0); legL.castShadow = true; group.add(legL);
  const legR = legL.clone(); legR.position.x = 0.2; group.add(legR);

  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 32px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(data.name || id.slice(0, 6), 128, 42);
  const label = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), depthTest: false })
  );
  label.position.y = 3; label.scale.set(4, 1, 1); group.add(label);

  group.position.set(data.x || 0, data.y || 0, data.z || 0);
  scene.add(group);
  remotePlayers.set(id, {
    group,
    current: group.position.clone(),
    target: new THREE.Vector3(data.x || 0, data.y || 0, data.z || 0),
    targetYaw: data.yaw || 0
  });
}

// ===== NPC =====
function spawnNPCs() {
  for (let i = 0; i < 15; i++) {
    const x = (Math.random() - 0.5) * 400;
    const z = (Math.random() - 0.5) * 400;
    const group = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.7, 1.1, 0.4),
      new THREE.MeshStandardMaterial({ color: 0xcc8888 })
    );
    body.position.y = 1.1; body.castShadow = true; group.add(body);
    const head = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.5, 0.5),
      new THREE.MeshStandardMaterial({ color: 0xffcc99 })
    );
    head.position.y = 1.95; head.castShadow = true; group.add(head);
    group.position.set(x, 0, z);
    scene.add(group);
    npcs.push({
      group, hp: 50, direction: Math.random() * Math.PI * 2,
      speed: 2 + Math.random() * 2, changeTimer: Math.random() * 3, alive: true
    });
  }
}

function updateNPCs(dt) {
  npcs.forEach(n => {
    if (!n.alive) return;
    n.changeTimer -= dt;
    if (n.changeTimer <= 0) {
      n.direction = Math.random() * Math.PI * 2;
      n.changeTimer = 2 + Math.random() * 3;
    }
    n.group.position.x += Math.cos(n.direction) * n.speed * dt;
    n.group.position.z += Math.sin(n.direction) * n.speed * dt;
    n.group.rotation.y = -n.direction + Math.PI / 2;
    n.group.position.x = THREE.MathUtils.clamp(n.group.position.x, -450, 450);
    n.group.position.z = THREE.MathUtils.clamp(n.group.position.z, -450, 450);
  });
}

// ===== VEHICLES =====
function createVehicle(x, z, color) {
  const group = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(2.2, 0.8, 4.5),
    new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.6 })
  );
  body.position.y = 0.8; body.castShadow = true; group.add(body);
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(1.8, 0.7, 2.2),
    new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.15, metalness: 0.85 })
  );
  cabin.position.set(0, 1.5, -0.2); cabin.castShadow = true; group.add(cabin);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 });
  const wheelGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.3, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  [[-1.1, 0.4, 1.5], [1.1, 0.4, 1.5], [-1.1, 0.4, -1.5], [1.1, 0.4, -1.5]]
    .forEach(([wx, wy, wz]) => {
      const w = new THREE.Mesh(wheelGeo, wheelMat);
      w.position.set(wx, wy, wz); w.castShadow = true; group.add(w);
    });
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xffffcc });
  const lightL = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.2, 0.1), lightMat);
  lightL.position.set(-0.7, 0.8, 2.3); group.add(lightL);
  const lightR = lightL.clone(); lightR.position.x = 0.7; group.add(lightR);

  group.position.set(x, 0, z);
  scene.add(group);
  const vehicle = {
    group, speed: 0, maxSpeed: 28, accel: 20, brake: 32, rotSpeed: 2.4, occupied: false
  };
  vehicles.push(vehicle);
  return vehicle;
}

function spawnVehicles() {
  const spots = [
    [20, 20, 0xff3333], [-30, 40, 0x3366ff], [60, -50, 0x33cc33],
    [-80, -60, 0xffaa00], [100, 100, 0xaa33ff], [-100, 80, 0x00cccc]
  ];
  spots.forEach(([x, z, c]) => createVehicle(x, z, c));
}

function findNearVehicle() {
  let closest = null, minDist = 5;
  vehicles.forEach(v => {
    if (v.occupied) return;
    const d = localPlayerModel.position.distanceTo(v.group.position);
    if (d < minDist) { minDist = d; closest = v; }
  });
  return closest;
}

function enterVehicle(v) {
  inVehicle = v;
  v.occupied = true;
  if (gunGroup) gunGroup.visible = false;
}

function exitVehicle() {
  if (!inVehicle) return;
  inVehicle.occupied = false;
  const exitPos = inVehicle.group.position.clone();
  const offset = new THREE.Vector3(2.5, 0, 0).applyQuaternion(inVehicle.group.quaternion);
  exitPos.add(offset);
  localPlayerModel.position.copy(exitPos);
  localPlayerModel.position.y = 0;
  if (gunGroup) gunGroup.visible = true;
  inVehicle = null;
}

function updateVehicle(dt) {
  const v = inVehicle;
  let fwdInput = joyVec.y;
  if (!isTouchDevice) {
    if (keys['w']) fwdInput = 1;
    else if (keys['s']) fwdInput = -1;
  }
  if (fwdInput > 0) v.speed = Math.min(v.speed + v.accel * dt * fwdInput, v.maxSpeed);
  else if (fwdInput < 0) v.speed = Math.max(v.speed + v.brake * dt * fwdInput, -v.maxSpeed * 0.4);
  else v.speed *= 0.97;

  let steerInput = joyVec.x;
  if (!isTouchDevice) {
    if (keys['d']) steerInput = 1;
    else if (keys['a']) steerInput = -1;
  }
  if (Math.abs(v.speed) > 0.5) {
    const dir = v.speed > 0 ? 1 : -1;
    v.group.rotation.y -= steerInput * v.rotSpeed * dt * dir;
  }

  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(v.group.quaternion);
  v.group.position.addScaledVector(forward, v.speed * dt);
  v.group.position.x = THREE.MathUtils.clamp(v.group.position.x, -490, 490);
  v.group.position.z = THREE.MathUtils.clamp(v.group.position.z, -490, 490);
  localPlayerModel.position.copy(v.group.position);

  const seatOffset = new THREE.Vector3(0.3, 1.5, 0.2).applyQuaternion(v.group.quaternion);
  camera.position.copy(v.group.position).add(seatOffset);
  camera.rotation.order = 'YXZ';
  camera.rotation.y = v.group.rotation.y + yaw;
  camera.rotation.x = pitch;

  if (mode === 'online' && socket && socket.connected) {
    socket.emit('move', {
      x: v.group.position.x, y: v.group.position.y, z: v.group.position.z,
      yaw: v.group.rotation.y + yaw, inVehicle: true
    });
  }
}

// ===== SHOOT =====
function shoot() {
  if (localPlayer.shootCooldown > 0 || inVehicle) return;
  localPlayer.shootCooldown = 0.18;
  playShot();
  flashMuzzle();

  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward);
  const start = camera.position.clone();

  const bullet = new THREE.Mesh(
    new THREE.SphereGeometry(0.08, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xffdd44 })
  );
  bullet.position.copy(start);
  scene.add(bullet);
  bullets.push({ mesh: bullet, velocity: forward.clone().multiplyScalar(90), life: 1.5 });

  npcs.forEach(n => {
    if (!n.alive) return;
    const toNPC = n.group.position.clone().add(new THREE.Vector3(0, 1, 0)).sub(start);
    const dist = toNPC.length();
    if (dist < 40 && toNPC.normalize().dot(forward) > 0.94) {
      n.hp -= 30;
      if (n.hp <= 0) {
        n.alive = false; scene.remove(n.group);
        money += 50; hp = Math.min(100, hp + 10);
        updateHUD('💀 NPC kena! +$50');
      }
    }
  });

  if (mode === 'online' && socket && socket.connected) {
    socket.emit('shoot', {
      x: start.x, y: start.y, z: start.z,
      dx: forward.x, dy: forward.y, dz: forward.z
    });
    remotePlayers.forEach((rp, id) => {
      const toP = rp.group.position.clone().add(new THREE.Vector3(0, 1, 0)).sub(start);
      const dist = toP.length();
      if (dist < 50 && toP.normalize().dot(forward) > 0.93) {
        socket.emit('hit', { targetId: id, damage: 30 });
      }
    });
  }
}

function updateBullets(dt) {
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    b.mesh.position.addScaledVector(b.velocity, dt);
    b.life -= dt;
    if (b.life <= 0) { scene.remove(b.mesh); bullets.splice(i, 1); }
  }
  if (localPlayer && localPlayer.shootCooldown > 0) localPlayer.shootCooldown -= dt;
}

// ===== WANTED =====
function addWanted(stars) {
  wantedLevel = Math.min(5, wantedLevel + stars);
  wantedTimer = 30;
  updateHUD(`⭐ WANTED ${wantedLevel}`);
  spawnPolice();
}

function spawnPolice() {
  policeUnits.forEach(p => scene.remove(p.group));
  policeUnits = [];
  for (let i = 0; i < wantedLevel; i++) {
    const angle = (i / wantedLevel) * Math.PI * 2;
    const dist = 60;
    const basePos = inVehicle ? inVehicle.group.position : localPlayerModel.position;
    const px = basePos.x + Math.cos(angle) * dist;
    const pz = basePos.z + Math.sin(angle) * dist;
    const group = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 0.8, 4.5),
      new THREE.MeshStandardMaterial({ color: 0x111111 })
    );
    body.position.y = 0.8; body.castShadow = true; group.add(body);
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(2.25, 0.4, 2),
      new THREE.MeshStandardMaterial({ color: 0xffffff })
    );
    stripe.position.y = 1.1; group.add(stripe);
    const sirenL = new THREE.Mesh(
      new THREE.BoxGeometry(0.3, 0.15, 0.3),
      new THREE.MeshBasicMaterial({ color: 0xff0000 })
    );
    sirenL.position.set(-0.4, 1.7, -0.2); group.add(sirenL);
    const sirenR = new THREE.Mesh(
      new THREE.BoxGeometry(0.3, 0.15, 0.3),
      new THREE.MeshBasicMaterial({ color: 0x0000ff })
    );
    sirenR.position.set(0.4, 1.7, -0.2); group.add(sirenR);
    group.position.set(px, 0, pz);
    scene.add(group);
    policeUnits.push({ group, speed: 20, sirenL, sirenR, flashTimer: Math.random() * 0.5 });
  }
}

function updateWanted(dt) {
  if (wantedLevel === 0) return;
  wantedTimer -= dt;
  if (wantedTimer <= 0) {
    wantedLevel--; wantedTimer = 30;
    if (wantedLevel === 0) {
      policeUnits.forEach(p => scene.remove(p.group));
      policeUnits = [];
      updateHUD('✅ Wanted hilang');
    } else {
      spawnPolice();
      updateHUD(`⭐ WANTED ${wantedLevel}`);
    }
  }
  const playerPos = inVehicle ? inVehicle.group.position : localPlayerModel.position;
  policeUnits.forEach(p => {
    p.flashTimer += dt;
    if (p.flashTimer > 0.3) {
      p.flashTimer = 0;
      const tmp = p.sirenL.material.color.getHex();
      p.sirenL.material.color.setHex(p.sirenR.material.color.getHex());
      p.sirenR.material.color.setHex(tmp);
    }
    const dir = new THREE.Vector3().subVectors(playerPos, p.group.position);
    dir.y = 0;
    const dist = dir.length();
    if (dist > 2) {
      dir.normalize();
      p.group.position.addScaledVector(dir, p.speed * dt);
      p.group.rotation.y = Math.atan2(dir.x, dir.z);
    }
    if (dist < 4 && hp > 0) {
      hp -= 12 * dt;
      if (hp <= 0) {
        hp = 100; localPlayerModel.position.set(0, 0, 0);
        if (inVehicle) exitVehicle();
        wantedLevel = 0;
        policeUnits.forEach(u => scene.remove(u.group));
        policeUnits = [];
        updateHUD('💀 Tertangkap! Respawn.');
      }
    }
  });
}

// ===== MISSIONS =====
const MISSIONS = [
  { id: 'deliver_1', name: 'Antar Paket ke Gedung Merah', target: new THREE.Vector3(120, 0, 80), reward: 500, radius: 5 },
  { id: 'checkpoint_1', name: 'Capai Checkpoint', target: new THREE.Vector3(-150, 0, -100), reward: 800, radius: 6 },
  { id: 'getaway', name: 'Lari ke Zona Aman', target: new THREE.Vector3(0, 0, 250), reward: 1000, radius: 8 },
  { id: 'hunt_npc', name: 'Buru 3 NPC', target: null, reward: 1500, radius: 0, killTarget: 3 }
];

function startMission(index = 0) {
  clearMissionMarkers();
  if (index >= MISSIONS.length) {
    currentMission = null;
    updateHUD('👑 Semua misi selesai!');
    return;
  }
  currentMission = { ...MISSIONS[index], index };
  if (currentMission.target) {
    const ring = new THREE.Mesh(
      new THREE.CylinderGeometry(currentMission.radius, currentMission.radius, 0.3, 32),
      new THREE.MeshBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.6 })
    );
    ring.position.copy(currentMission.target); ring.position.y = 0.2; scene.add(ring);
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.5, 0.5, 40, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.35, side: THREE.DoubleSide })
    );
    beam.position.copy(currentMission.target); beam.position.y = 20; scene.add(beam);
    missionMarkers.push(ring, beam);
  }
  updateHUD(`🎯 ${currentMission.name} (+$${currentMission.reward})`);
}

function clearMissionMarkers() {
  missionMarkers.forEach(m => scene.remove(m));
  missionMarkers = [];
}

function checkMission() {
  if (!currentMission) return;
  if (currentMission.killTarget) {
    const deadCount = npcs.filter(n => !n.alive).length;
    if (deadCount >= currentMission.killTarget) {
      money += currentMission.reward;
      updateHUD(`✅ Misi selesai! +$${currentMission.reward}`);
      if (mode === 'online' && socket) socket.emit('missionComplete', currentMission.id);
      const nextIndex = currentMission.index + 1;
      clearMissionMarkers(); currentMission = null;
      setTimeout(() => startMission(nextIndex), 1500);
    }
    return;
  }
  const playerPos = inVehicle ? inVehicle.group.position : localPlayerModel.position;
  if (playerPos.distanceTo(currentMission.target) < currentMission.radius) {
    money += currentMission.reward;
    updateHUD(`✅ Misi selesai! +$${currentMission.reward}`);
    if (mode === 'online' && socket) socket.emit('missionComplete', currentMission.id);
    const nextIndex = currentMission.index + 1;
    clearMissionMarkers(); currentMission = null;
    setTimeout(() => startMission(nextIndex), 1500);
  }
}

// ===== HUD & MINIMAP =====
function updateHUD(msg) {
  if (msg) document.getElementById('mission-bar').textContent = msg;
  document.getElementById('money').textContent = '$' + money;
  document.getElementById('hp').textContent = 'HP ' + Math.max(0, Math.round(hp));
  document.getElementById('players').textContent = 'Pemain: ' + (1 + remotePlayers.size);
  const hint = document.getElementById('hint');
  if (hint) {
    if (isTouchDevice) {
      hint.textContent = inVehicle ? 'Joystick gas/setir | 🚗 keluar'
        : nearVehicle ? '🚗 untuk naik mobil'
        : 'Geser layar untuk lihat | 🔫 tembak';
    } else {
      hint.textContent = inVehicle ? 'W/S gas/rem | A/D setir | F keluar'
        : nearVehicle ? 'F masuk kendaraan | Klik tembak'
        : 'WASD gerak | Mouse lihat | Klik tembak | F mobil | R wanted';
    }
  }
}

function drawMinimap() {
  const ctx = minimapCtx;
  const w = 140, h = 140;
  ctx.clearRect(0, 0, w, h);
  const center = inVehicle ? inVehicle.group.position : localPlayerModel.position;
  const range = 150, scale = w / (range * 2);
  ctx.fillStyle = 'rgba(30,80,30,0.85)'; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(100,100,100,0.7)'; ctx.lineWidth = 1.5;
  for (let i = -200; i <= 200; i += 40) {
    const x = w / 2 + (i - center.x) * scale;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    const y = h / 2 + (i - center.z) * scale;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }
  ctx.fillStyle = '#ff9933';
  npcs.forEach(n => {
    if (!n.alive) return;
    const x = w / 2 + (n.group.position.x - center.x) * scale;
    const y = h / 2 + (n.group.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) {
      ctx.beginPath(); ctx.arc(x, y, 2.5, 0, Math.PI * 2); ctx.fill();
    }
  });
  ctx.fillStyle = '#ff2222';
  policeUnits.forEach(p => {
    const x = w / 2 + (p.group.position.x - center.x) * scale;
    const y = h / 2 + (p.group.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) {
      ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill();
    }
  });
  ctx.fillStyle = '#00ccff';
  remotePlayers.forEach(rp => {
    const x = w / 2 + (rp.group.position.x - center.x) * scale;
    const y = h / 2 + (rp.group.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) {
      ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill();
    }
  });
  if (currentMission && currentMission.target) {
    ctx.fillStyle = '#00ff88';
    const x = w / 2 + (currentMission.target.x - center.x) * scale;
    const y = h / 2 + (currentMission.target.z - center.z) * scale;
    if (x >= 6 && x <= w - 6 && y >= 6 && y <= h - 6) {
      ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill();
    } else {
      const dx = x - w / 2, dy = y - h / 2, len = Math.hypot(dx, dy) || 1;
      const ex = w / 2 + (dx / len) * (w / 2 - 8);
      const ey = h / 2 + (dy / len) * (h / 2 - 8);
      ctx.beginPath(); ctx.arc(ex, ey, 4, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(w / 2, h / 2);
  ctx.lineTo(w / 2 - Math.sin(yaw) * 12, h / 2 - Math.cos(yaw) * 12);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(w / 2, h / 2, 4, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5; ctx.stroke();
}

// ===== MULTIPLAYER =====
async function connectOnline() {
  const statusEl = document.getElementById('menu-status');
  try {
    statusEl.textContent = 'Memuat socket.io...';
    const mod = await import('https://cdn.socket.io/4.7.5/socket.io.esm.min.js');
    const io = mod.io;
    if (!io) throw new Error('io tidak ditemukan');
    statusEl.textContent = 'Menghubungkan...';
    socket = io(BACKEND_URL, { transports: ['websocket'] });

    socket.on('connect', () => {
      statusEl.textContent = '✅ Terhubung';
      setTimeout(() => statusEl.textContent = '', 1500);
    });
    socket.on('connect_error', err => statusEl.textContent = '❌ ' + err.message);
    socket.on('init', ({ id, players }) => {
      players.forEach(([pid, data]) => {
        if (pid !== socket.id) createRemotePlayer(pid, data);
      });
    });
    socket.on('playerJoin', ([id, data]) => {
      if (id !== socket.id) createRemotePlayer(id, data);
    });
    socket.on('playerMove', ([id, data]) => {
      const rp = remotePlayers.get(id);
      if (rp) { rp.target.set(data.x, data.y, data.z); rp.targetYaw = data.yaw || 0; }
    });
    socket.on('playerLeave', id => {
      const rp = remotePlayers.get(id);
      if (rp) { scene.remove(rp.group); remotePlayers.delete(id); }
    });
    socket.on('playerShoot', ([id, data]) => {
      const bullet = new THREE.Mesh(
        new THREE.SphereGeometry(0.08, 6, 6),
        new THREE.MeshBasicMaterial({ color: 0xff6600 })
      );
      bullet.position.set(data.x, data.y, data.z);
      scene.add(bullet);
      bullets.push({ mesh: bullet, velocity: new THREE.Vector3(data.dx, data.dy, data.dz).multiplyScalar(90), life: 1.5 });
    });
    socket.on('takeDamage', ({ hp: newHp }) => {
      hp = newHp;
      updateHUD(`💥 Kena tembak! HP ${Math.round(hp)}`);
      if (hp <= 0) { hp = 100; localPlayerModel.position.set(0, 0, 0); }
    });
  } catch (err) {
    statusEl.textContent = '❌ ' + err.message + ' — pakai Mode Lokal';
  }
}

// ===== TOUCH CONTROLS =====
function setupTouchControls() {
  document.getElementById('touch-controls').classList.remove('hidden');
  const joyBase = document.getElementById('joystick-base');
  const joyKnob = document.getElementById('joystick-knob');
  let joyId = null, cx = 0, cy = 0;

  function updateJoy(x, y) {
    let dx = x - cx, dy = y - cy;
    const maxR = 45, dist = Math.hypot(dx, dy);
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

  document.getElementById('btn-shoot').addEventListener('pointerdown', e => {
    e.preventDefault(); touchShoot = true;
  });
  document.getElementById('btn-shoot').addEventListener('pointerup', () => touchShoot = false);
  document.getElementById('btn-shoot').addEventListener('pointercancel', () => touchShoot = false);

  document.getElementById('btn-vehicle').addEventListener('pointerdown', e => {
    e.preventDefault();
    if (inVehicle) exitVehicle();
    else if (nearVehicle) enterVehicle(nearVehicle);
  });
  document.getElementById('btn-jump').addEventListener('pointerdown', e => {
    e.preventDefault();
    if (localPlayer && localPlayer.onGround && !inVehicle) {
      localPlayer.velocity.y = 8;
      localPlayer.onGround = false;
    }
  });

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
    yaw -= dx * 0.005;
    pitch -= dy * 0.005;
    pitch = Math.max(-1.55, Math.min(1.55, pitch));
  });
  const endLook = e => { if (e.pointerId === lookId) lookId = null; };
  renderer.domElement.addEventListener('pointerup', endLook);
  renderer.domElement.addEventListener('pointercancel', endLook);
}

// ===== UPDATE =====
function updatePlayer(dt) {
  let fwd = joyVec.y, strafe = joyVec.x;
  if (!isTouchDevice) {
    if (keys['w']) fwd = 1;
    else if (keys['s']) fwd = -1;
    if (keys['d']) strafe = 1;
    else if (keys['a']) strafe = -1;
  }
  const mag = Math.hypot(fwd, strafe);
  if (mag > 0.01) {
    const nF = fwd / mag, nS = strafe / mag;
    const spd = localPlayer.speed * Math.min(1, mag) * dt;
    const fX = -Math.sin(yaw), fZ = -Math.cos(yaw);
    const rX = Math.cos(yaw), rZ = -Math.sin(yaw);
    localPlayerModel.position.x += (fX * nF + rX * nS) * spd;
    localPlayerModel.position.z += (fZ * nF + rZ * nS) * spd;
    playerBob += dt * 10 * Math.min(1, mag);
  } else {
    playerBob = 0;
  }
  localPlayerModel.rotation.y = yaw;

  if (keys[' '] && localPlayer.onGround) {
    localPlayer.velocity.y = 8;
    localPlayer.onGround = false;
  }
  localPlayer.velocity.y -= 25 * dt;
  localPlayerModel.position.y += localPlayer.velocity.y * dt;
  if (localPlayerModel.position.y <= 0) {
    localPlayerModel.position.y = 0;
    localPlayer.velocity.y = 0;
    localPlayer.onGround = true;
  }
  localPlayerModel.position.x = THREE.MathUtils.clamp(localPlayerModel.position.x, -490, 490);
  localPlayerModel.position.z = THREE.MathUtils.clamp(localPlayerModel.position.z, -490, 490);

  const bobY = Math.abs(Math.sin(playerBob)) * 0.04;
  camera.position.set(
    localPlayerModel.position.x,
    localPlayerModel.position.y + 1.7 + bobY,
    localPlayerModel.position.z
  );
  camera.rotation.order = 'YXZ';
  camera.rotation.y = yaw;
  camera.rotation.x = pitch;

  if (gunGroup && gunGroup.visible) {
    gunGroup.position.set(Math.sin(playerBob) * 0.008, -Math.abs(Math.sin(playerBob)) * 0.006, 0);
  }

  if ((mouseDown || touchShoot) && !inVehicle) shoot();

  if (mode === 'online' && socket && socket.connected) {
    socket.emit('move', {
      x: localPlayerModel.position.x, y: localPlayerModel.position.y, z: localPlayerModel.position.z,
      yaw, inVehicle: false
    });
  }
}

function updateRemotePlayers(dt) {
  remotePlayers.forEach(rp => {
    rp.current.lerp(rp.target, Math.min(1, dt * 12));
    rp.group.position.copy(rp.current);
    rp.group.rotation.y = rp.targetYaw;
  });
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.1);
  if (inVehicle) updateVehicle(dt);
  else { updatePlayer(dt); nearVehicle = findNearVehicle(); }
  updateRemotePlayers(dt);
  updateNPCs(dt);
  updateWanted(dt);
  updateBullets(dt);
  checkMission();
  drawMinimap();
  updateHUD();
  renderer.render(scene, camera);
}

// ===== BOOT =====
function startGame(onlineMode) {
  isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  document.getElementById('menu').classList.add('hidden');
  document.getElementById('hud').classList.remove('hidden');
  document.getElementById('mission-bar').classList.remove('hidden');
  document.getElementById('minimap').classList.remove('hidden');
  document.getElementById('hint').classList.remove('hidden');
  document.getElementById('crosshair').classList.remove('hidden');
  mode = onlineMode ? 'online' : 'local';
  initThree();
  startMission(0);
  if (isTouchDevice) setupTouchControls();
  if (onlineMode) connectOnline();
  updateHUD();
  animate();
}

document.getElementById('btnLocal').addEventListener('click', () => startGame(false));
document.getElementById('btnOnline').addEventListener('click', () => startGame(true));