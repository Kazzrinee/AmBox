import * as THREE from 'three';

const BACKEND_URL = 'http://localhost:3000';
// Ganti ke URL Render kalau backend sudah deploy, contoh:
// const BACKEND_URL = 'https://ambox-server.onrender.com';

// ================= STATE =================
let scene, camera, renderer, clock;
let localRig, localPlayer;
let remotePlayers = new Map();
let socket = null;
let mode = 'local';
let money = 0, hp = 100;
let ammo = 30, magSize = 30, ammoReserve = 120;
let reloading = false, reloadTimer = 0;
let currentMission = null;
let missionMarkers = [];
let keys = {};
let vehicles = [], nearVehicle = null, inVehicle = null;
let wantedLevel = 0, wantedTimer = 0, policeUnits = [], policeOfficers = [];
let npcs = [];
let barrels = [];
let pickups = [];
let bullets = [];
let tracers = [];
let particles = [];
let ragdolls = [];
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
let lastLookTimestamp = 0;
let envTex;

// ================= ERROR OVERLAY =================
function showError(msg) {
  console.error('Ambox error:', msg);
  let el = document.getElementById('error-overlay');
  if (!el) {
    el = document.createElement('div');
    el.id = 'error-overlay';
    el.style.cssText =
      'position:fixed;top:0;left:0;right:0;z-index:999;background:rgba(180,0,0,0.95);' +
      'color:#fff;padding:10px;font:11px monospace;white-space:pre-wrap;max-height:40vh;overflow:auto;';
    document.body.appendChild(el);
  }
  el.textContent = '⚠ ' + msg;
  el.style.display = 'block';
}
window.addEventListener('error', e => showError(e.error?.message || e.message || 'Error'));
window.addEventListener('unhandledrejection', e => showError(e.reason?.message || String(e.reason)));

// ================= INIT =================
function initThree() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8ec5ea);
  scene.fog = new THREE.Fog(0x9cc9e8, 90, 420);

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
    if (k === 'h' && inVehicle) playHorn();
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
        const dx = e.movementX, dy = e.movementY;
        yaw -= dx * 0.0022;
        pitch -= dy * 0.0022;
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

// ================= ENV MAP (biar metal tidak hitam) =================
function buildEnvironmentMap() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const skyGeo = new THREE.SphereGeometry(20, 16, 12);
  const skyMat = new THREE.MeshBasicMaterial({ color: 0x77aadd, side: THREE.BackSide });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  const topLight = new THREE.Mesh(
    new THREE.SphereGeometry(4, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xffffff })
  );
  topLight.position.set(0, 10, 0);
  envScene.add(topLight);

  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(20, 16),
    new THREE.MeshBasicMaterial({ color: 0x4a7a3a })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -5;
  envScene.add(ground);

  envTex = pmrem.fromScene(envScene, 0.04).texture;
  scene.environment = envTex;
  pmrem.dispose();
}

function buildLights() {
  const hemi = new THREE.HemisphereLight(0xbdd7ff, 0x3a5f2a, 0.85);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfff2dd, 2.6);
  sun.position.set(70, 110, 50);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -110;
  sun.shadow.camera.right = 110;
  sun.shadow.camera.top = 110;
  sun.shadow.camera.bottom = -110;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 320;
  sun.shadow.bias = -0.0004;
  scene.add(sun);
  scene.userData.sun = sun;
}

// ================= TEXTURES & MATERIALS =================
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
      const lit = Math.random() < litRatio;
      ctx.fillStyle = lit
        ? (Math.random() < 0.5 ? '#ffe9a8' : '#d6ecff')
        : (Math.random() < 0.5 ? '#22303c' : '#2c3c4c');
      ctx.fillRect(x * cw + 3, y * ch + 3, cw - 6, ch - 7);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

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

const buildingTextures = [
  makeBuildingTexture('#6f7b8a', 0.3),
  makeBuildingTexture('#8c6f5a', 0.25),
  makeBuildingTexture('#5a6a78', 0.35),
  makeBuildingTexture('#9a8b7c', 0.2),
  makeBuildingTexture('#4f5c68', 0.4)
];

