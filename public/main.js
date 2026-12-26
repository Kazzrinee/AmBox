import * as THREE from 'three';

const BACKEND_URL = 'http://localhost:3000';
// Production: ganti ke 'https://ambox-server.onrender.com'

// ================= STATE =================
let scene, camera, renderer, clock;
let localRig, localPlayer;
let remotePlayers = new Map();
let socket = null;
let mode = 'local';
let money = 0, hp = 100;
let ammo = 30, magSize = 30, ammoReserve = 120;
let reloading = false, reloadTimer = 0, reloadDuration = 1.1;
let currentMission = null;
let missionMarkers = [];
let keys = {};
let vehicles = [], nearVehicle = null, inVehicle = null;
let wantedLevel = 0, wantedTimer = 0, policeUnits = [], policeOfficers = [];
let npcs = [];
let barrels = [];
let pickups = [];
let tracers = [];
let particles = [];
let casings = [];
let ragdolls = [];
let yaw = 0, pitch = 0;
let lookDeltaX = 0, lookDeltaY = 0;
let mouseDown = false;
let adsRequested = false, adsActive = false;
let minimapCtx;
let audioCtx;
let viewRoot, muzzleFlashMesh, muzzleLight, viewMag, viewBolt;
let isTouchDevice = false;
let touchShoot = false, touchAds = false;
let joyVec = { x: 0, y: 0 };
let playerBob = 0, walkSpeedSmooth = 0;
let recoil = 0, reloadAnim = 0, adsLerp = 0;
let dead = false, deadTimer = 0;
let cameraRoll = 0, cameraDeathY = 1.64;
let envTex;
let sunLight, skyMesh, lakeMesh;
let fpsAccum = 0, fpsFrames = 0, fpsEl;
let lastTime = performance.now();

// ================= ERROR OVERLAY =================
function showError(msg) {
  console.error('Ambox error:', msg);
  let el = document.getElementById('error-overlay');
  if (!el) {
    el = document.createElement('div');
    el.id = 'error-overlay';
    el.style.cssText =
      'position:fixed;top:0;left:0;right:0;z-index:999;background:rgba(170,0,0,0.95);' +
      'color:#fff;padding:10px 14px;font:11px monospace;white-space:pre-wrap;max-height:38vh;overflow:auto;';
    document.body.appendChild(el);
  }
  el.textContent = '⚠ ' + msg;
  el.style.display = 'block';
}
window.addEventListener('error', e => showError(e.error?.message || e.message || 'Error'));
window.addEventListener('unhandledrejection', e => showError(e.reason?.message || String(e.reason)));

// ================= TOAST =================
function toast(msg) {
  const area = document.getElementById('notif-area');
  if (!area) return;
  const div = document.createElement('div');
  div.className = 'toast';
  div.textContent = msg;
  area.appendChild(div);
  setTimeout(() => div.remove(), 2700);
}

// ================= INIT =================
function initThree() {
  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0xc96b52, 0.0028);

  camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.03, 2200);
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
  minimapCtx = document.getElementById('minimap').getContext('2d');
  fpsEl = document.getElementById('fps');

  buildEnvironmentMap();
  buildSkyAndSun();
  buildLights();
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
    const k = e.key.toLowerCase();
    keys[k] = true;
    if (k === 'f') {
      if (inVehicle) exitVehicle();
      else if (nearVehicle) enterVehicle(nearVehicle);
    }
    if (k === 'r') startReload();
    if (k === 't') addWanted(1);
    if (k === 'h' && inVehicle) playSynth('horn');
  });
  window.addEventListener('keyup', e => keys[e.key.toLowerCase()] = false);

  if (!isTouchDevice) {
    renderer.domElement.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'mouse') return;
      if (document.pointerLockElement === renderer.domElement) {
        if (e.button === 0) mouseDown = true;
        if (e.button === 2) adsRequested = true;
      } else {
        renderer.domElement.requestPointerLock?.();
      }
    });
    document.addEventListener('pointerup', e => {
      if (e.pointerType !== 'mouse') return;
      if (e.button === 0) mouseDown = false;
      if (e.button === 2) adsRequested = false;
    });
    document.addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('mousemove', e => {
      if (document.pointerLockElement === renderer.domElement) {
        const dx = e.movementX, dy = e.movementY;
        const sens = adsActive ? 0.0014 : 0.0022;
        yaw -= dx * sens;
        pitch -= dy * sens;
        pitch = Math.max(-1.5, Math.min(1.5, pitch));
        lookDeltaX += dx;
        lookDeltaY += dy;
      }
    });
  }

  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  } catch (e) {}
}

// ================= ENV MAP =================
function buildEnvironmentMap() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 64; skyCanvas.height = 64;
  const ctx = skyCanvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0, '#4b2564');
  grad.addColorStop(0.45, '#b3496b');
  grad.addColorStop(0.72, '#f08a55');
  grad.addColorStop(1, '#ffd67a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const skyTex = new THREE.CanvasTexture(skyCanvas);
  skyTex.colorSpace = THREE.SRGBColorSpace;

  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(30, 20, 14),
    new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide })
  );
  envScene.add(skyDome);

  const sunDisc = new THREE.Mesh(
    new THREE.SphereGeometry(4, 10, 10),
    new THREE.MeshBasicMaterial({ color: 0xfff0b0 })
  );
  sunDisc.position.set(0, 5, -20);
  envScene.add(sunDisc);

  envTex = pmrem.fromScene(envScene, 0.03).texture;
  scene.environment = envTex;
  pmrem.dispose();
}

// ================= SKY & SUNSET =================
function buildSkyAndSun() {
  const c = document.createElement('canvas');
  c.width = 16; c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0.0, '#2b1946');
  g.addColorStop(0.32, '#6b2f63');
  g.addColorStop(0.56, '#c9555c');
  g.addColorStop(0.74, '#f08e52');
  g.addColorStop(0.88, '#ffd473');
  g.addColorStop(1.0, '#ffe7a3');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 16, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;

  skyMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1100, 28, 18),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false })
  );
  scene.add(skyMesh);

  // Low sun disc
  const sunMesh = new THREE.Mesh(
    new THREE.CircleGeometry(52, 32),
    new THREE.MeshBasicMaterial({ color: 0xffe69c, fog: false, transparent: true, opacity: 0.95 })
  );
  sunMesh.position.set(-280, 95, -880);
  sunMesh.lookAt(0, 20, 0);
  scene.add(sunMesh);
}

function buildLights() {
  scene.add(new THREE.HemisphereLight(0xffd2a6, 0x2b1d3a, 0.85));

  sunLight = new THREE.DirectionalLight(0xffb978, 2.75);
  sunLight.position.set(-90, 68, 140);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.left = -115;
  sunLight.shadow.camera.right = 115;
  sunLight.shadow.camera.top = 115;
  sunLight.shadow.camera.bottom = -115;
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 380;
  sunLight.shadow.bias = -0.0004;
  scene.add(sunLight);

  // Rim light ungu dari arah lawan
  const rim = new THREE.DirectionalLight(0x7a5cff, 0.55);
  rim.position.set(120, 45, -110);
  scene.add(rim);
}

// ================= TEXTURES =================
function makeBuildingTexture(baseColor, litRatio = 0.42) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, 128, 256);
  const rows = 14, cols = 6;
  const cw = 128 / cols, ch = 256 / rows;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const lit = Math.random() < litRatio;
      if (lit) {
        const palette = ['#ffe08a', '#ffc46b', '#fff1c9', '#ffd98f'];
        ctx.fillStyle = palette[Math.floor(Math.random() * palette.length)];
      } else {
        ctx.fillStyle = Math.random() < 0.5 ? '#1d2633' : '#263347';
      }
      ctx.fillRect(x * cw + 3, y * ch + 3, cw - 6, ch - 7);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const shared = {
  skin: new THREE.MeshStandardMaterial({ color: 0xf2c29b, roughness: 0.78, metalness: 0.02 }),
  pants: new THREE.MeshStandardMaterial({ color: 0x232733, roughness: 0.86 }),
  shoe: new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 }),
  metalDark: new THREE.MeshStandardMaterial({ color: 0x30363f, roughness: 0.42, metalness: 0.62 }),
  metalLight: new THREE.MeshStandardMaterial({ color: 0xa8b2be, roughness: 0.34, metalness: 0.72 }),
  gunBody: new THREE.MeshStandardMaterial({ color: 0x3b424c, roughness: 0.4, metalness: 0.55 }),
  gunGrip: new THREE.MeshStandardMaterial({ color: 0x1e2025, roughness: 0.72, metalness: 0.18 }),
  sleeve: new THREE.MeshStandardMaterial({ color: 0x2a3c66, roughness: 0.82 }),
  glove: new THREE.MeshStandardMaterial({ color: 0x1c1c22, roughness: 0.82 }),
  barrelRed: new THREE.MeshStandardMaterial({ color: 0xb82e2e, roughness: 0.46, metalness: 0.35 }),
  barrelBand: new THREE.MeshStandardMaterial({ color: 0xe8c547, roughness: 0.5, metalness: 0.3 }),
  crate: new THREE.MeshStandardMaterial({ color: 0x8b6134, roughness: 0.86 }),
  hairDark: new THREE.MeshStandardMaterial({ color: 0x191512, roughness: 0.92 })
};

const buildingTextures = [
  makeBuildingTexture('#5c6270', 0.45),
  makeBuildingTexture('#7c5b4a', 0.4),
  makeBuildingTexture('#4b5866', 0.5),
  makeBuildingTexture('#867562', 0.38),
  makeBuildingTexture('#434d5a', 0.52)
];

// ================= WORLD =================
function buildWorld() {
  // Ground
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1100, 1100),
    new THREE.MeshStandardMaterial({ color: 0x3d6e3b, roughness: 0.95, metalness: 0.02 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // Animated Lake
  const lakeGeo = new THREE.CircleGeometry(22, 44, 0, Math.PI * 2);
  lakeMesh = new THREE.Mesh(
    lakeGeo,
    new THREE.MeshStandardMaterial({
      color: 0x2f6d94, roughness: 0.14, metalness: 0.55,
      emissive: 0x4a2e38, emissiveIntensity: 0.25,
      transparent: true, opacity: 0.92
    })
  );
  lakeMesh.rotation.x = -Math.PI / 2;
  lakeMesh.position.set(-70, 0.09, -70);
  lakeMesh.receiveShadow = true;
  scene.add(lakeMesh);

  // Roads + Sidewalk + Crosswalks
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x25272d, roughness: 0.88 });
  const sideMat = new THREE.MeshStandardMaterial({ color: 0x7c7f86, roughness: 0.9 });
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xe8c24a, roughness: 0.65, emissive: 0x3a2f08, emissiveIntensity: 0.25 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xd8d8d8, roughness: 0.8 });

  const STEP = 40, MAX = 200;
  for (let i = -MAX; i <= MAX; i += STEP) {
    const rH = new THREE.Mesh(new THREE.BoxGeometry(640, 0.16, 10), roadMat);
    rH.position.set(0, 0.08, i);
    rH.receiveShadow = true;
    scene.add(rH);

    [-6.1, 6.1].forEach(off => {
      const sw = new THREE.Mesh(new THREE.BoxGeometry(640, 0.24, 2.2), sideMat);
      sw.position.set(0, 0.12, i + off);
      sw.receiveShadow = true;
      scene.add(sw);
    });

    for (let x = -300; x <= 300; x += 12) {
      if (Math.abs(x % STEP) < 7) continue;
      const d = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.03, 0.26), lineMat);
      d.position.set(x, 0.17, i);
      scene.add(d);
    }

    const rV = new THREE.Mesh(new THREE.BoxGeometry(10, 0.16, 640), roadMat);
    rV.position.set(i, 0.08, 0);
    rV.receiveShadow = true;
    scene.add(rV);

    [-6.1, 6.1].forEach(off => {
      const sw = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.24, 640), sideMat);
      sw.position.set(i + off, 0.12, 0);
      sw.receiveShadow = true;
      scene.add(sw);
    });

    for (let z = -300; z <= 300; z += 12) {
      if (Math.abs(z % STEP) < 7) continue;
      const d = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.03, 4.5), lineMat);
      d.position.set(i, 0.17, z);
      scene.add(d);
    }

    // Zebra cross
    if (Math.abs(i) <= 120) {
      for (let k = -3.2; k <= 3.2; k += 1.6) {
        const c1 = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.03, 8.4), whiteMat);
        c1.position.set(i + k, 0.18, 0);
        scene.add(c1);
        const c2 = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.03, 0.65), whiteMat);
        c2.position.set(0, 0.18, i + k);
        scene.add(c2);
      }
    }
  }

  // Buildings
  for (let bx = -160; bx <= 120; bx += STEP) {
    for (let bz = -160; bz <= 120; bz += STEP) {
      const cx = bx + 20, cz = bz + 20;
      if (Math.hypot(cx, cz) < 22) continue;
      if (Math.hypot(cx + 70, cz + 70) < 26) continue;
      if (Math.random() < 0.1) continue;

      const sub = Math.random() < 0.55 ? 1 : 2;
      for (let s = 0; s < sub; s++) {
        const w = sub === 1 ? 16 + Math.random() * 4 : 8 + Math.random() * 2;
        const d = 14 + Math.random() * 4;
        const h = 11 + Math.random() * 44;
        const tex = buildingTextures[Math.floor(Math.random() * buildingTextures.length)];
        const mat = new THREE.MeshStandardMaterial({
          map: tex, roughness: 0.78, metalness: 0.08,
          emissive: 0x2a1a0e, emissiveIntensity: 0.18
        });
        const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        const off = sub === 1 ? 0 : (s === 0 ? -5.5 : 5.5);
        b.position.set(cx + (sub === 1 ? 0 : off), h / 2, cz + (Math.random() - 0.5) * 2);
        b.castShadow = true;
        b.receiveShadow = true;
        scene.add(b);

        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.6, 0.6, d + 0.6),
          new THREE.MeshStandardMaterial({ color: 0x2e3138, roughness: 0.88 })
        );
        cap.position.set(b.position.x, h + 0.3, b.position.z);
        cap.castShadow = true;
        scene.add(cap);

        // Antenna on tall buildings
        if (h > 32 && Math.random() < 0.6) {
          const ant = new THREE.Mesh(
            new THREE.CylinderGeometry(0.05, 0.08, 5, 5),
            shared.metalDark
          );
          ant.position.set(b.position.x, h + 3.1, b.position.z);
          scene.add(ant);
          const tip = new THREE.Mesh(
            new THREE.SphereGeometry(0.14, 6, 6),
            new THREE.MeshBasicMaterial({ color: 0xff4433 })
          );
          tip.position.set(b.position.x, h + 5.6, b.position.z);
          scene.add(tip);
        }
      }
    }
  }

  // Trees
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x55361b, roughness: 0.9 });
  const leafMat1 = new THREE.MeshStandardMaterial({ color: 0x2a6e2f, roughness: 0.86 });
  const leafMat2 = new THREE.MeshStandardMaterial({ color: 0x397f3c, roughness: 0.86 });
  for (let i = 0; i < 115; i++) {
    let x, z;
    if (i < 42) {
      const a = Math.random() * Math.PI * 2;
      const r = 25 + Math.random() * 45;
      x = -70 + Math.cos(a) * r;
      z = -70 + Math.sin(a) * r;
    } else {
      const a = Math.random() * Math.PI * 2;
      const r = 185 + Math.random() * 190;
      x = Math.cos(a) * r;
      z = Math.sin(a) * r;
    }
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.4, 3, 6), trunkMat);
    trunk.position.y = 1.5; trunk.castShadow = true; g.add(trunk);
    const c1 = new THREE.Mesh(new THREE.ConeGeometry(1.9, 3.5, 7), Math.random() < 0.5 ? leafMat1 : leafMat2);
    c1.position.y = 4.1; c1.castShadow = true; g.add(c1);
    const c2 = new THREE.Mesh(new THREE.ConeGeometry(1.35, 2.4, 7), leafMat2);
    c2.position.y = 5.6; c2.castShadow = true; g.add(c2);
    g.position.set(x, 0, z);
    scene.add(g);
  }

  // Street lamps with warm glow
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x282c32, roughness: 0.5, metalness: 0.6 });
  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff0c2, emissive: 0xffc866, emissiveIntensity: 1.6, roughness: 0.25
  });
  for (let i = -120; i <= 120; i += 40) {
    for (let j = -100; j <= 100; j += 50) {
      if (Math.abs(i) < 1 && Math.abs(j) < 1) continue;
      const lamp = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 6.5, 6), poleMat);
      pole.position.y = 3.25; pole.castShadow = true; lamp.add(pole);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.1, 0.12), poleMat);
      arm.position.set(0.6, 6.4, 0); lamp.add(arm);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.23, 8, 6), bulbMat);
      bulb.position.set(1.2, 6.25, 0); lamp.add(bulb);
      lamp.position.set(i + (Math.random() < 0.5 ? 6.2 : -6.2), 0, j);
      lamp.rotation.y = Math.random() < 0.5 ? 0 : Math.PI;
      scene.add(lamp);
    }
  }
}