// ================= WORLD =================
function buildWorld() {
  // Ground
  const groundGeo = new THREE.PlaneGeometry(1000, 1000, 1, 1);
  groundGeo.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(
    groundGeo,
    new THREE.MeshStandardMaterial({ color: 0x4b8b43, roughness: 0.95, metalness: 0.02 })
  );
  ground.receiveShadow = true;
  scene.add(ground);

  // Lake / park area di kuadran (-60..-100, -60..-100)
  const lake = new THREE.Mesh(
    new THREE.CircleGeometry(20, 36),
    new THREE.MeshStandardMaterial({
      color: 0x2d7fb8, roughness: 0.12, metalness: 0.3,
      transparent: true, opacity: 0.9
    })
  );
  lake.rotation.x = -Math.PI / 2;
  lake.position.set(-70, 0.08, -70);
  lake.receiveShadow = true;
  scene.add(lake);

  // Roads grid + markings + sidewalks
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x27292e, roughness: 0.88 });
  const sideMat = new THREE.MeshStandardMaterial({ color: 0x8a8d92, roughness: 0.9 });
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xe8c84a, roughness: 0.7 });
  const whiteLineMat = new THREE.MeshStandardMaterial({ color: 0xd8d8d8, roughness: 0.8 });

  const ROAD_STEP = 40;
  const ROAD_MAX = 200;
  for (let i = -ROAD_MAX; i <= ROAD_MAX; i += ROAD_STEP) {
    // Horizontal road along X
    const rH = new THREE.Mesh(new THREE.BoxGeometry(600, 0.16, 10), roadMat);
    rH.position.set(0, 0.08, i);
    rH.receiveShadow = true;
    scene.add(rH);

    const swH1 = new THREE.Mesh(new THREE.BoxGeometry(600, 0.24, 2.2), sideMat);
    swH1.position.set(0, 0.12, i + 6.1);
    swH1.receiveShadow = true;
    scene.add(swH1);
    const swH2 = swH1.clone();
    swH2.position.z = i - 6.1;
    scene.add(swH2);

    // Dashed center line horizontal
    for (let x = -280; x <= 280; x += 12) {
      if (Math.abs(x % ROAD_STEP) < 7) continue;
      const d = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.03, 0.28), lineMat);
      d.position.set(x, 0.17, i);
      scene.add(d);
    }

    // Vertical road along Z
    const rV = new THREE.Mesh(new THREE.BoxGeometry(10, 0.16, 600), roadMat);
    rV.position.set(i, 0.08, 0);
    rV.receiveShadow = true;
    scene.add(rV);

    const swV1 = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.24, 600), sideMat);
    swV1.position.set(i + 6.1, 0.12, 0);
    swV1.receiveShadow = true;
    scene.add(swV1);
    const swV2 = swV1.clone();
    swV2.position.x = i - 6.1;
    scene.add(swV2);

    for (let z = -280; z <= 280; z += 12) {
      if (Math.abs(z % ROAD_STEP) < 7) continue;
      const d = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.03, 4.5), lineMat);
      d.position.set(i, 0.17, z);
      scene.add(d);
    }

    // Crosswalk di sekitar 0
    if (Math.abs(i) <= 80) {
      for (let k = -3; k <= 3; k += 1.5) {
        const cw = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.03, 8), whiteLineMat);
        cw.position.set(i + k, 0.18, 0);
        scene.add(cw);
      }
    }
  }

  // Buildings per city block
  const bColors = ['#6f7b8a', '#8c6f5a', '#5a6a78', '#9a8b7c', '#4f5c68'];
  for (let bx = -160; bx <= 120; bx += ROAD_STEP) {
    for (let bz = -160; bz <= 120; bz += ROAD_STEP) {
      // block interior from bx+9 to bx+31, bz+9 to bz+31
      const centerX = bx + 20, centerZ = bz + 20;
      if (Math.hypot(centerX, centerZ) < 22) continue; // keep spawn clear
      if (Math.abs(centerX + 70) < 25 && Math.abs(centerZ + 70) < 25) continue; // lake block
      if (Math.random() < 0.12) continue; // occasional empty lot

      const sub = Math.random() < 0.5 ? 1 : 2;
      for (let s = 0; s < sub; s++) {
        const w = sub === 1 ? 16 + Math.random() * 4 : 8 + Math.random() * 2;
        const d = 14 + Math.random() * 4;
        const h = 12 + Math.random() * 42;
        const texIdx = Math.floor(Math.random() * buildingTextures.length);
        const mat = new THREE.MeshStandardMaterial({
          map: buildingTextures[texIdx],
          roughness: 0.78,
          metalness: 0.08
        });
        const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        const offset = sub === 1 ? 0 : (s === 0 ? -5.5 : 5.5);
        b.position.set(
          centerX + (sub === 1 ? 0 : offset),
          h / 2,
          centerZ + (Math.random() - 0.5) * 2
        );
        b.castShadow = true;
        b.receiveShadow = true;
        scene.add(b);

        // Roof cap
        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.6, 0.6, d + 0.6),
          new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.85 })
        );
        cap.position.set(b.position.x, h + 0.3, b.position.z);
        cap.castShadow = true;
        scene.add(cap);
      }
    }
  }

  // Trees around park & outskirts
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5b3a1e, roughness: 0.9 });
  const leafMat1 = new THREE.MeshStandardMaterial({ color: 0x2f7d32, roughness: 0.85 });
  const leafMat2 = new THREE.MeshStandardMaterial({ color: 0x3c8f3f, roughness: 0.85 });
  for (let i = 0; i < 110; i++) {
    let x, z;
    if (i < 40) {
      const a = Math.random() * Math.PI * 2;
      const r = 24 + Math.random() * 45;
      x = -70 + Math.cos(a) * r;
      z = -70 + Math.sin(a) * r;
    } else {
      const a = Math.random() * Math.PI * 2;
      const r = 190 + Math.random() * 180;
      x = Math.cos(a) * r;
      z = Math.sin(a) * r;
    }
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.4, 3, 6), trunkMat);
    trunk.position.y = 1.5; trunk.castShadow = true; g.add(trunk);
    const c1 = new THREE.Mesh(new THREE.ConeGeometry(1.9, 3.6, 7), Math.random() < 0.5 ? leafMat1 : leafMat2);
    c1.position.y = 4.2; c1.castShadow = true; g.add(c1);
    const c2 = new THREE.Mesh(new THREE.ConeGeometry(1.4, 2.5, 7), leafMat2);
    c2.position.y = 5.8; c2.castShadow = true; g.add(c2);
    g.position.set(x, 0, z);
    scene.add(g);
  }

  // Street lamps along main roads
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x2c3035, roughness: 0.5, metalness: 0.6 });
  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff2cc, emissive: 0xffdd88, emissiveIntensity: 1.1, roughness: 0.3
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
      lamp.position.set(i + (Math.random() < 0.5 ? 6.2 : -6.2), 0, j);
      lamp.rotation.y = Math.random() < 0.5 ? 0 : Math.PI;
      scene.add(lamp);
    }
  }
}