// ================= HUMANOID RIG (2-SEGMENT LIMBS) =================
function createRig(opts = {}) {
  const shirtColor = opts.shirt ?? 0x3b5998;
  const pantsColor = opts.pants ?? 0x232733;

  const shirtMat = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.8 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pantsColor, roughness: 0.85 });
  const hairMat = new THREE.MeshStandardMaterial({ color: opts.hair ?? 0x1d1714, roughness: 0.92 });

  const root = new THREE.Group();
  const pelvis = new THREE.Group();
  pelvis.position.y = 0.88;
  root.add(pelvis);

  const pelvisMesh = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.26), pantsMat);
  pelvisMesh.castShadow = true;
  pelvis.add(pelvisMesh);

  const torso = new THREE.Group();
  torso.position.y = 0.11;
  pelvis.add(torso);

  const torsoMesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.58, 0.29), shirtMat);
  torsoMesh.position.y = 0.29;
  torsoMesh.castShadow = true;
  torso.add(torsoMesh);

  // Chest rig / belt detail
  const belt = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.07, 0.31), shared.gunGrip);
  belt.position.y = 0.03;
  torso.add(belt);

  const head = new THREE.Group();
  head.position.y = 0.6;
  torso.add(head);
  const headMesh = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.36), shared.skin);
  headMesh.position.y = 0.19;
  headMesh.castShadow = true;
  head.add(headMesh);
  const hair = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.12, 0.38), hairMat);
  hair.position.y = 0.37;
  head.add(hair);

  // ARMS (Upper + Forearm)
  function makeArm(side) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.33, 0.5, 0);
    torso.add(shoulder);

    const upper = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.32, 0.16), shirtMat);
    upper.position.y = -0.16;
    upper.castShadow = true;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.y = -0.32;
    shoulder.add(elbow);

    const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.3, 0.145), shared.skin);
    forearm.position.y = -0.15;
    forearm.castShadow = true;
    elbow.add(forearm);

    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.13, 0.14), shared.skin);
    hand.position.y = -0.33;
    elbow.add(hand);

    return { shoulder, elbow };
  }

  const armL = makeArm(-1);
  const armR = makeArm(1);

  // LEGS (Thigh + Calf + Shoe)
  function makeLeg(side) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.14, -0.06, 0);
    pelvis.add(hip);

    const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.38, 0.21), pantsMat);
    thigh.position.y = -0.19;
    thigh.castShadow = true;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.38;
    hip.add(knee);

    const calf = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.36, 0.19), pantsMat);
    calf.position.y = -0.18;
    calf.castShadow = true;
    knee.add(calf);

    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.11, 0.28), shared.shoe);
    shoe.position.set(0, -0.39, 0.045);
    knee.add(shoe);

    return { hip, knee };
  }

  const legL = makeLeg(-1);
  const legR = makeLeg(1);

  return {
    root, pelvis, torso, head,
    armL, armR, legL, legR,
    phase: Math.random() * Math.PI * 2,
    shootKick: 0,
    state: {
      armLx: 0, armRx: 0, elbowL: 0, elbowR: 0,
      hipLx: 0, hipRx: 0, kneeL: 0, kneeR: 0,
      torsoY: 0.29, torsoRotX: 0, torsoRotY: 0
    }
  };
}

function animateRig(rig, dt, params = {}) {
  const speed = params.speed || 0;
  const aiming = params.aiming || false;
  const shooting = params.shooting || false;
  const jump = params.jump || false;
  const panic = params.panic || false;
  const t = performance.now() * 0.001;

  const moving = speed > 0.15;
  if (moving) {
    const freq = panic ? 11.5 : (3.8 + Math.min(speed, 14) * 0.95);
    rig.phase += dt * freq;
  }
  const sw = moving ? Math.sin(rig.phase) : 0;
  const amp = moving ? Math.min(1.05, 0.32 + speed * 0.085) : 0;

  // Idle breathing
  const breath = Math.sin(t * 1.9 + rig.phase) * 0.012;

  let tgt = {
    hipLx: sw * amp,
    hipRx: -sw * amp,
    kneeL: moving ? Math.max(0, -Math.cos(rig.phase) * 0.85 * amp) + 0.06 : 0.04,
    kneeRx: moving ? Math.max(0, Math.cos(rig.phase) * 0.85 * amp) + 0.06 : 0.04,
    armLx: -sw * amp * 0.75 + (panic ? -1.1 : 0),
    armRx: sw * amp * 0.75 + (panic ? -1.1 : 0),
    elbowL: moving ? -0.35 - Math.abs(sw) * 0.3 : -0.14,
    elbowR: moving ? -0.35 - Math.abs(sw) * 0.3 : -0.14,
    torsoY: 0.29 + breath + (moving ? Math.abs(Math.sin(rig.phase * 2)) * 0.026 : 0),
    torsoRotX: moving ? 0.06 + speed * 0.008 : 0,
    torsoRotY: moving ? sw * 0.07 : 0
  };

  if (jump) {
    tgt.hipLx = -0.55;
    tgt.hipRx = -0.35;
    tgt.kneeL = 0.95;
    tgt.kneeR = 0.75;
    tgt.armLx = -1.2;
    tgt.armRx = -1.1;
    tgt.elbowL = -0.5;
    tgt.elbowR = -0.5;
  }

  if (aiming) {
    tgt.armLx = -1.32;
    tgt.armRx = -1.32;
    tgt.elbowL = -0.42;
    tgt.elbowR = -0.42;
  }

  if (shooting) {
    rig.shootKick = Math.min(1, rig.shootKick + 0.9);
  }
  rig.shootKick = Math.max(0, rig.shootKick - dt * 8.5);

  const kick = rig.shootKick;
  if (aiming || kick > 0.02) {
    tgt.armLx -= kick * 0.16;
    tgt.armRx -= kick * 0.16;
  }

  const s = rig.state;
  const k = Math.min(1, dt * 16);
  s.hipLx = THREE.MathUtils.lerp(s.hipLx, tgt.hipLx, k);
  s.hipRx = THREE.MathUtils.lerp(s.hipRx, tgt.hipRx, k);
  s.kneeL = THREE.MathUtils.lerp(s.kneeL, tgt.kneeL, k);
  s.kneeR = THREE.MathUtils.lerp(s.kneeR, tgt.kneeR, k);
  s.armLx = THREE.MathUtils.lerp(s.armLx, tgt.armLx, k);
  s.armRx = THREE.MathUtils.lerp(s.armRx, tgt.armRx, k);
  s.elbowL = THREE.MathUtils.lerp(s.elbowL, tgt.elbowL, k);
  s.elbowR = THREE.MathUtils.lerp(s.elbowR, tgt.elbowR, k);
  s.torsoY = THREE.MathUtils.lerp(s.torsoY, tgt.torsoY, k);
  s.torsoRotX = THREE.MathUtils.lerp(s.torsoRotX, tgt.torsoRotX, k);
  s.torsoRotY = THREE.MathUtils.lerp(s.torsoRotY, tgt.torsoRotY, k);

  rig.legL.hip.rotation.x = s.hipLx;
  rig.legR.hip.rotation.x = s.hipRx;
  rig.legL.knee.rotation.x = s.kneeL;
  rig.legR.knee.rotation.x = s.kneeR;
  rig.armL.shoulder.rotation.x = s.armLx;
  rig.armR.shoulder.rotation.x = s.armRx;
  rig.armL.shoulder.rotation.z = aiming ? -0.22 : -0.06;
  rig.armR.shoulder.rotation.z = aiming ? 0.22 : 0.06;
  rig.armL.elbow.rotation.x = s.elbowL;
  rig.armR.elbow.rotation.x = s.elbowR;
  rig.torso.position.y = s.torsoY;
  rig.torso.rotation.x = s.torsoRotX;
  rig.torso.rotation.y = s.torsoRotY;
}

// ================= RAGDOLL =================
function ragdollifyRig(rig, impulseDir, power = 8) {
  rig.root.updateMatrixWorld(true);
  const parts = [
    { obj: rig.head, r: 0.2 },
    { obj: rig.armL.shoulder, r: 0.22 },
    { obj: rig.armR.shoulder, r: 0.22 },
    { obj: rig.armL.elbow, r: 0.2 },
    { obj: rig.armR.elbow, r: 0.2 },
    { obj: rig.legL.hip, r: 0.26 },
    { obj: rig.legR.hip, r: 0.26 },
    { obj: rig.legL.knee, r: 0.24 },
    { obj: rig.legR.knee, r: 0.24 },
    { obj: rig.torso, r: 0.34 },
    { obj: rig.pelvis, r: 0.26 }
  ];
  parts.forEach(p => scene.attach(p.obj));
  scene.remove(rig.root);

  const dir = impulseDir ? impulseDir.clone().normalize() : new THREE.Vector3(0, 1, 0);
  parts.forEach(p => {
    const r = 0.65 + Math.random() * 0.85;
    const v = dir.clone().multiplyScalar(power * r);
    v.y += 2.4 + Math.random() * 2.8;
    v.x += (Math.random() - 0.5) * 2.8;
    v.z += (Math.random() - 0.5) * 2.8;
    ragdolls.push({
      obj: p.obj,
      vel: v,
      angVel: new THREE.Vector3(
        (Math.random() - 0.5) * 13,
        (Math.random() - 0.5) * 13,
        (Math.random() - 0.5) * 13
      ),
      radius: p.r,
      life: 5 + Math.random() * 1.4,
      settled: false,
      sink: 0
    });
  });
}

function updateRagdolls(dt) {
  for (let i = ragdolls.length - 1; i >= 0; i--) {
    const r = ragdolls[i];
    r.life -= dt;
    if (r.life <= 0) {
      scene.remove(r.obj);
      ragdolls.splice(i, 1);
      continue;
    }
    if (!r.settled) {
      r.vel.y -= 23 * dt;
      r.obj.position.addScaledVector(r.vel, dt);
      r.obj.rotation.x += r.angVel.x * dt;
      r.obj.rotation.y += r.angVel.y * dt;
      r.obj.rotation.z += r.angVel.z * dt;

      const floor = Math.max(0.11, r.radius * 0.52);
      if (r.obj.position.y < floor) {
        r.obj.position.y = floor;
        if (Math.abs(r.vel.y) > 1.15) {
          r.vel.y *= -0.34;
          r.vel.x *= 0.72;
          r.vel.z *= 0.72;
          r.angVel.multiplyScalar(0.55);
        } else {
          r.vel.set(0, 0, 0);
          r.angVel.set(0, 0, 0);
          r.settled = true;
        }
      }
      r.obj.position.x = THREE.MathUtils.clamp(r.obj.position.x, -490, 490);
      r.obj.position.z = THREE.MathUtils.clamp(r.obj.position.z, -490, 490);
    } else if (r.life < 1.3) {
      r.sink += dt * 0.55;
      r.obj.position.y -= dt * 0.55;
      if (r.sink > 1.25) {
        scene.remove(r.obj);
        ragdolls.splice(i, 1);
      }
    }
  }
}

// ================= LOCAL PLAYER =================
function buildLocalPlayer() {
  localRig = createRig({ shirt: 0x274690, pants: 0x1f232d, hair: 0x191512 });
  localRig.root.visible = false;
  scene.add(localRig.root);

  localPlayer = {
    velocity: new THREE.Vector3(),
    speed: 9.5,
    sprintSpeed: 14.5,
    onGround: true,
    shootCooldown: 0
  };
}

// ================= VIEWMODEL (GUN + HANDS) =================
function buildViewmodel() {
  viewRoot = new THREE.Group();
  viewRoot.position.set(0.17, -0.17, -0.34);
  viewRoot.rotation.y = 0.08;
  viewRoot.rotation.x = 0.02;
  camera.add(viewRoot);

  // Light khusus gun supaya tidak hitam
  const gunLight = new THREE.PointLight(0xffd2a6, 1.4, 1.6, 2);
  gunLight.position.set(0.1, 0.15, 0.1);
  viewRoot.add(gunLight);

  const gun = new THREE.Group();
  viewRoot.add(gun);

  // Receiver
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.068, 0.25), shared.gunBody);
  receiver.position.set(0, 0, -0.06);
  gun.add(receiver);

  // Rail
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.016, 0.22), shared.metalDark);
  rail.position.set(0, 0.043, -0.06);
  gun.add(rail);

  // Handguard
  const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.048, 0.15), shared.gunGrip);
  handguard.position.set(0, 0.006, -0.245);
  gun.add(handguard);

  // Barrel
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.2, 8), shared.metalLight);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.012, -0.385);
  gun.add(barrel);

  // Muzzle brake
  const brake = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.055, 8), shared.metalDark);
  brake.rotation.x = Math.PI / 2;
  brake.position.set(0, 0.012, -0.47);
  gun.add(brake);

  // Stock
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.062, 0.14), shared.gunGrip);
  stock.position.set(0, -0.008, 0.13);
  gun.add(stock);

  // Grip
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.085, 0.042), shared.gunGrip);
  grip.position.set(0, -0.068, 0.045);
  grip.rotation.x = 0.26;
  gun.add(grip);

  // Magazine
  viewMag = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.13, 0.052), shared.metalDark);
  viewMag.position.set(0, -0.092, -0.075);
  viewMag.rotation.x = -0.12;
  gun.add(viewMag);

  // Bolt/charging handle
  viewBolt = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.014, 0.05), shared.metalLight);
  viewBolt.position.set(0.032, 0.018, -0.03);
  gun.add(viewBolt);

  // Rear sight + front sight
  const rearSight = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.022, 0.02), shared.metalDark);
  rearSight.position.set(0, 0.06, 0.03);
  gun.add(rearSight);
  const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.028, 0.016), shared.metalDark);
  frontSight.position.set(0, 0.062, -0.31);
  gun.add(frontSight);
  const sightDot = new THREE.Mesh(
    new THREE.SphereGeometry(0.0038, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xff3344 })
  );
  sightDot.position.set(0, 0.078, 0.03);
  gun.add(sightDot);

  // Hands & Forearms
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

  // Muzzle flash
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

  muzzleLight = new THREE.PointLight(0xffbb55, 0, 9, 2);
  muzzleLight.position.set(0, 0.012, -0.52);
  gun.add(muzzleLight);
}

function updateViewmodel(dt) {
  if (!viewRoot) return;
  viewRoot.visible = !inVehicle && !dead;

  // ADS state
  adsActive = (adsRequested || touchAds) && !inVehicle && !dead && !reloading;
  adsLerp += ((adsActive ? 1 : 0) - adsLerp) * Math.min(1, dt * 13);

  // Recoil recover
  recoil = Math.max(0, recoil - dt * 9.2);
  lookDeltaX *= 0.84;
  lookDeltaY *= 0.84;

  // Reload
  if (reloading) {
    reloadTimer -= dt;
    const p = 1 - reloadTimer / reloadDuration;
    reloadAnim = Math.sin(THREE.MathUtils.clamp(p, 0, 1) * Math.PI);
    if (reloadTimer <= 0) {
      const need = magSize - ammo;
      const take = Math.min(need, ammoReserve);
      ammo += take;
      ammoReserve -= take;
      reloading = false;
      reloadAnim = 0;
      updateHUD();
      toast('✅ Reload selesai');
    }
  } else {
    reloadAnim = 0;
  }

  const bobX = Math.sin(playerBob) * 0.0045 * (1 - adsLerp * 0.7);
  const bobY = Math.abs(Math.sin(playerBob * 2)) * 0.0045 * (1 - adsLerp * 0.7);

  // Hip position vs ADS position
  const hipX = 0.17, hipY = -0.17, hipZ = -0.34;
  const adsX = 0.0, adsY = -0.098, adsZ = -0.27;

  const baseX = THREE.MathUtils.lerp(hipX, adsX, adsLerp);
  const baseY = THREE.MathUtils.lerp(hipY, adsY, adsLerp);
  const baseZ = THREE.MathUtils.lerp(hipZ, adsZ, adsLerp);

  const targetX = baseX + bobX - Math.max(-0.028, Math.min(0.028, lookDeltaX * 0.00012));
  const targetY = baseY - bobY + Math.max(-0.028, Math.min(0.028, lookDeltaY * 0.00012))
    - reloadAnim * 0.11;
  const targetZ = baseZ + recoil * 0.028;

  viewRoot.position.x += (targetX - viewRoot.position.x) * Math.min(1, dt * 15);
  viewRoot.position.y += (targetY - viewRoot.position.y) * Math.min(1, dt * 15);
  viewRoot.position.z += (targetZ - viewRoot.position.z) * Math.min(1, dt * 22);

  viewRoot.rotation.x = recoil * 0.09 + reloadAnim * 0.45;
  viewRoot.rotation.z = reloadAnim * 0.32;
  viewRoot.rotation.y = THREE.MathUtils.lerp(0.08, 0, adsLerp) -
    Math.max(-0.035, Math.min(0.035, lookDeltaX * 0.00015));

  // Magazine reload motion
  if (viewMag) {
    viewMag.position.y = -0.092 - reloadAnim * 0.13;
    viewMag.rotation.z = reloadAnim * 0.42;
  }
  if (viewBolt) {
    viewBolt.position.z = -0.03 + recoil * 0.028;
  }

  // Muzzle flash decay
  if (muzzleFlashMesh) {
    const m = muzzleFlashMesh.userData.mat;
    m.opacity = Math.max(0, m.opacity - dt * 16);
    muzzleLight.intensity = Math.max(0, muzzleLight.intensity - dt * 42);
  }

  // Crosshair state
  const ch = document.getElementById('crosshair');
  if (ch) {
    ch.classList.toggle('fire', recoil > 0.35);
    ch.classList.toggle('ads', adsActive);
  }

  // FOV update
  const targetFov = inVehicle
    ? 75 + Math.min(10, Math.abs(inVehicle.speed) * 0.35)
    : THREE.MathUtils.lerp(75, 54, adsLerp);
  camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 10);
  camera.updateProjectionMatrix();
}