// ================= HUMANOID RIG =================
function createRig(opts = {}) {
  const shirtColor = opts.shirt ?? 0x3b5998;
  const pantsColor = opts.pants ?? 0x232733;
  const skinColor = opts.skin ?? 0xffcc99;

  const shirtMat = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.8 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pantsColor, roughness: 0.85 });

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
  const headMesh = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.36), shared.skin);
  headMesh.position.y = 0.19;
  headMesh.castShadow = true;
  head.add(headMesh);
  // Hair / cap
  const hair = new THREE.Mesh(
    new THREE.BoxGeometry(0.38, 0.12, 0.38),
    new THREE.MeshStandardMaterial({ color: opts.hair ?? 0x222222, roughness: 0.9 })
  );
  hair.position.y = 0.37;
  head.add(hair);

  const armL = new THREE.Group();
  armL.position.set(-0.33, 0.52, 0);
  torso.add(armL);
  const upperArmL = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.58, 0.16), shirtMat);
  upperArmL.position.y = -0.29;
  upperArmL.castShadow = true;
  armL.add(upperArmL);
  const handL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.15), shared.skin);
  handL.position.y = -0.63;
  armL.add(handL);

  const armR = new THREE.Group();
  armR.position.set(0.33, 0.52, 0);
  torso.add(armR);
  const upperArmR = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.58, 0.16), shirtMat);
  upperArmR.position.y = -0.29;
  upperArmR.castShadow = true;
  armR.add(upperArmR);
  const handR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.15), shared.skin);
  handR.position.y = -0.63;
  armR.add(handR);

  const legL = new THREE.Group();
  legL.position.set(-0.14, 0, 0);
  pelvis.add(legL);
  const legMeshL = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.74, 0.21), pantsMat);
  legMeshL.position.y = -0.37;
  legMeshL.castShadow = true;
  legL.add(legMeshL);
  const shoeL = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.28), shared.shoe);
  shoeL.position.set(0, -0.76, 0.05);
  legL.add(shoeL);

  const legR = new THREE.Group();
  legR.position.set(0.14, 0, 0);
  pelvis.add(legR);
  const legMeshR = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.74, 0.21), pantsMat);
  legMeshR.position.y = -0.37;
  legMeshR.castShadow = true;
  legR.add(legMeshR);
  const shoeR = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.28), shared.shoe);
  shoeR.position.set(0, -0.76, 0.05);
  legR.add(shoeR);

  return {
    root, pelvis, torso, head, armL, armR, legL, legR,
    phase: Math.random() * Math.PI * 2
  };
}

function animateRigWalk(rig, dt, speed, aiming = false) {
  const moving = speed > 0.1;
  if (moving) rig.phase += dt * (4 + speed * 1.2);
  const swing = moving ? Math.sin(rig.phase) * Math.min(0.85, speed * 0.28) : 0;
  const targetLegL = swing;
  const targetLegR = -swing;
  rig.legL.rotation.x = THREE.MathUtils.lerp(rig.legL.rotation.x, targetLegL, 0.25);
  rig.legR.rotation.x = THREE.MathUtils.lerp(rig.legR.rotation.x, targetLegR, 0.25);

  if (aiming) {
    rig.armL.rotation.x = THREE.MathUtils.lerp(rig.armL.rotation.x, -1.25, 0.25);
    rig.armR.rotation.x = THREE.MathUtils.lerp(rig.armR.rotation.x, -1.25, 0.25);
    rig.armL.rotation.z = 0.25;
    rig.armR.rotation.z = -0.25;
  } else {
    rig.armL.rotation.x = THREE.MathUtils.lerp(rig.armL.rotation.x, -swing * 0.7, 0.25);
    rig.armR.rotation.x = THREE.MathUtils.lerp(rig.armR.rotation.x, swing * 0.7, 0.25);
    rig.armL.rotation.z = 0;
    rig.armR.rotation.z = 0;
  }

  rig.torso.position.y = 0.11 + (moving ? Math.abs(Math.sin(rig.phase * 2)) * 0.025 : 0);
  rig.torso.rotation.y = moving ? Math.sin(rig.phase) * 0.06 : 0;
}