// ================= AUDIO =================
function playSynth(type) {
  if (!audioCtx) return;
  try {
    const now = audioCtx.currentTime;
    if (type === 'shot') {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(430, now);
      osc.frequency.exponentialRampToValueAtTime(55, now + 0.09);
      gain.gain.setValueAtTime(0.13, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(now); osc.stop(now + 0.12);
    } else if (type === 'reload') {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.setValueAtTime(160, now + 0.08);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(now); osc.stop(now + 0.16);
    } else if (type === 'explosion') {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(28, now + 0.45);
      gain.gain.setValueAtTime(0.25, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(now); osc.stop(now + 0.5);
    } else if (type === 'horn') {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(310, now);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(now); osc.stop(now + 0.35);
    } else if (type === 'hit') {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(320, now + 0.06);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(now); osc.stop(now + 0.08);
    }
  } catch (e) {}
}

// ================= VEHICLES =================
function createVehicle(x, z, color, yawRot = 0) {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.28, metalness: 0.55 });
  const darkMat = shared.gunGrip;

  const chassis = new THREE.Group();
  group.add(chassis);

  const body = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.72, 4.4), bodyMat);
  body.position.y = 0.72;
  body.castShadow = true;
  body.receiveShadow = true;
  chassis.add(body);

  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(1.75, 0.62, 2.0),
    new THREE.MeshStandardMaterial({ color: 0x1a222c, roughness: 0.12, metalness: 0.78 })
  );
  cabin.position.set(0, 1.35, -0.15);
  cabin.castShadow = true;
  chassis.add(cabin);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.08, 1.7), bodyMat);
  roof.position.set(0, 1.68, -0.15);
  chassis.add(roof);

  const bumperF = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.2, 0.22), darkMat);
  bumperF.position.set(0, 0.48, 2.28);
  chassis.add(bumperF);
  const bumperR = bumperF.clone();
  bumperR.position.z = -2.28;
  chassis.add(bumperR);

  const headMat = new THREE.MeshStandardMaterial({
    color: 0xffffdd, emissive: 0xffe9a0, emissiveIntensity: 1.2, roughness: 0.2
  });
  [-0.65, 0.65].forEach(hx => {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.16, 0.08), headMat);
    hl.position.set(hx, 0.78, 2.22);
    chassis.add(hl);
  });

  const tailMat = new THREE.MeshStandardMaterial({
    color: 0x881111, emissive: 0xff2222, emissiveIntensity: 0.6, roughness: 0.3
  });
  [-0.68, 0.68].forEach(tx => {
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.13, 0.07), tailMat);
    tl.position.set(tx, 0.78, -2.22);
    chassis.add(tl);
  });

  // Wheels
  const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.28, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheels = [];
  const defs = [
    { x: -1.05, z: 1.45, front: true },
    { x: 1.05, z: 1.45, front: true },
    { x: -1.05, z: -1.45, front: false },
    { x: 1.05, z: -1.45, front: false }
  ];
  defs.forEach(d => {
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
    group, chassis, wheels, tailMat, bodyMat,
    speed: 0, maxSpeed: 29, accel: 21, brake: 34, rotSpeed: 2.3,
    steer: 0, occupied: false, bobPhase: Math.random() * 6
  };
  vehicles.push(v);
  return v;
}

function spawnVehicles() {
  const defs = [
    [14, 16, 0xd63b3b, Math.PI], [-15, 26, 0x2f6fd6, 0], [26, -18, 0x35b55a, Math.PI / 2],
    [-26, -22, 0xe0a82e, -Math.PI / 2], [58, 14, 0x8c3fd6, Math.PI], [-58, 16, 0x26b5b5, 0],
    [14, 62, 0xd67a26, -Math.PI / 2], [-14, -62, 0xcccccc, Math.PI / 2],
    [42, -14, 0x333333, Math.PI], [-42, -14, 0xe6e6e6, 0]
  ];
  defs.forEach(([x, z, c, r]) => createVehicle(x, z, c, r));
}

function findNearVehicle() {
  let closest = null, minDist = 4.4;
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
  if (viewRoot) viewRoot.visible = true;
  inVehicle = null;
}

function updateVehicle(dt) {
  const v = inVehicle;
  let fwd = joyVec.y, steerIn = joyVec.x;
  if (!isTouchDevice) {
    if (keys['w']) fwd = 1;
    else if (keys['s']) fwd = -1;
    if (keys['d']) steerIn = 1;
    else if (keys['a']) steerIn = -1;
  }

  if (fwd > 0.05) v.speed += v.accel * dt * fwd;
  else if (fwd < -0.05) v.speed += v.brake * dt * fwd;
  else v.speed *= Math.pow(0.965, dt * 60);
  v.speed = THREE.MathUtils.clamp(v.speed, -v.maxSpeed * 0.45, v.maxSpeed);

  v.steer = THREE.MathUtils.lerp(v.steer, steerIn, Math.min(1, dt * 10));

  if (Math.abs(v.speed) > 0.4) {
    const dir = v.speed > 0 ? 1 : -1;
    v.group.rotation.y -= v.steer * v.rotSpeed * dt * dir * Math.min(1, Math.abs(v.speed) / 6);
  }

  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(v.group.quaternion);
  v.group.position.addScaledVector(forward, v.speed * dt);
  v.group.position.x = THREE.MathUtils.clamp(v.group.position.x, -480, 480);
  v.group.position.z = THREE.MathUtils.clamp(v.group.position.z, -480, 480);

  // Wheel spin + steering
  v.wheels.forEach(w => {
    if (w.front) w.pivot.rotation.y = v.steer * 0.45;
    w.mesh.rotation.x += (v.speed * dt) / 0.38;
  });

  // Suspension bob & roll
  v.bobPhase += dt * (2 + Math.abs(v.speed) * 0.45);
  v.chassis.position.y = Math.sin(v.bobPhase) * 0.012 * Math.min(1, Math.abs(v.speed) / 8);
  v.chassis.rotation.x = THREE.MathUtils.lerp(v.chassis.rotation.x, -fwd * 0.035, Math.min(1, dt * 8));
  v.chassis.rotation.z = THREE.MathUtils.lerp(
    v.chassis.rotation.z, -v.steer * Math.min(0.075, Math.abs(v.speed) * 0.0038), Math.min(1, dt * 8)
  );

  // Brake light
  v.tailMat.emissiveIntensity = fwd < -0.05 || (fwd === 0 && Math.abs(v.speed) < 0.2) ? 2.2 : 0.6;

  localRig.root.position.copy(v.group.position);
  localRig.root.rotation.y = v.group.rotation.y;

  const seatOffset = new THREE.Vector3(0.32, 1.38, 0.15).applyQuaternion(v.group.quaternion);
  camera.position.copy(v.group.position).add(seatOffset);
  camera.rotation.order = 'YXZ';
  camera.rotation.y = yaw;
  camera.rotation.x = pitch;
  camera.rotation.z = 0;

  if (mode === 'online' && socket && socket.connected) {
    socket.emit('move', {
      x: v.group.position.x, y: v.group.position.y, z: v.group.position.z,
      yaw: v.group.rotation.y + yaw, inVehicle: true
    });
  }
}

// ================= NPCs =================
function spawnNPCs() {
  const shirtColors = [0xcc5555, 0x5588cc, 0x55aa66, 0xddaa44, 0x9a66cc, 0xdd8844, 0x777788];
  for (let i = 0; i < 20; i++) {
    const rig = createRig({
      shirt: shirtColors[i % shirtColors.length],
      pants: 0x232733,
      hair: Math.random() < 0.5 ? 0x191512 : 0x4a3520
    });
    rig.root.position.set(
      (Math.floor(Math.random() * 12) - 6) * 40 + (Math.random() < 0.5 ? 6.2 : -6.2),
      0,
      (Math.random() * 2 - 1) * 140
    );
    rig.root.rotation.y = Math.random() * Math.PI * 2;
    scene.add(rig.root);
    npcs.push({
      rig,
      hp: 60,
      alive: true,
      speed: 2.2 + Math.random() * 2.4,
      dir: Math.random() < 0.5 ? 1 : -1,
      moveAxis: Math.random() < 0.5 ? 'z' : 'x',
      home: rig.root.position.clone(),
      range: 35 + Math.random() * 45,
      panicTimer: 0
    });
  }
}

function updateNPCs(dt) {
  const lPos = localRig.root.position;
  for (const n of npcs) {
    if (!n.alive) continue;
    const pos = n.rig.root.position;

    if (n.panicTimer > 0) {
      n.panicTimer -= dt;
      const away = pos.clone().sub(lPos);
      away.y = 0;
      const dist = away.length();
      if (dist > 0.01) {
        away.normalize();
        pos.addScaledVector(away, 5.4 * dt);
        n.rig.root.rotation.y = Math.atan2(away.x, away.z);
      }
      animateRig(n.rig, dt, { speed: 5.4, panic: true });
      pos.x = THREE.MathUtils.clamp(pos.x, -450, 450);
      pos.z = THREE.MathUtils.clamp(pos.z, -450, 450);
      continue;
    }

    if (n.moveAxis === 'z') {
      pos.z += n.dir * n.speed * dt;
      if (Math.abs(pos.z - n.home.z) > n.range) n.dir *= -1;
      n.rig.root.rotation.y = n.dir > 0 ? 0 : Math.PI;
    } else {
      pos.x += n.dir * n.speed * dt;
      if (Math.abs(pos.x - n.home.x) > n.range) n.dir *= -1;
      n.rig.root.rotation.y = n.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    }
    animateRig(n.rig, dt, { speed: n.speed, aiming: false });
  }
}

function panicNearbyNPCs(origin, radius = 24) {
  npcs.forEach(n => {
    if (!n.alive) return;
    if (n.rig.root.position.distanceTo(origin) < radius) {
      n.panicTimer = 5 + Math.random() * 3;
    }
  });
}

// ================= BARRELS & CRATES =================
function spawnBarrelsAndProps() {
  const barrelGeo = new THREE.CylinderGeometry(0.42, 0.42, 1.15, 12);
  const bandGeo = new THREE.CylinderGeometry(0.435, 0.435, 0.14, 12);
  const positions = [
    [18, 14], [19.3, 14.4], [-18, 20], [50, -16], [-52, -18],
    [12, 58], [-12, -56], [34, 34], [-34, 36], [70, 18],
    [-70, -24], [22, -60], [-24, 62]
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
  for (let i = 0; i < 24; i++) {
    const x = (Math.floor(Math.random() * 10) - 5) * 40 + (Math.random() - 0.5) * 14;
    const z = (Math.floor(Math.random() * 10) - 5) * 40 + (Math.random() - 0.5) * 14;
    if (Math.hypot(x, z) < 10) continue;
    const c = new THREE.Mesh(crateGeo, shared.crate);
    c.position.set(x, 0.6, z);
    c.rotation.y = Math.random() * Math.PI;
    c.castShadow = true; c.receiveShadow = true;
    scene.add(c);
    if (Math.random() < 0.3) {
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
  panicNearbyNPCs(pos, 28);

  const light = new THREE.PointLight(0xff8833, 9, 24, 2);
  light.position.copy(pos).add(new THREE.Vector3(0, 1.2, 0));
  scene.add(light);
  setTimeout(() => scene.remove(light), 200);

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
  if (pd < 9) {
    const dmg = (1 - pd / 9) * 55;
    damageLocalPlayer(dmg, pos.clone().sub(localRig.root.position).normalize());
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
  for (let i = 0; i < 26; i++) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.22, 0.22),
      new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0xffaa33 : 0xff4422 })
    );
    mesh.position.copy(pos).add(new THREE.Vector3(
      (Math.random() - 0.5) * 0.8,
      0.6 + Math.random() * 0.8,
      (Math.random() - 0.5) * 0.8
    ));
    scene.add(mesh);
    particles.push({
      mesh,
      vel: new THREE.Vector3(
        (Math.random() - 0.5) * 13,
        4 + Math.random() * 11,
        (Math.random() - 0.5) * 13
      ),
      life: 0.7 + Math.random() * 0.5,
      spin: 6
    });
  }
}

// ================= PICKUPS =================
function spawnPickups() {
  const defs = [
    [10, 10, 'health'], [-10, -10, 'ammo'], [40, 8, 'health'],
    [-40, 20, 'ammo'], [8, -42, 'ammo'], [-8, 44, 'health'],
    [80, -20, 'ammo'], [-80, 40, 'health']
  ];
  defs.forEach(([x, z, kind]) => createPickup(x, z, kind));
}

function createPickup(x, z, kind) {
  const color = kind === 'health' ? 0x38d96c : 0x3fa9f5;
  const g = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.BoxGeometry(0.7, 0.32, 0.7),
    new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.4, roughness: 0.4 })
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
}

function updatePickups(dt) {
  const pPos = localRig.root.position;
  pickups.forEach(p => {
    if (!p.active) {
      p.respawn -= dt;
      if (p.respawn <= 0) {
        p.active = true;
        p.group.visible = true;
      }
      return;
    }
    p.group.rotation.y += dt * 1.6;
    p.group.position.y = Math.sin(performance.now() * 0.003 + p.x) * 0.08;
    if (!dead && pPos.distanceTo(p.group.position) < 1.7 && !inVehicle) {
      if (p.kind === 'health' && hp >= 100) return;
      if (p.kind === 'ammo' && ammoReserve >= 300) return;
      if (p.kind === 'health') {
        hp = Math.min(100, hp + 50);
        toast('❤️ +50 HP');
      } else {
        ammoReserve = Math.min(300, ammoReserve + 60);
        toast('📦 +60 Ammo');
      }
      p.active = false;
      p.group.visible = false;
      p.respawn = 18;
      updateHUD();
    }
  });
}

// ================= SHOOTING =================
function startReload() {
  if (reloading || ammo >= magSize || ammoReserve <= 0 || dead || inVehicle) return;
  reloading = true;
  reloadTimer = reloadDuration;
  playSynth('reload');
  updateHUD();
}

function ejectCasing() {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.006, 0.006, 0.022, 6),
    shared.barrelBand
  );
  mesh.position.copy(camera.position);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  mesh.position.addScaledVector(fwd, 0.4).addScaledVector(right, 0.16).addScaledVector(up, -0.08);
  scene.add(mesh);
  casings.push({
    mesh,
    vel: right.clone().multiplyScalar(2.4 + Math.random()).addScaledVector(up, 1.8 + Math.random()).addScaledVector(fwd, -0.4),
    angVel: new THREE.Vector3(Math.random() * 18, Math.random() * 18, Math.random() * 18),
    life: 2.2
  });
}

function shoot() {
  if (dead || reloading || localPlayer.shootCooldown > 0 || inVehicle) return;
  if (ammo <= 0) {
    startReload();
    return;
  }
  ammo--;
  localPlayer.shootCooldown = adsActive ? 0.125 : 0.14;
  recoil = Math.min(1.45, recoil + (adsActive ? 0.62 : 0.86));
  pitch += adsActive ? 0.009 : 0.015;
  pitch = Math.min(1.5, pitch);
  playSynth('shot');
  ejectCasing();

  if (muzzleFlashMesh) {
    muzzleFlashMesh.userData.mat.opacity = 1;
    muzzleFlashMesh.rotation.z = Math.random() * Math.PI;
    muzzleLight.intensity = 5;
  }

  panicNearbyNPCs(localRig.root.position, 26);

  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward);
  const start = camera.position.clone();

  const spread = adsActive ? 0.003 : 0.008;
  const aimDir = forward.clone();
  aimDir.x += (Math.random() - 0.5) * spread;
  aimDir.y += (Math.random() - 0.5) * spread;
  aimDir.z += (Math.random() - 0.5) * spread;
  aimDir.normalize();

  // Tracer
  const tracer = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.012, 0.85, 5),
    new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.85 })
  );
  tracer.position.copy(start).addScaledVector(aimDir, 1.05);
  tracer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), aimDir);
  scene.add(tracer);
  tracers.push({ mesh: tracer, life: 0.06 });

  // Hitscan
  let bestTarget = null, bestDist = 80, bestType = null;

  function checkCandidate(pos, headOffsetY, type, ref) {
    const targetPos = pos.clone();
    targetPos.y += headOffsetY;
    const to = targetPos.sub(start);
    const dist = to.length();
    if (dist > bestDist) return;
    const dot = to.normalize().dot(aimDir);
    const threshold = Math.max(0.93, 1 - 1.05 / Math.max(3, dist));
    if (dot > threshold) {
      bestDist = dist;
      bestTarget = ref;
      bestType = type;
    }
  }

  npcs.forEach(n => { if (n.alive) checkCandidate(n.rig.root.position, 1.15, 'npc', n); });
  policeOfficers.forEach(o => { if (o.alive) checkCandidate(o.rig.root.position, 1.15, 'officer', o); });
  barrels.forEach(b => checkCandidate(b.group.position, 0.6, 'barrel', b));
  remotePlayers.forEach((rp, id) => checkCandidate(rp.group.position, 1.1, 'remote', { id, rp }));

  const impactPoint = bestTarget
    ? start.clone().addScaledVector(aimDir, bestDist)
    : start.clone().addScaledVector(aimDir, 65);

  if (bestType === 'npc') {
    bestTarget.hp -= 35;
    spawnHitFX(impactPoint);
    showHitmarker();
    playSynth('hit');
    if (bestTarget.hp <= 0) killNPC(bestTarget, aimDir, 8.5);
  } else if (bestType === 'officer') {
    bestTarget.hp -= 35;
    spawnHitFX(impactPoint);
    showHitmarker();
    playSynth('hit');
    if (bestTarget.hp <= 0) killOfficer(bestTarget, 8.5);
  } else if (bestType === 'barrel') {
    bestTarget.hp -= 35;
    spawnHitFX(impactPoint);
    showHitmarker();
    if (bestTarget.hp <= 0) explodeBarrel(bestTarget);
  } else if (bestType === 'remote') {
    spawnHitFX(impactPoint);
    showHitmarker();
    playSynth('hit');
    if (mode === 'online' && socket && socket.connected) {
      socket.emit('hit', { targetId: bestTarget.id, damage: 30 });
    }
  } else {
    spawnHitFX(impactPoint);
  }

  if (mode === 'online' && socket && socket.connected) {
    socket.emit('shoot', {
      x: start.x, y: start.y, z: start.z,
      dx: aimDir.x, dy: aimDir.y, dz: aimDir.z
    });
  }
  updateHUD();
}