// ================= RAGDOLL =================
function ragdollifyRig(rig, impulseDir, power = 7) {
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
  // Detach children first to preserve world transforms
  parts.forEach(p => scene.attach(p.obj));
  scene.remove(rig.root);

  const dir = impulseDir ? impulseDir.clone().normalize() : new THREE.Vector3(0, 1, 0);
  parts.forEach((p, idx) => {
    const r = 0.6 + Math.random() * 0.9;
    const v = dir.clone().multiplyScalar(power * r);
    v.y += 2.2 + Math.random() * 2.8;
    v.x += (Math.random() - 0.5) * 2.5;
    v.z += (Math.random() - 0.5) * 2.5;
    ragdolls.push({
      obj: p.obj,
      vel: v,
      angVel: new THREE.Vector3(
        (Math.random() - 0.5) * 12,
        (Math.random() - 0.5) * 12,
        (Math.random() - 0.5) * 12
      ),
      radius: p.r,
      life: 4.5 + Math.random() * 1.5,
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
      r.vel.y -= 22 * dt;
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
      // world bounds
      r.obj.position.x = THREE.MathUtils.clamp(r.obj.position.x, -490, 490);
      r.obj.position.z = THREE.MathUtils.clamp(r.obj.position.z, -490, 490);
    } else if (r.life < 1.2) {
      r.sink += dt * 0.55;
      r.obj.position.y -= dt * 0.55;
      if (r.sink > 1.2) {
        scene.remove(r.obj);
        ragdolls.splice(i, 1);
      }
    }
  }
}

// ================= LOCAL PLAYER =================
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

// ================= VIEWMODEL (GUN + HANDS) =================
function buildViewmodel() {
  viewRoot = new THREE.Group();
  // Position bottom-right, compact, far enough from near plane
  viewRoot.position.set(0.17, -0.17, -0.34);
  viewRoot.rotation.y = 0.08;
  viewRoot.rotation.x = 0.02;
  camera.add(viewRoot);

  const gun = new THREE.Group();
  viewRoot.add(gun);

  // Receiver
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.068, 0.25), shared.gunBody);
  receiver.position.set(0, 0, -0.06);
  gun.add(receiver);

  // Upper rail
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

  // Magazine (separate for reload anim)
  viewMag = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.13, 0.052), shared.metalDark);
  viewMag.position.set(0, -0.092, -0.075);
  viewMag.rotation.x = -0.12;
  gun.add(viewMag);

  // Sight
  const sightBase = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.018, 0.05), shared.metalDark);
  sightBase.position.set(0, 0.058, -0.04);
  gun.add(sightBase);
  const sightDot = new THREE.Mesh(
    new THREE.SphereGeometry(0.004, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xff3344 })
  );
  sightDot.position.set(0, 0.066, -0.02);
  gun.add(sightDot);

  // Hands + forearms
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

  muzzleLight = new THREE.PointLight(0xffbb55, 0, 8, 2);
  muzzleLight.position.set(0, 0.012, -0.52);
  gun.add(muzzleLight);
}

function updateViewmodel(dt) {
  if (!viewRoot) return;
  viewRoot.visible = !inVehicle && !dead;

  // Recoil recover
  recoil = Math.max(0, recoil - dt * 9);
  // Look sway
  lookDeltaX *= 0.85;
  lookDeltaY *= 0.85;

  // Reload progress
  if (reloading) {
    reloadTimer -= dt;
    const total = 1.15;
    const p = 1 - reloadTimer / total; // 0..1
    reloadAnim = Math.sin(Math.min(1, Math.max(0, p)) * Math.PI);
    if (reloadTimer <= 0) {
      const need = magSize - ammo;
      const take = Math.min(need, ammoReserve);
      ammo += take;
      ammoReserve -= take;
      reloading = false;
      reloadAnim = 0;
      updateHUD();
    }
  }

  const bobX = Math.sin(playerBob) * 0.0045;
  const bobY = Math.abs(Math.sin(playerBob * 2)) * 0.0045;

  const targetX = 0.17 + bobX - Math.max(-0.03, Math.min(0.03, lookDeltaX * 0.00012));
  const targetY = -0.17 - bobY + Math.max(-0.03, Math.min(0.03, lookDeltaY * 0.00012))
    - reloadAnim * 0.11;
  const targetZ = -0.34 + recoil * 0.028;

  viewRoot.position.x += (targetX - viewRoot.position.x) * Math.min(1, dt * 14);
  viewRoot.position.y += (targetY - viewRoot.position.y) * Math.min(1, dt * 14);
  viewRoot.position.z += (targetZ - viewRoot.position.z) * Math.min(1, dt * 20);

  viewRoot.rotation.x = recoil * 0.09 + reloadAnim * 0.45;
  viewRoot.rotation.z = reloadAnim * 0.32;
  viewRoot.rotation.y = 0.08 - Math.max(-0.04, Math.min(0.04, lookDeltaX * 0.00015));

  if (viewMag) {
    viewMag.position.y = -0.092 - reloadAnim * 0.12;
    viewMag.rotation.z = reloadAnim * 0.4;
  }

  // Muzzle flash fade
  if (muzzleFlashMesh) {
    const m = muzzleFlashMesh.userData.mat;
    m.opacity = Math.max(0, m.opacity - dt * 16);
    muzzleLight.intensity = Math.max(0, muzzleLight.intensity - dt * 40);
  }

  const ch = document.getElementById('crosshair');
  if (ch) ch.classList.toggle('fire', recoil > 0.35);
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
      osc.frequency.setValueAtTime(420, now);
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
    }
  } catch (e) {}
}
function playHorn() { playSynth('horn'); }