function showHitmarker() {
  const el = document.getElementById('hitmarker');
  if (!el) return;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 110);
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
      vel: new THREE.Vector3(
        (Math.random() - 0.5) * 4.5,
        Math.random() * 3.2,
        (Math.random() - 0.5) * 4.5
      ),
      life: 0.25 + Math.random() * 0.2,
      spin: 2
    });
  }
}

function updateTracersAndParticles(dt) {
  for (let i = tracers.length - 1; i >= 0; i--) {
    tracers[i].life -= dt;
    if (tracers[i].life <= 0) {
      scene.remove(tracers[i].mesh);
      tracers.splice(i, 1);
    }
  }
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    p.vel.y -= 12.5 * dt;
    p.mesh.position.addScaledVector(p.vel, dt);
    p.mesh.rotation.x += p.spin * dt;
    if (p.life <= 0) {
      scene.remove(p.mesh);
      particles.splice(i, 1);
    }
  }
  for (let i = casings.length - 1; i >= 0; i--) {
    const c = casings[i];
    c.life -= dt;
    c.vel.y -= 18 * dt;
    c.mesh.position.addScaledVector(c.vel, dt);
    c.mesh.rotation.x += c.angVel.x * dt;
    c.mesh.rotation.y += c.angVel.y * dt;
    if (c.mesh.position.y < 0.02) {
      c.mesh.position.y = 0.02;
      c.vel.set(0, 0, 0);
    }
    if (c.life <= 0) {
      scene.remove(c.mesh);
      casings.splice(i, 1);
    }
  }
  if (localPlayer && localPlayer.shootCooldown > 0) {
    localPlayer.shootCooldown -= dt;
  }
}

// ================= KILL / DEATH =================
function killNPC(n, dir, power) {
  n.alive = false;
  ragdollifyRig(n.rig, dir, power);
  money += 60;
  hp = Math.min(100, hp + 5);
  toast('💀 NPC +$60');
  checkKillMission();
}

function killOfficer(o, power) {
  o.alive = false;
  ragdollifyRig(o.rig, new THREE.Vector3(0, 1, 0), power);
  money += 80;
  toast('💀 Polisi +$80');
  checkKillMission();
}