// ================= VEHICLES =================
function createVehicle(x, z, color, yawRot = 0, kind = 'car') {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color, roughness: 0.28, metalness: 0.55
  });
  const darkMat = shared.gunGrip;

  const body = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.72, 4.4), bodyMat);
  body.position.y = 0.72;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(1.75, 0.62, 2.0),
    new THREE.MeshStandardMaterial({
      color: 0x1b222a, roughness: 0.12, metalness: 0.75
    })
  );
  cabin.position.set(0, 1.35, -0.15);
  cabin.castShadow = true;
  group.add(cabin);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.08, 1.7), bodyMat);
  roof.position.set(0, 1.68, -0.15);
  group.add(roof);

  // Front/rear bumpers
  const bumperF = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.2, 0.22), darkMat);
  bumperF.position.set(0, 0.48, 2.28);
  group.add(bumperF);
  const bumperR = bumperF.clone();
  bumperR.position.z = -2.28;
  group.add(bumperR);

  // Headlights
  const lightMat = new THREE.MeshStandardMaterial({
    color: 0xffffdd, emissive: 0xffeeaa, emissiveIntensity: 0.9
  });
  const hlL = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.16, 0.08), lightMat);
  hlL.position.set(-0.65, 0.78, 2.22);
  group.add(hlL);
  const hlR = hlL.clone(); hlR.position.x = 0.65; group.add(hlR);

  // Wheels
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
    // hub cap
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.16, 0.3, 8),
      shared.metalLight
    );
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
    steer: 0, occupied: false, kind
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
  if (gunGroup) gunGroup.visible = false;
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

  if (fwd > 0.05) {
    v.speed += v.accel * dt * fwd;
  } else if (fwd < -0.05) {
    v.speed += v.brake * dt * fwd;
  } else {
    v.speed *= Math.pow(0.965, dt * 60);
  }
  v.speed = THREE.MathUtils.clamp(v.speed, -v.maxSpeed * 0.45, v.maxSpeed);

  const targetSteer = steerIn;
  v.steer = THREE.MathUtils.lerp(v.steer, targetSteer, Math.min(1, dt * 10));

  if (Math.abs(v.speed) > 0.4) {
    const dir = v.speed > 0 ? 1 : -1;
    v.group.rotation.y -= v.steer * v.rotSpeed * dt * dir * Math.min(1, Math.abs(v.speed) / 6);
  }

  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(v.group.quaternion);
  v.group.position.addScaledVector(forward, v.speed * dt);
  v.group.position.x = THREE.MathUtils.clamp(v.group.position.x, -480, 480);
  v.group.position.z = THREE.MathUtils.clamp(v.group.position.z, -480, 480);

  // Wheel spin & steer
  v.wheels.forEach(w => {
    if (w.front) w.pivot.rotation.y = v.steer * 0.45;
    w.mesh.rotation.x += (v.speed * dt) / 0.38;
  });

  // Body squat / roll
  const accelVisual = fwd * 0.04;
  v.group.children[0].rotation.x = THREE.MathUtils.lerp(
    v.group.children[0].rotation.x, -accelVisual, Math.min(1, dt * 8)
  );
  v.group.children[0].rotation.z = THREE.MathUtils.lerp(
    v.group.children[0].rotation.z, -v.steer * Math.min(0.08, Math.abs(v.speed) * 0.004), Math.min(1, dt * 8)
  );

  // Sync localPlayer pos to car
  localRig.root.position.copy(v.group.position);
  localRig.root.rotation.y = v.group.rotation.y;

  // Camera in driver seat
  const seatOffset = new THREE.Vector3(0.32, 1.38, 0.15).applyQuaternion(v.group.quaternion);
  camera.position.copy(v.group.position).add(seatOffset);
  camera.rotation.order = 'YXZ';
  camera.rotation.y = yaw;
  camera.rotation.x = pitch;
  camera.rotation.z = 0;

  // FOV speed effect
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