function damageLocalPlayer(dmg, dir) {
  if (dead) return;
  hp -= dmg;
  const vig = document.getElementById('damage-vignette');
  const arrow = document.getElementById('damage-arrow');
  if (vig) {
    vig.classList.add('hit');
    setTimeout(() => vig.classList.remove('hit'), 170);
  }
  if (arrow && dir) {
    // Rotate arrow relative to camera yaw
    const angle = Math.atan2(dir.x, dir.z) - yaw;
    arrow.style.transform = `translate(-50%, -50%) rotate(${angle}rad)`;
    arrow.classList.add('show');
    clearTimeout(arrow._t);
    arrow._t = setTimeout(() => arrow.classList.remove('show'), 550);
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
  deadTimer = 2.3;
  if (inVehicle) exitVehicle();
  if (viewRoot) viewRoot.visible = false;
  document.getElementById('death-overlay').classList.remove('hidden');
  cameraRoll = 1.25;
  cameraDeathY = camera.position.y;
  playSynth('explosion');
}

function respawnLocal() {
  dead = false;
  hp = 100;
  money = Math.max(0, money - 100);
  wantedLevel = 0;
  wantedTimer = 0;
  policeUnits.forEach(p => scene.remove(p.group));
  policeUnits = [];
  policeOfficers.forEach(o => {
    if (o.alive) {
      ragdollifyRig(o.rig, new THREE.Vector3(0, 1, 0), 5);
      o.alive = false;
    }
  });
  policeOfficers = [];
  localRig.root.position.set(0, 0, 0);
  cameraRoll = 0;
  document.getElementById('death-overlay').classList.add('hidden');
  if (viewRoot) viewRoot.visible = true;
  toast('🔄 Respawn! -$100');
  updateHUD();
}

// ================= WANTED =================
function addWanted(stars) {
  wantedLevel = Math.min(5, wantedLevel + stars);
  wantedTimer = 28;
  updateHUD();
  spawnPolice();
  toast(`⭐ Wanted ${wantedLevel}`);
}

function spawnPolice() {
  policeUnits.forEach(p => scene.remove(p.group));
  policeUnits = [];

  for (let i = 0; i < wantedLevel; i++) {
    const angle = (i / Math.max(1, wantedLevel)) * Math.PI * 2;
    const dist = 65;
    const basePos = inVehicle ? inVehicle.group.position : localRig.root.position;
    const px = THREE.MathUtils.clamp(basePos.x + Math.cos(angle) * dist, -180, 180);
    const pz = THREE.MathUtils.clamp(basePos.z + Math.sin(angle) * dist, -180, 180);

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
      policeOfficers.forEach(o => {
        if (o.alive) {
          ragdollifyRig(o.rig, new THREE.Vector3(0, 1, 0), 4);
          o.alive = false;
        }
      });
      policeOfficers = [];
      toast('✅ Wanted hilang');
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
    if (dist < 4.2 && !dead) {
      damageLocalPlayer(14 * dt, dir.clone().normalize());
    }
  });

  policeOfficers.forEach(o => {
    if (!o.alive) return;
    const dir = new THREE.Vector3().subVectors(playerPos, o.rig.root.position);
    dir.y = 0;
    const dist = dir.length();
    if (dist > 15) {
      dir.normalize();
      const sp = 5.4;
      o.rig.root.position.addScaledVector(dir, sp * dt);
      o.rig.root.rotation.y = Math.atan2(dir.x, dir.z);
      animateRig(o.rig, dt, { speed: sp });
    } else {
      o.rig.root.rotation.y = Math.atan2(dir.x, dir.z);
      o.shootTimer -= dt;
      const isShooting = o.shootTimer < 0.25;
      animateRig(o.rig, dt, { speed: 0, aiming: true, shooting: isShooting });
      if (o.shootTimer <= 0 && !dead) {
        o.shootTimer = 0.95 + Math.random() * 0.7;
        const start = o.rig.root.position.clone().add(new THREE.Vector3(0, 1.32, 0));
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
  { id: 'm6', name: 'Bertahan Wanted & ke Zona Akhir', type: 'reach', target: new THREE.Vector3(-120, 0, 100), reward: 2500, radius: 8 }
];

function startMission(index = 0) {
  clearMissionMarkers();
  if (index >= MISSIONS.length) {
    currentMission = null;
    updateHUD('👑 Semua misi selesai!');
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
      new THREE.MeshBasicMaterial({
        color: 0x00ff88, transparent: true, opacity: 0.28, side: THREE.DoubleSide
      })
    );
    beam.position.copy(currentMission.target);
    beam.position.y = 22;
    scene.add(beam);
    missionMarkers.push(ring, beam);
  }
  updateHUD(`🎯 ${currentMission.name} (+$${currentMission.reward})`);
  toast(`Misi baru: ${currentMission.name}`);
}

function clearMissionMarkers() {
  missionMarkers.forEach(m => scene.remove(m));
  missionMarkers = [];
}

function completeMission() {
  if (!currentMission) return;
  money += currentMission.reward;
  updateHUD(`✅ Misi selesai! +$${currentMission.reward}`);
  toast(`✅ Misi selesai! +$${currentMission.reward}`);
  if (mode === 'online' && socket && socket.connected) {
    socket.emit('missionComplete', currentMission.id);
  }
  const nextIndex = currentMission.index + 1;
  clearMissionMarkers();
  currentMission = null;
  setTimeout(() => startMission(nextIndex), 1400);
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
    if (playerPos.distanceTo(currentMission.target) < currentMission.radius) {
      completeMission();
    }
  }
}

// ================= HUD & MINIMAP =================
function updateHUD(msg) {
  if (msg) document.getElementById('mission-bar').textContent = msg;
  document.getElementById('money').textContent = '$' + money;
  document.getElementById('hp').textContent = 'HP ' + Math.max(0, Math.round(hp));
  document.getElementById('ammo').textContent = reloading
    ? '↻ Reload...'
    : `🔫 ${ammo} / ${ammoReserve}`;
  document.getElementById('wanted').textContent = '⭐ ' + wantedLevel;
  document.getElementById('players').textContent = 'Pemain: ' + (1 + remotePlayers.size);

  const adsBtn = document.getElementById('btn-ads-toggle');
  if (adsBtn) adsBtn.classList.toggle('active', adsActive);

  const hint = document.getElementById('hint');
  if (hint) {
    if (isTouchDevice) {
      hint.textContent = inVehicle
        ? 'Joystick gas/setir | 🚗 keluar'
        : nearVehicle ? '🚗 naik mobil | 🔫 tembak | 🎯 ADS | ↻ reload'
        : 'Geser layar lihat | 🔫 tembak | 🎯 ADS | ↻ reload';
    } else {
      hint.textContent = inVehicle
        ? 'W/S gas/rem | A/D setir | F keluar | H klakson'
        : nearVehicle ? 'F masuk kendaraan | Klik tembak | Klik kanan ADS | R reload'
        : 'WASD gerak | Shift lari | Klik tembak | Klik kanan ADS | R reload | F mobil | T wanted';
    }
  }
}

function drawMinimap() {
  const ctx = minimapCtx;
  const w = 154, h = 154;
  ctx.clearRect(0, 0, w, h);

  const center = inVehicle ? inVehicle.group.position : localRig.root.position;
  const range = 140;
  const scale = w / (range * 2);

  // Background gradient
  const bg = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w * 0.75);
  bg.addColorStop(0, 'rgba(38, 82, 46, 0.92)');
  bg.addColorStop(1, 'rgba(16, 34, 28, 0.95)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Lake
  const lx = w / 2 + (-70 - center.x) * scale;
  const ly = h / 2 + (-70 - center.z) * scale;
  ctx.fillStyle = 'rgba(47, 109, 148, 0.85)';
  ctx.beginPath();
  ctx.arc(lx, ly, 22 * scale, 0, Math.PI * 2);
  ctx.fill();

  // Roads
  ctx.strokeStyle = 'rgba(58, 60, 68, 0.95)';
  ctx.lineWidth = 3.2;
  for (let i = -200; i <= 200; i += 40) {
    const x = w / 2 + (i - center.x) * scale;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    const y = h / 2 + (i - center.z) * scale;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }

  // Barrels
  ctx.fillStyle = '#ff5544';
  barrels.forEach(b => {
    const x = w / 2 + (b.group.position.x - center.x) * scale;
    const y = h / 2 + (b.group.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) ctx.fillRect(x - 2, y - 2, 4, 4);
  });

  // NPCs
  ctx.fillStyle = '#ff9933';
  npcs.forEach(n => {
    if (!n.alive) return;
    const x = w / 2 + (n.rig.root.position.x - center.x) * scale;
    const y = h / 2 + (n.rig.root.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) {
      ctx.beginPath(); ctx.arc(x, y, 2.4, 0, Math.PI * 2); ctx.fill();
    }
  });

  // Police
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

  // Vehicles
  ctx.fillStyle = '#ffd166';
  vehicles.forEach(v => {
    const x = w / 2 + (v.group.position.x - center.x) * scale;
    const y = h / 2 + (v.group.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
  });

  // Remote players
  ctx.fillStyle = '#00ccff';
  remotePlayers.forEach(rp => {
    const x = w / 2 + (rp.group.position.x - center.x) * scale;
    const y = h / 2 + (rp.group.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) {
      ctx.beginPath(); ctx.arc(x, y, 3.2, 0, Math.PI * 2); ctx.fill();
    }
  });

  // Pickups
  pickups.forEach(p => {
    if (!p.active) return;
    ctx.fillStyle = p.kind === 'health' ? '#38d96c' : '#3fa9f5';
    const x = w / 2 + (p.group.position.x - center.x) * scale;
    const y = h / 2 + (p.group.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) {
      ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fill();
    }
  });

  // Mission marker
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

  // View cone
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(w / 2, h / 2);
  ctx.lineTo(w / 2 - Math.sin(yaw - 0.4) * 22, h / 2 - Math.cos(yaw - 0.4) * 22);
  ctx.moveTo(w / 2, h / 2);
  ctx.lineTo(w / 2 - Math.sin(yaw + 0.4) * 22, h / 2 - Math.cos(yaw + 0.4) * 22);
  ctx.stroke();

  // Facing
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

// ================= MULTIPLAYER =================
async function connectOnline(name) {
  const statusEl = document.getElementById('menu-status');
  try {
    statusEl.textContent = 'Memuat socket.io...';
    const mod = await import('https://cdn.socket.io/4.7.5/socket.io.esm.min.js');
    const io = mod.io;
    if (!io) throw new Error('io tidak ditemukan');
    statusEl.textContent = 'Menghubungkan...';
    socket = io(BACKEND_URL, { transports: ['websocket'], query: { name } });

    socket.on('connect', () => {
      statusEl.textContent = '✅ Terhubung';
      setTimeout(() => statusEl.textContent = '', 1500);
    });
    socket.on('connect_error', err => {
      statusEl.textContent = '❌ ' + err.message + ' — pakai Mode Lokal';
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
      const rp = remotePlayers.get(id);
      if (rp) rp.shootKick = 1;
    });
    socket.on('takeDamage', ({ hp: newHp }) => {
      hp = newHp;
      const vig = document.getElementById('damage-vignette');
      if (vig) { vig.classList.add('hit'); setTimeout(() => vig.classList.remove('hit'), 180); }
      if (hp <= 0) {
        hp = 100;
        localRig.root.position.set(0, 0, 0);
      }
      updateHUD(`💥 Kena tembak! HP ${Math.round(hp)}`);
    });
    socket.on('playerDied', ({ id, dir }) => {
      if (id === socket.id) {
        localDeath(new THREE.Vector3(dir?.x || 0, 1, dir?.z || 0));
      } else {
        const rp = remotePlayers.get(id);
        if (rp) {
          ragdollifyRig(rp.rig, new THREE.Vector3(dir?.x || 0, 1, dir?.z || 0), 8);
          remotePlayers.delete(id);
          updateHUD();
        }
      }
    });
    socket.on('playerRespawn', ([id, data]) => {
      if (id !== socket.id) createRemotePlayer(id, data);
    });
  } catch (err) {
    statusEl.textContent = '❌ ' + err.message + ' — pakai Mode Lokal';
  }
}

function createRemotePlayer(id, data) {
  const hue = (id.charCodeAt(0) * 137) % 360;
  const color = new THREE.Color(`hsl(${hue}, 70%, 50%)`).getHex();
  const rig = createRig({ shirt: color, pants: 0x232733 });
  rig.root.position.set(data.x || 0, data.y || 0, data.z || 0);
  rig.root.rotation.y = data.yaw || 0;
  scene.add(rig.root);

  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(10,8,22,0.75)';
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
    animateRig(rp.rig, dt, { speed, aiming: false, shooting: rp.rig.shootKick > 0.4 });
  });
}

// ================= TOUCH CONTROLS =================
function setupTouchControls() {
  document.getElementById('touch-controls').classList.remove('hidden');
  const joyBase = document.getElementById('joystick-base');
  const joyKnob = document.getElementById('joystick-knob');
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
  btnShoot.addEventListener('pointerdown', e => { e.preventDefault(); touchShoot = true; });
  btnShoot.addEventListener('pointerup', () => touchShoot = false);
  btnShoot.addEventListener('pointercancel', () => touchShoot = false);

  const btnAds = document.getElementById('btn-ads');
  btnAds.addEventListener('pointerdown', e => {
    e.preventDefault();
    touchAds = !touchAds;
    btnAds.classList.toggle('active', touchAds);
    updateHUD();
  });

  document.getElementById('btn-vehicle').addEventListener('pointerdown', e => {
    e.preventDefault();
    if (inVehicle) exitVehicle();
    else if (nearVehicle) enterVehicle(nearVehicle);
  });
  document.getElementById('btn-jump').addEventListener('pointerdown', e => {
    e.preventDefault();
    if (localPlayer && localPlayer.onGround && !inVehicle && !dead) {
      localPlayer.velocity.y = 7.8;
      localPlayer.onGround = false;
    }
  });
  document.getElementById('btn-reload').addEventListener('pointerdown', e => {
    e.preventDefault();
    startReload();
  });

  // Look drag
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
    const sens = adsActive ? 0.0032 : 0.0046;
    yaw -= dx * sens;
    pitch -= dy * sens;
    pitch = Math.max(-1.5, Math.min(1.5, pitch));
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

  let fwd = joyVec.y, strafe = joyVec.x;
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