// ================= NPCs =================
function spawnNPCs() {
  const shirtColors = [0xcc5555, 0x5588cc, 0x55aa66, 0xddaa44, 0x9a66cc, 0xdd8844, 0x777788];
  for (let i = 0; i < 18; i++) {
    const rig = createRig({
      shirt: shirtColors[i % shirtColors.length],
      pants: 0x232733,
      hair: Math.random() < 0.5 ? 0x1a1a1a : 0x4a3520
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
      range: 35 + Math.random() * 40,
      phase: Math.random() * 10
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
    barrels.push({ group: g, hp: 45, exploding: false, pos: new THREE.Vector3(x, 0.6, z) });
  });

  // Crates for cover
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

  // Visual explosion particles
  spawnExplosionFX(pos);

  // Flash light
  const light = new THREE.PointLight(0xff8833, 8, 22, 2);
  light.position.copy(pos).add(new THREE.Vector3(0, 1.2, 0));
  scene.add(light);
  setTimeout(() => scene.remove(light), 180);

  // Damage nearby NPCs & officers -> ragdoll
  npcs.forEach(n => {
    if (!n.alive) return;
    const d = n.rig.root.position.distanceTo(pos);
    if (d < 14) {
      n.hp -= 120;
      if (n.hp <= 0) killNPC(n, pos.clone().sub(n.rig.root.position).normalize(), 11);
    }
  });
  policeOfficers.forEach(o => {
    if (!o.alive) return;
    const d = o.rig.root.position.distanceTo(pos);
    if (d < 14) {
      o.hp -= 120;
      if (o.hp <= 0) killOfficer(o, 11);
    }
  });
  remotePlayers.forEach((rp, id) => {
    if (rp.group.position.distanceTo(pos) < 12 && mode === 'online' && socket) {
      socket.emit('hit', { targetId: id, damage: 80 });
    }
  });

  // Player damage if close
  const pd = localRig.root.position.distanceTo(pos);
  if (pd < 9) {
    const dmg = (1 - pd / 9) * 55;
    damageLocalPlayer(dmg, pos.clone().sub(localRig.root.position).normalize());
  }

  // Chain reaction nearby barrels
  barrels.slice().forEach(b => {
    if (!b.exploding && b.group.position.distanceTo(pos) < 9) {
      setTimeout(() => explodeBarrel(b), 120 + Math.random() * 150);
    }
  });

  // Mission check for barrel mission
  if (currentMission && currentMission.destroyBarrels) {
    currentMission.barrelCount = (currentMission.barrelCount || 0) + 1;
    if (currentMission.barrelCount >= currentMission.destroyBarrels) {
      completeMission();
    }
  }
}

function spawnExplosionFX(pos) {
  const count = 24;
  for (let i = 0; i < count; i++) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.22, 0.22),
      new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xffaa33 : 0xff4422
      })
    );
    mesh.position.copy(pos).add(new THREE.Vector3(
      (Math.random() - 0.5) * 0.8,
      0.6 + Math.random() * 0.8,
      (Math.random() - 0.5) * 0.8
    ));
    scene.add(mesh);
    const v = new THREE.Vector3(
      (Math.random() - 0.5) * 12,
      4 + Math.random() * 10,
      (Math.random() - 0.5) * 12
    );
    particles.push({ mesh, vel: v, life: 0.7 + Math.random() * 0.5, spin: 6 });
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
    p.group.rotation.y += dt * 1.5;
    p.group.position.y = Math.sin(performance.now() * 0.003 + p.x) * 0.08;
    if (!dead && pPos.distanceTo(p.group.position) < 1.6 && !inVehicle) {
      if (p.kind === 'health' && hp >= 100) return;
      if (p.kind === 'ammo' && ammoReserve >= 300) return;
      if (p.kind === 'health') {
        hp = Math.min(100, hp + 50);
        updateHUD('❤️ +50 HP');
      } else {
        ammoReserve = Math.min(300, ammoReserve + 60);
        updateHUD('📦 +60 Ammo');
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
  reloadTimer = 1.15;
  playSynth('reload');
  updateHUD('Reloading...');
}

function shoot() {
  if (dead || reloading || localPlayer.shootCooldown > 0 || inVehicle) return;
  if (ammo <= 0) {
    startReload();
    return;
  }
  ammo--;
  localPlayer.shootCooldown = 0.14;
  recoil = Math.min(1.4, recoil + 0.85);
  pitch += 0.015;
  pitch = Math.min(1.5, pitch);
  playSynth('shot');

  // Muzzle flash
  if (muzzleFlashMesh) {
    muzzleFlashMesh.userData.mat.opacity = 1;
    muzzleFlashMesh.rotation.z = Math.random() * Math.PI;
    muzzleLight.intensity = 4.5;
  }

  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward);
  const start = camera.position.clone();

  // Spread
  const spread = 0.008;
  const aimDir = forward.clone();
  aimDir.x += (Math.random() - 0.5) * spread;
  aimDir.y += (Math.random() - 0.5) * spread;
  aimDir.z += (Math.random() - 0.5) * spread;
  aimDir.normalize();

  // Tracer visual
  const tracer = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.012, 0.8, 5),
    new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.85 })
  );
  tracer.position.copy(start).addScaledVector(aimDir, 1.0);
  tracer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), aimDir);
  scene.add(tracer);
  tracers.push({ mesh: tracer, life: 0.06 });

  // Hitscan: find best target
  let bestTarget = null;
  let bestDist = 75;
  let bestType = null;

  function checkCandidate(pos, headOffsetY, type, ref) {
    const targetPos = pos.clone();
    targetPos.y += headOffsetY;
    const to = targetPos.sub(start);
    const dist = to.length();
    if (dist > bestDist) return;
    const dot = to.normalize().dot(aimDir);
    const threshold = Math.max(0.92, 1 - 1.1 / Math.max(3, dist));
    if (dot > threshold) {
      bestDist = dist;
      bestTarget = ref;
      bestType = type;
    }
  }

  npcs.forEach(n => {
    if (n.alive) checkCandidate(n.rig.root.position, 1.15, 'npc', n);
  });
  policeOfficers.forEach(o => {
    if (o.alive) checkCandidate(o.rig.root.position, 1.15, 'officer', o);
  });
  barrels.forEach(b => {
    checkCandidate(b.group.position, 0.6, 'barrel', b);
  });
  remotePlayers.forEach((rp, id) => {
    checkCandidate(rp.group.position, 1.1, 'remote', { id, rp });
  });

  const impactPoint = bestTarget
    ? start.clone().addScaledVector(aimDir, bestDist)
    : start.clone().addScaledVector(aimDir, 60);

  if (bestType === 'npc') {
    const n = bestTarget;
    n.hp -= 35;
    spawnHitFX(impactPoint);
    if (n.hp <= 0) {
      killNPC(n, aimDir, 8);
    }
  } else if (bestType === 'officer') {
    const o = bestTarget;
    o.hp -= 35;
    spawnHitFX(impactPoint);
    if (o.hp <= 0) killOfficer(o, 8);
  } else if (bestType === 'barrel') {
    bestTarget.hp -= 35;
    spawnHitFX(impactPoint);
    if (bestTarget.hp <= 0) explodeBarrel(bestTarget);
  } else if (bestType === 'remote') {
    spawnHitFX(impactPoint);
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
        (Math.random() - 0.5) * 4,
        Math.random() * 3,
        (Math.random() - 0.5) * 4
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
    p.vel.y -= 12 * dt;
    p.mesh.position.addScaledVector(p.vel, dt);
    p.mesh.rotation.x += p.spin * dt;
    if (p.life <= 0) {
      scene.remove(p.mesh);
      particles.splice(i, 1);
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
  updateHUD('💀 NPC +$60');
  checkKillMission();
}

function killOfficer(o, power) {
  o.alive = false;
  ragdollifyRig(o.rig, new THREE.Vector3(0, 1, 0), power);
  money += 80;
  updateHUD('💀 Polisi +$80');
  checkKillMission();
}

function damageLocalPlayer(dmg, dir) {
  if (dead) return;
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
  document.getElementById('death-overlay').classList.remove('hidden');
  cameraRoll = 1.25;
  camera.position.y = 0.45;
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
  policeOfficers.forEach(o => { if (o.alive) ragdollifyRig(o.rig, new THREE.Vector3(0, 1, 0), 5); });
  policeOfficers = [];
  localRig.root.position.set(0, 0, 0);
  cameraRoll = 0;
  document.getElementById('death-overlay').classList.add('hidden');
  if (viewRoot) viewRoot.visible = true;
  updateHUD('Respawn! -$100');
}

// ================= WANTED =================
function addWanted(stars) {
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

    // Add officer rig near car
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
      updateHUD('✅ Wanted hilang');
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

  // Police officers chase & shoot
  policeOfficers.forEach(o => {
    if (!o.alive) return;
    const dir = new THREE.Vector3().subVectors(playerPos, o.rig.root.position);
    dir.y = 0;
    const dist = dir.length();
    if (dist > 16) {
      dir.normalize();
      const sp = 5.2;
      o.rig.root.position.addScaledVector(dir, sp * dt);
      o.rig.root.rotation.y = Math.atan2(dir.x, dir.z);
      animateRigWalk(o.rig, dt, sp, false);
    } else {
      o.rig.root.rotation.y = Math.atan2(dir.x, dir.z);
      animateRigWalk(o.rig, dt, 0, true);
      o.shootTimer -= dt;
      if (o.shootTimer <= 0 && !dead) {
        o.shootTimer = 1.0 + Math.random() * 0.7;
        // Tracer toward player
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
}

function clearMissionMarkers() {
  missionMarkers.forEach(m => scene.remove(m));
  missionMarkers = [];
}

function completeMission() {
  if (!currentMission) return;
  money += currentMission.reward;
  updateHUD(`✅ Misi selesai! +$${currentMission.reward}`);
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
let hudMsgTimer = 0;
function updateHUD(msg) {
  if (msg) {
    document.getElementById('mission-bar').textContent = msg;
  }
  document.getElementById('money').textContent = '$' + money;
  document.getElementById('hp').textContent = 'HP ' + Math.max(0, Math.round(hp));
  document.getElementById('ammo').textContent = reloading
    ? '↻ Reload...'
    : `🔫 ${ammo} / ${ammoReserve}`;
  document.getElementById('wanted').textContent = '⭐ ' + wantedLevel;
  document.getElementById('players').textContent = 'Pemain: ' + (1 + remotePlayers.size);

  const hint = document.getElementById('hint');
  if (hint) {
    if (isTouchDevice) {
      hint.textContent = inVehicle
        ? 'Joystick gas/setir | 🚗 keluar'
        : nearVehicle ? '🚗 untuk naik mobil | 🔫 tembak | ↻ reload'
        : 'Geser layar lihat | 🔫 tembak | ↻ reload | 🚗 mobil';
    } else {
      hint.textContent = inVehicle
        ? 'W/S gas/rem | A/D setir | F keluar | H klakson'
        : nearVehicle ? 'F masuk kendaraan | Klik tembak | R reload | T wanted'
        : 'WASD gerak | Mouse lihat | Klik tembak | R reload | F mobil | T wanted';
    }
  }
}

function drawMinimap() {
  const ctx = minimapCtx;
  const w = 150, h = 150;
  ctx.clearRect(0, 0, w, h);

  const center = inVehicle ? inVehicle.group.position : localRig.root.position;
  const range = 140;
  const scale = w / (range * 2);

  ctx.fillStyle = 'rgba(26, 74, 34, 0.88)';
  ctx.fillRect(0, 0, w, h);

  // Roads
  ctx.strokeStyle = 'rgba(70, 72, 78, 0.9)';
  ctx.lineWidth = 3;
  for (let i = -200; i <= 200; i += 40) {
    const x = w / 2 + (i - center.x) * scale;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    const y = h / 2 + (i - center.z) * scale;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }

  // Barrels (red)
  ctx.fillStyle = '#ff5544';
  barrels.forEach(b => {
    const x = w / 2 + (b.group.position.x - center.x) * scale;
    const y = h / 2 + (b.group.position.z - center.z) * scale;
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) {
      ctx.fillRect(x - 2, y - 2, 4, 4);
    }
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
    if (x >= 4 && x <= w - 4 && y >= 4 && y <= h - 4) {
      ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
    }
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

  // Player arrow + view cone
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
    socket.on('playerDied', ({ id, killer, dir }) => {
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

  // Name label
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

  // Look drag on canvas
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
    yaw -= dx * 0.0045;
    pitch -= dy * 0.0045;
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

  let fwd = joyVec.y;
  let strafe = joyVec.x;
  if (!isTouchDevice) {
    if (keys['w']) fwd = 1;
    else if (keys['s']) fwd = -1;
    if (keys['d']) strafe = 1;
    else if (keys['a']) strafe = -1;
  }

  const sprint = !isTouchDevice && keys['shift'] && fwd > 0.2;
  const maxSpd = sprint ? localPlayer.sprintSpeed : localPlayer.speed;

  const mag = Math.min(1, Math.hypot(fwd, strafe));
  if (mag > 0.01) {
    const nF = fwd / Math.hypot(fwd, strafe || 0.001);
    const nS = strafe / Math.hypot(fwd || 0.001, strafe);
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

  // Camera head bob
  const bobY = Math.abs(Math.sin(playerBob)) * (isTouchDevice ? 0.035 : 0.045);
  camera.position.set(
    localRig.root.position.x,
    localRig.root.position.y + 1.64 + bobY,
    localRig.root.position.z
  );
  camera.rotation.order = 'YXZ';
  camera.rotation.y = yaw;
  camera.rotation.x = pitch;
  camera.rotation.z = Math.sin(playerBob * 0.5) * 0.004;

  // FOV normal
  if (camera.fov !== 75) {
    camera.fov += (75 - camera.fov) * Math.min(1, dt * 6);
    camera.updateProjectionMatrix();
  }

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
  document.getElementById('btn-wanted-test').classList.remove('hidden');
  document.getElementById('mission-bar').classList.remove('hidden');
  document.getElementById('minimap').classList.remove('hidden');
  document.getElementById('hint').classList.remove('hidden');
  document.getElementById('crosshair').classList.remove('hidden');

  document.getElementById('btn-wanted-test').addEventListener('click', () => addWanted(1));

  mode = onlineMode ? 'online' : 'local';
  initThree();
  startMission(0);

  if (isTouchDevice) setupTouchControls();

  // Face first mission marker
  const m = MISSIONS[0].target;
  const d = Math.hypot(m.x, m.z);
  yaw = Math.atan2(-m.x / d, -m.z / d);
  pitch = -0.05;

  if (onlineMode) {
    const name = document.getElementById('playerName').value || 'Player';
    connectOnline(name);
  }
  updateHUD();
  animate();
}

document.getElementById('btnLocal').addEventListener('click', () => startGame(false));
document.getElementById('btnOnline').addEventListener('click', () => startGame(true));