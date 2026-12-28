import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Reflector } from 'three/addons/objects/Reflector.js';

// ================= KONFIG =================
// Ganti ke URL Railway setelah deploy backend
const BACKEND_URL = (localStorage.getItem('ambox_backend') || 'https://ambox-production.up.railway.app').replace(/\/$/, '');

const $ = (id) => document.getElementById(id);

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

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
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

const SETTINGS_KEY = 'ambox_settings_v1';
const DEFAULT_SETTINGS = {
  quality: 'medium',
  cameraStyle: 'standard',
  fov: 78,
  sensitivity: 1,
  cameraShake: true,
  crosshair: true,
  volume: 70
};
function normalizeGameSettings(value) {
  const saved = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const numeric = (key, min, max, fallback) => {
    const raw = Number(saved[key]);
    return Number.isFinite(raw) ? clamp(raw, min, max) : fallback;
  };
  return {
    quality: ['low', 'medium', 'high'].includes(saved.quality) ? saved.quality : DEFAULT_SETTINGS.quality,
    cameraStyle: ['standard', 'bodycam'].includes(saved.cameraStyle) ? saved.cameraStyle : DEFAULT_SETTINGS.cameraStyle,
    fov: numeric('fov', 65, 100, DEFAULT_SETTINGS.fov),
    sensitivity: numeric('sensitivity', 0.5, 2, DEFAULT_SETTINGS.sensitivity),
    cameraShake: typeof saved.cameraShake === 'boolean' ? saved.cameraShake : DEFAULT_SETTINGS.cameraShake,
    crosshair: typeof saved.crosshair === 'boolean' ? saved.crosshair : DEFAULT_SETTINGS.crosshair,
    volume: numeric('volume', 0, 100, DEFAULT_SETTINGS.volume)
  };
}
let hasExplicitQualitySetting = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    return !!saved && typeof saved === 'object' && !Array.isArray(saved)
      && ['low', 'medium', 'high'].includes(saved.quality);
  } catch { return false; }
})();
let gameSettings = (() => {
  try { return normalizeGameSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null')); }
  catch { return { ...DEFAULT_SETTINGS }; }
})();
function saveGameSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(normalizeGameSettings(gameSettings))); }
  catch { showToast('Pengaturan tidak dapat disimpan di browser ini'); }
}
function getShadowQualityProfile(quality, touchDevice = isTouchDevice) {
  const enabled = !touchDevice && quality !== 'low';
  return {
    enabled,
    mapSize: enabled && quality === 'high' ? 2048 : 1024,
    coverage: quality === 'high' ? 140 : 100,
    near: 1,
    far: 360,
    bias: -0.0004
  };
}

function applyShadowQualitySettings() {
  if (!renderer || !sunLight) return;
  const profile = getShadowQualityProfile(gameSettings.quality);
  renderer.shadowMap.enabled = profile.enabled;
  sunLight.castShadow = profile.enabled;
  const shadow = sunLight.shadow;
  const sizeChanged = shadow.mapSize.x !== profile.mapSize || shadow.mapSize.y !== profile.mapSize;
  if (sizeChanged) {
    shadow.map?.dispose?.();
    shadow.map = null;
    shadow.mapSize.set(profile.mapSize, profile.mapSize);
  }
  shadow.camera.left = -profile.coverage;
  shadow.camera.right = profile.coverage;
  shadow.camera.top = profile.coverage;
  shadow.camera.bottom = -profile.coverage;
  shadow.camera.near = profile.near;
  shadow.camera.far = profile.far;
  shadow.bias = profile.bias;
  shadow.camera.updateProjectionMatrix();
}

function applyGameSettings() {
  if (renderer) {
    applyRenderResolution();
    applyShadowQualitySettings();
  }
  if (renderer && scene && camera && advancedGraphicsQuality !== gameSettings.quality) {
    rebuildAdvancedGraphicsForQuality();
  }
  const crosshair = $('crosshair');
  if (crosshair) crosshair.classList.toggle('settings-hidden', !gameSettings.crosshair);
}
function syncSettingsUI() {
  const fields = {
    'setting-quality': gameSettings.quality,
    'setting-camera': gameSettings.cameraStyle,
    'setting-fov': gameSettings.fov,
    'setting-sensitivity': gameSettings.sensitivity,
    'setting-shake': gameSettings.cameraShake,
    'setting-crosshair': gameSettings.crosshair,
    'setting-volume': gameSettings.volume
  };
  for (const [id, value] of Object.entries(fields)) {
    const el = $(id);
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!value;
    else el.value = String(value);
  }
  $('setting-fov-value') && ($('setting-fov-value').textContent = String(gameSettings.fov));
  $('setting-sensitivity-value') && ($('setting-sensitivity-value').textContent = Number(gameSettings.sensitivity).toFixed(1) + '×');
  $('setting-volume-value') && ($('setting-volume-value').textContent = gameSettings.volume + '%');
}
function openSettings() {
  syncSettingsUI();
  $('settings-modal')?.classList.remove('hidden');
}
function closeSettings() {
  $('settings-modal')?.classList.add('hidden');
}
function updateSetting(key, value) {
  gameSettings[key] = value;
  if (key === 'quality') {
    hasExplicitQualitySetting = true;
    mobileResolutionScale = null;
  }
  saveGameSettings();
  applyGameSettings();
  syncSettingsUI();
}


/* ================= ADVANCED REAL-TIME GRAPHICS =================
   Scalable effects: procedural atmosphere/clouds/GPU particles at medium+;
   planar reflections and post-processing are desktop High only.
*/
let advancedComposer = null;
let advancedGraphicsGroup = null;
let advancedParticleSystem = null;
let advancedCloudLayers = [];
let advancedGradePass = null;
let advancedMotionPass = null;
let advancedPreviousCamera = null;
let advancedGraphicsQuality = 'medium';
let mobileResolutionScale = null;
let mobilePerfWindowStart = 0;
let mobilePerfFrameCount = 0;
let mobilePerfTotalMs = 0;
let lastMobileFrameAt = 0;
let gameUiAccumulator = 0;
const GAME_UI_REFRESH_INTERVAL = 0.1;

function shouldRefreshGameUI(dt) {
  gameUiAccumulator += Math.max(0, Number.isFinite(dt) ? dt : 0);
  if (gameUiAccumulator < GAME_UI_REFRESH_INTERVAL) return false;
  gameUiAccumulator %= GAME_UI_REFRESH_INTERVAL;
  return true;
}

// Opt-in diagnostics: append ?perf=1 to the game URL.
const perfDiagnosticsEnabled = new URLSearchParams(window.location.search).get('perf') === '1';
let perfOverlay = null;
let perfSampleStart = 0;
let perfSampleFrames = 0;
let perfSampleFrameTime = 0;
let perfLastPaint = 0;
let perfRttMs = null;
let perfPingTimer = null;
let perfPingInFlight = false;

function stopPerformancePing() {
  if (perfPingTimer !== null) clearInterval(perfPingTimer);
  perfPingTimer = null;
  perfPingInFlight = false;
  perfRttMs = null;
}

function startPerformancePing() {
  if (!perfDiagnosticsEnabled || !socket || !socket.connected || perfPingTimer !== null) return;
  const ping = () => {
    if (!socket?.connected || perfPingInFlight) return;
    perfPingInFlight = true;
    const startedAt = performance.now();
    socket.emit('perfPing', { clientTime: Date.now() }, acknowledgement => {
      perfPingInFlight = false;
      if (!socket?.connected || !acknowledgement?.ok) return;
      const elapsed = performance.now() - startedAt;
      if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed < 60000) perfRttMs = elapsed;
    });
  };
  ping();
  perfPingTimer = setInterval(ping, 2000);
}

function initPerformanceOverlay() {
  if (!perfDiagnosticsEnabled || perfOverlay) return;
  perfOverlay = document.createElement('pre');
  perfOverlay.id = 'ambox-performance-overlay';
  perfOverlay.setAttribute('aria-live', 'off');
  perfOverlay.style.cssText = [
    'position:fixed', 'left:10px', 'bottom:10px', 'z-index:10020',
    'margin:0', 'padding:8px 10px', 'max-width:calc(100vw - 20px)',
    'border:1px solid rgba(255,255,255,.22)', 'border-radius:8px',
    'background:rgba(5,10,18,.88)', 'color:#d9f3ff',
    'font:11px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace',
    'white-space:pre-wrap', 'pointer-events:none'
  ].join(';');
  perfOverlay.textContent = 'AmBox performance diagnostics starting…';
  document.body.appendChild(perfOverlay);
}

function updatePerformanceOverlay(frameDelta, now) {
  if (!perfDiagnosticsEnabled || !perfOverlay || !renderer) return;
  if (!Number.isFinite(frameDelta) || frameDelta <= 0) return;

  if (!perfSampleStart) perfSampleStart = now;
  perfSampleFrames++;
  perfSampleFrameTime += frameDelta * 1000;
  if (now - perfLastPaint < 500) return;

  const elapsed = Math.max(1, now - perfSampleStart);
  const fps = perfSampleFrames * 1000 / elapsed;
  const averageFrameMs = perfSampleFrames ? perfSampleFrameTime / perfSampleFrames : 0;
  const renderStats = renderer.info.render;
  const memoryStats = renderer.info.memory;
  const profile = isTouchDevice ? 'Touch' : 'Desktop';
  const pixelRatio = renderer.getPixelRatio().toFixed(2);

  perfOverlay.textContent = [
    'AMBOX PERFORMANCE · ' + profile,
    'FPS: ' + fps.toFixed(1) + '  |  Frame: ' + averageFrameMs.toFixed(1) + ' ms',
    'Network RTT: ' + (perfRttMs === null ? '—' : perfRttMs.toFixed(1) + ' ms'),
    'Quality: ' + gameSettings.quality + '  |  Pixel ratio: ' + pixelRatio,
    'Draw calls: ' + renderStats.calls + '  |  Triangles: ' + renderStats.triangles.toLocaleString(),
    'GPU resources: ' + memoryStats.geometries + ' geometries · ' + memoryStats.textures + ' textures'
  ].join('\n');

  perfSampleStart = now;
  perfSampleFrames = 0;
  perfSampleFrameTime = 0;
  perfLastPaint = now;
}

function getMobileBaseResolutionScale() {
  if (gameSettings.quality === 'high') return 0.9;
  if (gameSettings.quality === 'medium') return 0.78;
  return 0.66;
}

function applyRenderResolution() {
  if (!renderer) return;
  const dpr = window.devicePixelRatio || 1;
  if (isTouchDevice) {
    const base = getMobileBaseResolutionScale();
    if (mobileResolutionScale === null) mobileResolutionScale = base;
    renderer.setPixelRatio(Math.min(dpr, base, mobileResolutionScale));
  } else {
    const scale = gameSettings.quality === 'low' ? 1 : gameSettings.quality === 'high' ? 2 : 1.5;
    renderer.setPixelRatio(Math.min(dpr, scale));
  }
}

function updateMobilePerformance(frameDelta, now) {
  if (!isTouchDevice || !renderer || !Number.isFinite(frameDelta) || frameDelta <= 0) return;
  if (!mobilePerfWindowStart) mobilePerfWindowStart = now;
  mobilePerfTotalMs += frameDelta * 1000;
  mobilePerfFrameCount++;
  if (now - mobilePerfWindowStart < 1800 || mobilePerfFrameCount < 20) return;

  const averageMs = mobilePerfTotalMs / mobilePerfFrameCount;
  const base = getMobileBaseResolutionScale();
  const previous = mobileResolutionScale ?? base;
  if (averageMs > 37) mobileResolutionScale = Math.max(0.55, previous - 0.08);
  else if (averageMs < 30) mobileResolutionScale = Math.min(base, previous + 0.035);

  if (Math.abs((mobileResolutionScale ?? base) - previous) >= 0.02) applyRenderResolution();
  mobilePerfWindowStart = now;
  mobilePerfFrameCount = 0;
  mobilePerfTotalMs = 0;
}

const COLOR_GRADE_SHADER = {
  uniforms: { tDiffuse: { value: null }, uContrast: { value: 1.08 }, uSaturation: { value: 1.06 }, uVignette: { value: 0.16 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uContrast; uniform float uSaturation; uniform float uVignette; varying vec2 vUv;
    void main(){ vec4 c=texture2D(tDiffuse,vUv); vec3 l=vec3(dot(c.rgb,vec3(.2126,.7152,.0722))); c.rgb=mix(l,c.rgb,uSaturation); c.rgb=(c.rgb-.5)*uContrast+.5;
    float v=smoothstep(1.15,.24,length((vUv-.5)*vec2(1.0,.86))); c.rgb*=mix(1.0,v,uVignette); gl_FragColor=c; }`
};

const CAMERA_BLUR_SHADER = {
  uniforms: { tDiffuse: { value: null }, uVelocity: { value: new THREE.Vector2() }, uStrength: { value: 0.22 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 uVelocity; uniform float uStrength; varying vec2 vUv;
    void main(){ vec2 d=uVelocity*uStrength; vec4 c=texture2D(tDiffuse,vUv)*.4; c+=texture2D(tDiffuse,vUv-d*.5)*.3; c+=texture2D(tDiffuse,vUv-d)*.2; c+=texture2D(tDiffuse,vUv+d*.25)*.1; gl_FragColor=c; }`
};

function makeAtmosphereAndClouds(sceneRef) {
  dynamicSkyMaterial = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: {
      uZenith: { value: new THREE.Color(0x367fca) },
      uHorizon: { value: new THREE.Color(0x9bcaf0) },
      uLow: { value: new THREE.Color(0xd8e8f3) },
      uSunColor: { value: new THREE.Color(0xfff4df) },
      uSunDirection: { value: new THREE.Vector3(-0.45, 0.62, -0.5).normalize() }
    },
    vertexShader: `varying vec3 vWorld; void main(){ vec4 w=modelMatrix*vec4(position,1.0); vWorld=normalize(w.xyz-cameraPosition); gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uLow; uniform vec3 uSunColor; uniform vec3 uSunDirection; varying vec3 vWorld;
    void main(){
      vec3 viewDir=normalize(vWorld);
      vec3 sunDir=normalize(uSunDirection);
      float height=max(viewDir.y,0.0);
      float horizonBand=pow(1.0-abs(viewDir.y),2.55);
      float sunAlignment=max(dot(viewDir,sunDir),0.0);
      float rayleighPhase=0.55*(1.0+height*height);
      float miePhase=pow(sunAlignment,12.0);
      float sunDisc=pow(sunAlignment,180.0);
      vec3 col=mix(uHorizon,uZenith,smoothstep(.015,.82,height));
      col=mix(col,uLow,horizonBand*.46);
      col+=uSunColor*(miePhase*.105*rayleighPhase+sunDisc*.72);
      col+=uSunColor*pow(sunAlignment,2.4)*.035;
      gl_FragColor=vec4(col,1.0);
    }`
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 20), dynamicSkyMaterial);
  sky.name = 'ambox-sky-dome';
  sky.frustumCulled = false;
  advancedGraphicsGroup.add(sky);

  const cloudMaterial = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: .42 }, uScale: { value: 1.0 } },
    vertexShader: `varying vec2 vUv; varying vec3 vWorld; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.0); vWorld=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `varying vec2 vUv; varying vec3 vWorld; uniform float uTime; uniform float uOpacity; uniform float uScale;
      float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y); }
      float fbm(vec2 p){ float v=0.,a=.5; for(int i=0;i<5;i++){v+=noise(p)*a;p=p*2.03+17.1;a*=.5;} return v; }
      void main(){ vec2 p=vUv*vec2(7.0,3.4)*uScale+vec2(uTime*.006,uTime*.002); float n=fbm(p); float cloud=smoothstep(.48,.72,n); float edge=smoothstep(0.0,.18,vUv.y)*smoothstep(0.0,.18,1.0-vUv.y); float alpha=cloud*edge*uOpacity; vec3 c=mix(vec3(.34,.43,.55),vec3(.92,.91,.86),clamp(n+.12,0.,1.)); gl_FragColor=vec4(c,alpha); }`
  });
  const cloud = new THREE.Mesh(new THREE.PlaneGeometry(700, 390), cloudMaterial);
  cloud.name = 'ambox-cloud-low';
  cloud.rotation.x = -Math.PI / 2;
  cloud.position.set(0, 92, -80);
  cloud.frustumCulled = false;
  advancedGraphicsGroup.add(cloud);
  advancedCloudLayers.push(cloudMaterial);

  // A second, softer cloud sheet adds parallax-like depth without volumetric ray marching.
  const upperCloudMaterial = cloudMaterial.clone();
  upperCloudMaterial.uniforms.uScale.value = 1.48;
  upperCloudMaterial.uniforms.uOpacity.value = .23;
  const upperCloud = new THREE.Mesh(new THREE.PlaneGeometry(900, 470), upperCloudMaterial);
  upperCloud.name = 'ambox-cloud-upper';
  upperCloud.rotation.x = -Math.PI / 2;
  upperCloud.position.set(0, 118, -150);
  upperCloud.frustumCulled = false;
  advancedGraphicsGroup.add(upperCloud);
  advancedCloudLayers.push(upperCloudMaterial);

  // Screen-space-friendly volumetric light shaft approximation.
  const shaft = new THREE.Mesh(
    new THREE.ConeGeometry(15, 58, 32, 1, true),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uTint: { value: new THREE.Color(0xffd9a0) } },
      vertexShader: `varying vec3 vLocal; varying vec3 vWorld; void main(){ vLocal=position; vec4 w=modelMatrix*vec4(position,1.0); vWorld=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
      fragmentShader: `varying vec3 vLocal; varying vec3 vWorld; uniform float uTime; uniform vec3 uTint;
        void main(){ float h=clamp((vLocal.y+29.0)/58.0,0.0,1.0); float radius=mix(15.0,.05,h); float radial=length(vLocal.xz)/max(radius,.05); float core=1.0-smoothstep(.08,1.0,radial); float fade=smoothstep(0.0,.22,h)*(1.0-smoothstep(.55,1.0,h)); float bands=.88+.12*sin(vWorld.y*.22+uTime*.7); float alpha=core*fade*bands*.075; gl_FragColor=vec4(uTint,alpha); }`
    })
  );
  shaft.position.set(-34, 35, -26);
  shaft.frustumCulled = false;
  advancedGraphicsGroup.add(shaft);
  advancedCloudLayers.push(shaft.material);

  const count = isTouchDevice ? 220 : 720;
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  for (let i=0;i<count;i++) {
    positions[i*3]=(Math.random()-.5)*150;
    positions[i*3+1]=Math.random()*24+1;
    positions[i*3+2]=(Math.random()-.5)*150;
    seeds[i]=Math.random();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(positions,3));
  geo.setAttribute('aSeed',new THREE.BufferAttribute(seeds,1));
  advancedParticleSystem = new THREE.Points(geo,new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    uniforms:{uTime:{value:0},uPixelRatio:{value:Math.min(devicePixelRatio||1,1.5)}},
    vertexShader:`attribute float aSeed; uniform float uTime; uniform float uPixelRatio; varying float vAlpha; void main(){ vec3 p=position; p.y=mod(p.y+uTime*(.8+aSeed*1.4),27.0); p.x+=sin(uTime*.22+aSeed*20.0)*.7; vec4 mv=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*mv; gl_PointSize=clamp((1.8+aSeed*2.2)*uPixelRatio*(90.0/-mv.z),1.0,5.0); vAlpha=.18+aSeed*.25; }`,
    fragmentShader:`varying float vAlpha; void main(){ float d=length(gl_PointCoord-.5); float a=smoothstep(.5,.05,d)*vAlpha; gl_FragColor=vec4(.76,.84,.91,a); }`
  }));
  advancedGraphicsGroup.add(advancedParticleSystem);

  if (gameSettings.quality === 'high' && !isTouchDevice) {
    try {
      const puddle = new Reflector(new THREE.PlaneGeometry(13, 8), {
        clipBias: .002, textureWidth: 512, textureHeight: 512,
        color: 0x87929c, recursion: 0
      });
      puddle.rotation.x = -Math.PI/2;
      puddle.position.set(18,.035,12);
      puddle.material.transparent = true;
      puddle.material.opacity = .72;
      advancedGraphicsGroup.add(puddle);
    } catch (error) { console.warn('AmBox planar reflection unavailable:',error); }
  }
}

function initAdvancedGraphics(sceneRef, cameraRef, rendererRef) {
  advancedGraphicsQuality = gameSettings.quality;
  advancedCloudLayers = [];
  advancedParticleSystem = null;
  dynamicSkyMaterial = null;
  advancedComposer = null;
  advancedGradePass = null;
  advancedMotionPass = null;
  advancedPreviousCamera = null;
  advancedGraphicsGroup = null;
  if (isTouchDevice) return;
  advancedGraphicsGroup = new THREE.Group();
  sceneRef.add(advancedGraphicsGroup);
  advancedCloudLayers = [];
  if (gameSettings.quality !== 'low') makeAtmosphereAndClouds(sceneRef);
  if (gameSettings.quality === 'high' && !isTouchDevice) {
    try {
      advancedComposer = new EffectComposer(rendererRef);
      advancedComposer.addPass(new RenderPass(sceneRef,cameraRef));
      advancedComposer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth,innerHeight),.34,.62,.82));
      advancedMotionPass = new ShaderPass(CAMERA_BLUR_SHADER);
      advancedComposer.addPass(advancedMotionPass);
      advancedGradePass = new ShaderPass(COLOR_GRADE_SHADER);
      advancedComposer.addPass(advancedGradePass);
      advancedComposer.addPass(new OutputPass());
    } catch (error) {
      console.warn('AmBox post-processing fallback:',error);
      advancedComposer = null;
    }
  }
  advancedPreviousCamera = {x:cameraRef.rotation.x,y:cameraRef.rotation.y,z:cameraRef.rotation.z};
}

function disposeAdvancedGraphicsResources({ disposeEnvironment = false } = {}) {
  // Dispose post-processing first so its internal render targets are released
  // before the scene-owned graphics objects are removed.
  if (advancedComposer) {
    for (const pass of advancedComposer.passes || []) {
      pass.dispose?.();
      pass.material?.dispose?.();
    }
    advancedComposer.dispose();
    advancedComposer = null;
  }

  if (advancedGraphicsGroup) {
    scene?.remove(advancedGraphicsGroup);
    advancedGraphicsGroup.traverse(object => object.renderTarget?.dispose?.());
    disposeWorldObjectResources(advancedGraphicsGroup);
    advancedGraphicsGroup = null;
  }

  advancedCloudLayers = [];
  advancedParticleSystem = null;
  advancedGradePass = null;
  advancedMotionPass = null;
  advancedPreviousCamera = null;

  if (disposeEnvironment && envTex) {
    envTex.dispose();
    envTex = null;
    if (scene) scene.environment = null;
  }
}

function rebuildAdvancedGraphicsForQuality() {
  if (!renderer || !scene || !camera) return;

  disposeAdvancedGraphicsResources({ disposeEnvironment: true });
  buildEnvironmentMap();
  initAdvancedGraphics(scene, camera, renderer);
}

function renderAdvancedGraphics(dt, cameraRef, rendererRef, sceneRef) {
  for (const material of advancedCloudLayers) material.uniforms.uTime.value += dt;
  if (advancedParticleSystem) advancedParticleSystem.material.uniforms.uTime.value += dt;
  if (advancedComposer && advancedMotionPass && advancedPreviousCamera) {
    const dx=THREE.MathUtils.clamp(cameraRef.rotation.y-advancedPreviousCamera.y,-.08,.08);
    const dy=THREE.MathUtils.clamp(cameraRef.rotation.x-advancedPreviousCamera.x,-.08,.08);
    advancedMotionPass.uniforms.uVelocity.value.set(dx,dy);
    advancedPreviousCamera.x=cameraRef.rotation.x;
    advancedPreviousCamera.y=cameraRef.rotation.y;
    advancedPreviousCamera.z=cameraRef.rotation.z;
    advancedComposer.render(dt);
  } else rendererRef.render(sceneRef,cameraRef);
}

function resizeAdvancedGraphics(width,height) {
  advancedComposer?.setSize(width,height);
}

function showToast(text, duration = 2400) {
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

// ================= DEFINISI KARAKTER =================
const CHARACTERS = {
  jett: {
    name: 'Jett', icon: '⚔️',
    desc: 'Wind Assassin (Referensi Foto 6)',
    hp: 100, speed: 1.25, dmg: 1.10,
    ability: 'Blade Storm', cooldown: 10,
    shirt: 0x14324a, pants: 0x1b2436, hair: 0xe8f1ff,
    special: 'jett'
  },
  ghost: {
    name: 'Ghost', icon: '👻',
    desc: 'Spesialis senyap',
    hp: 100, speed: 1.0, dmg: 1.15,
    ability: 'Silent Step', cooldown: 12,
    shirt: 0x2a3a4d, pants: 0x181c22, hair: 0x111111,
    special: 'ghost'
  },
  tank: {
    name: 'Tank', icon: '🛡️',
    desc: 'Benteng hidup',
    hp: 150, speed: 0.85, dmg: 1.0,
    ability: 'Iron Skin', cooldown: 15,
    shirt: 0x5a4632, pants: 0x2b241c, hair: 0x2b1d0e,
    special: 'tank'
  },
  runner: {
    name: 'Runner', icon: '⚡',
    desc: 'Kilat',
    hp: 80, speed: 1.35, dmg: 0.9,
    ability: 'Sprint', cooldown: 8,
    shirt: 0x2f7d5a, pants: 0x1a2b22, hair: 0x101010,
    special: 'runner'
  },
  medic: {
    name: 'Medic', icon: '⚕️',
    desc: 'Penyembuh',
    hp: 110, speed: 1.0, dmg: 0.95,
    ability: 'Self Heal', cooldown: 20,
    shirt: 0xdde6ee, pants: 0x3a4a5a, hair: 0x332211,
    special: 'medic'
  }
};

// ================= DEFINISI MOBIL =================
const CARS = {
  e30: { name: 'E30 Classic Coupe', desc: 'Putih klasik kotak 80-an' },
  supra: { name: 'Supra JDM', desc: 'Putih melengkung + sayap besar' },
  hellcat: { name: 'Hellcat Muscle', desc: 'Hitam lebar ganas' }
};

const CAR_COLORS = {
  white: 0xf2f2f2,
  black: 0x141414,
  red: 0xd12c2c,
  cyan: 0x1fc8db
};

// ================= DEFINISI MAP =================
const MAPS = {
  hillside: { name: 'Hillside Anime Town', theme: 'day' },
  railway: { name: 'Railway Suburb', theme: 'day' },
  downtown: { name: 'Downtown Metro', theme: 'night' }
};

// ================= STATE =================
let scene, camera, renderer, clock;
let localRig, localPlayer;
let remotePlayers = new Map();
let socket = null;
let socketConnecting = false;
let mode = 'local';
let currentRoomInfo = null;
let gameStarted = false;
let gameLoopRunning = false;
let animationFrameId = 0;
let rendererContextLost = false;
let resumeAfterContextRestore = false;
let pauseOverlay = null;

let worldConfig = {
  code: 'GLOBAL',
  name: 'Ambox World',
  seed: 1337,
  theme: 'sunset',
  mapId: 'hillside',
  density: 1,
  gravity: 22,
  pvp: true,
  cops: true,
  ragdoll: true,
  mode: 'free',
  maxPlayers: 16
};

let selectedCharacter = 'jett';
let selectedCar = 'e30';
let selectedCarColor = 'white';
let selectedMap = 'hillside';

let rng = mulberry32(1337);
let money = 500;
let hp = 100;
let maxHp = 100;
let armor = 0;
let speedMultiplier = 1;
let kills = 0;
let level = 1;
let dead = false;
let deadTimer = 0;
let cameraRoll = 0;

let abilityCooldown = 0;
let abilityActiveTimer = 0;
let abilityType = null;

let unlockedWeapons = ['pistol'];
let currentWeaponIdx = 0;
const WEAPONS = {
  pistol:  { name: 'Pistol',  magSize: 15, ammo: 15, reserve: 120, dmg: 35, rof: 0.22, spread: 0.008, recoil: 0.55, auto: false, pellets: 1 },
  smg:     { name: 'SMG',     magSize: 35, ammo: 35, reserve: 210, dmg: 22, rof: 0.075, spread: 0.018, recoil: 0.32, auto: true, pellets: 1 },
  shotgun: { name: 'Shotgun', magSize: 6,  ammo: 6,  reserve: 48,  dmg: 26, rof: 0.75, spread: 0.055, recoil: 1.25, auto: false, pellets: 7 }
};
let reloading = false;
let reloadTimer = 0;
let adsActive = false;
let lastShotTime = 0;

let currentMission = null;
let missionMarkers = [];
let activeDrivingTrial = null;
let drivingTrialMarkers = [];
let suppressDrivingTrialPersistenceForTest = false;
const DRIVING_TRIAL_RECORDS_KEY = 'ambox_driving_trial_records_v1';
let activeCourierContract = null;
let courierContractMarkers = [];
let courierCargo = null;
let suppressCourierPersistenceForTest = false;
const COURIER_RECORDS_KEY = 'ambox_courier_contract_records_v1';
const COURIER_CONTRACT_PROFILES = Object.freeze({
  hillside: Object.freeze({
    id: 'hillside', name: 'Hillside Parcel Run', axis: 'z',
    pickup: Object.freeze({ x: 0, z: -126 }),
    delivery: Object.freeze({ x: 0, z: 126 }),
    radius: 6.5, reward: 650, timeBonus: 200, bonusLimit: 38
  }),
  railway: Object.freeze({
    id: 'railway', name: 'Railway Express Delivery', axis: 'x',
    pickup: Object.freeze({ x: -126, z: 0 }),
    delivery: Object.freeze({ x: 126, z: 0 }),
    radius: 6.5, reward: 700, timeBonus: 225, bonusLimit: 38
  }),
  downtown: Object.freeze({
    id: 'downtown', name: 'Downtown Parcel Circuit', axis: 'x',
    pickup: Object.freeze({ x: -126, z: 0 }),
    delivery: Object.freeze({ x: 126, z: 0 }),
    radius: 6.5, reward: 750, timeBonus: 250, bonusLimit: 38
  })
});
let courierRecords = (() => {
  try {
    const stored = JSON.parse(localStorage.getItem(COURIER_RECORDS_KEY) || '{}');
    return Object.fromEntries(Object.entries(stored).filter(([mapId, value]) =>
      Object.prototype.hasOwnProperty.call(COURIER_CONTRACT_PROFILES, mapId)
      && Number.isFinite(value) && value > 0
    ));
  } catch {
    return {};
  }
})();
const DRIVING_TRIAL_PROFILES = Object.freeze({
  hillside: Object.freeze({
    id: 'hillside',
    name: 'Hillside Ridge Run',
    reward: 450,
    radius: 5.5,
    axis: 'z',
    checkpoints: Object.freeze([
      Object.freeze({ x: 0, z: -42 }),
      Object.freeze({ x: 0, z: -84 }),
      Object.freeze({ x: 0, z: -126 }),
      Object.freeze({ x: 0, z: 0 })
    ])
  }),
  railway: Object.freeze({
    id: 'railway',
    name: 'Railway Express',
    reward: 500,
    radius: 5.5,
    axis: 'x',
    checkpoints: Object.freeze([
      Object.freeze({ x: -42, z: 0 }),
      Object.freeze({ x: -84, z: 0 }),
      Object.freeze({ x: -126, z: 0 }),
      Object.freeze({ x: 0, z: 0 })
    ])
  }),
  downtown: Object.freeze({
    id: 'downtown',
    name: 'Downtown Night Circuit',
    reward: 550,
    radius: 5.5,
    axis: 'x',
    checkpoints: Object.freeze([
      Object.freeze({ x: 42, z: 0 }),
      Object.freeze({ x: 84, z: 0 }),
      Object.freeze({ x: 126, z: 0 }),
      Object.freeze({ x: 0, z: 0 })
    ])
  })
});
let drivingTrialRecords = (() => {
  try {
    const stored = JSON.parse(localStorage.getItem(DRIVING_TRIAL_RECORDS_KEY) || '{}');
    return Object.fromEntries(Object.entries(stored).filter(([mapId, value]) =>
      Object.prototype.hasOwnProperty.call(DRIVING_TRIAL_PROFILES, mapId)
      && Number.isFinite(value) && value > 0
    ));
  } catch {
    return {};
  }
})();
const DISCOVERY_KEY = 'ambox_discoveries_v1';
const DISCOVERY_RADIUS = 8;
// Points lie on each map's main road (same axis as its courier contract).
const DISCOVERY_OFFSETS = Object.freeze([-84, -42, 42, 84]);
let discoveryMarkers = [];
const MISSION_PROGRESS_KEY = 'ambox_mission_progress_v1';
let missionProgress = (() => {
  try {
    const stored = JSON.parse(localStorage.getItem(MISSION_PROGRESS_KEY) || '{}');
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
    return Object.fromEntries(Object.entries(stored)
      .filter(([scope, ids]) => typeof scope === 'string' && scope.length <= 80 && Array.isArray(ids))
      .map(([scope, ids]) => [scope, [...new Set(ids.filter(id => typeof id === 'string' && /^[a-z0-9_-]{1,32}$/i.test(id)))]]));
  } catch {
    return {};
  }
})();
let discoveries = (() => {
  try {
    const stored = JSON.parse(localStorage.getItem(DISCOVERY_KEY) || '{}');
    return Object.fromEntries(Object.keys(COURIER_CONTRACT_PROFILES).map(mapId => [mapId,
      Array.isArray(stored?.[mapId])
        ? [...new Set(stored[mapId].filter(i => Number.isInteger(i) && i >= 0 && i < DISCOVERY_OFFSETS.length))]
        : []]));
  } catch {
    return {};
  }
})();
let keys = {};
let vehicles = [];
let ambientTraffic = null;
let ambientPedestrians = null;
let ambientCrossingPedestrians = null;
let ambientEventState = null;
let downtownBuildingColliders = [];
let downtownInteriorColliders = [];
let downtownInteriorGroup = null;
let downtownInteriorActive = false;
let downtownInteriorReturn = null;
let mapInteriorDoor = null;
let mapInteriorName = 'interior';
let mapInteriorExteriorColliders = [];
let downtownPedestrianWalkActive = false;
let downtownTrafficSignal = null;
let downtownSignalVisual = null;
let nearVehicle = null;
let inVehicle = null;
let wantedLevel = 0;
let wantedTimer = 0;
let policeUnits = [];
let policeOfficers = [];
let npcs = [];
let barrels = [];
let pickups = [];
let tracers = [];
let particles = [];
let casings = [];
const shotImpactScratch = new THREE.Vector3();
let vehicleSurfaceParticles = [];
let vehicleSurfaceParticlePool = [];
let vehicleTireMarks = [];
let vehicleTireMarkPool = [];
let vehicleSurfaceParticleGeometry = null;
let vehicleSurfaceParticleMaterials = null;
let vehicleTireMarkGeometry = null;
let ragdolls = [];

let yaw = 0;
let pitch = 0;
let lookDeltaX = 0;
let lookDeltaY = 0;
let mouseDown = false;
let touchShoot = false;
let joyVec = { x: 0, y: 0 };
let touchJoystickPointerId = null;
let touchLookPointerId = null;
let playerBob = 0;
let recoil = 0;
let reloadAnim = 0;
let isTouchDevice = false;
let jettBlades = [];

let minimapCtx;
let audioCtx;
let viewRoot, muzzleFlashMesh, muzzleLight, viewMag, gunGroup;
let worldGroup;
const DOWNTOWN_SPATIAL_CHUNK_SIZE = 48;
let downtownSpatialChunkStats = { buildingChunks: 0, buildingBatches: 0, signChunks: 0, signBatches: 0, maxInstancesPerChunk: 0 };
let sunLight, hemiLight;
let lightningTimer = 0;
let dynamicWorldTime = 8.5;
let dynamicWorldAccumulator = 0;
let dynamicCityMaterials = [];
let dynamicSkyMaterial = null;
const DYNAMIC_WORLD_STOPS = Object.freeze([
  Object.freeze({ t: 0, sky: 0x071326, haze: 0x182c45, low: 0x111b35, fog: 0x111a2b, sun: 0x8ba9e8, sunPower: 0.22, hemi: 0x33476b, ground: 0x111827, hemiPower: 0.35 }),
  Object.freeze({ t: 5, sky: 0x4a6385, haze: 0xe9a77c, low: 0xf3b98b, fog: 0xb7a5a0, sun: 0xffb477, sunPower: 0.8, hemi: 0x8a9ab2, ground: 0x4b493d, hemiPower: 0.65 }),
  Object.freeze({ t: 8, sky: 0x367fca, haze: 0x9bcaf0, low: 0xd8e8f3, fog: 0x9bcaf0, sun: 0xfff4df, sunPower: 2.3, hemi: 0xcde8ff, ground: 0x4a7a3a, hemiPower: 1.0 }),
  Object.freeze({ t: 16, sky: 0x367fca, haze: 0x9bcaf0, low: 0xd8e8f3, fog: 0x9bcaf0, sun: 0xfff4df, sunPower: 2.3, hemi: 0xcde8ff, ground: 0x4a7a3a, hemiPower: 1.0 }),
  Object.freeze({ t: 19, sky: 0x9b4d78, haze: 0xf08a5d, low: 0xffbd83, fog: 0xd17c75, sun: 0xffa45f, sunPower: 1.25, hemi: 0xffb37a, ground: 0x3a243b, hemiPower: 0.72 }),
  Object.freeze({ t: 21, sky: 0x10172d, haze: 0x27334d, low: 0x20243a, fog: 0x182238, sun: 0x9aade0, sunPower: 0.32, hemi: 0x465779, ground: 0x171b2b, hemiPower: 0.4 }),
  Object.freeze({ t: 24, sky: 0x071326, haze: 0x182c45, low: 0x111b35, fog: 0x111a2b, sun: 0x8ba9e8, sunPower: 0.22, hemi: 0x33476b, ground: 0x111827, hemiPower: 0.35 })
]);
const dynamicColorA = new THREE.Color();
const dynamicColorB = new THREE.Color();
const dynamicColorC = new THREE.Color();
let envTex;

// ================= AKUN & TEMAN =================
const STORAGE_KEYS = {
  ACCOUNTS: 'ambox_accounts_v6',
  CURRENT: 'ambox_current_user_v6',
  FRIENDS: 'ambox_friends_v6',
  WORLDS: 'ambox_worlds_v6'
};

let currentUser = null;
let pendingAccountOperation = null;
let friendsList = [];
const ROOM_CHAT_MUTES_KEY = 'ambox_room_chat_mutes_v1';
let mutedRoomChatCodes = new Set();
let pendingRoomChatText = null;

function loadRoomChatMutes() {
  try {
    const saved = JSON.parse(localStorage.getItem(ROOM_CHAT_MUTES_KEY) || '[]');
    mutedRoomChatCodes = new Set(Array.isArray(saved)
      ? saved.filter(code => typeof code === 'string' && /^[A-Z0-9-]{4,12}$/.test(code)).slice(0, 100)
      : []);
  } catch { mutedRoomChatCodes = new Set(); }
}
function saveRoomChatMutes() {
  localStorage.setItem(ROOM_CHAT_MUTES_KEY, JSON.stringify([...mutedRoomChatCodes]));
}
function setRoomChatAvailability(available) {
  const toggle = $('btn-room-chat');
  const panel = $('room-chat-panel');
  const wrap = $('room-chat-toggle-wrap');
  const enabled = !!available && mode === 'online' && !!currentRoomInfo && !!socket?.connected;
  wrap?.classList.toggle('hidden', !enabled);
  if (!enabled) {
    panel?.classList.add('hidden');
    toggle?.setAttribute('aria-expanded', 'false');
    pendingRoomChatText = null;
    const send = $('room-chat-send');
    if (send) send.disabled = false;
  }
  return enabled;
}
function appendRoomChatMessage(message) {
  const log = $('room-chat-log');
  if (!log || !message || typeof message.text !== 'string') return false;
  const senderCode = typeof message.senderCode === 'string' ? message.senderCode : '';
  if (senderCode && mutedRoomChatCodes.has(senderCode)) return false;

  const row = document.createElement('article');
  row.className = 'room-chat-message';
  row.dataset.senderCode = senderCode;
  const meta = document.createElement('div');
  meta.className = 'room-chat-meta';
  const name = document.createElement('strong');
  name.textContent = String(message.senderName || 'Player').slice(0, 16);
  const time = document.createElement('time');
  const timestamp = Number(message.createdAt);
  time.textContent = new Date(Number.isFinite(timestamp) ? timestamp : Date.now())
    .toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  meta.append(name, time);
  const body = document.createElement('p');
  body.textContent = message.text;
  row.append(meta, body);

  if (senderCode && senderCode !== currentUser?.code) {
    const mute = document.createElement('button');
    mute.type = 'button';
    mute.className = 'room-chat-mute';
    mute.textContent = 'Senyapkan';
    mute.addEventListener('click', () => {
      if (mutedRoomChatCodes.size >= 100 && !mutedRoomChatCodes.has(senderCode)) {
        mutedRoomChatCodes.delete(mutedRoomChatCodes.values().next().value);
      }
      mutedRoomChatCodes.add(senderCode);
      saveRoomChatMutes();
      log.querySelectorAll('.room-chat-message').forEach(item => {
        if (item.dataset.senderCode === senderCode) item.remove();
      });
    });
    row.appendChild(mute);
  }

  log.appendChild(row);
  while (log.children.length > 40) log.firstElementChild.remove();
  log.scrollTop = log.scrollHeight;
  return true;
}
function renderRoomChatHistory(messages) {
  const log = $('room-chat-log');
  if (!log) return 0;
  log.replaceChildren();
  if (!Array.isArray(messages)) return 0;
  let rendered = 0;
  messages.slice(-30).forEach(message => {
    if (appendRoomChatMessage(message)) rendered += 1;
  });
  return rendered;
}
function subscribeToFriendsPresence() {
  if (!socket?.connected || !currentUser?.username) return;
  friendsList.forEach(friend => {
    socket.emit('lookupFriend', { code: friend.code });
    socket.emit('watchFriend', { code: friend.code });
  });
}

function loadAccounts() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEYS.ACCOUNTS) || '{}');
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return Object.create(null);
    return Object.assign(Object.create(null), stored);
  } catch {
    return Object.create(null);
  }
}
function saveAccounts(obj) {
  localStorage.setItem(STORAGE_KEYS.ACCOUNTS, JSON.stringify(obj));
}
function saveCurrentUser() {
  if (currentUser) {
    const { password, ...safeUser } = currentUser;
    // Keep an unmigrated legacy password only in its existing storage slot until
    // the server accepts the one-time migration; never rewrite it from this helper.
    if (password && !safeUser.sessionToken) return;
    localStorage.setItem(STORAGE_KEYS.CURRENT, JSON.stringify(safeUser));
  } else {
    localStorage.removeItem(STORAGE_KEYS.CURRENT);
  }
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

function clearLegacyAccountPassword(username) {
  const key = String(username || '').toLowerCase();
  if (!key) return;
  const accounts = loadAccounts();
  if (accounts[key] && Object.prototype.hasOwnProperty.call(accounts[key], 'password')) {
    delete accounts[key].password;
    saveAccounts(accounts);
  }
}
function acceptServerProfile(profile) {
  if (!profile || typeof profile.username !== 'string') return false;
  const usernameKey = profile.username.toLowerCase();
  if (pendingAccountOperation && pendingAccountOperation.username !== usernameKey) return false;
  const sameAccount = currentUser?.username?.toLowerCase() === usernameKey;
  const sessionToken = profile.sessionToken || (sameAccount ? currentUser.sessionToken : null);
  if (typeof sessionToken !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(sessionToken)) return false;

  const previous = sameAccount ? currentUser : {};
  const { password, passwordHash, sessions, ...safeProfile } = profile;
  currentUser = { ...previous, ...safeProfile, sessionToken };
  delete currentUser.password;
  delete currentUser.passwordHash;
  delete currentUser.sessions;
  clearLegacyAccountPassword(usernameKey);
  pendingAccountOperation = null;
  saveCurrentUser();
  applyUserToGame();
  updateAccountUI();
  subscribeToFriendsPresence();
  return true;
}

function clearRevokedAccountSession() {
  if (!currentUser?.sessionToken) return false;
  currentUser = null;
  pendingAccountOperation = null;
  saveCurrentUser();
  applyUserToGame();
  updateAccountUI();
  return true;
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

async function waitForAccountConnection() {
  if (socket?.connected) return true;
  let activeSocket = socket;
  if (!activeSocket || !activeSocket.active) activeSocket = await connectSocket();
  if (activeSocket?.connected) return true;
  if (!activeSocket) return false;
  return new Promise(resolve => {
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeSocket.off('connect', onConnect);
      activeSocket.off('connect_error', onError);
      resolve(value);
    };
    const onConnect = () => finish(true);
    const onError = () => finish(false);
    const timer = setTimeout(() => finish(false), 10000);
    activeSocket.once('connect', onConnect);
    activeSocket.once('connect_error', onError);
    if (activeSocket.connected) finish(true);
  });
}

function decodeLegacyPassword(encoded) {
  if (typeof encoded !== 'string' || !encoded) return null;
  try { return atob(encoded); } catch { return null; }
}

async function createAccount(username, password) {
  const uname = String(username || '').trim();
  const pass = String(password || '');
  if (!/^[a-zA-Z0-9_]{3,14}$/.test(uname)) {
    return { ok: false, msg: 'Username 3–14 karakter; gunakan huruf, angka, atau _' };
  }
  if (pass.length < 3 || pass.length > 128) return { ok: false, msg: 'Password harus 3–128 karakter' };
  if (pendingAccountOperation) return { ok: false, msg: 'Permintaan akun sebelumnya masih diproses' };
  if (!await waitForAccountConnection()) {
    return { ok: false, msg: 'Server akun belum terhubung. Periksa koneksi lalu coba lagi.' };
  }
  pendingAccountOperation = { type: 'register', username: uname.toLowerCase() };
  socket.emit('registerProfile', { username: uname, password: pass });
  return { ok: true, msg: 'Mengirim pendaftaran ke server...' };
}

async function loginAccount(username, password) {
  const rawUsername = String(username || '').trim();
  const uname = rawUsername.toLowerCase();
  const pass = String(password || '');
  if (!/^[a-zA-Z0-9_]{3,14}$/.test(rawUsername) || pass.length < 3 || pass.length > 128) {
    return { ok: false, msg: 'Username atau password tidak valid' };
  }
  if (pendingAccountOperation) return { ok: false, msg: 'Permintaan akun sebelumnya masih diproses' };
  if (!await waitForAccountConnection()) {
    return { ok: false, msg: 'Server akun belum terhubung. Periksa koneksi lalu coba lagi.' };
  }

  const legacyAccount = loadAccounts()[uname];
  let eventName = 'loginProfile';
  let legacyCode;
  if (typeof legacyAccount?.password === 'string') {
    let encoded = null;
    try { encoded = btoa(pass); } catch {}
    if (encoded && encoded === legacyAccount.password) {
      // One-time migration for accounts created by older offline-capable builds.
      eventName = 'authenticateProfile';
      legacyCode = legacyAccount.code;
    }
  }
  pendingAccountOperation = { type: 'login', username: uname };
  socket.emit(eventName, { username: rawUsername, password: pass, code: legacyCode });
  return { ok: true, msg: 'Memverifikasi akun ke server...' };
}

function saveUserProgress() {
  if (!currentUser) return;
  currentUser.money = money;
  currentUser.kills = kills;
  currentUser.level = level;
  currentUser.unlockedWeapons = [...unlockedWeapons];
  currentUser.character = selectedCharacter;
  currentUser.carModel = selectedCar;
  currentUser.speedMultiplier = speedMultiplier;
  currentUser.maxHp = maxHp;

  const accounts = loadAccounts();
  const key = currentUser.username.toLowerCase();
  const legacyPassword = currentUser.password || accounts[key]?.password;
  const { password, sessionToken, ...cachedProfile } = currentUser;
  accounts[key] = cachedProfile;
  if (!sessionToken && legacyPassword) accounts[key].password = legacyPassword;
  else delete accounts[key].password;
  saveAccounts(accounts);
  saveCurrentUser();

  if (socket && socket.connected && currentUser.sessionToken) {
    socket.emit('saveProfile', {
      username: currentUser.username,
      code: currentUser.code,
      money, kills, level,
      unlockedWeapons,
      character: selectedCharacter,
      carModel: selectedCar,
      speedMultiplier, maxHp
    });
  }
}

function applyUserToGame() {
  if (!currentUser) {
    money = 500; kills = 0; level = 1; maxHp = 100; hp = 100;
    unlockedWeapons = ['pistol']; speedMultiplier = 1;
    currentWeaponIdx = 0;
    return;
  }
  money = currentUser.money ?? 500;
  kills = currentUser.kills ?? 0;
  level = currentUser.level ?? 1;
  maxHp = currentUser.maxHp ?? 100;
  hp = maxHp;
  unlockedWeapons = Array.isArray(currentUser.unlockedWeapons) && currentUser.unlockedWeapons.length
    ? [...currentUser.unlockedWeapons] : ['pistol'];
  if (currentUser.character && CHARACTERS[currentUser.character]) {
    selectedCharacter = currentUser.character;
  }
  if (currentUser.carModel && CARS[currentUser.carModel]) {
    selectedCar = currentUser.carModel;
  }
  speedMultiplier = currentUser.speedMultiplier ?? 1;
  currentWeaponIdx = 0;
}

function updateAccountUI() {
  const accBox = $('account-box');
  const profBox = $('profile-box');
  if (!accBox || !profBox) return;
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
    const room = f.roomCode ? `Room: ${escapeHTML(f.roomCode)}` : '';
    return `<div class="list-row">
      <div><b>${escapeHTML(f.username)}</b> <small style="opacity:.7">${escapeHTML(f.code)}</small><br><small>${online} ${room}</small></div>
      <div style="display:flex;gap:4px">
        ${f.roomCode ? `<button class="btn-sm" data-join="${escapeHTML(f.roomCode)}">Gabung</button>` : ''}
        ${f.online ? `<button class="btn-sm alt" data-invite="${escapeHTML(f.code)}">Undang</button>` : ''}
      </div>
    </div>`;
  }).join('');

  box.querySelectorAll('[data-join]').forEach(btn => {
    btn.addEventListener('click', () => window.__joinFriendRoom(btn.dataset.join));
  });
  box.querySelectorAll('[data-invite]').forEach(btn => {
    btn.addEventListener('click', () => window.__inviteFriend(btn.dataset.invite));
  });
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
  friendsList.push({ username: 'Mencari...', code, online: false, roomCode: null });
  saveFriendsStorage();
  renderFriendsUI();
  if (socket && socket.connected) {
    socket.emit('lookupFriend', { code });
    socket.emit('watchFriend', { code });
  } else {
    showToast('Teman ditambahkan (offline)');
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
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(600, now);
      osc.frequency.exponentialRampToValueAtTime(1400, now + 0.12);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    }
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.55);
  } catch {}
}

// ================= PROCEDURAL SURFACE MATERIALS =================
// Small deterministic tileable grayscale maps are shared by the material library.
// They add subtle micro-surface variation without allocating per-object textures.
function createProceduralSurfaceTexture(seed, size = 64) {
  const data = new Uint8Array(size * size * 4);
  const tau = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const broad = Math.sin(tau * (u * 3 + v * 2) + seed * 1.7) * 10;
      const fine = Math.sin(tau * (u * 11 - v * 7) + seed * 2.3) * 5;
      const grain = Math.sin(tau * (u * 23 + v * 19) + seed * 3.1) * 3;
      const value = Math.max(0, Math.min(255, Math.round(128 + broad + fine + grain)));
      const index = (y * size + x) * 4;
      data[index] = value;
      data[index + 1] = value;
      data[index + 2] = value;
      data[index + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.repeat.set(6, 6);
  texture.anisotropy = 2;
  texture.needsUpdate = true;
  return texture;
}

function createProceduralSurfaceMaterial({ color, roughness, metalness = 0, seed, bumpScale = 0.018, physical = false, transparent = false, opacity = 1 }) {
  const texture = createProceduralSurfaceTexture(seed);
  const Material = physical ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  return new Material({
    color,
    roughness,
    metalness,
    roughnessMap: texture,
    bumpMap: texture,
    bumpScale,
    transparent,
    opacity,
    ...(physical ? { clearcoat: 0.62, clearcoatRoughness: 0.2 } : {})
  });
}

// ================= SHARED MATERIALS =================
const shared = {
  asphalt: createProceduralSurfaceMaterial({ color: 0x2b2e35, roughness: 0.92, metalness: 0.025, seed: 3, bumpScale: 0.012 }),
  concrete: createProceduralSurfaceMaterial({ color: 0x777b80, roughness: 0.88, metalness: 0.015, seed: 7, bumpScale: 0.022 }),
  paintedMetal: createProceduralSurfaceMaterial({ color: 0x536171, roughness: 0.42, metalness: 0.62, seed: 11, bumpScale: 0.008 }),
  foliage: createProceduralSurfaceMaterial({ color: 0x2f7d32, roughness: 0.9, metalness: 0, seed: 17, bumpScale: 0.012 }),
  wetAsphalt: createProceduralSurfaceMaterial({ color: 0x303b48, roughness: 0.2, metalness: 0.34, seed: 23, bumpScale: 0.006, physical: true }),
  glass: createProceduralSurfaceMaterial({ color: 0x16202b, roughness: 0.1, metalness: 0.85, seed: 29, bumpScale: 0.002, physical: true, transparent: true, opacity: 0.88 }),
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
  crate: new THREE.MeshStandardMaterial({ color: 0x8b6134, roughness: 0.85 }),
  tire: new THREE.MeshStandardMaterial({ color: 0x121212, roughness: 0.9 }),
  chrome: new THREE.MeshStandardMaterial({ color: 0xd8dde4, roughness: 0.2, metalness: 0.95 }),
  caliperRed: new THREE.MeshStandardMaterial({ color: 0xd92626, roughness: 0.4, metalness: 0.4 }),
  cyanGlow: new THREE.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x00b4db, emissiveIntensity: 1.3, roughness: 0.3 }),
  bladeMetal: new THREE.MeshStandardMaterial({ color: 0xd6e4f0, roughness: 0.25, metalness: 0.9 }),
  hairWhite: new THREE.MeshStandardMaterial({ color: 0xeaf3ff, roughness: 0.65 }),
  hairDark: new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.85 }),
  vestBlue: new THREE.MeshStandardMaterial({ color: 0x14324a, roughness: 0.7 }),
  vestAccent: new THREE.MeshStandardMaterial({ color: 0x1f7a9c, roughness: 0.55 })
};

// ================= THEME =================
function applyTheme(themeName) {
  if (!scene) return;
  if (themeName === 'dynamic') {
    updateDynamicWorld(0, true);
  } else if (themeName === 'sunset') {
    scene.background = new THREE.Color(0x9b4d78);
    scene.fog = new THREE.Fog(0xf08a5d, 90, 430);
    if (sunLight) { sunLight.color.setHex(0xffc078); sunLight.intensity = 2.7; }
    if (hemiLight) { hemiLight.color.setHex(0xffb37a); hemiLight.groundColor.setHex(0x3a243b); hemiLight.intensity = 0.8; }
  } else if (themeName === 'night') {
    scene.background = new THREE.Color(0x070b1a);
    scene.fog = new THREE.Fog(0x0b1226, 70, 340);
    if (sunLight) { sunLight.color.setHex(0x88aaff); sunLight.intensity = 0.95; }
    if (hemiLight) { hemiLight.color.setHex(0x334477); hemiLight.groundColor.setHex(0x111122); hemiLight.intensity = 0.5; }
  } else if (themeName === 'storm') {
    scene.background = new THREE.Color(0x261b35);
    scene.fog = new THREE.Fog(0x3a2a50, 40, 240);
    if (sunLight) { sunLight.color.setHex(0xaa99cc); sunLight.intensity = 1.15; }
    if (hemiLight) { hemiLight.color.setHex(0x665588); hemiLight.groundColor.setHex(0x221a30); hemiLight.intensity = 0.55; }
  } else {
    // day — anime bright sky (Foto 4-5)
    scene.background = new THREE.Color(0x4da6ff);
    scene.fog = new THREE.Fog(0x9cd0ff, 120, 520);
    if (sunLight) { sunLight.color.setHex(0xfff8e8); sunLight.intensity = 2.9; }
    if (hemiLight) { hemiLight.color.setHex(0xcde8ff); hemiLight.groundColor.setHex(0x4a7a3a); hemiLight.intensity = 1.0; }
  }
}

function updateDynamicWorld(dt, force = false) {
  if (worldConfig.theme !== 'dynamic' || !scene) return;
  dynamicWorldAccumulator += Math.max(0, dt || 0);
  if (!force && dynamicWorldAccumulator < 0.25) return;
  const elapsed = dynamicWorldAccumulator;
  dynamicWorldAccumulator = 0;
  if (!scene.fog) scene.fog = new THREE.Fog(0x9bcaf0, 120, 520);
  dynamicWorldTime = (dynamicWorldTime + elapsed * 0.04) % 24;

  const stops = DYNAMIC_WORLD_STOPS;
  let index = 0;
  while (index < stops.length - 2 && dynamicWorldTime > stops[index + 1].t) index++;
  const a = stops[index], b = stops[index + 1];
  const raw = clamp((dynamicWorldTime - a.t) / Math.max(0.001, b.t - a.t), 0, 1);
  const blend = raw * raw * (3 - 2 * raw);
  const color = (key, target) => {
    dynamicColorA.setHex(a[key]);
    dynamicColorB.setHex(b[key]);
    return target.copy(dynamicColorA).lerp(dynamicColorB, blend);
  };

  const skyColor = color('sky', dynamicColorC);
  if (scene.background?.isColor) scene.background.copy(skyColor);
  else scene.background = skyColor.clone();
  if (scene.fog) {
    scene.fog.color.copy(color('fog', dynamicColorC));
    scene.fog.near = 70 + Math.sin((dynamicWorldTime / 24) * Math.PI) * 50;
    scene.fog.far = 320 + Math.sin((dynamicWorldTime / 24) * Math.PI) * 200;
  }
  if (sunLight) {
    sunLight.color.copy(color('sun', dynamicColorC));
    sunLight.intensity = THREE.MathUtils.lerp(a.sunPower, b.sunPower, blend);
    const angle = ((dynamicWorldTime - 6) / 24) * Math.PI * 2;
    sunLight.position.set(Math.cos(angle) * 120, Math.sin(angle) * 115, 50);
  }
  if (hemiLight) {
    hemiLight.color.copy(color('hemi', dynamicColorC));
    hemiLight.groundColor.copy(color('ground', dynamicColorC));
    hemiLight.intensity = THREE.MathUtils.lerp(a.hemiPower, b.hemiPower, blend);
  }
  if (dynamicSkyMaterial) {
    dynamicSkyMaterial.uniforms.uZenith.value.copy(color('sky', dynamicColorC));
    dynamicSkyMaterial.uniforms.uHorizon.value.copy(color('haze', dynamicColorC));
    dynamicSkyMaterial.uniforms.uLow.value.copy(color('low', dynamicColorC));
    const sunAngle = ((dynamicWorldTime - 6) / 24) * Math.PI * 2;
    dynamicSkyMaterial.uniforms.uSunDirection.value.set(Math.cos(sunAngle), Math.sin(sunAngle), -0.5).normalize();
    dynamicSkyMaterial.uniforms.uSunColor.value.copy(color('sun', dynamicColorC));
  }
  const nightAmount = Math.max(
    1 - THREE.MathUtils.smoothstep(dynamicWorldTime, 5, 8),
    THREE.MathUtils.smoothstep(dynamicWorldTime, 18, 22)
  );
  for (const entry of dynamicCityMaterials) {
    entry.material.emissiveIntensity = entry.base * (0.45 + nightAmount * 1.55);
  }
}

function captureDynamicCityMaterials() {
  dynamicCityMaterials = [];
  if (worldConfig.theme !== 'dynamic' || !worldGroup) return;
  const seen = new Set();
  worldGroup.traverse(object => {
    const materials = Array.isArray(object.material) ? object.material : (object.material ? [object.material] : []);
    for (const material of materials) {
      if (!material?.emissive || seen.has(material)) continue;
      seen.add(material);
      dynamicCityMaterials.push({ material, base: material.emissiveIntensity || 0 });
    }
  });
}

function buildEnvironmentMap() {
  if (isTouchDevice || gameSettings.quality === 'low') {
    scene.environment = null;
    envTex = null;
    return;
  }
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

// ================= 3D CARS (E30, SUPRA, HELLCAT) =================
function createCarModel(type = 'e30', colorKey = 'white') {
  const baseColor = CAR_COLORS[colorKey] ?? 0xf2f2f2;
  const paint = isTouchDevice || gameSettings.quality === 'low'
    ? new THREE.MeshStandardMaterial({ color: baseColor, roughness: 0.58, metalness: 0.16 })
    : new THREE.MeshPhysicalMaterial({
        color: baseColor, roughness: 0.24, metalness: 0.62,
        clearcoat: 0.82, clearcoatRoughness: 0.16, envMapIntensity: 1.25
      });
  const blackTrim = shared.gunGrip;
  const group = new THREE.Group();
  const headlightBulbMaterials = [];

  if (type === 'e30') {
    // Body kotak khas 80-an
    const main = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.62, 4.35), paint);
    main.position.y = 0.72; main.castShadow = true; main.receiveShadow = true;
    group.add(main);

    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.12, 1.35), paint);
    hood.position.set(0, 1.03, 1.35);
    group.add(hood);

    // Kabin kotak
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.66, 2.0), paint);
    cabin.position.set(0, 1.32, -0.25); cabin.castShadow = true;
    group.add(cabin);

    const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.42, 0.12), shared.glass);
    rearGlass.position.set(0, 1.35, -1.25);
    group.add(rearGlass);
    const windShield = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.42, 0.12), shared.glass);
    windShield.position.set(0, 1.33, 0.78);
    windShield.rotation.x = 0.25;
    group.add(windShield);

    // Side windows
    [-0.9, 0.9].forEach(x => {
      const sw = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.38, 1.5), shared.glass);
      sw.position.set(x, 1.35, -0.2);
      group.add(sw);
    });

    // Grille kidney + 4 lampu bulat
    const grille = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.22, 0.08), blackTrim);
    grille.position.set(0, 0.82, 2.18);
    group.add(grille);

    const hlGeo = new THREE.CylinderGeometry(0.1, 0.1, 0.08, 12);
    hlGeo.rotateX(Math.PI / 2);
    const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffea, emissive: 0xfff2b2, emissiveIntensity: 0.9 });
    headlightBulbMaterials.push(hlMat);
    [-0.78, -0.56, 0.56, 0.78].forEach(x => {
      const hl = new THREE.Mesh(hlGeo, hlMat);
      hl.position.set(x, 0.82, 2.18);
      group.add(hl);
    });

    // Bumper
    const bF = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.18, 0.2), paint);
    bF.position.set(0, 0.48, 2.22); group.add(bF);
    const bR = bF.clone(); bR.position.z = -2.22; group.add(bR);

    // Spoiler belakang E30
    const spoilerBase = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.06, 0.35), paint);
    spoilerBase.position.set(0, 1.24, -2.02);
    spoilerBase.rotation.x = -0.15;
    group.add(spoilerBase);

    const flap = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.09, 0.24), paint);
    flap.position.set(0, 1.34, -2.18);
    group.add(flap);
  } else if (type === 'supra') {
    // Body melengkung JDM
    const lower = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.52, 4.45), paint);
    lower.position.y = 0.66; lower.castShadow = true; lower.receiveShadow = true;
    group.add(lower);

    const upper = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.46, 4.2), paint);
    upper.position.y = 1.04; upper.castShadow = true;
    group.add(upper);

    // Hood melengkung (dua panel)
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.16, 1.55), paint);
    hood.position.set(0, 1.26, 1.22);
    hood.rotation.x = 0.06;
    group.add(hood);

    // Kabin bulat
    const cabin = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 1.02, 1.85, 12, 1, false, 0, Math.PI), paint);
    cabin.rotation.z = Math.PI / 2;
    cabin.rotation.x = Math.PI / 2;
    cabin.scale.set(1.0, 1.0, 0.62);
    cabin.position.set(0, 1.22, -0.25);
    cabin.castShadow = true;
    group.add(cabin);

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.5, 0.1), shared.glass);
    windshield.position.set(0, 1.34, 0.62);
    windshield.rotation.x = 0.55;
    group.add(windshield);

    // Lampu oval/tajam Supra
    const hlMat = new THREE.MeshStandardMaterial({ color: 0xfffbe6, emissive: 0xfff0a8, emissiveIntensity: 0.85 });
    headlightBulbMaterials.push(hlMat);
    [-0.72, 0.72].forEach(x => {
      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.16, 0.16), paint);
      housing.position.set(x, 1.06, 2.14);
      group.add(housing);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), hlMat);
      bulb.scale.set(1.4, 0.8, 0.6);
      bulb.position.set(x, 1.08, 2.2);
      group.add(bulb);
    });

    // Side vents
    [-1.04, 1.04].forEach(x => {
      const vent = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.32, 0.72), blackTrim);
      vent.position.set(x, 0.85, -0.55);
      group.add(vent);
    });

    // Sayap besar belakang
    const wingPostL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.28, 0.22), paint);
    wingPostL.position.set(-0.62, 1.34, -1.96);
    group.add(wingPostL);
    const wingPostR = wingPostL.clone(); wingPostR.position.x = 0.62; group.add(wingPostR);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.08, 0.42), paint);
    wing.position.set(0, 1.52, -2.02);
    wing.rotation.x = -0.1;
    group.add(wing);
  } else {
    // HELLCAT MUSCLE (Hitam lebar)
    const lower = new THREE.Mesh(new THREE.BoxGeometry(2.22, 0.7, 4.55), paint);
    lower.position.y = 0.74; lower.castShadow = true; lower.receiveShadow = true;
    group.add(lower);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.84, 0.62, 2.05), paint);
    cabin.position.set(0, 1.38, -0.35); cabin.castShadow = true;
    group.add(cabin);

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.44, 0.12), shared.glass);
    windshield.position.set(0, 1.38, 0.68);
    windshield.rotation.x = 0.4;
    group.add(windshield);

    // Hood scoop
    const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.12, 0.95), blackTrim);
    scoop.position.set(0, 1.14, 1.25);
    group.add(scoop);
    const scoopIn = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 0.75), new THREE.MeshBasicMaterial({ color: 0x050505 }));
    scoopIn.position.set(0, 1.21, 1.25);
    group.add(scoopIn);

    // Grille lebar + lampu bulat ganda
    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.32, 0.08), blackTrim);
    grille.position.set(0, 0.84, 2.28);
    group.add(grille);

    const hlMat = new THREE.MeshStandardMaterial({ color: 0xfff6e0, emissive: 0xffe9b0, emissiveIntensity: 1.0 });
    headlightBulbMaterials.push(hlMat);
    [-0.76, -0.58, 0.58, 0.76].forEach(x => {
      const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.09, 12), hlMat);
      hl.rotation.x = Math.PI / 2;
      hl.position.set(x, 0.86, 2.28);
      group.add(hl);
    });

    // Splitter depan
    const splitter = new THREE.Mesh(new THREE.BoxGeometry(2.24, 0.08, 0.26), blackTrim);
    splitter.position.set(0, 0.4, 2.26);
    group.add(splitter);
  }

  // Driver cockpit: low-profile dashboard and steering wheel visible from the seat camera.
  const cockpitMaterial = new THREE.MeshStandardMaterial({
    color: 0x17212b, roughness: 0.78, metalness: 0.12
  });
  const cockpitAccentMaterial = new THREE.MeshStandardMaterial({
    color: 0x343d47, roughness: 0.48, metalness: 0.42, side: THREE.DoubleSide
  });
  const dashboard = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.18, 0.54), cockpitMaterial);
  dashboard.name = 'vehicle-dashboard';
  dashboard.position.set(0, 0.98, 0.9);
  dashboard.castShadow = true;
  group.add(dashboard);

  const instrumentPod = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.13, 0.2), cockpitAccentMaterial);
  instrumentPod.name = 'vehicle-instrument-pod';
  instrumentPod.position.set(0.2, 1.11, 0.62);
  group.add(instrumentPod);

  const steeringWheel = new THREE.Group();
  steeringWheel.name = 'vehicle-steering-wheel';
  steeringWheel.position.set(0.32, 1.1, 0.56);
  const steeringRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.29, 0.035, 8, 24),
    cockpitAccentMaterial
  );
  steeringWheel.add(steeringRing);

  const steeringHub = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.055, 0.07, 12),
    cockpitAccentMaterial
  );
  steeringHub.rotation.x = Math.PI / 2;
  steeringWheel.add(steeringHub);

  const steeringSpoke = new THREE.Mesh(
    new THREE.BoxGeometry(0.045, 0.25, 0.055),
    cockpitAccentMaterial
  );
  steeringWheel.add(steeringSpoke);
  group.add(steeringWheel);

  const brakeLightMaterial = new THREE.MeshStandardMaterial({
    color: 0x681318, emissive: 0xa20c14, emissiveIntensity: 0.3, roughness: 0.36
  });
  [-0.72, 0.72].forEach(x => {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.16, 0.075), brakeLightMaterial);
    lamp.name = 'vehicle-brake-light';
    lamp.position.set(x, 0.9, -2.28);
    group.add(lamp);
  });

  const reverseLightMaterial = new THREE.MeshStandardMaterial({
    color: 0xdce7eb, emissive: 0xc8eaff, emissiveIntensity: 0.02, roughness: 0.32
  });
  [-0.27, 0.27].forEach(x => {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.105, 0.06), reverseLightMaterial);
    lamp.name = 'vehicle-reverse-light';
    lamp.position.set(x, 0.88, -2.29);
    group.add(lamp);
  });

  // Wheels (BBS/5-spoke + kaliper merah)
  const wheelGeo = new THREE.CylinderGeometry(0.39, 0.39, 0.28, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.3, 8);
  rimGeo.rotateZ(Math.PI / 2);
  const wheels = [];
  const wheelDefs = [
    { x: -1.08, z: 1.42, front: true },
    { x: 1.08, z: 1.42, front: true },
    { x: -1.08, z: -1.45, front: false },
    { x: 1.08, z: -1.45, front: false }
  ];
  wheelDefs.forEach(d => {
    const pivot = new THREE.Group();
    pivot.position.set(d.x, 0.39, d.z);
    const w = new THREE.Mesh(wheelGeo, shared.tire);
    w.castShadow = true;
    const rim = new THREE.Mesh(rimGeo, type === 'hellcat' ? shared.gunGrip : shared.chrome);
    w.add(rim);
    if (type === 'hellcat') {
      const cal = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.12), shared.caliperRed);
      cal.position.set(0, 0.08, 0);
      w.add(cal);
    }
    pivot.add(w);
    group.add(pivot);
    wheels.push({ pivot, mesh: w, front: d.front, side: d.x < 0 ? -1 : 1, baseY: 0.39, suspensionOffset: 0, suspensionVelocity: 0 });
  });

  // Lampu depan menerangi malam
  const headlight = new THREE.SpotLight(0xfff4d6, type === 'hellcat' ? 2 : 1.2, 38, Math.PI / 5, 0.45, 1.2);
  headlight.position.set(0, 0.85, 2.25);
  headlight.target.position.set(0, 0.1, 15);
  group.add(headlight);
  group.add(headlight.target);

  return {
    group, wheels, paint, headlight, headlightBulbMaterials,
    brakeLightMaterial, reverseLightMaterial, steeringWheel, dashboard
  };
}

// ================= 3D CHARACTER (JETT + ROLE) =================
function createRig(opts = {}) {
  const charKey = opts.character || selectedCharacter || 'jett';
  const spec = CHARACTERS[charKey] || CHARACTERS.jett;

  const shirtMat = new THREE.MeshStandardMaterial({ color: opts.shirt ?? spec.shirt, roughness: 0.78 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: opts.pants ?? spec.pants, roughness: 0.85 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xffd1a3, roughness: 0.72 });
  const hairMat = new THREE.MeshStandardMaterial({ color: opts.hair ?? spec.hair, roughness: 0.65 });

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

  // Detail kostum Jett (rompi biru + aksen cyan)
  if (charKey === 'jett') {
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.4, 0.34), shared.vestBlue);
    vest.position.y = 0.36;
    torso.add(vest);
    const scarf = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.14, 0.34), shared.vestAccent);
    scarf.position.set(0, 0.6, 0.02);
    torso.add(scarf);
    const glowBelt = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.07, 0.3), shared.cyanGlow);
    glowBelt.position.y = 0.02;
    pelvis.add(glowBelt);
  }

  const head = new THREE.Group();
  head.position.y = 0.62;
  torso.add(head);
  const headMesh = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.36), skinMat);
  headMesh.position.y = 0.19;
  headMesh.castShadow = true;
  head.add(headMesh);

  const hair = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.14, 0.39), hairMat);
  hair.position.y = 0.37;
  head.add(hair);

  // Jett: rambut putih ekor kuda
  if (charKey === 'jett') {
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.5, 6), shared.hairWhite);
    tail.position.set(0, 0.45, -0.24);
    tail.rotation.x = 0.6;
    head.add(tail);
    const bang = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.1, 0.16), shared.hairWhite);
    bang.position.set(0, 0.3, 0.18);
    head.add(bang);
  }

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
    if (charKey === 'jett') {
      const glove = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.16, 0.165), shared.gunGrip);
      glove.position.y = -0.63;
      g.add(glove);
      const bracer = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.12, 0.18), shared.cyanGlow);
      bracer.position.y = -0.46;
      g.add(bracer);
    }
    return g;
  }

  function makeLeg(side) {
    const g = new THREE.Group();
    g.position.set(side * 0.14, 0, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.74, 0.21), pantsMat);
    leg.position.y = -0.37;
    leg.castShadow = true;
    g.add(leg);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.28), charKey === 'jett' ? shared.vestBlue : shared.shoe);
    shoe.position.set(0, -0.76, 0.05);
    g.add(shoe);
    if (charKey === 'jett') {
      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.205, 0.04, 0.29), shared.cyanGlow);
      sole.position.set(0, -0.82, 0.05);
      g.add(sole);
    }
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

  // Pisau terbang Jett (kunai mengambang di sekitar tangan)
  const localBlades = [];
  if (charKey === 'jett') {
    for (let i = 0; i < 3; i++) {
      const blade = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.34, 4), shared.bladeMetal);
      blade.rotation.z = Math.PI / 2;
      blade.position.set(0.55, 0.9, 0.1 - i * 0.22);
      root.add(blade);
      localBlades.push(blade);
    }
  }

  return {
    root, pelvis, torso, head, armL, armR, legL, legR,
    phase: Math.random() * Math.PI * 2,
    flinch: 0,
    character: charKey,
    blades: localBlades
  };
}

function animateRigWalk(rig, dt, speed, aiming = false) {
  const now = performance.now();
  const moving = speed > 0.12;
  const blend = 1 - Math.exp(-dt * 12);
  if (moving) rig.phase += dt * (4.5 + Math.min(speed, 14) * 0.9);
  const stride = moving ? Math.min(0.82, speed * 0.075) : 0;
  const swing = Math.sin(rig.phase) * stride;
  const bob = moving ? Math.abs(Math.sin(rig.phase * 2)) * 0.045 : 0;
  const idle = Math.sin(now * 0.0017 + rig.phase) * 0.012;

  rig.legL.rotation.x = THREE.MathUtils.lerp(rig.legL.rotation.x, swing, blend);
  rig.legR.rotation.x = THREE.MathUtils.lerp(rig.legR.rotation.x, -swing, blend);
  rig.legL.rotation.z = THREE.MathUtils.lerp(rig.legL.rotation.z, moving ? Math.max(0, -swing) * 0.12 : 0, blend);
  rig.legR.rotation.z = THREE.MathUtils.lerp(rig.legR.rotation.z, moving ? Math.max(0, swing) * 0.12 : 0, blend);

  if (rig.character === 'jett' && !aiming) {
    rig.armL.rotation.x = THREE.MathUtils.lerp(rig.armL.rotation.x, -swing * 0.6 + idle, blend);
    rig.armR.rotation.x = THREE.MathUtils.lerp(rig.armR.rotation.x, -0.85 + swing * 0.2, blend);
    rig.armR.rotation.z = THREE.MathUtils.lerp(rig.armR.rotation.z, -0.25, blend);
  } else if (aiming) {
    rig.armL.rotation.x = THREE.MathUtils.lerp(rig.armL.rotation.x, -1.25, blend);
    rig.armR.rotation.x = THREE.MathUtils.lerp(rig.armR.rotation.x, -1.25, blend);
    rig.armL.rotation.z = THREE.MathUtils.lerp(rig.armL.rotation.z, 0.25, blend);
    rig.armR.rotation.z = THREE.MathUtils.lerp(rig.armR.rotation.z, -0.25, blend);
  } else {
    rig.armL.rotation.x = THREE.MathUtils.lerp(rig.armL.rotation.x, -swing * 0.75 + idle, blend);
    rig.armR.rotation.x = THREE.MathUtils.lerp(rig.armR.rotation.x, swing * 0.75 - idle, blend);
    rig.armL.rotation.z = THREE.MathUtils.lerp(rig.armL.rotation.z, 0, blend);
    rig.armR.rotation.z = THREE.MathUtils.lerp(rig.armR.rotation.z, 0, blend);
  }

  rig.torso.position.y = 0.11 + bob + (moving ? 0 : idle * 0.35);
  rig.torso.rotation.y = THREE.MathUtils.lerp(rig.torso.rotation.y, moving ? Math.sin(rig.phase) * 0.045 : idle * 0.35, blend);
  rig.torso.rotation.z = THREE.MathUtils.lerp(rig.torso.rotation.z, moving ? -Math.sin(rig.phase) * 0.035 : 0, blend);
  rig.head.rotation.y = THREE.MathUtils.lerp(rig.head.rotation.y, Math.sin(now * 0.0007 + rig.phase) * 0.025, blend);

  if (rig.blades?.length) {
    const t = now * 0.003;
    for (let i = 0; i < rig.blades.length; i++) {
      const blade = rig.blades[i];
      blade.position.y = 1.05 + Math.sin(t + i * 2) * 0.14;
      blade.rotation.y = t * 1.6 + i;
      blade.position.x = 0.56 + Math.cos(t + i) * 0.1;
      blade.position.z = 0.08 - i * 0.2 + Math.sin(t + i) * 0.08;
    }
  }

  if (rig.flinch > 0) {
    rig.flinch = Math.max(0, rig.flinch - dt * 4);
    rig.torso.rotation.x = THREE.MathUtils.lerp(rig.torso.rotation.x, -rig.flinch * 0.25, blend);
    rig.head.rotation.x = THREE.MathUtils.lerp(rig.head.rotation.x, rig.flinch * 0.3, blend);
  } else {
    rig.torso.rotation.x = THREE.MathUtils.lerp(rig.torso.rotation.x, 0, blend);
    rig.head.rotation.x = THREE.MathUtils.lerp(rig.head.rotation.x, 0, blend);
  }
}

// ================= WORLD GENERATION (HILLSIDE / RAILWAY / DOWNTOWN) =================
function makeBuildingTexture(baseColor, litRatio = 0.35, windowHue = 'blue') {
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
        ? (windowHue === 'warm' ? '#ffe2a0' : '#cfeeff')
        : (rng() < 0.5 ? '#263849' : '#1c2b3a');
      ctx.fillRect(x * cw + 3, y * ch + 3, cw - 6, ch - 7);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function disposeWorldObjectResources(root) {
  if (!root) return;

  const disposedGeometries = new Set();
  const disposedMaterials = new Set();
  const disposedTextures = new Set();
  const protectedMaterials = new Set(Object.values(shared).filter(value => value?.isMaterial));
  const protectedTextures = new Set();

  const collectTextures = (value, output, seen = new Set()) => {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (value.isTexture) {
      output.add(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) collectTextures(item, output, seen);
      return;
    }
    for (const nested of Object.values(value)) collectTextures(nested, output, seen);
  };

  for (const material of protectedMaterials) collectTextures(material, protectedTextures);

  root.traverse(object => {
    if (object.geometry && !disposedGeometries.has(object.geometry)) {
      disposedGeometries.add(object.geometry);
      object.geometry.dispose();
    }

    const materials = Array.isArray(object.material)
      ? object.material
      : object.material ? [object.material] : [];

    for (const material of materials) {
      if (!material || protectedMaterials.has(material) || disposedMaterials.has(material)) continue;
      disposedMaterials.add(material);
      const textures = new Set();
      collectTextures(material, textures);
      for (const texture of textures) {
        if (!protectedTextures.has(texture) && !disposedTextures.has(texture)) {
          disposedTextures.add(texture);
          texture.dispose();
        }
      }
      material.dispose();
    }
  });
}

function buildWorld() {
  if (!worldGroup) return;
  resetDrivingTrialForWorldChange();
  resetCourierContractForWorldChange();
  downtownBuildingColliders = [];
  downtownInteriorColliders = [];
  downtownInteriorGroup = null;
  downtownInteriorActive = false;
  downtownInteriorReturn = null;
  mapInteriorDoor = null;
  mapInteriorName = 'interior';
  mapInteriorExteriorColliders = [];
  clearVehicleSurfaceEffects();
  ambientTraffic = null;
  ambientPedestrians = null;
  ambientCrossingPedestrians = null;
  ambientEventState = null;
  downtownPedestrianWalkActive = false;
  downtownTrafficSignal = null;
  downtownSignalVisual = null;
  for (const child of [...worldGroup.children]) {
    disposeWorldObjectResources(child);
    worldGroup.remove(child);
  }
  downtownSpatialChunkStats = { buildingChunks: 0, buildingBatches: 0, signChunks: 0, signBatches: 0, maxInstancesPerChunk: 0 };
  rng = mulberry32(Number(worldConfig.seed) || 1337);

  const mapId = worldConfig.mapId || 'hillside';

  // Tanah dasar
  const groundColor = mapId === 'downtown' ? 0x262932 : (mapId === 'railway' ? 0x6b7c6a : 0x4b9b43);
  shared.concrete.color.setHex(groundColor);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1000, 1000, 1, 1),
    shared.concrete
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  worldGroup.add(ground);

  if (mapId === 'hillside') {
    buildHillsideMap();
  } else if (mapId === 'railway') {
    buildRailwayMap();
  } else {
    buildDowntownMap();
  }

  // Shared living-city simulation runs on every map, with lane layouts
  // selected for each road network. Only Downtown owns signal-controlled crossings.
  buildDowntownTraffic();
  buildDowntownPedestrians();
  if (mapId === 'downtown') buildDowntownCrossingPedestrians();
  buildMapAmbientEvent(mapId);
  buildDiscoveryMarkers(mapId);

  // Awan map siang dan dunia dinamis.
  if ((worldConfig.theme === 'day' || worldConfig.theme === 'dynamic') && !isTouchDevice) {
    buildClouds();
  }
  captureDynamicCityMaterials();
  if (worldConfig.theme === 'dynamic') updateDynamicWorld(0, true);
}

function buildMapAmbientEvent(mapId) {
  const profiles = {
    hillside: { name: 'Hillside Weekend Market', x: -18, z: 18, canopy: 0xe66b4f, trim: 0x654b3d },
    railway: { name: 'Railway Platform Pop-up', x: 18, z: 12, canopy: 0xe3b34b, trim: 0x465767 },
    downtown: { name: 'Downtown Night Market', x: 18, z: 18, canopy: 0x4f83c8, trim: 0x343b4b }
  };
  const profile = profiles[mapId] || profiles.hillside;
  const group = new THREE.Group();
  group.name = 'ambox-ambient-event-' + mapId;

  const canopyMaterial = new THREE.MeshStandardMaterial({
    color: profile.canopy, roughness: 0.72, metalness: 0.04
  });
  const trimMaterial = new THREE.MeshStandardMaterial({
    color: profile.trim, roughness: 0.78
  });
  const signMaterial = new THREE.MeshStandardMaterial({
    color: 0xffe6a6, emissive: profile.canopy, emissiveIntensity: 0.65, roughness: 0.55
  });
  const addBox = (width, height, depth, material, x, y, z) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = !isTouchDevice;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  addBox(5.8, 0.24, 3.8, canopyMaterial, 0, 3.05, 0);
  for (const x of [-2.55, 2.55]) {
    for (const z of [-1.55, 1.55]) addBox(0.16, 3.0, 0.16, trimMaterial, x, 1.5, z);
  }
  addBox(4.5, 0.95, 1.1, trimMaterial, 0, 0.65, 0.8);
  addBox(3.6, 0.55, 0.12, signMaterial, 0, 2.25, 1.95);
  addBox(0.8, 0.55, 0.7, canopyMaterial, -1.65, 0.28, -0.8);
  addBox(0.8, 0.55, 0.7, canopyMaterial, 1.65, 0.28, -0.8);

  const light = new THREE.PointLight(profile.canopy, isTouchDevice ? 0.65 : 1.0, 13, 2);
  light.position.set(0, 3.8, 0);
  group.add(light);
  group.position.set(profile.x, 0, profile.z);
  worldGroup.add(group);

  ambientEventState = {
    mapId,
    name: profile.name,
    group,
    elapsed: 0,
    active: true,
    cycleDuration: 120,
    activeDuration: 42
  };
}

function updateAmbientEvent(dt) {
  const event = ambientEventState;
  if (!event || !Number.isFinite(dt) || dt <= 0) return;
  event.elapsed += dt;
  const phase = event.elapsed % event.cycleDuration;
  const active = phase < event.activeDuration;
  if (active === event.active) return;
  event.active = active;
  event.group.visible = active;
  showToast(active ? event.name + ' is now open' : event.name + ' has closed', 3000);
}

function buildClouds() {
  const cloudMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 1.0, metalness: 0.0,
    emissive: 0x334455, emissiveIntensity: 0.25
  });
  for (let i = 0; i < 14; i++) {
    const c = new THREE.Group();
    for (let p = 0; p < 5; p++) {
      const s = 8 + rng() * 12;
      const m = new THREE.Mesh(new THREE.SphereGeometry(s, 8, 6), cloudMat);
      m.position.set((rng() - 0.5) * 24, (rng() - 0.5) * 6, (rng() - 0.5) * 12);
      m.scale.y = 0.6;
      c.add(m);
    }
    const angle = (i / 14) * Math.PI * 2;
    const dist = 140 + rng() * 120;
    c.position.set(Math.cos(angle) * dist, 65 + rng() * 40, Math.sin(angle) * dist);
    worldGroup.add(c);
  }
}

function getRoadSurfaceMaterial(color = 0x2b2e35, theme = worldConfig.theme) {
  if (color !== 0x2b2e35) {
    return new THREE.MeshStandardMaterial({ color, roughness: 0.86 });
  }
  return theme === 'storm' ? shared.wetAsphalt : shared.asphalt;
}

function addRoadStrip(x, z, w, d, color = 0x2b2e35) {
  const mat = getRoadSurfaceMaterial(color);
  const r = new THREE.Mesh(new THREE.BoxGeometry(w, 0.12, d), mat);
  r.position.set(x, 0.07, z);
  r.receiveShadow = true;
  worldGroup.add(r);
}

function addRoadLine(x, z, w, d, color = 0xf2f2f2) {
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.7 });
  const l = new THREE.Mesh(new THREE.BoxGeometry(w, 0.02, d), mat);
  l.position.set(x, 0.14, z);
  worldGroup.add(l);
}

function addInstancedHillsideTrees(count) {
  if (count <= 0) return;

  const trunkGeometry = new THREE.CylinderGeometry(0.22, 0.34, 3, 6);
  const leafGeometry = new THREE.SphereGeometry(1.9, 7, 6);
  const trunkMaterial = new THREE.MeshStandardMaterial({ color: 0x5b3a1e, roughness: 0.9 });
  const leafMaterial = shared.foliage;
  const trunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, count);
  const leaves = new THREE.InstancedMesh(leafGeometry, leafMaterial, count);
  const transform = new THREE.Object3D();
  let placed = 0;

  for (let i = 0; i < count; i++) {
    const x = (rng() - 0.5) * 300;
    const z = (rng() - 0.5) * 300;
    if (Math.hypot(x, z) < 12) continue;

    transform.position.set(x, 1.5, z);
    transform.rotation.set(0, 0, 0);
    transform.scale.set(1, 1, 1);
    transform.updateMatrix();
    trunks.setMatrixAt(placed, transform.matrix);

    transform.position.set(x, 3.6, z);
    transform.scale.set(1, 1.15, 1);
    transform.updateMatrix();
    leaves.setMatrixAt(placed, transform.matrix);
    placed++;
  }

  trunks.count = placed;
  leaves.count = placed;
  trunks.instanceMatrix.needsUpdate = true;
  leaves.instanceMatrix.needsUpdate = true;
  trunks.castShadow = true;
  leaves.castShadow = true;
  worldGroup.add(trunks, leaves);
}

function getSpatialChunkKey(x, z, chunkSize = DOWNTOWN_SPATIAL_CHUNK_SIZE) {
  if (![x, z, chunkSize].every(Number.isFinite) || chunkSize <= 0) return null;
  return Math.floor(x / chunkSize) + ":" + Math.floor(z / chunkSize);
}

function groupBySpatialChunk(items, chunkSize = DOWNTOWN_SPATIAL_CHUNK_SIZE) {
  const chunks = new Map();
  for (const item of items) {
    const key = getSpatialChunkKey(item.x, item.z, chunkSize);
    if (key === null) continue;
    if (!chunks.has(key)) chunks.set(key, []);
    chunks.get(key).push(item);
  }
  return [...chunks.entries()].sort((a, b) => {
    const [ax, az] = a[0].split(":").map(Number);
    const [bx, bz] = b[0].split(":").map(Number);
    return ax - bx || az - bz;
  });
}

function addInstancedBuildingBatches(buildings, textures, materialOptions, includeRoofs = false) {
  if (!buildings.length) return;

  const groups = textures.map(() => []);
  for (const building of buildings) groups[building.textureIndex].push(building);

  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const transform = new THREE.Object3D();
  const useSpatialChunks = worldConfig.mapId === 'downtown';
  const chunkGroups = groups.map(items => useSpatialChunks
    ? groupBySpatialChunk(items)
    : [['all', items]]);
  const roofItems = [];

  chunkGroups.forEach((chunks, textureIndex) => {
    if (!chunks.length) {
      textures[textureIndex]?.dispose();
      return;
    }
    const material = new THREE.MeshStandardMaterial({
      map: textures[textureIndex],
      ...materialOptions
    });
    for (const [chunkKey, items] of chunks) {
      const batch = new THREE.InstancedMesh(geometry, material, items.length);
      items.forEach((building, instanceIndex) => {
        transform.position.set(building.x, building.h / 2, building.z);
        transform.rotation.set(0, 0, 0);
        transform.scale.set(building.w, building.h, building.d);
        transform.updateMatrix();
        batch.setMatrixAt(instanceIndex, transform.matrix);
      });
      batch.count = items.length;
      batch.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      batch.instanceMatrix.needsUpdate = true;
      batch.castShadow = true;
      batch.receiveShadow = true;
      if (useSpatialChunks) {
        batch.name = 'ambox-building-chunk-' + chunkKey + '-material-' + textureIndex;
        downtownSpatialChunkStats.buildingChunks++;
        downtownSpatialChunkStats.buildingBatches++;
        downtownSpatialChunkStats.maxInstancesPerChunk = Math.max(
          downtownSpatialChunkStats.maxInstancesPerChunk, items.length
        );
      }
      worldGroup.add(batch);
      if (includeRoofs) roofItems.push(...items);
    }
  });

  if (includeRoofs && roofItems.length) {
    const roofMaterial = new THREE.MeshStandardMaterial({ color: 0x5b6570, roughness: 0.85 });
    const roofGroups = useSpatialChunks ? groupBySpatialChunk(roofItems) : [['all', roofItems]];
    for (const [chunkKey, items] of roofGroups) {
      const roofs = new THREE.InstancedMesh(geometry, roofMaterial, items.length);
      items.forEach((building, instanceIndex) => {
        transform.position.set(building.x, building.h + 0.2, building.z);
        transform.rotation.set(0, 0, 0);
        transform.scale.set(building.w + 0.8, 0.4, building.d + 0.8);
        transform.updateMatrix();
        roofs.setMatrixAt(instanceIndex, transform.matrix);
      });
      roofs.count = items.length;
      roofs.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      roofs.instanceMatrix.needsUpdate = true;
      if (useSpatialChunks) roofs.name = 'ambox-roof-chunk-' + chunkKey;
      worldGroup.add(roofs);
    }
  }
}

function buildHillsideMap() {
  // Jalan utama menurun + persimpangan (inspirasi Foto 4)
  addRoadStrip(0, 0, 10, 360);
  addRoadStrip(0, 0, 360, 10);

  // Trotoar & marka
  addRoadLine(0, 0, 0.25, 360, 0xffffff);
  addRoadLine(-4.8, 0, 0.15, 360, 0xd9d9d9);
  addRoadLine(4.8, 0, 0.15, 360, 0xd9d9d9);

  // Tangga merah ikonik bukit (di area park)
  const stairMat = new THREE.MeshStandardMaterial({ color: 0x9e9e9e, roughness: 0.85 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0xb83232, roughness: 0.5, metalness: 0.3 });
  for (let s = 0; s < 14; s++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(8, 0.3, 0.8), stairMat);
    step.position.set(-30, s * 0.28, -20 - s * 0.85);
    step.receiveShadow = true;
    worldGroup.add(step);
  }
  [-34, -26].forEach(rx => {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.15, 14), railMat);
    rail.position.set(rx, 2.2, -26);
    rail.rotation.x = 0.32;
    worldGroup.add(rail);
  });

  // Gedung warna-warni anime (biru, krem, pink, oranye)
  const palette = ['#e8e2d5', '#c8dcf0', '#f0c8c8', '#f2e2b8', '#d6e4ea', '#f4cfa6'];
  const textures = palette.map(c => makeBuildingTexture(c, 0.25, 'warm'));

  const buildings = [];
  for (let bx = -160; bx <= 120; bx += 40) {
    for (let bz = -160; bz <= 120; bz += 40) {
      const cx = bx + 20, cz = bz + 20;
      if (Math.hypot(cx, cz) < 20) continue;
      if (cx === 20 && cz === 20) continue; // reserve enterable Hillside landmark
      if (rng() > 0.75 * worldConfig.density * (isTouchDevice ? 0.58 : 1)) continue;

      const w = 12 + rng() * 8;
      const d = 12 + rng() * 6;
      const h = 10 + rng() * 28;
      const textureIndex = Math.floor(rng() * textures.length);
      buildings.push({ x: cx, z: cz, w, d, h, textureIndex });
    }
  }
  downtownBuildingColliders = buildings.map(building => ({
    minX: building.x - building.w / 2,
    maxX: building.x + building.w / 2,
    minZ: building.z - building.d / 2,
    maxZ: building.z + building.d / 2
  }));
  addInstancedBuildingBatches(buildings, textures, { roughness: 0.72, metalness: 0.06 }, true);
  buildMapInteriorLandmark({ mapId: 'hillside', name: 'Hillside Corner Store', x: 20, z: 20, wallColor: 0xe4d8c4, trimColor: 0x76594a, signColor: 0xe66b4f, interiorColor: 0xd4bfa4 });

  // Pohon statis memakai dua draw call melalui InstancedMesh.
  addInstancedHillsideTrees(isTouchDevice ? 28 : 65);
}

function buildRailwayMap() {
  // Jalan panjang + perlintasan kereta (inspirasi Foto 5)
  addRoadStrip(0, 0, 12, 400);
  addRoadStrip(0, 0, 400, 12);

  // Marka putih & belah ketupat
  addRoadLine(0, 0, 0.3, 400, 0xffffff);
  addRoadLine(-5.6, 0, 0.2, 400, 0xffffff);
  addRoadLine(5.6, 0, 0.2, 400, 0xffffff);

  // Rel kereta melintang
  const railMat = shared.paintedMetal;
  const sleeperMat = new THREE.MeshStandardMaterial({ color: 0x5c4028, roughness: 0.9 });
  const sleeperStep = isTouchDevice ? 4 : 2;
  const sleeperCount = Math.floor(400 / sleeperStep) + 1;
  const sleepers = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.5, 0.1, 16),
    sleeperMat,
    sleeperCount
  );
  const sleeperTransform = new THREE.Object3D();
  let sleeperIndex = 0;
  for (let rx = -200; rx <= 200; rx += sleeperStep) {
    sleeperTransform.position.set(rx, 0.1, 26);
    sleeperTransform.rotation.set(0, 0, 0);
    sleeperTransform.scale.set(1, 1, 1);
    sleeperTransform.updateMatrix();
    sleepers.setMatrixAt(sleeperIndex++, sleeperTransform.matrix);
  }
  sleepers.count = sleeperIndex;
  sleepers.instanceMatrix.needsUpdate = true;
  worldGroup.add(sleepers);
  [-0.8, 0.8].forEach(rz => {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(420, 0.14, 0.18), railMat);
    rail.position.set(0, 0.18, 26 + rz);
    worldGroup.add(rail);
  });

  // Palang perlintasan kuning-hitam + lampu merah
  [-6.5, 6.5].forEach(px => {
    const post = new THREE.Mesh(
      new THREE.BoxGeometry(0.25, 4.2, 0.25),
      new THREE.MeshStandardMaterial({ color: 0x222222 })
    );
    post.position.set(px, 2.1, 26);
    worldGroup.add(post);

    const bar = new THREE.Mesh(
      new THREE.BoxGeometry(5.2, 0.25, 0.2),
      new THREE.MeshStandardMaterial({ color: 0xf2c81f, roughness: 0.5 })
    );
    bar.position.set(px + (px < 0 ? 2.6 : -2.6), 3.6, 26);
    bar.rotation.z = 0.15;
    worldGroup.add(bar);

    const redLight = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xff2222 })
    );
    redLight.position.set(px, 4.4, 26);
    worldGroup.add(redLight);
  });

  // Gedung apartemen pink/krem + biru
  const palette = ['#e89a9a', '#e6d8c8', '#9fc0e8', '#d9d2c5', '#c9b8e8'];
  const textures = palette.map(c => makeBuildingTexture(c, 0.3, 'blue'));

  const buildings = [];
  for (let bx = -160; bx <= 120; bx += 40) {
    for (let bz = -160; bz <= 120; bz += 40) {
      const cx = bx + 20, cz = bz + 20;
      if (Math.abs(cx) < 14 || Math.abs(cz - 26) < 14) continue;
      if (Math.hypot(cx, cz) < 20) continue;
      if (cx === 20 && cz === 20) continue; // reserve enterable Railway landmark
      const w = 13 + rng() * 6;
      const d = 12 + rng() * 5;
      const h = 14 + rng() * 30;
      const textureIndex = Math.floor(rng() * textures.length);
      buildings.push({ x: cx, z: cz, w, d, h, textureIndex });
    }
  }
  downtownBuildingColliders = buildings.map(building => ({
    minX: building.x - building.w / 2,
    maxX: building.x + building.w / 2,
    minZ: building.z - building.d / 2,
    maxZ: building.z + building.d / 2
  }));
  addInstancedBuildingBatches(buildings, textures, { roughness: 0.75, metalness: 0.06 });
  buildMapInteriorLandmark({ mapId: 'railway', name: 'Railway Station Shop', x: 20, z: 20, wallColor: 0x9eabb8, trimColor: 0x3c4a57, signColor: 0xe3b34b, interiorColor: 0xb8a58b });

  // Tiang listrik statis digabung dalam satu batch.
  const poleGeometry = new THREE.CylinderGeometry(0.12, 0.16, 8.5, 6);
  const poleMaterial = new THREE.MeshStandardMaterial({ color: 0x3a3f46, roughness: 0.8 });
  const poles = new THREE.InstancedMesh(poleGeometry, poleMaterial, 14);
  const poleTransform = new THREE.Object3D();
  let poleIndex = 0;
  for (let z = -120; z <= 120; z += 40) {
    [-7.5, 7.5].forEach(x => {
      poleTransform.position.set(x, 4.25, z);
      poleTransform.rotation.set(0, 0, 0);
      poleTransform.scale.set(1, 1, 1);
      poleTransform.updateMatrix();
      poles.setMatrixAt(poleIndex++, poleTransform.matrix);
    });
  }
  poles.count = poleIndex;
  poles.instanceMatrix.needsUpdate = true;
  worldGroup.add(poles);
}

function addInstancedNeonSigns(signs) {
  if (!signs.length) return;
  const colors = [0x00e5ff, 0xff3b7a];
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const transform = new THREE.Object3D();
  const useSpatialChunks = worldConfig.mapId === 'downtown';

  colors.forEach(color => {
    const coloredItems = signs.filter(sign => sign.color === color);
    const chunks = useSpatialChunks
      ? groupBySpatialChunk(coloredItems)
      : [['all', coloredItems]];
    for (const [chunkKey, items] of chunks) {
      if (!items.length) continue;
      const material = new THREE.MeshBasicMaterial({ color });
      const batch = new THREE.InstancedMesh(geometry, material, items.length);
      items.forEach((sign, index) => {
        transform.position.set(sign.x, sign.y, sign.z);
        transform.rotation.set(0, 0, 0);
        transform.scale.set(sign.w, 0.6, 0.3);
        transform.updateMatrix();
        batch.setMatrixAt(index, transform.matrix);
      });
      batch.count = items.length;
      batch.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      batch.instanceMatrix.needsUpdate = true;
      if (useSpatialChunks) {
        batch.name = 'ambox-neon-chunk-' + chunkKey + '-color-' + color;
        downtownSpatialChunkStats.signChunks++;
        downtownSpatialChunkStats.signBatches++;
      }
      worldGroup.add(batch);
    }
  });
}

const DOWNTOWN_SIGNAL_PHASES = [
  { axis: 'z', aspect: 'green', duration: 20 },
  { axis: 'z', aspect: 'yellow', duration: 2 },
  { axis: 'all', aspect: 'red', duration: 2 },
  { axis: 'x', aspect: 'green', duration: 20 },
  { axis: 'x', aspect: 'yellow', duration: 2 },
  { axis: 'all', aspect: 'red', duration: 2 },
  { axis: 'ped', aspect: 'walk', duration: 20 },
  { axis: 'all', aspect: 'red', duration: 2 }
];

function buildDowntownTrafficSignals() {
  // Satu unit sinyal dua-arah dengan indikator penyeberangan pejalan kaki.
  const group = new THREE.Group();
  const poleMaterial = new THREE.MeshStandardMaterial({ color: 0x303944, roughness: 0.72, metalness: 0.48 });
  const housingMaterial = new THREE.MeshStandardMaterial({ color: 0x171c24, roughness: 0.82 });
  const lampGeometry = new THREE.SphereGeometry(0.105, 8, 6);
  const makeAspect = () => ({
    red: new THREE.MeshStandardMaterial({ color: 0xff342b, emissive: 0xff170d, emissiveIntensity: 0.08 }),
    yellow: new THREE.MeshStandardMaterial({ color: 0xffc247, emissive: 0xff9d16, emissiveIntensity: 0.08 }),
    green: new THREE.MeshStandardMaterial({ color: 0x45df78, emissive: 0x12c653, emissiveIntensity: 0.08 })
  });
  const zAspect = makeAspect();
  const xAspect = makeAspect();

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.11, 4.2, 7), poleMaterial);
  pole.position.set(0, 2.1, 0);
  group.add(pole);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.02, 0.34), housingMaterial);
  head.position.set(0, 4.05, 0);
  group.add(head);

  for (const [column, aspect] of [[-0.24, zAspect], [0.24, xAspect]]) {
    for (const [index, color] of ['red', 'yellow', 'green'].entries()) {
      const lamp = new THREE.Mesh(lampGeometry, aspect[color]);
      lamp.position.set(column, 4.39 - index * 0.34, 0.19);
      group.add(lamp);
    }
  }

  const pedestrianHousing = new THREE.Mesh(
    new THREE.BoxGeometry(0.68, 0.42, 0.3),
    housingMaterial.clone()
  );
  pedestrianHousing.position.set(0, 3.12, 0.02);
  group.add(pedestrianHousing);
  const pedestrianAspect = {
    stop: new THREE.MeshStandardMaterial({ color: 0xff3b32, emissive: 0xe21b12, emissiveIntensity: 0.85 }),
    walk: new THREE.MeshStandardMaterial({ color: 0x5cf08b, emissive: 0x20d85c, emissiveIntensity: 0.08 })
  };
  for (const [index, color] of ['stop', 'walk'].entries()) {
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.095, 8, 6), pedestrianAspect[color]);
    lamp.position.set(index === 0 ? -0.17 : 0.17, 3.12, 0.205);
    group.add(lamp);
  }

  group.position.set(8.6, 0, 8.6);
  group.traverse(object => {
    if (object.isMesh) {
      object.castShadow = false;
      object.receiveShadow = false;
    }
  });
  worldGroup.add(group);
  downtownSignalVisual = { z: zAspect, x: xAspect, pedestrian: pedestrianAspect };
  downtownTrafficSignal = { phaseIndex: 0, elapsed: 0 };
  updateDowntownTrafficSignalVisuals();
}

function updateDowntownTrafficSignalVisuals() {
  if (!downtownTrafficSignal || !downtownSignalVisual) return;
  const phase = DOWNTOWN_SIGNAL_PHASES[downtownTrafficSignal.phaseIndex];
  for (const axis of ['z', 'x']) {
    const aspect = downtownSignalVisual[axis];
    const active = phase.axis === axis ? phase.aspect : 'red';
    for (const color of ['red', 'yellow', 'green']) {
      aspect[color].emissiveIntensity = color === active ? 1.65 : 0.08;
    }
  }
  const pedestrianWalk = phase.axis === 'ped' && phase.aspect === 'walk';
  downtownSignalVisual.pedestrian.walk.emissiveIntensity = pedestrianWalk ? 1.8 : 0.08;
  downtownSignalVisual.pedestrian.stop.emissiveIntensity = pedestrianWalk ? 0.08 : 0.85;
}

function advanceDowntownTrafficSignalState(signal, dt) {
  if (!signal || !Number.isFinite(dt) || dt <= 0) return false;

  const cycleDuration = DOWNTOWN_SIGNAL_PHASES.reduce(
    (total, phase) => total + phase.duration,
    0
  );
  signal.elapsed += dt;

  // Skip complete cycles first, keeping large frame stalls bounded.
  if (signal.elapsed >= cycleDuration) signal.elapsed %= cycleDuration;

  let phaseChanged = false;
  let advances = 0;
  while (
    signal.elapsed >= DOWNTOWN_SIGNAL_PHASES[signal.phaseIndex].duration
    && advances < DOWNTOWN_SIGNAL_PHASES.length
  ) {
    signal.elapsed -= DOWNTOWN_SIGNAL_PHASES[signal.phaseIndex].duration;
    signal.phaseIndex = (signal.phaseIndex + 1) % DOWNTOWN_SIGNAL_PHASES.length;
    phaseChanged = true;
    advances++;
  }
  return phaseChanged;
}

function updateDowntownTrafficSignal(dt) {
  if (!downtownTrafficSignal) return;
  if (advanceDowntownTrafficSignalState(downtownTrafficSignal, dt)) {
    updateDowntownTrafficSignalVisuals();
  }
}

function setTrafficCarInstances(car, index, transform, body, cabin, headlights, taillights) {
  const yaw = car.axis === 'z'
    ? (car.direction > 0 ? 0 : Math.PI)
    : (car.direction > 0 ? Math.PI / 2 : -Math.PI / 2);
  const forwardX = car.axis === 'x' ? car.direction : 0;
  const forwardZ = car.axis === 'z' ? car.direction : 0;
  const sideX = car.axis === 'z' ? 1 : 0;
  const sideZ = car.axis === 'x' ? -car.direction : 0;

  transform.position.set(car.x, 0.56, car.z);
  transform.rotation.set(0, yaw, 0);
  transform.scale.set(1, 1, 1);
  transform.updateMatrix();
  body.setMatrixAt(index, transform.matrix);

  transform.position.set(car.x - forwardX * 0.12, 1.13, car.z - forwardZ * 0.12);
  transform.updateMatrix();
  cabin.setMatrixAt(index, transform.matrix);

  for (let side = 0; side < 2; side++) {
    const lateral = side === 0 ? -0.62 : 0.62;
    const lightIndex = index * 2 + side;
    const lateralX = sideX * lateral;
    const lateralZ = sideZ * lateral;

    transform.position.set(
      car.x + lateralX + forwardX * 1.98,
      0.72,
      car.z + lateralZ + forwardZ * 1.98
    );
    transform.rotation.set(0, yaw, 0);
    transform.updateMatrix();
    headlights.setMatrixAt(lightIndex, transform.matrix);

    transform.position.set(
      car.x + lateralX - forwardX * 1.98,
      0.72,
      car.z + lateralZ - forwardZ * 1.98
    );
    transform.updateMatrix();
    taillights.setMatrixAt(lightIndex, transform.matrix);
  }
}

function buildDowntownTraffic() {
  // One instanced traffic pool serves every map; Railway keeps vehicles on
  // the east-west road so they never drive over the level-crossing rails.
  const mapId = worldConfig.mapId || 'hillside';
  const verticalCount = mapId === 'railway'
    ? 0
    : isTouchDevice ? 2 : (gameSettings.quality === 'low' ? 3 : (gameSettings.quality === 'medium' ? 4 : 5));
  const horizontalCount = mapId === 'railway'
    ? (isTouchDevice ? 1 : 2)
    : isTouchDevice ? 1 : (gameSettings.quality === 'high' ? 2 : 1);
  const count = verticalCount + horizontalCount;
  const bodyGeometry = new THREE.BoxGeometry(1.9, 0.62, 4.0);
  const cabinGeometry = new THREE.BoxGeometry(1.52, 0.58, 2.0);
  const bodyMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.52, metalness: 0.16 });
  const cabinMaterial = new THREE.MeshStandardMaterial({ color: 0x172432, roughness: 0.28, metalness: 0.12 });
  const body = new THREE.InstancedMesh(bodyGeometry, bodyMaterial, count);
  const cabin = new THREE.InstancedMesh(cabinGeometry, cabinMaterial, count);
  const headlightMaterial = new THREE.MeshStandardMaterial({
    color: 0xfff2c2, emissive: 0xffd889, emissiveIntensity: 0.72,
    roughness: 0.34, metalness: 0.04
  });
  const taillightMaterial = new THREE.MeshStandardMaterial({
    color: 0xff4b3e, emissive: 0x9f100b, emissiveIntensity: 0.42,
    roughness: 0.42, metalness: 0.02
  });
  const headlightGeometry = new THREE.BoxGeometry(0.24, 0.12, 0.06);
  const taillightGeometry = new THREE.BoxGeometry(0.22, 0.12, 0.06);
  const headlights = new THREE.InstancedMesh(headlightGeometry, headlightMaterial, count * 2);
  const taillights = new THREE.InstancedMesh(taillightGeometry, taillightMaterial, count * 2);
  const colors = [0xd7dce3, 0x9eabb9, 0x26384a, 0x8b3438, 0xb7a47d];
  const cars = [];
  const transform = new THREE.Object3D();

  for (let i = 0; i < verticalCount; i++) {
    const direction = i % 2 === 0 ? 1 : -1;
    cars.push({
      axis: 'z',
      x: direction > 0 ? -3.5 : 3.5,
      z: -170 + i * (340 / verticalCount),
      direction,
      cruiseSpeed: 7 + rng() * 4,
      speed: 0
    });
  }

  for (let i = 0; i < horizontalCount; i++) {
    const direction = i % 2 === 0 ? 1 : -1;
    cars.push({
      axis: 'x',
      x: direction > 0 ? -170 : 170,
      z: direction > 0 ? -3.5 : 3.5,
      direction,
      cruiseSpeed: 7 + rng() * 4,
      speed: 0
    });
  }

  for (let i = 0; i < count; i++) {
    body.setColorAt(i, new THREE.Color(colors[i % colors.length]));
    setTrafficCarInstances(cars[i], i, transform, body, cabin, headlights, taillights);
  }

  for (const batch of [body, cabin, headlights, taillights]) {
    batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    batch.instanceMatrix.needsUpdate = true;
    batch.frustumCulled = false;
    batch.castShadow = false;
    batch.receiveShadow = false;
  }
  worldGroup.add(body, cabin, headlights, taillights);
  ambientTraffic = { cars, body, cabin, headlights, taillights, transform };
}

function getTrafficFollowingSpeed(car, cars) {
  const lane = car.axis === 'z' ? car.x : car.z;
  const position = car.axis === 'z' ? car.z : car.x;
  let nearestGap = Infinity;

  for (let i = 0; i < cars.length; i++) {
    const other = cars[i];
    if (other === car || other.axis !== car.axis || other.direction !== car.direction) continue;
    const otherLane = other.axis === 'z' ? other.x : other.z;
    if (Math.abs(otherLane - lane) > 0.1) continue;
    const otherPosition = other.axis === 'z' ? other.z : other.x;
    const gap = (otherPosition - position) * car.direction;
    if (gap > 0 && gap < nearestGap) nearestGap = gap;
  }

  if (!Number.isFinite(nearestGap)) return car.cruiseSpeed;
  const safeGap = 7.5;
  const brakingDistance = Math.max(0, nearestGap - safeGap);
  return Math.min(car.cruiseSpeed, Math.sqrt(2 * 5.5 * brakingDistance));
}

function getTrafficPedestrianYieldSpeed(car, pedestrians) {
  if (!pedestrians?.length) return car.cruiseSpeed;
  const position = car.axis === 'z' ? car.z : car.x;
  let targetSpeed = car.cruiseSpeed;

  for (let i = 0; i < pedestrians.length; i++) {
    const pedestrian = pedestrians[i];
    if (!pedestrian.crossing) continue;
    const perpendicular = car.axis === 'z' ? 'x' : 'z';
    if (pedestrian.axis !== perpendicular) continue;

    const crossingCoordinate = pedestrian.fixed;
    const pedestrianAcross = pedestrian.position;
    const carAcross = car.axis === 'z' ? car.x : car.z;
    if (Math.abs(pedestrianAcross - carAcross) > 2.6) continue;

    const gap = (crossingCoordinate - position) * car.direction;
    if (gap <= 0 || gap > 24) continue;

    const clearance = 4.8;
    const brakingDistance = Math.max(0, gap - clearance);
    const yieldSpeed = Math.sqrt(2 * 7.5 * brakingDistance);
    targetSpeed = Math.min(targetSpeed, yieldSpeed);
  }

  return targetSpeed;
}

function limitTrafficSpeedForSignal(car, targetSpeed, distanceToStop) {
  // Keep the strictest limit from following distance and pedestrian yielding.
  // A vehicle already beyond the stop line must be allowed to clear the junction.
  if (distanceToStop <= 0) return targetSpeed;
  const brakingDistance = Math.max(0, distanceToStop - 0.45);
  const signalSpeed = Math.sqrt(2 * 8 * brakingDistance);
  return Math.min(targetSpeed, signalSpeed);
}

function shouldTrafficProceedOnYellow(car, distanceToStop) {
  // Stop when comfortable braking remains possible; otherwise clear the junction.
  if (distanceToStop <= 0) return true;
  const comfortableDeceleration = 7.5;
  const stoppingDistance = (car.speed * car.speed) / (2 * comfortableDeceleration) + 1;
  return distanceToStop <= stoppingDistance;
}

function updateAmbientTraffic(dt) {
  if (!ambientTraffic) return;
  updateDowntownTrafficSignal(dt);

  const { cars, body, cabin, headlights, taillights, transform } = ambientTraffic;
  const phase = downtownTrafficSignal
    ? DOWNTOWN_SIGNAL_PHASES[downtownTrafficSignal.phaseIndex]
    : { axis: 'all', aspect: 'green' };

  for (let i = 0; i < cars.length; i++) {
    const car = cars[i];
    const position = car.axis === 'z' ? car.z : car.x;
    const distanceToStop = car.direction > 0 ? 6.6 - position : position + 6.6;
    const signalForLane = phase.axis === car.axis ? phase.aspect : 'red';
    const greenForLane = signalForLane === 'green';
    const yellowProceed = signalForLane === 'yellow' && shouldTrafficProceedOnYellow(car, distanceToStop);
    let targetSpeed = Math.min(
      getTrafficFollowingSpeed(car, cars),
      getTrafficPedestrianYieldSpeed(car, ambientCrossingPedestrians)
    );

    // Lampu kuning: berhenti jika masih aman, lanjut jika sudah terlalu dekat.
    // Batas pedestrian dan kendaraan di depan tetap berlaku pada kedua kondisi.
    if (!greenForLane && !yellowProceed) {
      targetSpeed = limitTrafficSpeedForSignal(car, targetSpeed, distanceToStop);
    }

    const acceleration = targetSpeed < car.speed ? 9 : 3.5;
    car.speed += clamp(targetSpeed - car.speed, -acceleration * dt, acceleration * dt);
    if (!greenForLane && !yellowProceed && distanceToStop <= 0.45 && distanceToStop > 0) car.speed = 0;

    if (car.axis === 'z') car.z += car.direction * car.speed * dt;
    else car.x += car.direction * car.speed * dt;

    const progress = car.axis === 'z' ? car.z : car.x;
    if (car.direction > 0 && progress > 205) {
      if (car.axis === 'z') car.z = -205;
      else car.x = -205;
    } else if (car.direction < 0 && progress < -205) {
      if (car.axis === 'z') car.z = 205;
      else car.x = 205;
    }

    setTrafficCarInstances(car, i, transform, body, cabin, headlights, taillights);
  }

  body.instanceMatrix.needsUpdate = true;
  cabin.instanceMatrix.needsUpdate = true;
  headlights.instanceMatrix.needsUpdate = true;
  taillights.instanceMatrix.needsUpdate = true;
}

function buildDowntownPedestrians() {
  // Pejalan kaki ambient terpisah dari NPC combat/misi agar AI kota tidak
  // mengubah sistem gameplay yang sudah ada. Rig menjadi anak worldGroup
  // sehingga cleanup dunia menangani geometri dan materialnya.
  const mapId = worldConfig.mapId || 'hillside';
  const count = mapId === 'railway'
    ? (isTouchDevice ? 2 : gameSettings.quality === 'low' ? 2 : 3)
    : isTouchDevice ? 3 : (gameSettings.quality === 'low' ? 4 : 6);
  const lanes = mapId === 'railway'
    ? [
        { axis: 'x', fixed: -9.2, start: -132, end: 132, direction: 1 },
        { axis: 'x', fixed: 9.2, start: 132, end: -132, direction: -1 },
        { axis: 'x', fixed: -9.2, start: -52, end: 52, direction: -1 }
      ]
    : [
        { axis: 'z', fixed: -9.2, start: -132, end: 132, direction: 1 },
        { axis: 'z', fixed: 9.2, start: 132, end: -132, direction: -1 },
        { axis: 'x', fixed: -9.2, start: -132, end: 132, direction: 1 },
        { axis: 'x', fixed: 9.2, start: 132, end: -132, direction: -1 },
        { axis: 'z', fixed: -9.2, start: -52, end: 52, direction: -1 },
        { axis: 'x', fixed: 9.2, start: -52, end: 52, direction: 1 }
      ];
  const shirts = [0x477ca8, 0xb66b55, 0x648c68, 0xb69a52, 0x78679c, 0x65717d];
  const pedestrians = [];

  for (let i = 0; i < count; i++) {
    const lane = lanes[i];
    const rig = createRig({
      character: 'ghost',
      shirt: shirts[i % shirts.length],
      pants: i % 2 ? 0x30343d : 0x242a32,
      hair: i % 3 ? 0x292522 : 0x59432f
    });
    const progress = i < 4 ? 0 : (i === 4 ? -24 : 24);
    if (lane.axis === 'z') {
      rig.root.position.set(lane.fixed, 0, lane.start + progress);
      rig.root.rotation.y = lane.direction > 0 ? 0 : Math.PI;
    } else {
      rig.root.position.set(lane.start + progress, 0, lane.fixed);
      rig.root.rotation.y = lane.direction > 0 ? Math.PI / 2 : -Math.PI / 2;
    }
    rig.root.scale.setScalar(0.92);
    rig.root.traverse(child => {
      if (child.isMesh) {
        child.castShadow = false;
        child.receiveShadow = false;
      }
    });
    worldGroup.add(rig.root);
    pedestrians.push({
      rig,
      axis: lane.axis,
      position: lane.start + progress,
      start: Math.min(lane.start, lane.end),
      end: Math.max(lane.start, lane.end),
      direction: lane.direction,
      speed: 0.85 + (i % 3) * 0.18,
      animationAccumulator: 0
    });
  }
  ambientPedestrians = pedestrians;
}

function buildDowntownCrossingPedestrians() {
  // NPC penyeberang menunggu fase walk; jumlah dibatasi untuk perangkat sentuh.
  const count = isTouchDevice ? 2 : (gameSettings.quality === 'low' ? 2 : 4);
  const crossings = [
    { axis: 'x', fixed: -9.2 },
    { axis: 'x', fixed: 9.2 },
    { axis: 'z', fixed: -9.2 },
    { axis: 'z', fixed: 9.2 }
  ];
  const shirts = [0x477ca8, 0xb66b55, 0x648c68, 0xb69a52];
  const pedestrians = [];

  for (let i = 0; i < count; i++) {
    const crossing = crossings[i];
    const rig = createRig({
      character: 'ghost',
      shirt: shirts[i % shirts.length],
      pants: i % 2 ? 0x30343d : 0x242a32,
      hair: i % 2 ? 0x292522 : 0x59432f
    });
    rig.root.scale.setScalar(0.92);
    if (crossing.axis === 'x') {
      rig.root.position.set(-7.6, 0, crossing.fixed);
      rig.root.rotation.y = Math.PI / 2;
    } else {
      rig.root.position.set(crossing.fixed, 0, -7.6);
      rig.root.rotation.y = 0;
    }
    rig.root.traverse(child => {
      if (child.isMesh) {
        child.castShadow = false;
        child.receiveShadow = false;
      }
    });
    worldGroup.add(rig.root);
    pedestrians.push({
      rig,
      axis: crossing.axis,
      fixed: crossing.fixed,
      position: -7.6,
      start: -7.6,
      end: 7.6,
      speed: 1.65,
      crossing: false,
      animationAccumulator: 0
    });
  }
  ambientCrossingPedestrians = pedestrians;
}

function advanceCrossingPedestrian(pedestrian, dt) {
  if (
    !pedestrian?.crossing
    || !Number.isFinite(dt)
    || dt <= 0
    || !Number.isFinite(pedestrian.position)
    || !Number.isFinite(pedestrian.end)
  ) return false;

  const speed = Number.isFinite(pedestrian.speed) ? Math.max(0, pedestrian.speed) : 0;
  pedestrian.position = Math.min(pedestrian.end, pedestrian.position + speed * dt);
  const position = pedestrian.rig?.root?.position;
  if (position) {
    if (pedestrian.axis === 'x') position.x = pedestrian.position;
    else position.z = pedestrian.position;
  }
  if (pedestrian.position >= pedestrian.end) pedestrian.crossing = false;
  return true;
}

function updateDowntownPedestrians(dt) {
  if (!ambientPedestrians) return;
  const phase = downtownTrafficSignal
    ? DOWNTOWN_SIGNAL_PHASES[downtownTrafficSignal.phaseIndex]
    : null;
  const walkActive = phase?.axis === 'ped' && phase.aspect === 'walk';

  if (walkActive && !downtownPedestrianWalkActive && ambientCrossingPedestrians) {
    for (const pedestrian of ambientCrossingPedestrians) {
      pedestrian.position = pedestrian.start;
      pedestrian.crossing = true;
      pedestrian.animationAccumulator = 0;
      if (pedestrian.axis === 'x') {
        pedestrian.rig.root.position.set(pedestrian.start, 0, pedestrian.fixed);
        pedestrian.rig.root.rotation.y = Math.PI / 2;
      } else {
        pedestrian.rig.root.position.set(pedestrian.fixed, 0, pedestrian.start);
        pedestrian.rig.root.rotation.y = 0;
      }
    }
  }
  downtownPedestrianWalkActive = walkActive;

  const cameraX = camera.position.x;
  const cameraZ = camera.position.z;
  for (let i = 0; i < ambientPedestrians.length; i++) {
    const pedestrian = ambientPedestrians[i];
    pedestrian.position += pedestrian.direction * pedestrian.speed * dt;
    if (pedestrian.position >= pedestrian.end) {
      pedestrian.position = pedestrian.end;
      pedestrian.direction = -1;
    } else if (pedestrian.position <= pedestrian.start) {
      pedestrian.position = pedestrian.start;
      pedestrian.direction = 1;
    }

    const pos = pedestrian.rig.root.position;
    if (pedestrian.axis === 'z') {
      pos.z = pedestrian.position;
      pedestrian.rig.root.rotation.y = pedestrian.direction > 0 ? 0 : Math.PI;
    } else {
      pos.x = pedestrian.position;
      pedestrian.rig.root.rotation.y = pedestrian.direction > 0 ? Math.PI / 2 : -Math.PI / 2;
    }

    const dx = pos.x - cameraX;
    const dz = pos.z - cameraZ;
    if (dx * dx + dz * dz > 42 * 42) {
      pedestrian.animationAccumulator += dt;
      if (pedestrian.animationAccumulator < 0.12) continue;
      const animationDt = pedestrian.animationAccumulator;
      pedestrian.animationAccumulator = 0;
      animateRigWalk(pedestrian.rig, animationDt, pedestrian.speed, false);
    } else {
      pedestrian.animationAccumulator = 0;
      animateRigWalk(pedestrian.rig, dt, pedestrian.speed, false);
    }
  }

  // Walk phase controls new crossings, not pedestrians already in the road.
  // Active pedestrians must finish safely even after the signal changes to STOP.
  if (!ambientCrossingPedestrians) return;
  for (let i = 0; i < ambientCrossingPedestrians.length; i++) {
    const pedestrian = ambientCrossingPedestrians[i];
    if (!advanceCrossingPedestrian(pedestrian, dt)) continue;
    const pos = pedestrian.rig.root.position;

    const dx = pos.x - cameraX;
    const dz = pos.z - cameraZ;
    if (dx * dx + dz * dz > 42 * 42) {
      pedestrian.animationAccumulator += dt;
      if (pedestrian.animationAccumulator >= 0.12) {
        animateRigWalk(pedestrian.rig, pedestrian.animationAccumulator, pedestrian.speed, false);
        pedestrian.animationAccumulator = 0;
      }
    } else {
      pedestrian.animationAccumulator = 0;
      animateRigWalk(pedestrian.rig, dt, pedestrian.speed, false);
    }
  }
}


// Test-only controls are exposed only when the explicit browser-test query is present.
if (new URLSearchParams(window.location.search).get('ambox-test') === '1') {
  window.__AMBOX_TEST__ = {
    testCurrentUserStorageSanitization() {
      const previousUser = currentUser;
      const previousStorage = localStorage.getItem(STORAGE_KEYS.CURRENT);
      const testToken = 'A'.repeat(43);
      currentUser = { username: 'StorageTest', password: 'plain-secret', sessionToken: testToken };
      saveCurrentUser();
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEYS.CURRENT) || 'null');
      currentUser = previousUser;
      if (previousStorage === null) localStorage.removeItem(STORAGE_KEYS.CURRENT);
      else localStorage.setItem(STORAGE_KEYS.CURRENT, previousStorage);
      return {
        passwordStored: !!stored && Object.prototype.hasOwnProperty.call(stored, 'password'),
        tokenStored: stored?.sessionToken === testToken
      };
    },
    testAccountStorePrototypeSafety() {
      const previousStorage = localStorage.getItem(STORAGE_KEYS.ACCOUNTS);
      const accounts = loadAccounts();
      Object.defineProperty(accounts, '__proto__', {
        value: { username: '__proto__' }, enumerable: true, configurable: true, writable: true
      });
      saveAccounts(accounts);
      const restored = loadAccounts();
      const safe = Object.prototype.hasOwnProperty.call(restored, '__proto__')
        && restored['__proto__']?.username === '__proto__'
        && Object.getPrototypeOf(restored) === null;
      if (previousStorage === null) localStorage.removeItem(STORAGE_KEYS.ACCOUNTS);
      else localStorage.setItem(STORAGE_KEYS.ACCOUNTS, previousStorage);
      return safe;
    },
    getRoomChatUiState() {
      return {
        toggleVisible: !!$('room-chat-toggle-wrap') && !$('room-chat-toggle-wrap').classList.contains('hidden'),
        panelVisible: !!$('room-chat-panel') && !$('room-chat-panel').classList.contains('hidden'),
        messageText: $('room-chat-log')?.textContent || ''
      };
    },
    renderRoomChatForTest(messages) {
      return renderRoomChatHistory(messages);
    },
    getMenuState() {
      return {
        tabs: [...document.querySelectorAll('.tab-btn[data-tab]')].map(button => ({
          id: button.dataset.tab,
          selected: button.getAttribute('aria-selected') === 'true',
          hasPanel: !!document.getElementById('tab-' + button.dataset.tab)
        })),
        selectedMode: worldConfig.mode,
        selectedMap,
        selectedModeLabel: $('mode-selected-label')?.textContent || ''
      };
    },
    selectMenuModeForTest(modeId) { return syncSelectedMode(modeId); },
    getModeMissionInfoForTest(modeId) {
      const previous = worldConfig.mode;
      worldConfig.mode = modeId;
      try {
        const missions = getActiveMissions();
        return { mode: modeId, count: missions.length, types: missions.map(mission => mission.type), ids: missions.map(mission => mission.id) };
      } finally { worldConfig.mode = previous; }
    },
    getSettingsNormalizationForTest(value) { return normalizeGameSettings(value); },
    getMenuProgressSnapshotForTest() { return getMenuProgressSnapshot(); },
    getGraphicsLifecycleState() {
      return {
        contextLost: rendererContextLost,
        loopRunning: gameLoopRunning,
        frameScheduled: animationFrameId !== 0,
        inputsCleared: Object.keys(keys).length === 0
          && joyVec.x === 0 && joyVec.y === 0
          && !mouseDown && !touchShoot && !adsActive
          && lookDeltaX === 0 && lookDeltaY === 0
          && touchJoystickPointerId === null && touchLookPointerId === null
      };
    },
    seedInputStateForTest() {
      keys = { w: true, shift: true };
      joyVec.x = 0.4;
      joyVec.y = 0.8;
      mouseDown = true;
      touchShoot = true;
      adsActive = true;
      lookDeltaX = 42;
      lookDeltaY = -42;
      touchJoystickPointerId = 701;
      touchLookPointerId = 702;
      return true;
    },
    testPauseInputReset() {
      if (!gameStarted || !gameLoopRunning) return { available: false };
      this.seedInputStateForTest();
      setGamePaused(true);
      const clearedWhilePaused = Object.keys(keys).length === 0
        && joyVec.x === 0 && joyVec.y === 0
        && !mouseDown && !touchShoot && !adsActive
        && lookDeltaX === 0 && lookDeltaY === 0
        && touchJoystickPointerId === null && touchLookPointerId === null;
      setGamePaused(false);
      return { available: true, clearedWhilePaused, resumed: gameLoopRunning };
    },
    testProceduralSurfaceLibrary() {
      const keys = ['asphalt', 'concrete', 'paintedMetal', 'foliage', 'wetAsphalt', 'glass'];
      const materials = keys.map(key => shared[key]);
      const textures = materials.map(material => material.roughnessMap);
      return {
        keys,
        shared: materials.every(material => Object.values(shared).includes(material)),
        textureBacked: materials.every(material => material.roughnessMap && material.bumpMap === material.roughnessMap),
        missingTextureKeys: keys.filter((key, index) => !textures[index]?.image),
        textureSizes: textures.map(texture => texture?.image ? [texture.image.width, texture.image.height] : null),
        repeatWrapping: textures.every(texture => texture.wrapS === THREE.RepeatWrapping && texture.wrapT === THREE.RepeatWrapping),
        wetPhysical: shared.wetAsphalt.isMeshPhysicalMaterial === true,
        glassTransparent: shared.glass.transparent === true
      };
    },
    testRoadSurfaceMaterialSelection() {
      return {
        stormUsesWet: getRoadSurfaceMaterial(0x2b2e35, 'storm') === shared.wetAsphalt,
        dryUsesAsphalt: getRoadSurfaceMaterial(0x2b2e35, 'day') === shared.asphalt,
        nightUsesAsphalt: getRoadSurfaceMaterial(0x2b2e35, 'night') === shared.asphalt
      };
    },
    testShadowQualityProfiles() {
      return {
        lowDesktop: getShadowQualityProfile('low', false),
        mediumDesktop: getShadowQualityProfile('medium', false),
        highDesktop: getShadowQualityProfile('high', false),
        highTouch: getShadowQualityProfile('high', true)
      };
    },
    testDowntownInterior() {
      const original = localRig?.root.position.clone();
      if (!localRig || !downtownInteriorGroup) return { built: false };
      localRig.root.position.set(54, 0, 8.8);
      const entered = toggleDowntownInterior();
      const entryState = downtownInteriorActive && downtownInteriorGroup.visible
        && Math.abs(localRig.root.position.x - 300) < 0.001;
      const exited = toggleDowntownInterior();
      const exitState = !downtownInteriorActive && !downtownInteriorGroup.visible
        && Math.abs(localRig.root.position.x - 54) < 0.001;
      if (original) localRig.root.position.copy(original);
      return {
        interactionWorks: entered && exited && entryState && exitState,

        built: !!downtownInteriorGroup,
        initiallyHidden: !!downtownInteriorGroup && !downtownInteriorGroup.visible,
        colliderCount: downtownInteriorColliders.length,
        doorwayGap: downtownInteriorColliders.some(bounds => bounds.minX === 293 && bounds.maxX === 298)
          && downtownInteriorColliders.some(bounds => bounds.minX === 302 && bounds.maxX === 307),
        reservedCafeLot: !downtownBuildingColliders.some(bounds => bounds.minX < 54 && bounds.maxX > 54 && bounds.minZ < 18 && bounds.maxZ > 18)
          || downtownBuildingColliders.some(bounds => bounds.minX === 46 && bounds.maxX === 62 && bounds.minZ === 10 && bounds.maxZ === 26),
        doorConfigured: mapInteriorDoor?.mapId === 'downtown' && mapInteriorDoor.x === 54 && mapInteriorDoor.z === 8.8,
        finite: downtownInteriorColliders.every(bounds => [bounds.minX,bounds.maxX,bounds.minZ,bounds.maxZ].every(Number.isFinite))
      };
    },
    testMapInteriorAvailability() {
      const door = mapInteriorDoor;
      return {
        mapId: worldConfig.mapId,
        built: !!downtownInteriorGroup,
        initiallyHidden: !!downtownInteriorGroup && !downtownInteriorGroup.visible,
        doorMatchesMap: !!door && door.mapId === worldConfig.mapId,
        doorFinite: !!door && Number.isFinite(door.x) && Number.isFinite(door.z),
        colliderCount: downtownInteriorColliders.length,
        exteriorColliderCount: mapInteriorExteriorColliders.length,
        doorClear: !!door && !isDowntownBuildingCollision(door.x, door.z, 0.7),
        sideWallBlocked: !!door && isDowntownBuildingCollision(door.x - 7.8, door.z + 3, 0.7),
        colliderBoundsFinite: downtownInteriorColliders.length === 5 && downtownInteriorColliders.every(bounds =>
          [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ].every(Number.isFinite)
          && bounds.minX < bounds.maxX && bounds.minZ < bounds.maxZ
        ),
        name: mapInteriorName
      };
    },
    testMapInteriorInteraction() {
      if (!localRig || !downtownInteriorGroup || !mapInteriorDoor) return { works: false };
      const original = localRig.root.position.clone();
      localRig.root.position.set(mapInteriorDoor.x, 0, mapInteriorDoor.z);
      const entered = toggleDowntownInterior();
      const enteredState = entered && downtownInteriorActive && downtownInteriorGroup.visible;
      const exited = toggleDowntownInterior();
      const exitedState = exited && !downtownInteriorActive && !downtownInteriorGroup.visible;
      localRig.root.position.copy(original);
      return { works: enteredState && exitedState, enteredState, exitedState };
    },
    testLivingCityMapSystems() {
      const cars = ambientTraffic?.cars || [];
      const pedestrians = ambientPedestrians || [];
      return {
        mapId: worldConfig.mapId,
        trafficCount: cars.length,
        pedestrianCount: pedestrians.length,
        trafficFinite: cars.every(car => [car.x, car.z, car.speed, car.cruiseSpeed].every(Number.isFinite)),
        pedestrianFinite: pedestrians.every(person =>
          [person.position, person.start, person.end, person.speed, person.rig?.root?.position.x, person.rig?.root?.position.z].every(Number.isFinite)
        ),
        signalControlled: !!downtownTrafficSignal,
        railwayTrafficAvoidsTracks: worldConfig.mapId !== 'railway' || cars.every(car => car.axis === 'x' && Math.abs(Math.abs(car.z) - 3.5) < 0.01)
      };
    },
    testAmbientEvent() {
      const event = ambientEventState;
      if (!event) return { built: false };
      const originalElapsed = event.elapsed;
      const originalActive = event.active;
      const originalVisible = event.group.visible;
      updateAmbientEvent(43);
      const closesOnSchedule = !event.active && !event.group.visible;
      updateAmbientEvent(78);
      const reopensOnSchedule = event.active && event.group.visible;
      event.elapsed = originalElapsed;
      event.active = originalActive;
      event.group.visible = originalVisible;
      return {
        built: !!event.group.parent,
        mapId: event.mapId,
        name: event.name,
        finite: [event.group.position.x, event.group.position.y, event.group.position.z, event.elapsed].every(Number.isFinite),
        startsVisible: originalVisible,
        closesOnSchedule,
        reopensOnSchedule
      };
    },
    testMapBuildingCollision() {
      const colliders = downtownBuildingColliders;
      const first = colliders[0];
      const centerBlocked = !!first && isDowntownBuildingCollision(
        (first.minX + first.maxX) / 2,
        (first.minZ + first.maxZ) / 2,
        0.7
      );
      const midX = first ? (first.minX + first.maxX) / 2 : 0;
      const midZ = first ? (first.minZ + first.maxZ) / 2 : 0;
      const approaches = first ? [
        { startX: first.minX - 3, startZ: midZ, endX: first.maxX + 3, endZ: midZ, axis: 'x', limit: first.minX, direction: 1 },
        { startX: first.maxX + 3, startZ: midZ, endX: first.minX - 3, endZ: midZ, axis: 'x', limit: first.maxX, direction: -1 },
        { startX: midX, startZ: first.minZ - 3, endX: midX, endZ: first.maxZ + 3, axis: 'z', limit: first.minZ, direction: 1 },
        { startX: midX, startZ: first.maxZ + 3, endX: midX, endZ: first.minZ - 3, axis: 'z', limit: first.maxZ, direction: -1 }
      ] : [];
      const approach = approaches.find(candidate =>
        !isDowntownBuildingCollision(candidate.startX, candidate.startZ, 0.7)
      );
      const sweptPosition = approach ? { x: approach.startX, z: approach.startZ } : null;
      const sweptResult = approach
        ? resolveBuildingCollisionMovement(sweptPosition, approach.endX, approach.endZ, 0.7)
        : null;
      const sweptCoordinate = approach && sweptPosition ? sweptPosition[approach.axis] : null;
      const sweptDidNotPassCollider = !!approach && !!sweptResult?.collided
        && (approach.direction > 0
          ? sweptCoordinate <= approach.limit + 0.1
          : sweptCoordinate >= approach.limit - 0.1);
      const sweptCameraClear = !!sweptPosition
        && !isDowntownBuildingCollision(sweptPosition.x, sweptPosition.z, 0.2);
      return {
        mapId: worldConfig.mapId,
        count: colliders.length,
        finite: colliders.every(bounds =>
          [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ].every(Number.isFinite)
          && bounds.minX < bounds.maxX && bounds.minZ < bounds.maxZ
        ),
        centerBlocked,
        sweptStartClear: !!approach,
        sweptMovementBlocked: sweptDidNotPassCollider,
        sweptCameraClear,
        spawnClear: !isDowntownBuildingCollision(0, 0, 0.7)
      };
    },
    testDowntownBuildingCollision() {
      const sample = [
        { minX: 9, maxX: 27, minZ: 9, maxZ: 27 },
        { minX: -27, maxX: -9, minZ: -27, maxZ: -9 }
      ];
      return {
        blockedInside: isDowntownBuildingCollision(18, 18, 0.7, sample),
        blockedNearEdge: isDowntownBuildingCollision(8.5, 18, 0.7, sample),
        clearRoad: !isDowntownBuildingCollision(0, 18, 0.7, sample),
        clearSidewalk: !isDowntownBuildingCollision(8.2, 60, 0.7, sample),
        finite: !isDowntownBuildingCollision(Number.NaN, 0, 0.7, sample),
        worldColliderCount: downtownBuildingColliders.length,
        worldCollidersFinite: downtownBuildingColliders.every(bounds =>
          [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ].every(Number.isFinite)
          && bounds.minX < bounds.maxX && bounds.minZ < bounds.maxZ
        )
      };
    },
    testDowntownSpatialChunks() {
      const sample = [
        { x: -48, z: -0.01 }, { x: -47.99, z: 0 },
        { x: 0, z: 0 }, { x: 47.99, z: 47.99 },
        { x: 48, z: 48 }, { x: 96, z: -48 }
      ];
      const first = groupBySpatialChunk(sample);
      const second = groupBySpatialChunk(sample.slice().reverse()).map(([key, items]) => [
        key, items.slice().sort((a, b) => a.x - b.x || a.z - b.z)
      ]);
      const normalizedFirst = first.map(([key, items]) => [
        key, items.slice().sort((a, b) => a.x - b.x || a.z - b.z)
      ]);
      return {
        keys: first.map(([key]) => key),
        deterministic: JSON.stringify(normalizedFirst) === JSON.stringify(second),
        totalItems: first.reduce((total, [, items]) => total + items.length, 0),
        maximumChunkItems: Math.max(0, ...first.map(([, items]) => items.length)),
        validKeys: first.every(([key]) => /^-?\d+:-?\d+$/.test(key)),
        stats: { ...downtownSpatialChunkStats },
        finite: sample.every(item => getSpatialChunkKey(item.x, item.z) !== null)
      };
    },
    testDowntownAlleyNetwork() {
      const segments = getDowntownAlleySegments();
      const plaza = getDowntownLandmarkPlazaLayout();
      const roadClear = segments.every(segment =>
        Math.abs(segment.x) > 14 || Math.abs(segment.z) > 14
      );
      const plazaClear = segments.every(segment => {
        const half = segment.length / 2 + 9;
        return !(Math.abs(segment.x - plaza.x) < half
          && Math.abs(segment.z - plaza.z) < half);
      });
      return {
        count: segments.length,
        minimum: 1,
        maximum: 200,
        finite: segments.every(segment =>
          [segment.x, segment.z, segment.length, segment.rotation].every(Number.isFinite)
        ),
        insideDistrict: segments.every(segment =>
          Math.abs(segment.x) + segment.length / 2 <= 200
          && Math.abs(segment.z) + segment.length / 2 <= 200
        ),
        roadClear,
        plazaClear,
        bothAxes: segments.some(segment => segment.rotation === 0)
          && segments.some(segment => segment.rotation === Math.PI / 2)
      };
    },
    testDowntownLandmarkPlaza() {
      const layout = getDowntownLandmarkPlazaLayout();
      return {
        center: [layout.x, layout.z],
        footprint: layout.footprint,
        insideDistrict: Math.abs(layout.x) + layout.footprint / 2 <= 200
          && Math.abs(layout.z) + layout.footprint / 2 <= 200,
        clearOfMainRoads: Math.abs(layout.x) - layout.footprint / 2 > 16
          && Math.abs(layout.z) - layout.footprint / 2 > 16,
        benchCount: layout.benches.length,
        finite: [layout.x, layout.z, layout.footprint, ...layout.benches.flat()].every(Number.isFinite)
      };
    },
    testDowntownSidewalkLayout() {
      const segments = getDowntownSidewalkSegments();
      const axes = new Set(segments.map(segment => segment.axis));
      return {
        count: segments.length,
        hasNorthSouth: axes.has('z'),
        hasEastWest: axes.has('x'),
        finite: segments.every(segment =>
          Number.isFinite(segment.x) && Number.isFinite(segment.z) &&
          Number.isFinite(segment.rotation)
        ),
        bounds: segments.every(segment =>
          Math.abs(segment.x) <= 200 && Math.abs(segment.z) <= 200
        )
      };
    },
    testAtmosphereVisualLayers() {
      const names = advancedGraphicsGroup
        ? advancedGraphicsGroup.children.map(object => object.name).filter(Boolean)
        : [];
      return {
        skyDome: names.includes('ambox-sky-dome'),
        lowerCloud: names.includes('ambox-cloud-low'),
        upperCloud: names.includes('ambox-cloud-upper'),
        cloudLayers: advancedCloudLayers.length,
        desktopActive: !!advancedGraphicsGroup && !isTouchDevice
      };
    },
    beginPedestrianWalk() {
      if (!downtownTrafficSignal) return false;
      downtownTrafficSignal.phaseIndex = DOWNTOWN_SIGNAL_PHASES.findIndex(
        phase => phase.axis === 'ped' && phase.aspect === 'walk'
      );
      downtownTrafficSignal.elapsed = 0;
      downtownPedestrianWalkActive = false;
      updateDowntownTrafficSignalVisuals();
      if (downtownTrafficSignal.phaseIndex < 0) return false;
      // Advance the real pedestrian update once so the smoke test is deterministic.
      updateDowntownPedestrians(0.25);
      return true;
    },
    getPedestrianState() {
      return {
        phase: DOWNTOWN_SIGNAL_PHASES[downtownTrafficSignal?.phaseIndex]?.axis ?? null,
        crossings: (ambientCrossingPedestrians || []).map(pedestrian => ({
          position: pedestrian.position,
          crossing: pedestrian.crossing
        }))
      };
    },
    testTrafficPedestrianYield() {
      const car = { axis: 'z', x: -3.5, z: 0, direction: 1, cruiseSpeed: 10 };
      const crossing = { axis: 'x', fixed: 9.2, position: -3.5, crossing: true };
      const waiting = { axis: 'x', fixed: 9.2, position: -3.5, crossing: false };
      const outsideLane = { axis: 'x', fixed: 9.2, position: 4.5, crossing: true };
      const approaching = getTrafficPedestrianYieldSpeed(car, [crossing]);
      const noActiveCrossing = getTrafficPedestrianYieldSpeed(car, [waiting]);
      const noLaneConflict = getTrafficPedestrianYieldSpeed(car, [outsideLane]);
      const nearCrosswalk = getTrafficPedestrianYieldSpeed(
        { ...car, z: 5.0 },
        [crossing]
      );
      const passedCrosswalk = getTrafficPedestrianYieldSpeed(
        { ...car, z: 12 },
        [crossing]
      );
      return {
        approaching, noActiveCrossing, noLaneConflict, nearCrosswalk, passedCrosswalk,
        finite: [approaching, noActiveCrossing, noLaneConflict, nearCrosswalk, passedCrosswalk]
          .every(Number.isFinite)
      };
    },
    testTrafficYellowDecision() {
      const approaching = shouldTrafficProceedOnYellow({ speed: 10 }, 15);
      const dilemmaZone = shouldTrafficProceedOnYellow({ speed: 10 }, 5);
      const slowFar = shouldTrafficProceedOnYellow({ speed: 2 }, 3);
      const slowNear = shouldTrafficProceedOnYellow({ speed: 2 }, 0.8);
      const beyondLine = shouldTrafficProceedOnYellow({ speed: 4 }, -1);
      return {
        approaching, dilemmaZone, slowFar, slowNear, beyondLine,
        finite: [approaching, dilemmaZone, slowFar, slowNear, beyondLine].every(value => typeof value === 'boolean')
      };
    },
    testTrafficSignalPhaseCatchup() {
      const signal = { phaseIndex: 0, elapsed: 0 };
      const onePhaseChanged = advanceDowntownTrafficSignalState(signal, 23);
      const afterOnePhase = { phaseIndex: signal.phaseIndex, elapsed: signal.elapsed };
      const longStallChanged = advanceDowntownTrafficSignalState(signal, 145);
      const afterLongStall = { phaseIndex: signal.phaseIndex, elapsed: signal.elapsed };
      const invalidDeltaChanged = advanceDowntownTrafficSignalState(signal, Number.NaN);
      return {
        onePhaseChanged, afterOnePhase, longStallChanged, afterLongStall,
        invalidDeltaChanged,
        finite: Number.isFinite(signal.elapsed) && signal.elapsed >= 0
      };
    },
    testPedestrianCrossingClearance() {
      const pedestrian = {
        axis: 'x',
        position: 6,
        end: 7.6,
        speed: 1.65,
        crossing: true,
        rig: { root: { position: { x: 6, z: 9.2 } } }
      };
      // Simulate the walk phase ending while the pedestrian is still crossing.
      const walkActive = false;
      const advancedAfterWalk = !walkActive && advanceCrossingPedestrian(pedestrian, 0.5);
      const positionAfterWalk = pedestrian.position;
      const completed = advanceCrossingPedestrian(pedestrian, 1);
      const finalPosition = pedestrian.position;
      const stillCrossing = pedestrian.crossing;
      const invalidDeltaAdvanced = advanceCrossingPedestrian(pedestrian, Number.NaN);
      return {
        advancedAfterWalk, positionAfterWalk, completed, finalPosition,
        stillCrossing, invalidDeltaAdvanced,
        visualPosition: pedestrian.rig.root.position.x,
        finite: Number.isFinite(finalPosition) && Number.isFinite(pedestrian.rig.root.position.x)
      };
    },
    testTrafficSignalYieldPriority() {
      const car = { axis: 'z', x: -3.5, z: 0, direction: 1, cruiseSpeed: 10 };
      const preservedYield = limitTrafficSpeedForSignal(car, 4, 10);
      const signalLimited = limitTrafficSpeedForSignal(car, 10, 2);
      const stopLine = limitTrafficSpeedForSignal(car, 10, 0.45);
      const clearingJunction = limitTrafficSpeedForSignal(car, 4, -1);
      return {
        preservedYield,
        signalLimited,
        stopLine,
        clearingJunction,
        finite: [preservedYield, signalLimited, stopLine, clearingJunction].every(Number.isFinite)
      };
    },
    testTrafficFollowing() {
      const lead = { axis: 'z', x: -3.5, z: 12, direction: 1, cruiseSpeed: 10 };
      const follower = { axis: 'z', x: -3.5, z: 0, direction: 1, cruiseSpeed: 10 };
      const behind = { axis: 'z', x: -3.5, z: -18, direction: 1, cruiseSpeed: 10 };
      const otherLane = { axis: 'z', x: 3.5, z: 5, direction: 1, cruiseSpeed: 10 };
      const opposite = { axis: 'z', x: -3.5, z: 5, direction: -1, cruiseSpeed: 10 };
      const cars = [lead, follower, behind, otherLane, opposite];
      const followingSpeed = getTrafficFollowingSpeed(follower, cars);
      const clearLaneSpeed = getTrafficFollowingSpeed(lead, cars);
      const stoppedGapSpeed = getTrafficFollowingSpeed(
        { axis: 'z', x: -3.5, z: 5, direction: 1, cruiseSpeed: 10 },
        [lead, { axis: 'z', x: -3.5, z: 5, direction: 1, cruiseSpeed: 10 }]
      );
      return { followingSpeed, clearLaneSpeed, stoppedGapSpeed, finite: Number.isFinite(followingSpeed) };
    },
    testVehicleBraking() {
      const forwardTest = { speed: -8, accel: 20, brake: 34, maxSpeed: 30 };
      const reverseTest = { speed: 8, accel: 20, brake: 34, maxSpeed: 30 };
      const forwardAfter = applyVehicleThrottle(forwardTest, 1, 0.1);
      const reverseAfter = applyVehicleThrottle(reverseTest, -1, 0.1);
      const reverseFromRest = { speed: 0, accel: 20, brake: 34, maxSpeed: 30 };
      const reverseLaunch = applyVehicleThrottle(reverseFromRest, -1, 0.1);
      return { forwardAfter, reverseAfter, reverseLaunch };
    },
    testVehicleLighting() {
      const forwardBrake = getVehicleLightState(12, -1);
      const reverseBrake = getVehicleLightState(-8, 1);
      const reversing = getVehicleLightState(-8, -1);
      const coasting = getVehicleLightState(12, 0);
      const first = vehicles[0];
      let activeBrake = false;
      let activeReverse = false;
      if (first) {
        const previousBraking = first.braking;
        const previousReversing = first.reversing;
        first.braking = true;
        first.reversing = true;
        updateVehicleLighting();
        activeBrake = first.brakeLightMaterial?.emissiveIntensity >= 2.3;
        activeReverse = first.reverseLightMaterial?.emissiveIntensity >= 1.4;
        first.braking = previousBraking;
        first.reversing = previousReversing;
        updateVehicleLighting();
      }
      return {
        vehicleCount: vehicles.length,
        cockpitAssetsPresent: vehicles.length > 0 && vehicles.every(vehicle =>
          vehicle.steeringWheel?.parent === vehicle.group
          && vehicle.dashboard?.parent === vehicle.group
        ),
        lightAssetsPresent: vehicles.length > 0 && vehicles.every(vehicle =>
          vehicle.headlight
          && vehicle.headlightBulbMaterials?.length > 0
          && vehicle.brakeLightMaterial
          && vehicle.reverseLightMaterial
        ),
        forwardBrake: forwardBrake.braking && !forwardBrake.reversing,
        reverseBrake: reverseBrake.braking && reverseBrake.reversing,
        reverseLamp: reversing.reversing && !reversing.braking,
        coastingNoBrake: !coasting.braking && !coasting.reversing,
        brakeLampBrightens: activeBrake,
        reverseLampBrightens: activeReverse,
        headlightMatchesTheme: !!first && Math.abs(
          first.headlight.intensity - first.headlightBaseIntensity * getVehicleNightAmount()
        ) < 0.001,
        nightAmount: getVehicleNightAmount()
      };
    },
    testVehicleCameraYaw() {
      const cases = [
        { world: 1.2, vehicle: -0.8 },
        { world: -2.7, vehicle: 2.1 },
        { world: 3.12, vehicle: -3.05 }
      ];
      return cases.every(({ world, vehicle }) => {
        const local = getVehicleLocalCameraYaw(world, vehicle);
        const restored = getVehicleWorldCameraYaw(local, vehicle);
        return Math.abs(normalizeVehicleCameraYaw(restored - world)) < 0.000001;
      });
    },
    testDiscoverySystems() {
      const mapId = worldConfig.mapId;
      const axis = COURIER_CONTRACT_PROFILES[mapId].axis;
      return {
        hit: findDiscovery(mapId, axis === 'x' ? 42 : 0, axis === 'z' ? 42 : 0),
        miss: findDiscovery(mapId, 500, 500),
        markerCount: discoveryMarkers.length,
        visibleCount: discoveryMarkers.filter(marker => marker.visible).length,
        markerOrder: discoveryMarkers.every((marker, index) => marker.userData.discoveryIndex === index)
      };
    },
    testDiscoveryPersistence() {
      const mapId = worldConfig.mapId;
      const previous = [...(discoveries[mapId] || [])];
      const stored = localStorage.getItem(DISCOVERY_KEY);
      const first = recordDiscovery(mapId, 0);
      const duplicateRejected = !recordDiscovery(mapId, 0);
      const persisted = JSON.parse(localStorage.getItem(DISCOVERY_KEY) || '{}')?.[mapId]?.includes(0) === true;
      discoveries[mapId] = previous;
      try {
        if (stored === null) localStorage.removeItem(DISCOVERY_KEY);
        else localStorage.setItem(DISCOVERY_KEY, stored);
      } catch {}
      if (discoveryMarkers[0]) discoveryMarkers[0].visible = !previous.includes(0);
      return { first, duplicateRejected, persisted, restored: discoveries[mapId].length === previous.length };
    },
    testReconnectRoomSelection() {
      return {
        activeRoom: getReconnectRoomCode(true, 'online', { code: 'ab12cd' }),
        inactiveGame: getReconnectRoomCode(false, 'online', { code: 'AB12CD' }),
        localMode: getReconnectRoomCode(true, 'local', { code: 'AB12CD' }),
        invalidCode: getReconnectRoomCode(true, 'online', { code: 'ROOM-TOO-LONG' }),
        missingRoom: getReconnectRoomCode(true, 'online', null)
      };
    },
    testMissionProgressPersistence() {
      const mapId = worldConfig.mapId;
      const modeId = worldConfig.mode;
      const list = getActiveMissions();
      const scope = getMissionProgressScope(mapId, modeId);
      const previous = missionProgress[scope] ? [...missionProgress[scope]] : null;
      const stored = localStorage.getItem(MISSION_PROGRESS_KEY);
      const firstMissionId = list[0]?.id;
      const first = recordMissionCompletion(firstMissionId, mapId, modeId);
      const duplicateRejected = !recordMissionCompletion(firstMissionId, mapId, modeId);
      const persisted = getCompletedMissionIds(mapId, modeId).includes(firstMissionId);
      const nextIndex = getNextMissionIndex(0, list, getCompletedMissionIds(mapId, modeId));
      const otherMapId = mapId === 'hillside' ? 'railway' : 'hillside';
      const isolatedByMap = !getCompletedMissionIds(otherMapId, modeId).includes(firstMissionId);
      if (previous === null) delete missionProgress[scope];
      else missionProgress[scope] = previous;
      try {
        if (stored === null) localStorage.removeItem(MISSION_PROGRESS_KEY);
        else localStorage.setItem(MISSION_PROGRESS_KEY, stored);
      } catch {}
      return {
        first, duplicateRejected, persisted, nextIndex,
        isolatedByMap, invalidRejected: !recordMissionCompletion('unknown-mission', mapId, modeId),
        restored: (missionProgress[scope] || []).length === (previous || []).length
      };
    },
    testCourierContractSystems() {
      const mapIds = Object.keys(COURIER_CONTRACT_PROFILES);
      const profiles = mapIds.map(mapId => {
        const profile = getCourierContractProfile(mapId);
        return {
          mapId,
          roadPickup: getVehicleSurfaceAt(profile.pickup.x, profile.pickup.z, mapId).id === 'asphalt',
          roadDelivery: getVehicleSurfaceAt(profile.delivery.x, profile.delivery.z, mapId).id === 'asphalt',
          axisCorrect: mapId === 'hillside' ? profile.axis === 'z' : profile.axis === 'x',
          finite: [profile.pickup.x, profile.pickup.z, profile.delivery.x, profile.delivery.z].every(Number.isFinite)
        };
      });
      const activeProfile = getCourierContractProfile(worldConfig.mapId);
      const pickupClear = !isDowntownBuildingCollision(activeProfile.pickup.x, activeProfile.pickup.z, 1.2);
      const deliveryClear = !isDowntownBuildingCollision(activeProfile.delivery.x, activeProfile.delivery.z, 1.2);
      const progression = { profile: activeProfile, stage: 'pickup', status: 'active' };
      const missed = advanceCourierContractStage(progression, 500, 500);
      const pickup = advanceCourierContractStage(progression, activeProfile.pickup.x, activeProfile.pickup.z);
      const delivery = advanceCourierContractStage(progression, activeProfile.delivery.x, activeProfile.delivery.z);
      const previousContract = activeCourierContract;
      const previousVehicle = inVehicle;
      let timerContinuesOutsideVehicle = false;
      try {
        activeCourierContract = {
          profile: activeProfile, stage: 'pickup', status: 'active', elapsed: 0
        };
        inVehicle = null;
        updateCourierContract(0.25);
        timerContinuesOutsideVehicle = activeCourierContract.elapsed === 0.25
          && activeCourierContract.stage === 'pickup';
      } finally {
        activeCourierContract = previousContract;
        inVehicle = previousVehicle;
      }
      return {
        mapIds,
        allMapsCovered: mapIds.length === 3 && profiles.every(profile => profile.roadPickup && profile.roadDelivery && profile.axisCorrect && profile.finite),
        activeMapId: worldConfig.mapId,
        pickupClear, deliveryClear,
        missedTargetIgnored: missed === false,
        pickupAdvancesStage: pickup === 'picked-up' && progression.stage === 'delivery',
        deliveryCompletesContract: delivery === 'delivered' && progression.status === 'complete',
        timerContinuesOutsideVehicle,
        timeFormats: formatCourierTime(65.34) === '1:05.34'
          && formatCourierTime(9.2) === '9.20'
          && formatCourierTime(59.999) === '1:00.00'
      };
    },
    testCourierContractEntryGate() {
      const previousVehicle = inVehicle;
      const previousMode = mode;
      const previousContract = activeCourierContract;
      const previousTrial = activeDrivingTrial;
      let noVehicleRejected = false;
      let onlineRejected = false;
      let drivingTrialConflictRejected = false;
      let courierConflictRejected = false;
      try {
        activeCourierContract = null;
        inVehicle = null;
        mode = 'local';
        noVehicleRejected = startCourierContract() === false;
        inVehicle = { group: new THREE.Group() };
        mode = 'online';
        onlineRejected = startCourierContract() === false;
        mode = 'local';
        activeDrivingTrial = { status: 'active' };
        drivingTrialConflictRejected = startCourierContract() === false;
        activeDrivingTrial = null;
        activeCourierContract = { status: 'active', stage: 'pickup' };
        courierConflictRejected = startDrivingTrial() === false;
      } finally {
        clearCourierContractMarkers();
        removeCourierCargo();
        activeCourierContract = previousContract;
        activeDrivingTrial = previousTrial;
        inVehicle = previousVehicle;
        mode = previousMode;
      }
      return {
        noVehicleRejected, onlineRejected,
        drivingTrialConflictRejected, courierConflictRejected
      };
    },
    testCourierContractRun() {
      const profile = getCourierContractProfile(worldConfig.mapId);
      const previousVehicle = inVehicle;
      const previousMode = mode;
      const previousContract = activeCourierContract;
      const previousMoney = money;
      const previousRecords = { ...courierRecords };
      const previousStorage = localStorage.getItem(COURIER_RECORDS_KEY);
      const previousCargo = courierCargo;
      const previousSuppress = suppressCourierPersistenceForTest;
      const fakeVehicle = { group: new THREE.Group() };
      let started = false;
      let pickedUp = false;
      let cargoAttached = false;
      let cargoTransfersToReplacement = false;
      let completed = false;
      let reward = 0;
      let elapsed = 0;
      try {
        clearCourierContractMarkers();
        removeCourierCargo();
        activeCourierContract = null;
        inVehicle = fakeVehicle;
        mode = 'local';
        suppressCourierPersistenceForTest = true;
        started = startCourierContract();
        if (started) {
          fakeVehicle.group.position.set(profile.pickup.x, 0, profile.pickup.z);
          updateCourierContract(0.25);
          pickedUp = activeCourierContract?.stage === 'delivery';
          cargoAttached = courierCargo?.parent === fakeVehicle.group;
          const replacementVehicle = { group: new THREE.Group() };
          attachCourierCargo(replacementVehicle);
          cargoTransfersToReplacement = courierCargo?.parent === replacementVehicle.group;
          attachCourierCargo(fakeVehicle);
          fakeVehicle.group.position.set(profile.delivery.x, 0, profile.delivery.z);
          updateCourierContract(0.25);
          completed = activeCourierContract?.status === 'complete';
          reward = money - previousMoney;
          completeCourierContract();
          const duplicateReward = money - previousMoney - reward;
          elapsed = activeCourierContract?.elapsed ?? 0;
          activeCourierContract.testDuplicateReward = duplicateReward;
        }
      } finally {
        clearCourierContractMarkers();
        removeCourierCargo();
        activeCourierContract = previousContract;
        inVehicle = previousVehicle;
        mode = previousMode;
        money = previousMoney;
        courierRecords = previousRecords;
        suppressCourierPersistenceForTest = previousSuppress;
        try {
          if (previousStorage === null) localStorage.removeItem(COURIER_RECORDS_KEY);
          else localStorage.setItem(COURIER_RECORDS_KEY, previousStorage);
        } catch {}
        courierCargo = previousCargo;
        updateHUD();
      }
      return {
        started, pickedUp, cargoAttached, cargoTransfersToReplacement, completed, reward, elapsed,
        duplicateReward: activeCourierContract?.testDuplicateReward ?? 0,
        expectedReward: profile.reward + profile.timeBonus,
        mapId: profile.id
      };
    },
    testCourierRecordStorage() {
      const mapId = worldConfig.mapId;
      const previousRecord = courierRecords[mapId];
      const previousStorage = localStorage.getItem(COURIER_RECORDS_KEY);
      let first, slower, faster, persisted;
      try {
        delete courierRecords[mapId];
        localStorage.removeItem(COURIER_RECORDS_KEY);
        first = saveCourierRecord(mapId, 75.25);
        slower = saveCourierRecord(mapId, 80);
        faster = saveCourierRecord(mapId, 70.5);
        persisted = JSON.parse(localStorage.getItem(COURIER_RECORDS_KEY) || '{}')[mapId];
      } finally {
        if (previousRecord === undefined) delete courierRecords[mapId];
        else courierRecords[mapId] = previousRecord;
        try {
          if (previousStorage === null) localStorage.removeItem(COURIER_RECORDS_KEY);
          else localStorage.setItem(COURIER_RECORDS_KEY, previousStorage);
        } catch {}
      }
      return {
        firstSetsRecord: first?.isRecord === true && first.bestTime === 75.25,
        slowerKeepsRecord: slower?.isRecord === false && slower.bestTime === 75.25,
        fasterReplacesRecord: faster?.isRecord === true && faster.bestTime === 70.5,
        persistsPerMap: persisted === 70.5
      };
    },
    testCourierWorldReset() {
      const previousContract = activeCourierContract;
      const previousCargo = courierCargo;
      let cancelled = false;
      let markersCleared = false;
      let cargoCleared = false;
      try {
        clearCourierContractMarkers();
        removeCourierCargo();
        activeCourierContract = {
          profile: getCourierContractProfile(worldConfig.mapId),
          stage: 'delivery', status: 'active', elapsed: 1
        };
        courierCargo = new THREE.Group();
        courierCargo.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshBasicMaterial()));
        scene.add(courierCargo);
        const marker = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshBasicMaterial());
        scene.add(marker);
        courierContractMarkers.push(marker);
        cancelled = resetCourierContractForWorldChange();
        markersCleared = courierContractMarkers.length === 0 && marker.parent === null;
        cargoCleared = courierCargo === null && activeCourierContract === null;
      } finally {
        clearCourierContractMarkers();
        removeCourierCargo();
        activeCourierContract = previousContract;
        courierCargo = previousCargo;
      }
      return { cancelled, markersCleared, cargoCleared };
    },
    testDrivingTrialSystems() {
      const mapIds = Object.keys(DRIVING_TRIAL_PROFILES);
      const profiles = mapIds.map(mapId => {
        const profile = getDrivingTrialProfile(mapId);
        return {
          mapId,
          count: profile.checkpoints.length,
          finite: profile.checkpoints.every(point => [point.x, point.z].every(Number.isFinite)),
          allRoadWaypoints: profile.checkpoints.every(point =>
            getVehicleSurfaceAt(point.x, point.z, mapId).id === 'asphalt'
          )
        };
      });
      const activeProfile = getDrivingTrialProfile(worldConfig.mapId);
      const activeMapWaypointsClear = activeProfile.checkpoints.every(point =>
        !isDowntownBuildingCollision(point.x, point.z, 1.2)
      );
      const progression = { profile: getDrivingTrialProfile('hillside'), checkpointIndex: 0, status: 'active' };
      const missed = advanceDrivingTrialCheckpoint(progression, 500, 500);
      const hits = progression.profile.checkpoints.map(point =>
        advanceDrivingTrialCheckpoint(progression, point.x, point.z)
      );
      return {
        mapIds,
        allMapsCovered: mapIds.length === 3 && profiles.every(profile => profile.count === 4 && profile.finite && profile.allRoadWaypoints),
        activeMapId: worldConfig.mapId,
        activeMapWaypointsClear,
        missedCheckpointIgnored: missed === false,
        checkpointsAdvanceInOrder: hits.every(Boolean),
        finalCheckpointCompletes: progression.checkpointIndex === progression.profile.checkpoints.length,
        timeFormats: formatDrivingTrialTime(65.34) === '1:05.34'
          && formatDrivingTrialTime(9.2) === '9.20'
          && formatDrivingTrialTime(59.999) === '1:00.00'
      };
    },
    testDrivingTrialEntryGate() {
      const previousVehicle = inVehicle;
      const previousTrial = activeDrivingTrial;
      const previousMode = mode;
      let offlineWithoutVehicleAccepted = false;
      let onlineWithVehicleAccepted = false;
      try {
        clearDrivingTrialMarkers();
        activeDrivingTrial = null;
        inVehicle = null;
        mode = 'local';
        offlineWithoutVehicleAccepted = startDrivingTrial();
        inVehicle = { group: { position: new THREE.Vector3(0, 0, 0) } };
        mode = 'online';
        onlineWithVehicleAccepted = startDrivingTrial();
      } finally {
        clearDrivingTrialMarkers();
        activeDrivingTrial = previousTrial;
        inVehicle = previousVehicle;
        mode = previousMode;
        updateHUD();
      }
      return {
        requiresVehicle: !offlineWithoutVehicleAccepted,
        offlineOnly: !onlineWithVehicleAccepted
      };
    },
    testDrivingTrialRecordStorage() {
      const mapId = worldConfig.mapId;
      const previousRecord = drivingTrialRecords[mapId];
      const previousStorage = localStorage.getItem(DRIVING_TRIAL_RECORDS_KEY);
      let firstResult, slowerResult, fasterResult, storedRecord;
      try {
        delete drivingTrialRecords[mapId];
        localStorage.removeItem(DRIVING_TRIAL_RECORDS_KEY);
        firstResult = saveDrivingTrialRecord(mapId, 75.25);
        slowerResult = saveDrivingTrialRecord(mapId, 80);
        fasterResult = saveDrivingTrialRecord(mapId, 70.5);
        const stored = JSON.parse(localStorage.getItem(DRIVING_TRIAL_RECORDS_KEY) || '{}');
        storedRecord = stored[mapId];
      } finally {
        if (previousRecord === undefined) delete drivingTrialRecords[mapId];
        else drivingTrialRecords[mapId] = previousRecord;
        try {
          if (previousStorage === null) localStorage.removeItem(DRIVING_TRIAL_RECORDS_KEY);
          else localStorage.setItem(DRIVING_TRIAL_RECORDS_KEY, previousStorage);
        } catch {}
      }
      return {
        firstRunSetsRecord: firstResult?.isRecord === true && firstResult.bestTime === 75.25,
        slowerRunKeepsRecord: slowerResult?.isRecord === false && slowerResult.bestTime === 75.25,
        fasterRunReplacesRecord: fasterResult?.isRecord === true && fasterResult.bestTime === 70.5,
        persistsPerMap: storedRecord === 70.5
      };
    },
    testDrivingTrialWorldReset() {
      const previousTrial = activeDrivingTrial;
      const previousMarkerCount = drivingTrialMarkers.length;
      let cancelled = false;
      let clearedMarkers = false;
      try {
        clearDrivingTrialMarkers();
        activeDrivingTrial = {
          profile: getDrivingTrialProfile(worldConfig.mapId),
          checkpointIndex: 1,
          elapsed: 2.5,
          status: 'active'
        };
        const marker = new THREE.Mesh(
          new THREE.BoxGeometry(0.2, 0.2, 0.2),
          new THREE.MeshBasicMaterial()
        );
        scene.add(marker);
        drivingTrialMarkers.push(marker);
        cancelled = resetDrivingTrialForWorldChange();
        clearedMarkers = drivingTrialMarkers.length === 0 && marker.parent === null;
      } finally {
        clearDrivingTrialMarkers();
        activeDrivingTrial = previousTrial;
      }
      return {
        cancelled,
        clearedMarkers,
        clearsActiveRoute: activeDrivingTrial === previousTrial,
        previousMarkerCount
      };
    },
    testDrivingTrialRun() {
      const profile = getDrivingTrialProfile(worldConfig.mapId);
      const previousVehicle = inVehicle;
      const previousTrial = activeDrivingTrial;
      const previousMoney = money;
      const previousMode = mode;
      const previousSuppressPersistence = suppressDrivingTrialPersistenceForTest;
      const previousRecords = { ...drivingTrialRecords };
      const previousStorage = localStorage.getItem(DRIVING_TRIAL_RECORDS_KEY);
      const fakeVehicle = { group: { position: new THREE.Vector3(0, 0, 0) } };
      let started = false;
      let completed = false;
      let reward = 0;
      let checkpointCount = 0;

      try {
        clearDrivingTrialMarkers();
        activeDrivingTrial = null;
        inVehicle = fakeVehicle;
        mode = 'local';
        suppressDrivingTrialPersistenceForTest = true;
        started = startDrivingTrial();
        if (started) {
          for (const point of profile.checkpoints) {
            fakeVehicle.group.position.set(point.x, 0, point.z);
            updateDrivingTrial(0.25);
            checkpointCount = activeDrivingTrial?.checkpointIndex ?? profile.checkpoints.length;
          }
          completed = activeDrivingTrial?.status === 'complete';
          reward = money - previousMoney;
        }
      } finally {
        clearDrivingTrialMarkers();
        activeDrivingTrial = previousTrial;
        inVehicle = previousVehicle;
        money = previousMoney;
        mode = previousMode;
        suppressDrivingTrialPersistenceForTest = previousSuppressPersistence;
        drivingTrialRecords = previousRecords;
        try {
          if (previousStorage === null) localStorage.removeItem(DRIVING_TRIAL_RECORDS_KEY);
          else localStorage.setItem(DRIVING_TRIAL_RECORDS_KEY, previousStorage);
        } catch {}
        updateHUD();
      }

      return {
        started,
        completed,
        checkpointCount,
        reward,
        expectedReward: profile.reward,
        mapId: profile.id
      };
    },
    testVehicleExitSafety() {
      const fakeVehicle = {
        group: new THREE.Group(),
        carType: 'e30',
        speed: 4,
        lateralSpeed: 1,
        occupied: false
      };
      fakeVehicle.group.position.set(0, 0, 0);
      fakeVehicle.group.rotation.y = 0;
      const rightSideBlocker = [{ minX: 2.1, maxX: 3.3, minZ: -0.8, maxZ: 0.8 }];
      const fallback = findSafeVehicleExitPosition(fakeVehicle, rightSideBlocker);
      const blocked = findSafeVehicleExitPosition(fakeVehicle, [
        { minX: -10, maxX: 10, minZ: -10, maxZ: 10 }
      ]);

      const previousVehicle = inVehicle;
      const previousPosition = localRig?.root.position.clone();
      const previousVisible = localRig?.root.visible;
      const previousViewVisible = viewRoot?.visible;
      const previousVehicleOccupied = fakeVehicle.occupied;
      const previousSpeed = fakeVehicle.speed;
      const previousLateralSpeed = fakeVehicle.lateralSpeed;
      const previousKeys = keys;
      const previousJoy = { ...joyVec };
      const previousMouseDown = mouseDown;
      const previousTouchShoot = touchShoot;
      const previousAdsActive = adsActive;
      const previousLookDelta = { x: lookDeltaX, y: lookDeltaY };
      const previousJoystickPointer = touchJoystickPointerId;
      const previousLookPointer = touchLookPointerId;
      const inputsCleared = () => Object.keys(keys).length === 0
        && joyVec.x === 0 && joyVec.y === 0
        && !mouseDown && !touchShoot && !adsActive
        && lookDeltaX === 0 && lookDeltaY === 0
        && touchJoystickPointerId === null && touchLookPointerId === null;
      let enteredVehicle = false;
      let inputClearedOnEnter = false;
      let inputClearedOnExit = false;
      let exitedVisible = false;
      let exitCompleted = false;

      if (localRig) {
        localRig.root.position.set(0, 0, 0);
        keys = { w: true, f: true };
        joyVec.x = 0.65;
        joyVec.y = 0.8;
        mouseDown = true;
        touchShoot = true;
        adsActive = true;
        lookDeltaX = 15;
        lookDeltaY = -15;
        touchJoystickPointerId = 101;
        touchLookPointerId = 102;

        enteredVehicle = enterVehicle(fakeVehicle);
        inputClearedOnEnter = inputsCleared();

        keys = { s: true };
        joyVec.x = -0.4;
        joyVec.y = -0.6;
        mouseDown = true;
        touchShoot = true;
        adsActive = true;
        lookDeltaX = 25;
        lookDeltaY = -25;
        touchJoystickPointerId = 103;
        touchLookPointerId = 104;

        exitCompleted = exitVehicle();
        inputClearedOnExit = inputsCleared();
        exitedVisible = localRig.root.visible;
      }

      inVehicle = previousVehicle;
      if (localRig && previousPosition) {
        localRig.root.position.copy(previousPosition);
        localRig.root.visible = previousVisible;
      }
      if (viewRoot) viewRoot.visible = previousViewVisible;
      fakeVehicle.occupied = previousVehicleOccupied;
      fakeVehicle.speed = previousSpeed;
      fakeVehicle.lateralSpeed = previousLateralSpeed;
      keys = previousKeys;
      joyVec.x = previousJoy.x;
      joyVec.y = previousJoy.y;
      mouseDown = previousMouseDown;
      touchShoot = previousTouchShoot;
      adsActive = previousAdsActive;
      lookDeltaX = previousLookDelta.x;
      lookDeltaY = previousLookDelta.y;
      touchJoystickPointerId = previousJoystickPointer;
      touchLookPointerId = previousLookPointer;

      return {
        fallbackFound: !!fallback,
        fallbackAvoidsBlockedSide: !!fallback && fallback.x < 0,
        blockedWhenAllSidesBlocked: blocked === null,
        enteredVehicle,
        inputClearedOnEnter,
        inputClearedOnExit,
        exitCompleted,
        playerVisibleAfterExit: exitedVisible,
        finite: !!fallback && Number.isFinite(fallback.x) && Number.isFinite(fallback.z)
      };
    },
    testVehicleSteering() {
      const lowSpeed = getVehicleSteeringAuthority({ speed: 3, maxSpeed: 30, grip: 1 });
      const highSpeed = getVehicleSteeringAuthority({ speed: 27, maxSpeed: 30, grip: 1 });
      const highGrip = getVehicleSteeringAuthority({ speed: 18, maxSpeed: 30, grip: 1.08 });
      const lowGrip = getVehicleSteeringAuthority({ speed: 18, maxSpeed: 30, grip: 0.88 });
      return { lowSpeed, highSpeed, highGrip, lowGrip };
    },
    testVehiclePhysics() {
      const lowSpeedTraction = getVehicleTractionFactor({ speed: 5, maxSpeed: 30, grip: 1, steer: 1 });
      const highSpeedTraction = getVehicleTractionFactor({ speed: 30, maxSpeed: 30, grip: 1, steer: 1 });
      const highGripTraction = getVehicleTractionFactor({ speed: 30, maxSpeed: 30, grip: 1.08, steer: 1 });
      const frontLoad = getVehicleSuspensionTarget({ front: true, side: -1 }, 24, 0);
      const rearLoad = getVehicleSuspensionTarget({ front: false, side: -1 }, 24, 0);
      const leftLoad = getVehicleSuspensionTarget({ front: true, side: -1 }, 0, 18);
      const rightLoad = getVehicleSuspensionTarget({ front: true, side: 1 }, 0, 18);
      return { lowSpeedTraction, highSpeedTraction, highGripTraction, frontLoad, rearLoad, leftLoad, rightLoad };
    },
    testVehicleBuildingCollision() {
      const vehicle = { group: { position: { x: 0, z: 0 } } };
      const corner = [{ minX: 2, maxX: 4, minZ: 2, maxZ: 4 }];
      const slide = resolveVehicleBuildingCollision(vehicle, 3, 3, corner, 0.5);
      const slidePosition = { x: vehicle.group.position.x, z: vehicle.group.position.z };

      vehicle.group.position.x = 0;
      vehicle.group.position.z = 0;
      const wall = [{ minX: -1, maxX: 1, minZ: 2, maxZ: 4 }];
      const blocked = resolveVehicleBuildingCollision(vehicle, 0, 3, wall, 0.5);
      const blockedPosition = { x: vehicle.group.position.x, z: vehicle.group.position.z };

      vehicle.group.position.x = 0;
      vehicle.group.position.z = 0;
      const thinWall = [{ minX: -0.5, maxX: 0.5, minZ: 2, maxZ: 2.3 }];
      const swept = resolveVehicleBuildingCollision(vehicle, 0, 5, thinWall, 0.5);
      const sweptPosition = { x: vehicle.group.position.x, z: vehicle.group.position.z };

      return {
        cornerCollisionDetected: slide.collided,
        slidesAlongClearAxis: slide.axis === 'x' && slidePosition.x === 3
          && slidePosition.z > 0 && slidePosition.z < 1.51,
        blockedByWall: blocked.collided && blocked.axis === 'z',
        remainsOutsideWall: blocked.collided && blockedPosition.z > 0 && blockedPosition.z < 1.51,
        sweptWallDetected: swept.collided,
        vehicleDoesNotTunnel: sweptPosition.z < 1.51,
        finite: Number.isFinite(vehicle.group.position.x) && Number.isFinite(vehicle.group.position.z)
      };
    },
    testPlayerBuildingCollision() {
      const thinWall = [{ minX: -0.5, maxX: 0.5, minZ: 2, maxZ: 2.3 }];
      const playerPosition = { x: 0, z: 0 };
      const movement = resolveBuildingCollisionMovement(playerPosition, 0, 5, 0.7, thinWall);
      return {
        collisionDetected: movement.collided,
        endpointIsClear: !isDowntownBuildingCollision(0, 5, 0.7, thinWall),
        doesNotTunnel: playerPosition.z < 1.31,
        cameraRemainsOutside: !isDowntownBuildingCollision(playerPosition.x, playerPosition.z, 0.2, thinWall),
        finite: Number.isFinite(playerPosition.x) && Number.isFinite(playerPosition.z)
      };
    },
    testVehicleTrafficCollision() {
      const vehicle = {
        group: { position: { x: 0, z: 0 }, rotation: { y: 0 } },
        speed: 12,
        lateralSpeed: 2,
        collisionCooldown: 0
      };
      const traffic = { axis: 'z', x: 0, z: 2, direction: -1, speed: 4 };
      const initialSpeed = vehicle.speed;
      const collided = resolveVehicleTrafficCollision(vehicle, traffic);
      const distance = Math.hypot(
        vehicle.group.position.x - traffic.x,
        vehicle.group.position.z - traffic.z
      );
      const speedAfterImpact = vehicle.speed;
      const cooldownAfterImpact = vehicle.collisionCooldown;
      const repeatCollision = resolveVehicleTrafficCollision(vehicle, traffic);
      return {
        collided,
        distance,
        initialSpeed,
        speedAfterImpact,
        cooldownAfterImpact,
        repeatCollision,
        speedAfterCooldownGuard: vehicle.speed,
        finite: Number.isFinite(vehicle.group.position.x)
          && Number.isFinite(vehicle.group.position.z)
          && Number.isFinite(vehicle.speed)
      };
    },
    testVehicleCollisionCooldownFrameRate() {
      const previousTraffic = ambientTraffic;
      const vehicle = {
        group: { position: { x: 0, z: 0 }, rotation: { y: 0 } },
        speed: 8,
        lateralSpeed: 0,
        collisionCooldown: 0.32
      };
      ambientTraffic = {
        cars: Array.from({ length: 5 }, (_, index) => ({
          axis: 'z', x: 30 + index * 4, z: 30, direction: 1, speed: 0
        }))
      };
      const collisions = resolveVehicleTrafficCollisions(vehicle, 0.016);
      const cooldownAfterFrame = vehicle.collisionCooldown;
      ambientTraffic = previousTraffic;
      return { collisions, cooldownAfterFrame, finite: Number.isFinite(cooldownAfterFrame) };
    },
    testVehicleDrift() {
      const makeCar = (carType, grip) => ({
        carType, grip, speed: 31, maxSpeed: 34, steer: 1, lateralSpeed: 0
      });
      const e30 = makeCar('e30', 0.98);
      const supra = makeCar('supra', 1.08);
      const hellcat = makeCar('hellcat', 0.88);
      for (let i = 0; i < 20; i++) {
        updateVehicleLateralDrift(e30, 0.05);
        updateVehicleLateralDrift(supra, 0.05);
        updateVehicleLateralDrift(hellcat, 0.05);
      }
      const peak = {
        e30: e30.lateralSpeed,
        supra: supra.lateralSpeed,
        hellcat: hellcat.lateralSpeed
      };
      e30.steer = supra.steer = hellcat.steer = 0;
      for (let i = 0; i < 40; i++) {
        updateVehicleLateralDrift(e30, 0.05);
        updateVehicleLateralDrift(supra, 0.05);
        updateVehicleLateralDrift(hellcat, 0.05);
      }
      const recovered = {
        e30: Math.abs(e30.lateralSpeed),
        supra: Math.abs(supra.lateralSpeed),
        hellcat: Math.abs(hellcat.lateralSpeed)
      };
      const slowCar = makeCar('hellcat', 0.88);
      slowCar.speed = 1;
      const lowSpeedSlip = updateVehicleLateralDrift(slowCar, 0.1);
      return { peak, recovered, lowSpeedSlip, finite: [e30.lateralSpeed, supra.lateralSpeed, hellcat.lateralSpeed].every(Number.isFinite) };
    },
    testVehicleSurfaces() {
      const asphalt = getVehicleSurfaceAt(0, 0, 'hillside');
      const grass = getVehicleSurfaceAt(40, 40, 'hillside');
      const gravel = getVehicleSurfaceAt(40, 40, 'railway');
      const rail = getVehicleSurfaceAt(0, 26, 'railway');
      const concrete = getVehicleSurfaceAt(40, 40, 'downtown');
      const asphaltCar = { speed: 0, accel: 20, brake: 34, maxSpeed: 30 };
      const grassCar = { speed: 0, accel: 20, brake: 34, maxSpeed: 30 };
      applyVehicleThrottle(asphaltCar, 1, 0.1, asphalt);
      applyVehicleThrottle(grassCar, 1, 0.1, grass);
      const asphaltCoast = applyVehicleThrottle({ speed: 20, accel: 20, brake: 34, maxSpeed: 30 }, 0, 0.1, asphalt);
      const grassCoast = applyVehicleThrottle({ speed: 20, accel: 20, brake: 34, maxSpeed: 30 }, 0, 0.1, grass);
      const railTraction = getVehicleTractionFactor({ speed: 30, maxSpeed: 30, grip: 1, steer: 1 }, rail);
      const asphaltTraction = getVehicleTractionFactor({ speed: 30, maxSpeed: 30, grip: 1, steer: 1 }, asphalt);
      return {
        ids: [asphalt.id, grass.id, gravel.id, rail.id, concrete.id],
        asphaltLaunch: asphaltCar.speed,
        grassLaunch: grassCar.speed,
        asphaltCoast,
        grassCoast,
        railTraction,
        asphaltTraction
      };
    },
    testDynamicWorldProfile() {
      return {
        frozen: Object.isFrozen(DYNAMIC_WORLD_STOPS) && DYNAMIC_WORLD_STOPS.every(Object.isFrozen),
        count: DYNAMIC_WORLD_STOPS.length,
        ordered: DYNAMIC_WORLD_STOPS.every((stop, index) => index === 0 || stop.t > DYNAMIC_WORLD_STOPS[index - 1].t),
        firstTime: DYNAMIC_WORLD_STOPS[0].t,
        lastTime: DYNAMIC_WORLD_STOPS[DYNAMIC_WORLD_STOPS.length - 1].t
      };
    },
    testGameUiRefreshCadence() {
      const previousAccumulator = gameUiAccumulator;
      try {
        gameUiAccumulator = 0;
        return [0.04, 0.04, 0.04, 0.07, 0.02].map(shouldRefreshGameUI);
      } finally {
        gameUiAccumulator = previousAccumulator;
      }
    },
    testShotTargetProjection() {
      const start = new THREE.Vector3(0, 1, 0);
      const forward = new THREE.Vector3(0, 0, -1);
      return {
        centered: getShotTargetRayDistance({ x: 0, y: 0, z: -10 }, 1, start, forward, 80),
        offAxis: getShotTargetRayDistance({ x: 8, y: 0, z: -10 }, 1, start, forward, 80),
        behind: getShotTargetRayDistance({ x: 0, y: 0, z: 10 }, 1, start, forward, 80),
        beyondRange: getShotTargetRayDistance({ x: 0, y: 0, z: -90 }, 1, start, forward, 80),
        headOffset: getShotTargetRayDistance({ x: 0, y: 1, z: -12 }, 1, start, forward, 80)
      };
    },
    testVehicleSurfaceFxLimitProfiles() {
      const previousTouch = isTouchDevice;
      try {
        isTouchDevice = false;
        const desktop = getVehicleSurfaceFxLimits();
        const desktopAgain = getVehicleSurfaceFxLimits();
        isTouchDevice = true;
        const touch = getVehicleSurfaceFxLimits();
        const touchAgain = getVehicleSurfaceFxLimits();
        return {
          desktopStable: desktop === desktopAgain,
          touchStable: touch === touchAgain,
          profilesDistinct: desktop !== touch,
          desktop: { ...desktop },
          touch: { ...touch },
          frozen: Object.isFrozen(desktop) && Object.isFrozen(touch)
        };
      } finally {
        isTouchDevice = previousTouch;
      }
    },
    testVehicleSurfaceParticlePooling() {
      const previousActive = vehicleSurfaceParticles;
      const previousPool = vehicleSurfaceParticlePool;
      vehicleSurfaceParticles = [];
      vehicleSurfaceParticlePool = [];
      const testCar = {
        group: { position: new THREE.Vector3(0, 0, 0), rotation: { y: 0 } }
      };
      try {
        spawnVehicleSurfaceParticle(testCar, 'dust');
        spawnVehicleSurfaceParticle(testCar, 'spark');
        const originalMeshes = vehicleSurfaceParticles.map(particle => particle.mesh);
        const originalVelocities = vehicleSurfaceParticles.map(particle => particle.vel);
        updateVehicleSurfaceEffectObjects(1);
        const pooledAfterExpiry = vehicleSurfaceParticlePool.length;
        spawnVehicleSurfaceParticle(testCar, 'dust');
        spawnVehicleSurfaceParticle(testCar, 'spark');
        return {
          pooledAfterExpiry,
          reusedMeshes: vehicleSurfaceParticles.filter(particle => originalMeshes.includes(particle.mesh)).length,
          reusedVelocities: vehicleSurfaceParticles.filter(particle => originalVelocities.includes(particle.vel)).length,
          activeCount: vehicleSurfaceParticles.length,
          finite: vehicleSurfaceParticles.every(particle =>
            Number.isFinite(particle.life) && Number.isFinite(particle.vel.lengthSq())
          )
        };
      } finally {
        for (const particle of [...vehicleSurfaceParticles, ...vehicleSurfaceParticlePool]) {
          scene.remove(particle.mesh);
        }
        vehicleSurfaceParticles = previousActive;
        vehicleSurfaceParticlePool = previousPool;
      }
    },
    testVehicleTireMarkPooling() {
      const previousActive = vehicleTireMarks;
      const previousPool = vehicleTireMarkPool;
      vehicleTireMarks = [];
      vehicleTireMarkPool = [];
      const testCar = {
        group: { position: new THREE.Vector3(0, 0, 0), rotation: { y: 0 } }
      };
      try {
        spawnVehicleTireMarks(testCar);
        const originalMeshes = vehicleTireMarks.map(mark => mark.mesh);
        const originalMaterials = vehicleTireMarks.map(mark => mark.mesh.material);
        updateVehicleSurfaceEffectObjects(3);
        const pooledAfterExpiry = vehicleTireMarkPool.length;
        spawnVehicleTireMarks(testCar);
        return {
          pooledAfterExpiry,
          reusedMeshes: vehicleTireMarks.filter(mark => originalMeshes.includes(mark.mesh)).length,
          reusedMaterials: vehicleTireMarks.filter(mark => originalMaterials.includes(mark.mesh.material)).length,
          activeCount: vehicleTireMarks.length,
          finite: vehicleTireMarks.every(mark => Number.isFinite(mark.life))
        };
      } finally {
        for (const mark of [...vehicleTireMarks, ...vehicleTireMarkPool]) {
          scene.remove(mark.mesh);
          mark.mesh.material.dispose();
        }
        vehicleTireMarks = previousActive;
        vehicleTireMarkPool = previousPool;
      }
    },
    testVehicleSurfaceFX() {
      const fastCorner = { speed: 29, maxSpeed: 30, grip: 1, steer: 1 };
      const slowCorner = { speed: 5, maxSpeed: 30, grip: 1, steer: 1 };
      const asphalt = VEHICLE_SURFACES.asphalt;
      return {
        grass: getVehicleSurfaceFxKind(fastCorner, VEHICLE_SURFACES.grass),
        gravel: getVehicleSurfaceFxKind(fastCorner, VEHICLE_SURFACES.gravel),
        rail: getVehicleSurfaceFxKind(fastCorner, VEHICLE_SURFACES.rail),
        asphaltCorner: getVehicleSurfaceFxKind(fastCorner, asphalt),
        slowAsphalt: getVehicleSurfaceFxKind(slowCorner, asphalt),
        limits: getVehicleSurfaceFxLimits()
      };
    },
  };
}


function buildDowntownStreetlights() {
  // Lampu jalan Downtown dibuat dalam tiga batch instanced: tiang, lengan, dan kepala lampu.
  // Kepala memakai emissive material agar intensitasnya mengikuti siklus siang-malam.
  const positions = [];
  const offsets = [-150, -100, -50, 50, 100, 150];
  for (const side of [-1, 1]) {
    for (const offset of offsets) {
      positions.push({ x: side * 12.5, z: offset, rotation: 0, armX: -side });
      positions.push({ x: offset, z: side * 12.5, rotation: Math.PI / 2, armX: -side });
    }
  }

  const count = positions.length;
  const pole = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.08, 0.13, 5.8, 6),
    new THREE.MeshStandardMaterial({ color: 0x343b46, roughness: 0.78, metalness: 0.52 }),
    count
  );
  const arm = new THREE.InstancedMesh(
    new THREE.BoxGeometry(2.65, 0.12, 0.12),
    pole.material,
    count
  );
  const lamp = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.23, 8, 6),
    new THREE.MeshStandardMaterial({
      color: 0xffd9a0,
      emissive: 0xffa94d,
      emissiveIntensity: 0.34,
      roughness: 0.38,
      metalness: 0.08
    }),
    count
  );
  const transform = new THREE.Object3D();

  for (let i = 0; i < count; i++) {
    const p = positions[i];
    transform.position.set(p.x, 2.9, p.z);
    transform.rotation.set(0, 0, 0);
    transform.scale.set(1, 1, 1);
    transform.updateMatrix();
    pole.setMatrixAt(i, transform.matrix);

    const armDirection = p.rotation === 0 ? p.armX : p.armX;
    transform.position.set(
      p.x + (p.rotation === 0 ? armDirection * 1.18 : 0),
      5.62,
      p.z + (p.rotation !== 0 ? armDirection * 1.18 : 0)
    );
    transform.rotation.set(0, p.rotation, 0);
    transform.updateMatrix();
    arm.setMatrixAt(i, transform.matrix);

    transform.position.set(
      p.x + (p.rotation === 0 ? armDirection * 2.35 : 0),
      5.48,
      p.z + (p.rotation !== 0 ? armDirection * 2.35 : 0)
    );
    transform.rotation.set(0, 0, 0);
    transform.updateMatrix();
    lamp.setMatrixAt(i, transform.matrix);
  }

  for (const batch of [pole, arm, lamp]) {
    batch.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    batch.instanceMatrix.needsUpdate = true;
    batch.castShadow = false;
    batch.receiveShadow = false;
    worldGroup.add(batch);
  }
}


function buildDowntownCrosswalks() {
  // Zebra crossing pada keempat sisi persimpangan dalam satu batch.
  const stripesPerCrossing = 8;
  const crossingCount = 4;
  const geometry = new THREE.BoxGeometry(0.68, 0.025, 1.2);
  const material = new THREE.MeshStandardMaterial({
    color: 0xd9dce0,
    roughness: 0.88,
    metalness: 0
  });
  const stripes = new THREE.InstancedMesh(geometry, material, stripesPerCrossing * crossingCount);
  const transform = new THREE.Object3D();
  let index = 0;

  for (const z of [-9.2, 9.2]) {
    for (let i = 0; i < stripesPerCrossing; i++) {
      transform.position.set(-5.6 + i * 1.6, 0.15, z);
      transform.rotation.set(0, 0, 0);
      transform.scale.set(1, 1, 1);
      transform.updateMatrix();
      stripes.setMatrixAt(index++, transform.matrix);
    }
  }

  for (const x of [-9.2, 9.2]) {
    for (let i = 0; i < stripesPerCrossing; i++) {
      transform.position.set(x, 0.15, -5.6 + i * 1.6);
      transform.rotation.set(0, Math.PI / 2, 0);
      transform.scale.set(1, 1, 1);
      transform.updateMatrix();
      stripes.setMatrixAt(index++, transform.matrix);
    }
  }

  stripes.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  stripes.instanceMatrix.needsUpdate = true;
  stripes.castShadow = false;
  stripes.receiveShadow = false;
  worldGroup.add(stripes);
}
function getDowntownAlleySegments() {
  const segments = [];
  const corridorOffsets = [-144, -72, 72, 144];
  const segmentLength = 17.5;
  const halfLength = segmentLength / 2;

  for (const x of corridorOffsets) {
    for (let z = -171; z <= 171; z += 18) {
      const overlapsMainRoad = Math.abs(z) < 14;
      const overlapsPlaza = Math.abs(x - 30) < 9 + 1.6
        && Math.abs(z - 30) < halfLength + 9;
      if (overlapsMainRoad || overlapsPlaza) continue;
      segments.push({ x, z, length: segmentLength, rotation: 0 });
    }
  }

  for (const z of corridorOffsets) {
    for (let x = -171; x <= 171; x += 18) {
      const overlapsMainRoad = Math.abs(x) < 14;
      const overlapsPlaza = Math.abs(x - 30) < halfLength + 9
        && Math.abs(z - 30) < 9 + 1.6;
      if (overlapsMainRoad || overlapsPlaza) continue;
      segments.push({ x, z, length: segmentLength, rotation: Math.PI / 2 });
    }
  }

  return segments;
}

function buildDowntownAlleyNetwork() {
  const segments = getDowntownAlleySegments();
  const paving = new THREE.InstancedMesh(
    new THREE.BoxGeometry(3.2, 0.12, 17.5),
    new THREE.MeshStandardMaterial({
      color: 0x343b46,
      roughness: 0.94,
      metalness: 0.02
    }),
    segments.length
  );
  const edge = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.12, 0.1, 17.5),
    new THREE.MeshStandardMaterial({
      color: 0x68727e,
      roughness: 0.86,
      metalness: 0.08
    }),
    segments.length * 2
  );
  const transform = new THREE.Object3D();
  let edgeIndex = 0;

  segments.forEach((segment, index) => {
    transform.position.set(segment.x, 0.09, segment.z);
    transform.rotation.set(0, segment.rotation, 0);
    transform.scale.set(1, 1, segment.length / 17.5);
    transform.updateMatrix();
    paving.setMatrixAt(index, transform.matrix);

    for (const side of [-1, 1]) {
      const offsetX = segment.rotation === 0 ? side * 1.55 : 0;
      const offsetZ = segment.rotation === 0 ? 0 : side * 1.55;
      transform.position.set(segment.x + offsetX, 0.16, segment.z + offsetZ);
      transform.scale.set(1, 1, segment.length / 17.5);
      transform.updateMatrix();
      edge.setMatrixAt(edgeIndex++, transform.matrix);
    }
  });

  for (const batch of [paving, edge]) {
    batch.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    batch.instanceMatrix.needsUpdate = true;
    batch.castShadow = false;
    batch.receiveShadow = true;
    worldGroup.add(batch);
  }

  return { segments: segments.length, drawBatches: 2 };
}

function getDowntownLandmarkPlazaLayout() {
  return {
    x: 30,
    z: 30,
    footprint: 18,
    benches: [
      [24, 24, 0],
      [36, 24, Math.PI],
      [24, 36, Math.PI / 2],
      [36, 36, -Math.PI / 2]
    ]
  };
}

function buildDowntownLandmarkPlaza() {
  const layout = getDowntownLandmarkPlazaLayout();
  const plazaMaterial = new THREE.MeshStandardMaterial({
    color: 0x59616c, roughness: 0.9, metalness: 0.04
  });
  const stoneMaterial = new THREE.MeshStandardMaterial({
    color: 0x89919b, roughness: 0.82, metalness: 0.08
  });
  const darkStoneMaterial = new THREE.MeshStandardMaterial({
    color: 0x343d49, roughness: 0.72, metalness: 0.18
  });
  const waterMaterial = new THREE.MeshStandardMaterial({
    color: 0x2d91a5, roughness: 0.22, metalness: 0.28,
    transparent: true, opacity: 0.82
  });

  const pad = new THREE.Mesh(
    new THREE.BoxGeometry(layout.footprint, 0.22, layout.footprint),
    plazaMaterial
  );
  pad.position.set(layout.x, 0.11, layout.z);
  pad.receiveShadow = true;
  pad.castShadow = false;
  worldGroup.add(pad);

  const basin = new THREE.Mesh(
    new THREE.CylinderGeometry(3.25, 3.45, 0.72, 20, 1, false),
    darkStoneMaterial
  );
  basin.position.set(layout.x, 0.58, layout.z);
  basin.receiveShadow = true;
  basin.castShadow = false;
  worldGroup.add(basin);

  const water = new THREE.Mesh(
    new THREE.CylinderGeometry(2.92, 2.92, 0.06, 20),
    waterMaterial
  );
  water.position.set(layout.x, 0.96, layout.z);
  water.castShadow = false;
  water.receiveShadow = false;
  worldGroup.add(water);

  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(3.18, 0.16, 6, 24),
    stoneMaterial
  );
  rim.rotation.x = Math.PI / 2;
  rim.position.set(layout.x, 0.98, layout.z);
  rim.castShadow = false;
  rim.receiveShadow = true;
  worldGroup.add(rim);

  const pedestal = new THREE.Mesh(
    new THREE.CylinderGeometry(0.85, 1.1, 1.5, 8),
    stoneMaterial
  );
  pedestal.position.set(layout.x, 1.72, layout.z);
  pedestal.castShadow = false;
  pedestal.receiveShadow = true;
  worldGroup.add(pedestal);

  const marker = new THREE.Mesh(
    new THREE.CylinderGeometry(0.38, 0.62, 2.6, 8),
    darkStoneMaterial
  );
  marker.position.set(layout.x, 3.7, layout.z);
  marker.castShadow = false;
  marker.receiveShadow = true;
  worldGroup.add(marker);

  const benchSeat = new THREE.InstancedMesh(
    new THREE.BoxGeometry(2.8, 0.18, 0.72),
    darkStoneMaterial,
    layout.benches.length
  );
  const benchBack = new THREE.InstancedMesh(
    new THREE.BoxGeometry(2.8, 0.9, 0.16),
    stoneMaterial,
    layout.benches.length
  );
  const transform = new THREE.Object3D();
  layout.benches.forEach(([x, z, rotation], index) => {
    transform.position.set(x, 0.72, z);
    transform.rotation.set(0, rotation, 0);
    transform.scale.set(1, 1, 1);
    transform.updateMatrix();
    benchSeat.setMatrixAt(index, transform.matrix);

    transform.position.set(
      x - Math.sin(rotation) * 0.28,
      1.2,
      z - Math.cos(rotation) * 0.28
    );
    transform.updateMatrix();
    benchBack.setMatrixAt(index, transform.matrix);
  });

  for (const batch of [benchSeat, benchBack]) {
    batch.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    batch.instanceMatrix.needsUpdate = true;
    batch.castShadow = false;
    batch.receiveShadow = true;
    worldGroup.add(batch);
  }

  return {
    footprint: layout.footprint,
    benchCount: layout.benches.length,
    drawBatches: 8
  };
}

function getDowntownSidewalkSegments() {
  const segments = [];
  const halfLength = 200;
  const segmentLength = 10;
  const sidewalkOffset = 8.8;
  for (let side = -1; side <= 1; side += 2) {
    for (let index = 0; index < halfLength * 2 / segmentLength; index++) {
      const along = -halfLength + segmentLength * (index + 0.5);
      segments.push({ x: side * sidewalkOffset, z: along, rotation: 0, axis: 'z' });
      segments.push({ x: along, z: side * sidewalkOffset, rotation: Math.PI / 2, axis: 'x' });
    }
  }
  return segments;
}

function buildDowntownSidewalks() {
  const segments = getDowntownSidewalkSegments();
  const slabMaterial = new THREE.MeshStandardMaterial({
    color: 0x737b86, roughness: 0.94, metalness: 0.02
  });
  const curbMaterial = new THREE.MeshStandardMaterial({
    color: 0xa5aab0, roughness: 0.88, metalness: 0.02
  });
  const slabs = new THREE.InstancedMesh(
    new THREE.BoxGeometry(3.2, 0.16, 9.92), slabMaterial, segments.length
  );
  const curbs = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.22, 0.3, 9.92), curbMaterial, segments.length
  );
  const transform = new THREE.Object3D();

  segments.forEach((segment, index) => {
    transform.position.set(segment.x, 0.08, segment.z);
    transform.rotation.set(0, segment.rotation, 0);
    transform.scale.set(1, 1, 1);
    transform.updateMatrix();
    slabs.setMatrixAt(index, transform.matrix);

    const curbOffset = segment.axis === 'z'
      ? Math.sign(segment.x) * -1.62
      : Math.sign(segment.z) * -1.62;
    transform.position.set(
      segment.x + (segment.axis === 'z' ? curbOffset : 0),
      0.22,
      segment.z + (segment.axis === 'x' ? curbOffset : 0)
    );
    transform.updateMatrix();
    curbs.setMatrixAt(index, transform.matrix);
  });

  for (const batch of [slabs, curbs]) {
    batch.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    batch.instanceMatrix.needsUpdate = true;
    batch.castShadow = false;
    batch.receiveShadow = true;
    worldGroup.add(batch);
  }
  return { segments: segments.length, slabInstances: slabs.count, curbInstances: curbs.count };
}


function buildDowntownCafe() {
  const group = new THREE.Group();
  group.name = 'downtown-cafe-exterior';
  const wall = new THREE.MeshStandardMaterial({ color: 0x4a5260, roughness: 0.82 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x202a36, roughness: 0.55, metalness: 0.35 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x4ba9c8, roughness: 0.18, metalness: 0.12, transparent: true, opacity: 0.52 });
  const sign = new THREE.MeshStandardMaterial({ color: 0x31d6e8, emissive: 0x0a9db7, emissiveIntensity: 1.4, roughness: 0.3 });
  const addBox = (w, h, d, material, x, y, z) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  // Facade faces the main east-west street; the doorway is visibly framed.
  addBox(16, 9, 1, wall, 54, 4.5, 26);
  addBox(1, 9, 16, wall, 46, 4.5, 18);
  addBox(1, 9, 16, wall, 62, 4.5, 18);
  addBox(16, 1, 16, wall, 54, 9.5, 18);
  addBox(5, 9, 1, wall, 48.5, 4.5, 10);
  addBox(5, 9, 1, wall, 59.5, 4.5, 10);
  addBox(6, 2, 1, wall, 54, 8, 10);
  addBox(16.8, 0.5, 16.8, trim, 54, 9.25, 18);
  addBox(4.6, 0.22, 0.22, sign, 54, 7.4, 9.42);
  addBox(4.2, 2.7, 0.16, glass, 51, 3.1, 9.45);
  addBox(4.2, 2.7, 0.16, glass, 57, 3.1, 9.45);
  const door = addBox(2.6, 4.2, 0.18, glass, 54, 2.1, 9.4);
  door.material = glass;
  const lamp = new THREE.PointLight(0x39d9ff, 2.2, 24);
  lamp.position.set(54, 7.2, 7.5);
  group.add(lamp);
  worldGroup.add(group);

  const interior = new THREE.Group();
  interior.name = 'downtown-cafe-interior';
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x55545a, roughness: 0.92 });
  const interiorWall = new THREE.MeshStandardMaterial({ color: 0x9a8877, roughness: 0.88 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x684632, roughness: 0.72 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x333b45, roughness: 0.45, metalness: 0.55 });
  const warmLight = new THREE.PointLight(0xffc77b, 2.8, 26);
  warmLight.position.set(300, 7, 300);
  interior.add(warmLight);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(14, 0.3, 12), floorMat);
  floor.position.set(300, -0.15, 300);
  floor.receiveShadow = true;
  interior.add(floor);
  const addInteriorBox = (w, h, d, material, x, y, z) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    interior.add(mesh);
    return mesh;
  };
  addInteriorBox(14, 7, 0.35, interiorWall, 300, 3.5, 306);
  addInteriorBox(0.35, 7, 12, interiorWall, 293, 3.5, 300);
  addInteriorBox(0.35, 7, 12, interiorWall, 307, 3.5, 300);
  addInteriorBox(4.8, 7, 0.35, interiorWall, 295.4, 3.5, 294);
  addInteriorBox(4.8, 7, 0.35, interiorWall, 304.6, 3.5, 294);
  addInteriorBox(5.2, 0.4, 1.2, wood, 300, 1.15, 302.2);
  addInteriorBox(5.2, 1.6, 0.45, wood, 300, 2.0, 303.1);
  for (const [x, z] of [[296.5,299],[303.5,299],[296.5,303],[303.5,303]]) {
    addInteriorBox(0.16, 1.5, 0.16, metal, x, 0.75, z);
    addInteriorBox(1.5, 0.18, 1.5, wood, x, 1.55, z);
  }
  for (const [x, z] of [[296.5,296.8],[303.5,296.8]]) {
    addInteriorBox(1.1, 0.35, 1.1, wood, x, 0.65, z);
    addInteriorBox(1.1, 0.35, 1.1, wood, x, 1.15, z);
  }
  const pendant = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.38, 0.22, 10), trim);
  pendant.position.set(300, 6.2, 300);
  interior.add(pendant);
  interior.visible = false;
  worldGroup.add(interior);
  downtownInteriorGroup = interior;
  mapInteriorDoor = { mapId: 'downtown', x: 54, z: 8.8 };
  mapInteriorName = 'Downtown Cafe';
  downtownInteriorColliders = [
    { minX: 292.5, maxX: 293.5, minZ: 294, maxZ: 306 },
    { minX: 306.5, maxX: 307.5, minZ: 294, maxZ: 306 },
    { minX: 293, maxX: 307, minZ: 305.5, maxZ: 306.5 },
    { minX: 293, maxX: 298, minZ: 293.5, maxZ: 294.5 },
    { minX: 302, maxX: 307, minZ: 293.5, maxZ: 294.5 }
  ];
}


function buildMapInteriorLandmark(config) {
  const { mapId, name, x, z, wallColor, trimColor, signColor, interiorColor } = config;
  const exterior = new THREE.Group();
  exterior.name = mapId + '-enterable-landmark-exterior';
  const wall = new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.82 });
  const trim = new THREE.MeshStandardMaterial({ color: trimColor, roughness: 0.58, metalness: 0.2 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x7fb9c8, roughness: 0.2, metalness: 0.08, transparent: true, opacity: 0.48 });
  const sign = new THREE.MeshStandardMaterial({ color: signColor, emissive: signColor, emissiveIntensity: 0.55, roughness: 0.35 });
  const addExteriorBox = (w, h, d, material, px, py, pz) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(px, py, pz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    exterior.add(mesh);
  };
  addExteriorBox(16, 8, 0.8, wall, x, 4, z + 8);
  addExteriorBox(0.8, 8, 16, wall, x - 8, 4, z);
  addExteriorBox(0.8, 8, 16, wall, x + 8, 4, z);
  addExteriorBox(5.4, 8, 0.8, wall, x - 5.3, 4, z - 8);
  addExteriorBox(5.4, 8, 0.8, wall, x + 5.3, 4, z - 8);
  addExteriorBox(5.2, 1.4, 0.8, wall, x, 7.3, z - 8);
  addExteriorBox(16.8, 0.45, 16.8, trim, x, 8.2, z);
  addExteriorBox(4.4, 0.25, 0.25, sign, x, 6.6, z - 8.45);
  addExteriorBox(4.2, 2.6, 0.12, glass, x - 5.2, 3, z - 8.45);
  addExteriorBox(4.2, 2.6, 0.12, glass, x + 5.2, 3, z - 8.45);
  const exteriorLight = new THREE.PointLight(signColor, 1.2, 18);
  exteriorLight.position.set(x, 6.5, z - 10);
  exterior.add(exteriorLight);
  worldGroup.add(exterior);
  mapInteriorExteriorColliders = [
    { minX: x - 8, maxX: x + 8, minZ: z + 7.6, maxZ: z + 8.4 },
    { minX: x - 8.4, maxX: x - 7.6, minZ: z - 8, maxZ: z + 8 },
    { minX: x + 7.6, maxX: x + 8.4, minZ: z - 8, maxZ: z + 8 },
    { minX: x - 8, maxX: x - 2.6, minZ: z - 8.4, maxZ: z - 7.6 },
    { minX: x + 2.6, maxX: x + 8, minZ: z - 8.4, maxZ: z - 7.6 }
  ];

  const interior = new THREE.Group();
  interior.name = mapId + '-enterable-landmark-interior';
  const floorMaterial = new THREE.MeshStandardMaterial({ color: interiorColor, roughness: 0.92 });
  const innerWall = new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.9 });
  const wood = new THREE.MeshStandardMaterial({ color: trimColor, roughness: 0.74 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x3d4850, roughness: 0.48, metalness: 0.42 });
  const floor = new THREE.Mesh(new THREE.BoxGeometry(14, 0.3, 12), floorMaterial);
  floor.position.set(300, -0.15, 300);
  floor.receiveShadow = true;
  interior.add(floor);
  const addInteriorBox = (w, h, d, material, px, py, pz) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(px, py, pz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    interior.add(mesh);
  };
  addInteriorBox(14, 7, 0.35, innerWall, 300, 3.5, 306);
  addInteriorBox(0.35, 7, 12, innerWall, 293, 3.5, 300);
  addInteriorBox(0.35, 7, 12, innerWall, 307, 3.5, 300);
  addInteriorBox(4.8, 7, 0.35, innerWall, 295.4, 3.5, 294);
  addInteriorBox(4.8, 7, 0.35, innerWall, 304.6, 3.5, 294);
  addInteriorBox(5.4, 0.42, 1.25, wood, 300, 1.05, 302.1);
  addInteriorBox(5.4, 1.45, 0.42, wood, 300, 1.95, 303.05);
  for (const [px, pz] of [[296.5,299],[303.5,299],[296.5,303],[303.5,303]]) {
    addInteriorBox(0.16, 1.45, 0.16, metal, px, 0.72, pz);
    addInteriorBox(1.45, 0.18, 1.45, wood, px, 1.5, pz);
  }
  const ceilingLight = new THREE.PointLight(0xffd29a, 2.2, 24);
  ceilingLight.position.set(300, 6.2, 300);
  interior.add(ceilingLight);
  interior.visible = false;
  worldGroup.add(interior);
  downtownInteriorGroup = interior;
  mapInteriorDoor = { mapId, x, z: z - 11.2 };
  mapInteriorName = name;
  downtownInteriorColliders = [
    { minX: 292.5, maxX: 293.5, minZ: 294, maxZ: 306 },
    { minX: 306.5, maxX: 307.5, minZ: 294, maxZ: 306 },
    { minX: 293, maxX: 307, minZ: 305.5, maxZ: 306.5 },
    { minX: 293, maxX: 298, minZ: 293.5, maxZ: 294.5 },
    { minX: 302, maxX: 307, minZ: 293.5, maxZ: 294.5 }
  ];
}

function getDowntownInteriorInteraction() {
  if (!mapInteriorDoor || worldConfig.mapId !== mapInteriorDoor.mapId || !localRig || inVehicle) return false;
  if (downtownInteriorActive) return true;
  const position = localRig.root.position;
  return Math.hypot(position.x - mapInteriorDoor.x, position.z - mapInteriorDoor.z) <= 3.1;
}

function toggleDowntownInterior() {
  if (!getDowntownInteriorInteraction() || !downtownInteriorGroup || !localRig) return false;
  if (!downtownInteriorActive) {
    downtownInteriorReturn = { x: localRig.root.position.x, y: localRig.root.position.y, z: localRig.root.position.z };
    downtownInteriorActive = true;
    downtownInteriorGroup.visible = true;
    localRig.root.position.set(300, 0, 296);
    if (viewRoot) viewRoot.visible = false;
    showToast(mapInteriorName + ' — interior');
  } else {
    downtownInteriorActive = false;
    downtownInteriorGroup.visible = false;
    const destination = downtownInteriorReturn || { x: 54, y: 0, z: 8.8 };
    localRig.root.position.set(destination.x, destination.y, destination.z);
    downtownInteriorReturn = null;
    if (viewRoot) viewRoot.visible = true;
    showToast('Keluar dari ' + mapInteriorName);
  }
  localPlayer.velocity.set(0, 0, 0);
  camera.position.set(localRig.root.position.x, 1.64, localRig.root.position.z);
  updateHUD();
  return true;
}

function buildDowntownMap() {
  // Metro kota padat (malam / neon)
  addRoadStrip(0, 0, 14, 400, 0x20232b);
  addRoadStrip(0, 0, 400, 14, 0x20232b);
  addRoadLine(0, 0, 0.35, 400, 0xffd166);
  addRoadLine(-6.6, 0, 0.2, 400, 0xdddddd);
  addRoadLine(6.6, 0, 0.2, 400, 0xdddddd);
  buildDowntownSidewalks();
  buildDowntownAlleyNetwork();
  buildDowntownLandmarkPlaza();
  buildDowntownCrosswalks();
  buildDowntownTrafficSignals();

  const palette = ['#2b3240', '#3a4252', '#1f2633', '#453a4f', '#283847'];
  const textures = palette.map(c => makeBuildingTexture(c, 0.55, 'blue'));

  const buildings = [];
  const neonSigns = [];
  for (let bx = -180; bx <= 140; bx += 36) {
    for (let bz = -180; bz <= 140; bz += 36) {
      const cx = bx + 18, cz = bz + 18;
      if (Math.abs(cx) < 16 || Math.abs(cz) < 16) continue;
      if (Math.hypot(cx, cz) < 24) continue;
      if (Math.hypot(cx - 30, cz - 30) < 18) continue;
      if (cx === 54 && cz === 18) continue; // reserve the deterministic cafe lot
      if (rng() > 0.85 * worldConfig.density * (isTouchDevice ? 0.58 : 1)) continue;
      const w = 12 + rng() * 8;
      const d = 12 + rng() * 8;
      const h = 25 + rng() * 55;
      const textureIndex = Math.floor(rng() * textures.length);
      buildings.push({ x: cx, z: cz, w, d, h, textureIndex });

      if (rng() < 0.35) {
        const neonColor = rng() < 0.5 ? 0x00e5ff : 0xff3b7a;
        neonSigns.push({
          color: neonColor,
          x: cx,
          y: 5 + rng() * 8,
          z: cz + d / 2 + 0.2,
          w: w * 0.7
        });
      }
    }
  }
  downtownBuildingColliders = buildings.map(building => ({
    minX: building.x - building.w / 2,
    maxX: building.x + building.w / 2,
    minZ: building.z - building.d / 2,
    maxZ: building.z + building.d / 2
  }));
  downtownBuildingColliders.push({ minX: 46, maxX: 62, minZ: 10, maxZ: 26 });
  addInstancedBuildingBatches(buildings, textures, {
    roughness: 0.65,
    metalness: 0.15,
    emissive: 0x0a1424,
    emissiveIntensity: 0.5
  });
  addInstancedNeonSigns(neonSigns);
  buildDowntownCafe();
  buildDowntownStreetlights();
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
  localRig = createRig({ character: selectedCharacter });
  localRig.root.visible = false;
  scene.add(localRig.root);

  const spec = CHARACTERS[selectedCharacter] || CHARACTERS.jett;
  maxHp = currentUser?.maxHp || spec.hp;
  hp = Math.min(hp, maxHp);

  localPlayer = {
    velocity: new THREE.Vector3(),
    speed: 9.5 * spec.speed * speedMultiplier,
    sprintSpeed: 14 * spec.speed * speedMultiplier,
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
  receiver.position.set(0, 0, -0.06);
  gunGroup.add(receiver);

  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.016, 0.22), shared.metalDark);
  rail.position.set(0, 0.043, -0.06);
  gunGroup.add(rail);

  const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.048, 0.15), shared.gunGrip);
  handguard.position.set(0, 0.006, -0.245);
  gunGroup.add(handguard);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.2, 8), shared.metalLight);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.012, -0.385);
  gunGroup.add(barrel);

  const brake = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.055, 8), shared.metalDark);
  brake.rotation.x = Math.PI / 2;
  brake.position.set(0, 0.012, -0.47);
  gunGroup.add(brake);

  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.062, 0.14), shared.gunGrip);
  stock.position.set(0, -0.008, 0.13);
  gunGroup.add(stock);

  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.085, 0.042), shared.gunGrip);
  grip.position.set(0, -0.068, 0.045);
  grip.rotation.x = 0.26;
  gunGroup.add(grip);

  viewMag = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.13, 0.052), shared.metalDark);
  viewMag.position.set(0, -0.092, -0.075);
  viewMag.rotation.x = -0.12;
  gunGroup.add(viewMag);

  const sightBase = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.018, 0.05), shared.metalDark);
  sightBase.position.set(0, 0.058, -0.04);
  gunGroup.add(sightBase);

  const sightDot = new THREE.Mesh(
    new THREE.SphereGeometry(0.004, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xff3344 })
  );
  sightDot.position.set(0, 0.066, -0.02);
  gunGroup.add(sightDot);

  const rightHand = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.06, 0.065), shared.glove);
  rightHand.position.set(0.005, -0.075, 0.05);
  rightHand.rotation.x = 0.25;
  gunGroup.add(rightHand);

  const rightArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.26, 4, 8), shared.sleeve);
  rightArm.position.set(0.045, -0.16, 0.19);
  rightArm.rotation.x = 0.85;
  rightArm.rotation.z = -0.35;
  gunGroup.add(rightArm);

  const leftHand = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.052, 0.075), shared.glove);
  leftHand.position.set(-0.005, -0.028, -0.235);
  gunGroup.add(leftHand);

  const leftArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.28, 4, 8), shared.sleeve);
  leftArm.position.set(-0.085, -0.115, -0.08);
  leftArm.rotation.x = 1.05;
  leftArm.rotation.z = 0.55;
  gunGroup.add(leftArm);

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
  gunGroup.add(muzzleFlashMesh);

  muzzleLight = new THREE.PointLight(0xffbb55, 0, 8, 2);
  muzzleLight.position.set(0, 0.012, -0.52);
  gunGroup.add(muzzleLight);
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

// ================= VEHICLES =================
function createVehicle(x, z, carType = selectedCar, colorKey = selectedCarColor, yawRot = 0) {
  const {
    group, wheels, paint, headlight, headlightBulbMaterials,
    brakeLightMaterial, reverseLightMaterial, steeringWheel, dashboard
  } = createCarModel(carType, colorKey);
  group.position.set(x, 0, z);
  group.rotation.y = yawRot;
  scene.add(group);

  const v = {
    group, wheels, bodyMat: paint, headlight, headlightBulbMaterials,
    brakeLightMaterial, reverseLightMaterial, steeringWheel, dashboard,
    headlightBaseIntensity: carType === 'hellcat' ? 2 : 1.2,
    braking: false, reversing: false,
    carType,
    speed: 0, maxSpeed: carType === 'hellcat' ? 34 : (carType === 'supra' ? 31 : 27),
    accel: carType === 'hellcat' ? 25 : (carType === 'supra' ? 22 : 19),
    brake: 34, rotSpeed: 2.3,
    // Higher grip keeps steering response more composed at speed.
    grip: carType === 'supra' ? 1.08 : (carType === 'hellcat' ? 0.88 : 0.98),
    steer: 0, lateralSpeed: 0, collisionCooldown: 0, occupied: false
  };
  vehicles.push(v);
  return v;
}

function spawnVehicles() {
  const defs = [
    [14, 16, 'e30', selectedCarColor, Math.PI],
    [-15, 26, 'supra', 'white', 0],
    [26, -18, 'hellcat', 'black', Math.PI / 2],
    [-26, -22, 'e30', 'black', -Math.PI / 2],
    [58, 14, 'supra', 'cyan', Math.PI],
    [-58, 16, 'hellcat', 'red', 0]
  ];
  defs.forEach(([x, z, type, col, r]) => createVehicle(x, z, type, col, r));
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

function resetModeSwitchInputs() {
  keys = {};
  joyVec.x = 0;
  joyVec.y = 0;
  mouseDown = false;
  touchShoot = false;
  adsActive = false;
  lookDeltaX = 0;
  lookDeltaY = 0;
  touchJoystickPointerId = null;
  touchLookPointerId = null;
  const joystickKnob = $('joystick-knob');
  if (joystickKnob) joystickKnob.style.transform = 'translate(-50%, -50%)';
}

function normalizeVehicleCameraYaw(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function getVehicleLocalCameraYaw(worldYaw, vehicleYaw) {
  return normalizeVehicleCameraYaw(worldYaw - vehicleYaw);
}

function getVehicleWorldCameraYaw(localYaw, vehicleYaw) {
  return normalizeVehicleCameraYaw(localYaw + vehicleYaw);
}

function enterVehicle(v) {
  if (!v || !v.group || !localRig || inVehicle) return false;
  resetModeSwitchInputs();
  yaw = getVehicleLocalCameraYaw(yaw, v.group.rotation.y);
  inVehicle = v;
  v.occupied = true;
  if (activeCourierContract?.stage === 'delivery') attachCourierCargo(v);
  localRig.root.visible = false;
  if (viewRoot) viewRoot.visible = false;
  showToast('Masuk: ' + CARS[v.carType].name);
  updateHUD();
  return true;
}

function findSafeVehicleExitPosition(vehicle, colliders = null) {
  if (!vehicle?.group?.position || !vehicle?.group?.quaternion) return null;
  const offsets = [
    [2.7, 0], [-2.7, 0],
    [0, 3.2], [0, -3.2]
  ];
  for (const [offsetX, offsetZ] of offsets) {
    const candidate = new THREE.Vector3(offsetX, 0, offsetZ)
      .applyQuaternion(vehicle.group.quaternion)
      .add(vehicle.group.position);
    if (!isDowntownBuildingCollision(candidate.x, candidate.z, 0.7, colliders)) {
      return candidate;
    }
  }
  return null;
}

function exitVehicle() {
  if (!inVehicle || !localRig) return false;
  const v = inVehicle;
  const exitPos = findSafeVehicleExitPosition(v);
  if (!exitPos) {
    showToast('Tidak ada ruang aman untuk keluar dari kendaraan');
    return false;
  }

  resetModeSwitchInputs();
  yaw = getVehicleWorldCameraYaw(yaw, v.group.rotation.y);
  localRig.root.position.set(exitPos.x, 0, exitPos.z);
  localRig.root.rotation.y = v.group.rotation.y;
  localRig.root.visible = true;
  if (viewRoot) viewRoot.visible = !dead;
  if (localPlayer?.velocity) localPlayer.velocity.set(0, 0, 0);

  v.occupied = false;
  v.speed = 0;
  v.lateralSpeed = 0;
  v.braking = false;
  v.reversing = false;
  inVehicle = null;
  showToast('Keluar dari kendaraan');
  updateHUD();
  return true;
}

const vehicleForwardScratch = new THREE.Vector3();
const vehicleLateralScratch = new THREE.Vector3();
const vehicleSeatOffsetScratch = new THREE.Vector3();

const VEHICLE_SURFACES = {
  asphalt: { id: 'asphalt', grip: 1.0, acceleration: 1.0, braking: 1.0, coast: 0.965 },
  grass: { id: 'grass', grip: 0.7, acceleration: 0.78, braking: 0.76, coast: 0.94 },
  gravel: { id: 'gravel', grip: 0.8, acceleration: 0.86, braking: 0.84, coast: 0.948 },
  rail: { id: 'rail', grip: 0.58, acceleration: 0.74, braking: 0.66, coast: 0.925 },
  concrete: { id: 'concrete', grip: 0.93, acceleration: 0.96, braking: 0.94, coast: 0.96 }
};

function getVehicleSurfaceAt(x, z, mapId = worldConfig.mapId || 'hillside') {
  const absX = Math.abs(x);
  const absZ = Math.abs(z);
  if (mapId === 'railway' && absX <= 7 && Math.abs(z - 26) <= 2.6) {
    return VEHICLE_SURFACES.rail;
  }

  const roadHalfWidth = mapId === 'downtown' ? 7 : (mapId === 'railway' ? 6 : 5);
  const roadLength = mapId === 'hillside' ? 180 : 200;
  const onRoad = (absX <= roadHalfWidth && absZ <= roadLength)
    || (absZ <= roadHalfWidth && absX <= roadLength);
  if (onRoad) return VEHICLE_SURFACES.asphalt;

  if (mapId === 'downtown') return VEHICLE_SURFACES.concrete;
  if (mapId === 'railway') return VEHICLE_SURFACES.gravel;
  return VEHICLE_SURFACES.grass;
}

function getVehicleLightState(speed, throttle) {
  if (!Number.isFinite(speed) || !Number.isFinite(throttle)) {
    return { braking: false, reversing: false };
  }
  const moving = Math.abs(speed) > 0.25;
  return {
    braking: moving && speed * throttle < -0.02,
    reversing: speed < -0.4
  };
}

function getVehicleNightAmount() {
  if (worldConfig.theme === 'night') return 1;
  if (worldConfig.theme === 'day') return 0.06;
  if (worldConfig.theme === 'dynamic') {
    return Math.max(
      1 - THREE.MathUtils.smoothstep(dynamicWorldTime, 5, 8),
      THREE.MathUtils.smoothstep(dynamicWorldTime, 18, 22)
    );
  }
  return worldConfig.theme === 'sunset' ? 0.38 : 0.2;
}

function updateVehicleLighting() {
  const nightAmount = getVehicleNightAmount();
  for (const vehicle of vehicles) {
    if (vehicle.headlight) {
      vehicle.headlight.intensity = vehicle.headlightBaseIntensity * nightAmount;
    }
    for (const material of vehicle.headlightBulbMaterials || []) {
      material.emissiveIntensity = 0.12 + nightAmount * 1.15;
    }
    if (vehicle.brakeLightMaterial) {
      vehicle.brakeLightMaterial.emissiveIntensity = vehicle.braking ? 2.4 : 0.3;
    }
    if (vehicle.reverseLightMaterial) {
      vehicle.reverseLightMaterial.emissiveIntensity = vehicle.reversing ? 1.45 : 0.02;
    }
  }
}

function applyVehicleThrottle(v, throttle, dt, surface = VEHICLE_SURFACES.asphalt) {
  const acceleration = v.accel * surface.acceleration;
  const braking = v.brake * surface.braking;
  if (throttle > 0.05) {
    if (v.speed < 0) v.speed = Math.min(0, v.speed + braking * dt * throttle);
    else v.speed += acceleration * dt * throttle;
  } else if (throttle < -0.05) {
    if (v.speed > 0) v.speed = Math.max(0, v.speed + braking * dt * throttle);
    else v.speed += acceleration * 0.62 * dt * throttle;
  } else {
    v.speed *= Math.pow(surface.coast, dt * 60);
  }
  v.speed = clamp(v.speed, -v.maxSpeed * 0.45, v.maxSpeed);
  return v.speed;
}

function getVehicleTractionFactor(v, surface = getVehicleSurfaceAt(
  v.group?.position?.x ?? 0,
  v.group?.position?.z ?? 0
)) {
  const speedRatio = clamp(Math.abs(v.speed) / Math.max(1, v.maxSpeed), 0, 1);
  const lateralDemand = Math.abs(v.steer ?? 0) * speedRatio * speedRatio;
  const gripCapacity = Math.max(0.1, v.grip ?? 1) * surface.grip * 0.62;
  const slipDemand = Math.max(0, lateralDemand - gripCapacity);
  return clamp(1 - slipDemand * 0.62, 0.55, 1);
}

function getVehicleDriftProfile(carType) {
  if (carType === 'supra') return { driftScale: 0.22, maxSlip: 0.12, recovery: 6.2 };
  if (carType === 'hellcat') return { driftScale: 0.48, maxSlip: 0.24, recovery: 3.9 };
  return { driftScale: 0.34, maxSlip: 0.17, recovery: 5.0 };
}

function updateVehicleLateralDrift(v, dt, surface = VEHICLE_SURFACES.asphalt) {
  const profile = getVehicleDriftProfile(v.carType);
  const speedRatio = clamp(Math.abs(v.speed) / Math.max(1, v.maxSpeed), 0, 1);
  const gripCapacity = Math.max(0.1, v.grip ?? 1) * surface.grip * 0.62;
  const lateralDemand = Math.abs(v.steer ?? 0) * speedRatio * speedRatio;
  const slipDemand = Math.max(0, lateralDemand - gripCapacity);
  const slipRatio = Math.min(profile.maxSlip, slipDemand * profile.driftScale);
  const targetLateralSpeed = v.speed * clamp(v.steer ?? 0, -1, 1) * slipRatio;
  const response = 1 - Math.exp(-profile.recovery * Math.max(0, dt));
  v.lateralSpeed = (v.lateralSpeed || 0) + (targetLateralSpeed - (v.lateralSpeed || 0)) * response;
  v.lateralSpeed = clamp(v.lateralSpeed, -Math.abs(v.speed) * profile.maxSlip, Math.abs(v.speed) * profile.maxSlip);
  return v.lateralSpeed;
}

function getVehicleSuspensionTarget(wheel, longitudinalAcceleration, lateralAcceleration) {
  const pitchLoad = clamp(longitudinalAcceleration / 45, -0.055, 0.055);
  const rollLoad = clamp(lateralAcceleration / 45, -0.045, 0.045);
  return (wheel.front ? -pitchLoad : pitchLoad) + wheel.side * rollLoad;
}

const VEHICLE_SURFACE_FX_LIMITS = Object.freeze({
  desktop: Object.freeze({ particles: 40, tireMarks: 64, interval: 0.11 }),
  touch: Object.freeze({ particles: 12, tireMarks: 20, interval: 0.22 })
});

function getVehicleSurfaceFxLimits() {
  return isTouchDevice ? VEHICLE_SURFACE_FX_LIMITS.touch : VEHICLE_SURFACE_FX_LIMITS.desktop;
}

function getVehicleSurfaceFxKind(v, surface) {
  const speed = Math.abs(v.speed || 0);
  if (speed < 3.5) return 'none';
  if (surface.id === 'rail') return 'spark';
  if (surface.id === 'grass' || surface.id === 'gravel') return 'dust';

  const speedRatio = clamp(speed / Math.max(1, v.maxSpeed), 0, 1);
  const lateralDemand = Math.abs(v.steer || 0) * speedRatio * speedRatio;
  const gripCapacity = Math.max(0.1, v.grip ?? 1) * surface.grip * 0.62;
  return speed > 8 && lateralDemand - gripCapacity > 0.17 ? 'skid' : 'none';
}

function ensureVehicleSurfaceFxResources() {
  if (!vehicleSurfaceParticleGeometry) {
    vehicleSurfaceParticleGeometry = new THREE.SphereGeometry(0.12, 5, 4);
    vehicleSurfaceParticleMaterials = {
      dust: new THREE.MeshBasicMaterial({ color: 0xaaa18c, transparent: true, opacity: 0.48, depthWrite: false }),
      spark: new THREE.MeshBasicMaterial({ color: 0xffa34d, transparent: true, opacity: 0.9, depthWrite: false })
    };
    vehicleTireMarkGeometry = new THREE.BoxGeometry(0.82, 0.012, 0.15);
  }
}

function createVehicleSurfaceParticle() {
  return {
    mesh: new THREE.Mesh(vehicleSurfaceParticleGeometry, vehicleSurfaceParticleMaterials.dust),
    vel: new THREE.Vector3(),
    life: 0,
    maxLife: 1,
    baseScale: 0.75,
    kind: 'dust'
  };
}

function spawnVehicleSurfaceParticle(v, kind) {
  const limits = getVehicleSurfaceFxLimits();
  ensureVehicleSurfaceFxResources();

  let particle;
  if (vehicleSurfaceParticles.length >= limits.particles) {
    particle = vehicleSurfaceParticles.shift();
  } else if (vehicleSurfaceParticlePool.length) {
    particle = vehicleSurfaceParticlePool.pop();
    scene.add(particle.mesh);
  } else {
    particle = createVehicleSurfaceParticle();
    scene.add(particle.mesh);
  }

  const yawRot = v.group.rotation.y;
  const side = Math.random() < 0.5 ? -1 : 1;
  const localX = side * 0.58;
  const localZ = -0.92;
  particle.mesh.position.set(
    v.group.position.x + localX * Math.cos(yawRot) + localZ * Math.sin(yawRot),
    0.16,
    v.group.position.z - localX * Math.sin(yawRot) + localZ * Math.cos(yawRot)
  );
  const spread = kind === 'spark' ? 2.8 : 1.2;
  particle.baseScale = kind === 'spark' ? 0.5 : 0.75;
  particle.mesh.material = vehicleSurfaceParticleMaterials[kind];
  particle.mesh.scale.setScalar(particle.baseScale);
  particle.vel.set(
    (Math.random() - 0.5) * spread,
    kind === 'spark' ? 1.2 + Math.random() * 1.8 : 0.35 + Math.random() * 0.6,
    (Math.random() - 0.5) * spread
  );
  particle.life = kind === 'spark' ? 0.22 : 0.48;
  particle.maxLife = particle.life;
  particle.kind = kind;
  vehicleSurfaceParticles.push(particle);
}

function createVehicleTireMark() {
  const mesh = new THREE.Mesh(
    vehicleTireMarkGeometry,
    new THREE.MeshBasicMaterial({
      color: 0x292a2c,
      transparent: true,
      opacity: 0.24,
      depthWrite: false
    })
  );
  return { mesh, life: 2.1, maxLife: 2.1 };
}

function spawnVehicleTireMarks(v) {
  const limits = getVehicleSurfaceFxLimits();
  ensureVehicleSurfaceFxResources();
  const yawRot = v.group.rotation.y;
  const cosYaw = Math.cos(yawRot);
  const sinYaw = Math.sin(yawRot);
  for (const side of [-1, 1]) {
    let mark;
    if (vehicleTireMarks.length >= limits.tireMarks) {
      mark = vehicleTireMarks.shift();
    } else if (vehicleTireMarkPool.length) {
      mark = vehicleTireMarkPool.pop();
      scene.add(mark.mesh);
    } else {
      mark = createVehicleTireMark();
      scene.add(mark.mesh);
    }
    const mesh = mark.mesh;
    const localX = side * 0.62;
    const localZ = -1.08;
    mesh.position.set(
      v.group.position.x + localX * cosYaw + localZ * sinYaw,
      0.025,
      v.group.position.z - localX * sinYaw + localZ * cosYaw
    );
    mesh.rotation.y = yawRot;
    mesh.material.opacity = 0.24;
    mark.life = 2.1;
    mark.maxLife = 2.1;
    vehicleTireMarks.push(mark);
  }
}

function updateVehicleSurfaceEffects(v, surface, dt) {
  const kind = getVehicleSurfaceFxKind(v, surface);
  if (kind === 'none') {
    v.surfaceFxClock = 0;
    return;
  }
  v.surfaceFxClock = (v.surfaceFxClock || 0) - dt;
  if (v.surfaceFxClock > 0) return;
  const limits = getVehicleSurfaceFxLimits();
  v.surfaceFxClock = limits.interval;
  if (kind === 'skid') spawnVehicleTireMarks(v);
  else spawnVehicleSurfaceParticle(v, kind);
}

function updateVehicleSurfaceEffectObjects(dt) {
  for (let i = vehicleSurfaceParticles.length - 1; i >= 0; i--) {
    const particle = vehicleSurfaceParticles[i];
    particle.life -= dt;
    particle.vel.y -= (particle.kind === 'spark' ? 8 : 1.8) * dt;
    particle.mesh.position.addScaledVector(particle.vel, dt);
    const lifeRatio = Math.max(0, particle.life / particle.maxLife);
    particle.mesh.scale.setScalar(particle.baseScale * Math.sqrt(lifeRatio));
    if (particle.life <= 0) {
      scene.remove(particle.mesh);
      vehicleSurfaceParticles.splice(i, 1);
      vehicleSurfaceParticlePool.push(particle);
    }
  }
  for (let i = vehicleTireMarks.length - 1; i >= 0; i--) {
    const mark = vehicleTireMarks[i];
    mark.life -= dt;
    mark.mesh.material.opacity = 0.24 * Math.max(0, mark.life / mark.maxLife);
    if (mark.life <= 0) {
      scene.remove(mark.mesh);
      vehicleTireMarks.splice(i, 1);
      vehicleTireMarkPool.push(mark);
    }
  }
}

function clearVehicleSurfaceEffects() {
  for (const particle of [...vehicleSurfaceParticles, ...vehicleSurfaceParticlePool]) scene?.remove(particle.mesh);
  vehicleSurfaceParticles.length = 0;
  vehicleSurfaceParticlePool.length = 0;
  for (const mark of [...vehicleTireMarks, ...vehicleTireMarkPool]) {
    scene?.remove(mark.mesh);
    mark.mesh.material.dispose();
  }
  vehicleTireMarks.length = 0;
  vehicleTireMarkPool.length = 0;
  vehicleSurfaceParticleGeometry?.dispose();
  vehicleSurfaceParticleGeometry = null;
  if (vehicleSurfaceParticleMaterials) {
    vehicleSurfaceParticleMaterials.dust.dispose();
    vehicleSurfaceParticleMaterials.spark.dispose();
  }
  vehicleSurfaceParticleMaterials = null;
  vehicleTireMarkGeometry?.dispose();
  vehicleTireMarkGeometry = null;
}

function getVehicleSteeringAuthority(v, surface = getVehicleSurfaceAt(
  v.group?.position?.x ?? 0,
  v.group?.position?.z ?? 0
)) {
  const speedRatio = clamp(Math.abs(v.speed) / Math.max(1, v.maxSpeed), 0, 1);
  const speedAuthority = 1 - speedRatio * 0.38;
  return clamp(speedAuthority * (v.grip ?? 1) * getVehicleTractionFactor(v, surface), 0.35, 1.12);
}

function resolveVehicleTrafficCollision(v, trafficCar) {
  const dx = v.group.position.x - trafficCar.x;
  const dz = v.group.position.z - trafficCar.z;
  const distanceSq = dx * dx + dz * dz;
  const minDistance = 2.6;
  if (distanceSq >= minDistance * minDistance) return false;

  const distance = Math.sqrt(Math.max(distanceSq, 0.0001));
  const nx = distanceSq > 0.0001 ? dx / distance : (trafficCar.axis === 'z' ? 1 : 0);
  const nz = distanceSq > 0.0001 ? dz / distance : (trafficCar.axis === 'x' ? 1 : 0);
  const overlap = minDistance - distance;
  v.group.position.x += nx * (overlap + 0.015);
  v.group.position.z += nz * (overlap + 0.015);

  if (v.collisionCooldown <= 0) {
    const yaw = v.group.rotation.y;
    const playerVx = Math.sin(yaw) * v.speed + Math.cos(yaw) * (v.lateralSpeed || 0);
    const playerVz = Math.cos(yaw) * v.speed - Math.sin(yaw) * (v.lateralSpeed || 0);
    const trafficVx = trafficCar.axis === 'x' ? trafficCar.direction * trafficCar.speed : 0;
    const trafficVz = trafficCar.axis === 'z' ? trafficCar.direction * trafficCar.speed : 0;
    const closingSpeed = Math.max(0, -((playerVx - trafficVx) * nx + (playerVz - trafficVz) * nz));
    if (closingSpeed > 0.5) {
      const impactLoss = clamp(closingSpeed * 0.035, 0.08, 0.65);
      v.speed *= 1 - impactLoss;
      v.lateralSpeed = (v.lateralSpeed || 0) * 0.45;
      v.collisionCooldown = 0.32;
    }
  }
  return true;
}

function resolveVehicleTrafficCollisions(v, dt) {
  v.collisionCooldown = Math.max(0, (v.collisionCooldown || 0) - Math.max(0, dt));
  if (!ambientTraffic?.cars?.length) return 0;
  let collisions = 0;
  for (let i = 0; i < ambientTraffic.cars.length; i++) {
    if (resolveVehicleTrafficCollision(v, ambientTraffic.cars[i])) collisions++;
  }
  return collisions;
}

function traceBuildingMovementPath(fromX, fromZ, toX, toZ, radius, colliders = null, maxStep = 0.35) {
  if (![fromX, fromZ, toX, toZ, radius, maxStep].every(Number.isFinite) || radius < 0 || maxStep <= 0) {
    return null;
  }

  const distance = Math.hypot(toX - fromX, toZ - fromZ);
  const steps = Math.max(1, Math.ceil(distance / maxStep));
  // A pathological frame delta should stop safely rather than skip collision samples.
  if (steps > 512) return { x: fromX, z: fromZ, clear: false };

  let safeX = fromX;
  let safeZ = fromZ;
  for (let step = 1; step <= steps; step++) {
    const amount = step / steps;
    const sampleX = fromX + (toX - fromX) * amount;
    const sampleZ = fromZ + (toZ - fromZ) * amount;
    if (isDowntownBuildingCollision(sampleX, sampleZ, radius, colliders)) {
      return { x: safeX, z: safeZ, clear: false };
    }
    safeX = sampleX;
    safeZ = sampleZ;
  }
  return { x: toX, z: toZ, clear: true };
}

function resolveBuildingCollisionMovement(position, nextX, nextZ, radius = 0.7, colliders = null) {
  if (!position || ![position.x, position.z, nextX, nextZ, radius].every(Number.isFinite) || radius < 0) {
    return { collided: false, axis: null };
  }

  const previousX = position.x;
  const previousZ = position.z;
  const deltaX = nextX - previousX;
  const deltaZ = nextZ - previousZ;
  if (Math.abs(deltaX) <= 0.0001 && Math.abs(deltaZ) <= 0.0001) {
    return { collided: false, axis: null };
  }

  const directPath = traceBuildingMovementPath(previousX, previousZ, nextX, nextZ, radius, colliders);
  if (directPath?.clear) {
    position.x = nextX;
    position.z = nextZ;
    return { collided: false, axis: null };
  }

  // Keep the last safe point, then use the other axis to slide along the obstruction.
  const primaryAxis = Math.abs(deltaX) >= Math.abs(deltaZ) ? 'x' : 'z';
  const primaryTargetX = primaryAxis === 'x' ? nextX : previousX;
  const primaryTargetZ = primaryAxis === 'z' ? nextZ : previousZ;
  const primaryPath = traceBuildingMovementPath(
    previousX, previousZ, primaryTargetX, primaryTargetZ, radius, colliders
  );
  if (!primaryPath) return { collided: true, axis: null };

  position.x = primaryPath.x;
  position.z = primaryPath.z;

  const secondaryAxis = primaryAxis === 'x' ? 'z' : 'x';
  const secondaryDelta = secondaryAxis === 'x' ? deltaX : deltaZ;
  if (Math.abs(secondaryDelta) > 0.0001) {
    const secondaryPath = traceBuildingMovementPath(
      position.x, position.z, nextX, nextZ, radius, colliders
    );
    if (secondaryPath) {
      position.x = secondaryPath.x;
      position.z = secondaryPath.z;
    }
  }

  return { collided: true, axis: primaryAxis };
}

function resolveVehicleBuildingCollision(vehicle, nextX, nextZ, colliders = null, radius = 1.35) {
  const position = vehicle?.group?.position;
  return resolveBuildingCollisionMovement(position, nextX, nextZ, radius, colliders);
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

  const surface = getVehicleSurfaceAt(v.group.position.x, v.group.position.z);
  v.surfaceId = surface.id;
  const previousSpeed = v.speed;
  applyVehicleThrottle(v, fwd, dt, surface);
  const vehicleLights = getVehicleLightState(v.speed, fwd);
  v.braking = vehicleLights.braking;
  v.reversing = vehicleLights.reversing;
  v.longitudinalAcceleration = dt > 0.0001
    ? clamp((v.speed - previousSpeed) / dt, -35, 35)
    : 0;

  v.steer = THREE.MathUtils.lerp(v.steer, steerIn, Math.min(1, dt * 10));
  if (v.steeringWheel) v.steeringWheel.rotation.z = -v.steer * 0.58;

  if (Math.abs(v.speed) > 0.4) {
    const dir = v.speed > 0 ? 1 : -1;
    v.group.rotation.y -= v.steer * v.rotSpeed * dt * dir * Math.min(1, Math.abs(v.speed) / 6) * getVehicleSteeringAuthority(v, surface);
  }

  updateVehicleLateralDrift(v, dt, surface);
  vehicleForwardScratch.set(0, 0, 1).applyQuaternion(v.group.quaternion);
  vehicleLateralScratch.set(1, 0, 0).applyQuaternion(v.group.quaternion);
  const vehicleNextX = v.group.position.x
    + vehicleForwardScratch.x * v.speed * dt
    + vehicleLateralScratch.x * v.lateralSpeed * dt;
  const vehicleNextZ = v.group.position.z
    + vehicleForwardScratch.z * v.speed * dt
    + vehicleLateralScratch.z * v.lateralSpeed * dt;
  const buildingImpact = resolveVehicleBuildingCollision(v, vehicleNextX, vehicleNextZ);
  if (buildingImpact.collided) {
    v.speed *= 0.72;
    v.lateralSpeed *= 0.18;
  }
  resolveVehicleTrafficCollisions(v, dt);
  updateVehicleSurfaceEffects(v, surface, dt);
  // Weight transfer drives four independent spring-damper wheel offsets.
  const speedRatio = clamp(Math.abs(v.speed) / Math.max(1, v.maxSpeed), 0, 1);
  const bodyLean = -v.steer * Math.min(0.075, speedRatio * 0.075);
  const bodyPitch = clamp(-v.longitudinalAcceleration * 0.0012, -0.035, 0.035);
  v.group.rotation.z = THREE.MathUtils.damp(v.group.rotation.z, bodyLean, 5.5, dt);
  v.group.rotation.x = THREE.MathUtils.damp(v.group.rotation.x, bodyPitch, 5, dt);
  v.group.position.y = THREE.MathUtils.damp(v.group.position.y, 0, 8, dt);
  v.group.position.x = clamp(v.group.position.x, -480, 480);
  v.group.position.z = clamp(v.group.position.z, -480, 480);

  const lateralAcceleration = v.steer * speedRatio * speedRatio * 18;
  const springDt = Math.min(dt, 0.05);
  for (let i = 0; i < v.wheels.length; i++) {
    const wheel = v.wheels[i];
    const targetOffset = getVehicleSuspensionTarget(
      wheel, v.longitudinalAcceleration, lateralAcceleration
    );
    const springForce = (targetOffset - wheel.suspensionOffset) * 48;
    wheel.suspensionVelocity += springForce * springDt;
    wheel.suspensionVelocity *= Math.exp(-11 * springDt);
    wheel.suspensionOffset = clamp(
      wheel.suspensionOffset + wheel.suspensionVelocity * springDt,
      -0.095, 0.095
    );
    wheel.pivot.position.y = wheel.baseY + wheel.suspensionOffset;
    if (wheel.front) wheel.pivot.rotation.y = v.steer * 0.45;
    wheel.mesh.rotation.x += (v.speed * dt) / 0.38;
  }

  localRig.root.position.copy(v.group.position);
  localRig.root.rotation.y = v.group.rotation.y;

  vehicleSeatOffsetScratch.set(0.32, 1.38, 0.15).applyQuaternion(v.group.quaternion);
  camera.position.copy(v.group.position).add(vehicleSeatOffsetScratch);
  camera.rotation.order = 'YXZ';
  camera.rotation.y = getVehicleWorldCameraYaw(yaw, v.group.rotation.y);
  camera.rotation.x = pitch;
  camera.rotation.z = 0;

  const targetFov = 74 + Math.min(9, Math.abs(v.speed) * 0.3);
  camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 5);
  camera.updateProjectionMatrix();

  if (mode === 'online' && socket && socket.connected) {
    socket.emit('move', {
      x: v.group.position.x, y: v.group.position.y, z: v.group.position.z,
      yaw: getVehicleWorldCameraYaw(yaw, v.group.rotation.y), inVehicle: true, carModel: v.carType
    });
  }
}

// ================= NPC / POLICE / BARRELS / PICKUPS =================
function spawnNPCs() {
  const shirtColors = [0xcc5555, 0x5588cc, 0x55aa66, 0xddaa44, 0x9a66cc, 0xdd8844, 0x777788];
  for (let i = 0; i < (isTouchDevice ? 6 : 16); i++) {
    const rig = createRig({
      character: 'ghost',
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
      range: 35 + rng() * 40,
      animationAccumulator: 0
    });
  }
}

function updateNPCs(dt) {
  const cameraX = camera.position.x;
  const cameraZ = camera.position.z;
  const distantAnimationDistanceSq = 55 * 55;

  for (let i = 0; i < npcs.length; i++) {
    const n = npcs[i];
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

    // Keep distant NPC movement continuous, but evaluate their detailed rig
    // animation at 10 Hz to reduce per-frame math for characters far from view.
    const dx = pos.x - cameraX;
    const dz = pos.z - cameraZ;
    if (dx * dx + dz * dz > distantAnimationDistanceSq) {
      n.animationAccumulator += dt;
      if (n.animationAccumulator < 0.1) continue;
      const animationDt = n.animationAccumulator;
      n.animationAccumulator = 0;
      animateRigWalk(n.rig, animationDt, n.speed, false);
    } else {
      n.animationAccumulator = 0;
      animateRigWalk(n.rig, dt, n.speed, false);
    }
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
  for (let i = 0; i < (isTouchDevice ? 10 : 22); i++) {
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
  if (!localRig) return;
  const pPos = localRig.root.position;
  const pickupTime = performance.now() * 0.003;
  const canCollect = !dead && !inVehicle;
  const weapon = canCollect ? getCurrentWeapon() : null;

  for (let i = 0; i < pickups.length; i++) {
    const pickup = pickups[i];
    if (!pickup.active) {
      pickup.respawn -= dt;
      if (pickup.respawn <= 0) {
        pickup.active = true;
        pickup.group.visible = true;
      }
      continue;
    }

    const group = pickup.group;
    group.rotation.y += dt * 1.5;
    group.position.y = Math.sin(pickupTime + pickup.x) * 0.08;

    if (!canCollect) continue;
    const dx = pPos.x - group.position.x;
    const dy = pPos.y - group.position.y;
    const dz = pPos.z - group.position.z;
    if (dx * dx + dy * dy + dz * dz >= 2.56) continue;

    if (pickup.kind === 'health' && hp >= maxHp) continue;
    if (pickup.kind === 'ammo' && weapon.reserve >= 300) continue;

    if (pickup.kind === 'health') {
      hp = Math.min(maxHp, hp + 50);
      showToast('❤️ +50 HP');
    } else {
      weapon.reserve = Math.min(300, weapon.reserve + 60);
      showToast('📦 +60 Ammo');
    }
    pickup.active = false;
    group.visible = false;
    pickup.respawn = 18;
    updateHUD();
  }
}

// ================= SHOOTING =================
function startReload() {
  const w = getCurrentWeapon();
  if (reloading || w.ammo >= w.magSize || w.reserve <= 0 || dead || inVehicle) return;
  reloading = true;
  reloadTimer = 1.15;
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

// Return the closest point's distance only when it falls inside the shot cone.
// Scalar math avoids cloning a Vector3 for every target checked by each pellet.
function getShotTargetRayDistance(pos, headY, origin, direction, maxDistance) {
  const dx = pos.x - origin.x;
  const dy = pos.y + headY - origin.y;
  const dz = pos.z - origin.z;
  const distanceSq = dx * dx + dy * dy + dz * dz;
  if (distanceSq <= 0.000001 || distanceSq > maxDistance * maxDistance) return Infinity;
  const distance = Math.sqrt(distanceSq);
  const dot = (dx * direction.x + dy * direction.y + dz * direction.z) / distance;
  const threshold = Math.max(0.91, 1 - 1.2 / Math.max(3, distance));
  return dot > threshold ? distance : Infinity;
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
  const charSpec = CHARACTERS[selectedCharacter] || CHARACTERS.jett;
  const dmgMult = charSpec.dmg || 1;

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
    const check = (pos, headY, type, ref, id = null) => {
      const distance = getShotTargetRayDistance(pos, headY, start, aimDir, bestDist);
      if (distance <= bestDist) {
        bestDist = distance;
        bestTarget = ref;
        bestType = type;
        bestTargetId = id;
      }
    };

    let bestTargetId = null;
    npcs.forEach(n => { if (n.alive) check(n.rig.root.position, 1.15, 'npc', n); });
    policeOfficers.forEach(o => { if (o.alive) check(o.rig.root.position, 1.15, 'officer', o); });
    barrels.forEach(b => check(b.group.position, 0.6, 'barrel', b));
    remotePlayers.forEach((rp, id) => check(rp.group.position, 1.1, 'remote', rp, id));

    const impact = shotImpactScratch.copy(start).addScaledVector(aimDir, bestTarget ? bestDist : 60);

    if (bestType === 'npc') {
      const n = bestTarget;
      n.rig.flinch = 1;
      n.hp -= w.dmg * dmgMult;
      spawnHitFX(impact);
      showHitmarker();
      playSynth('hit');
      if (n.hp <= 0) killNPC(n, aimDir, 8 + w.recoil * 3);
    } else if (bestType === 'officer') {
      const o = bestTarget;
      o.rig.flinch = 1;
      o.hp -= w.dmg * dmgMult;
      spawnHitFX(impact);
      showHitmarker();
      playSynth('hit');
      if (o.hp <= 0) killOfficer(o, 8 + w.recoil * 3);
    } else if (bestType === 'barrel') {
      bestTarget.hp -= w.dmg * dmgMult;
      spawnHitFX(impact);
      showHitmarker();
      if (bestTarget.hp <= 0) explodeBarrel(bestTarget);
    } else if (bestType === 'remote') {
      spawnHitFX(impact);
      showHitmarker();
      playSynth('hit');
      if (mode === 'online' && socket && socket.connected && worldConfig.pvp) {
        socket.emit('hit', { targetId: bestTargetId, damage: w.dmg * dmgMult });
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

function disposeTransientMesh(mesh) {
  if (!mesh) return;
  scene.remove(mesh);
  mesh.geometry?.dispose();
  if (Array.isArray(mesh.material)) {
    for (const material of mesh.material) material?.dispose();
  } else {
    mesh.material?.dispose();
  }
}

function disposeTransientObject(root) {
  if (!root) return;
  scene.remove(root);
  root.traverse(child => {
    child.geometry?.dispose();
    if (Array.isArray(child.material)) {
      for (const material of child.material) material?.dispose();
    } else {
      child.material?.dispose();
    }
  });
}

function updateTracersAndParticles(dt) {
  updateVehicleSurfaceEffectObjects(dt);
  for (let i = tracers.length - 1; i >= 0; i--) {
    const tracer = tracers[i];
    tracer.life -= dt;
    if (tracer.life <= 0) {
      disposeTransientMesh(tracer.mesh);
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
      disposeTransientMesh(p.mesh);
      particles.splice(i, 1);
    }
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
    if (c.life <= 0) {
      disposeTransientMesh(c.mesh);
      casings.splice(i, 1);
    }
  }
  if (localPlayer && localPlayer.shootCooldown > 0) localPlayer.shootCooldown -= dt;
}

// ================= ABILITY =================
function useAbility() {
  if (dead || inVehicle) return;
  if (abilityCooldown > 0) {
    showToast(`Ability cooldown ${Math.ceil(abilityCooldown)}s`);
    return;
  }
  const spec = CHARACTERS[selectedCharacter] || CHARACTERS.jett;
  abilityCooldown = spec.cooldown;
  abilityActiveTimer = 0;
  abilityType = spec.special;
  playSynth('ability');

  if (spec.special === 'jett') {
    // Blade Storm: dash ke depan + tebasan 360°
    const fwd = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    localRig.root.position.addScaledVector(fwd, 9);
    abilityActiveTimer = 0.5;
    showToast('⚔️ Blade Storm!');
    addBladeSlashFX(localRig.root.position.clone().add(new THREE.Vector3(0, 1.1, 0)));

    // Damage sekitar 9m
    const pos = localRig.root.position;
    npcs.forEach(n => {
      if (!n.alive) return;
      if (n.rig.root.position.distanceTo(pos) < 9) {
        n.hp -= 55;
        if (n.hp <= 0) killNPC(n, n.rig.root.position.clone().sub(pos).normalize(), 10);
      }
    });
    policeOfficers.forEach(o => {
      if (!o.alive) return;
      if (o.rig.root.position.distanceTo(pos) < 9) {
        o.hp -= 55;
        if (o.hp <= 0) killOfficer(o, 10);
      }
    });
    if (mode === 'online' && socket?.connected) {
      socket.emit('useAbility', { ability: 'jett', x: pos.x, y: pos.y, z: pos.z });
      remotePlayers.forEach((rp, id) => {
        if (rp.group.position.distanceTo(pos) < 9 && worldConfig.pvp) {
          socket.emit('hit', { targetId: id, damage: 45 });
        }
      });
    }
  } else if (spec.special === 'ghost') {
    abilityActiveTimer = 4.0;
    localRig.root.traverse(o => {
      if (o.isMesh && o.material) {
        o.material.transparent = true;
        o.material.opacity = 0.25;
      }
    });
    showToast('👻 Silent Step (4s)');
  } else if (spec.special === 'tank') {
    abilityActiveTimer = 5.0;
    showToast('🛡️ Iron Skin (5s)');
  } else if (spec.special === 'runner') {
    abilityActiveTimer = 1.2;
    showToast('⚡ Sprint!');
  } else if (spec.special === 'medic') {
    hp = Math.min(maxHp, hp + 40);
    showToast('⚕️ +40 HP');
    updateHUD();
  }

  if (mode === 'online' && socket?.connected) {
    socket.emit('useAbility', { ability: spec.special });
  }
  updateHUD();
}

function addBladeSlashFX(pos) {
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(4.2, 0.08, 8, 32),
    new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.9 })
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.copy(pos);
  scene.add(ring);
  particles.push({
    mesh: ring,
    vel: new THREE.Vector3(0, 0, 0),
    life: 0.35,
    spin: 12,
    isSlash: true
  });
}

function updateAbility(dt) {
  if (abilityCooldown > 0) abilityCooldown = Math.max(0, abilityCooldown - dt);
  if (abilityActiveTimer > 0) {
    abilityActiveTimer -= dt;
    if (abilityActiveTimer <= 0) {
      if (abilityType === 'ghost') {
        localRig.root.traverse(o => {
          if (o.isMesh && o.material) {
            o.material.transparent = false;
            o.material.opacity = 1;
          }
        });
      }
      abilityType = null;
      abilityActiveTimer = 0;
    }
  }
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
  if (abilityActiveTimer > 0 && abilityType === 'tank') {
    dmg *= 0.3;
  }
  if (armor > 0) {
    const absorbed = Math.min(armor, dmg * 0.6);
    armor -= absorbed;
    dmg -= absorbed;
  }
  hp -= dmg;
  const vig = $('damage-vignette');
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
  $('death-overlay')?.classList.remove('hidden');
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
  policeUnits.forEach(p => disposeTransientObject(p.group));
  policeUnits = [];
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
  policeUnits.forEach(p => disposeTransientObject(p.group));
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

    const oRig = createRig({ character: 'ghost', shirt: 0x1f3a6e, pants: 0x111622, hair: 0x111111 });
    oRig.root.position.set(px + 2.2, 0, pz);
    scene.add(oRig.root);
    policeOfficers.push({ rig: oRig, hp: 70, alive: true, shootTimer: 1 + Math.random() });
  }
}

const wantedDirectionScratch = new THREE.Vector3();

function updateWanted(dt) {
  if (wantedLevel === 0) return;

  wantedTimer -= dt;
  if (wantedTimer <= 0) {
    wantedLevel--;
    wantedTimer = 25;
    if (wantedLevel === 0) {
      for (let i = 0; i < policeUnits.length; i++) {
        disposeTransientObject(policeUnits[i].group);
      }
      policeUnits = [];
      for (let i = 0; i < policeOfficers.length; i++) {
        const officer = policeOfficers[i];
        if (officer.alive) {
          ragdollifyRig(officer.rig, new THREE.Vector3(0, 1, 0), 4);
          officer.alive = false;
        }
      }
      policeOfficers = [];
      showToast('✅ Wanted hilang');
      updateHUD();
    } else {
      spawnPolice();
      updateHUD();
    }
  }

  const playerPos = inVehicle ? inVehicle.group.position : localRig.root.position;
  const playerX = playerPos.x;
  const playerZ = playerPos.z;

  for (let i = 0; i < policeUnits.length; i++) {
    const p = policeUnits[i];
    p.flashTimer += dt;
    if (p.flashTimer > 0.25) {
      p.flashTimer = 0;
      const tmp = p.sirenL.material.color.getHex();
      p.sirenL.material.color.setHex(p.sirenR.material.color.getHex());
      p.sirenR.material.color.setHex(tmp);
    }
    const dx = playerX - p.group.position.x;
    const dz = playerZ - p.group.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 4) {
      const invDist = 1 / dist;
      const dirX = dx * invDist;
      const dirZ = dz * invDist;
      p.group.position.x += dirX * p.speed * dt;
      p.group.position.z += dirZ * p.speed * dt;
      p.group.rotation.y = Math.atan2(dirX, dirZ);
    }
    if (dist < 4.2 && !dead) {
      const invDist = dist > 0 ? 1 / dist : 0;
      damageLocalPlayer(14 * dt, wantedDirectionScratch.set(dx * invDist, 0, dz * invDist));
    }
  }

  for (let i = 0; i < policeOfficers.length; i++) {
    const o = policeOfficers[i];
    if (!o.alive) continue;
    const dx = playerX - o.rig.root.position.x;
    const dz = playerZ - o.rig.root.position.z;
    const dist = Math.hypot(dx, dz);
    const dirX = dist > 0 ? dx / dist : 0;
    const dirZ = dist > 0 ? dz / dist : 0;
    if (dist > 16) {
      o.rig.root.position.x += dirX * 5.2 * dt;
      o.rig.root.position.z += dirZ * 5.2 * dt;
      o.rig.root.rotation.y = Math.atan2(dirX, dirZ);
      animateRigWalk(o.rig, dt, 5.2, false);
    } else {
      o.rig.root.rotation.y = Math.atan2(dirX, dirZ);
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
  }
}

// ================= MISSIONS BY MODE =================
const STORY_MISSIONS = [
  { id: 's1', name: 'Bab 1: Kedatangan di Hillside', story: 'Kamu baru tiba di kota bukit. Temui kontak di titik hijau untuk memulai.', type: 'reach', target: new THREE.Vector3(45, 0, 20), reward: 600, radius: 5 },
  { id: 's2', name: 'Bab 2: Pengiriman Rahasia', story: 'Ambil paket dari gedung merah dan bawa ke perlintasan kereta.', type: 'reach', target: new THREE.Vector3(-70, 0, 60), reward: 900, radius: 6 },
  { id: 's3', name: 'Bab 3: Sapu Bersih', story: 'Geng jalanan mengganggu distrik. Hajar 4 NPC.', type: 'kill', count: 4, reward: 1400 },
  { id: 's4', name: 'Bab 4: Ledakan Pabrik', story: 'Ledakkan 3 barrel bahan bakar untuk menghentikan operasi.', type: 'barrels', count: 3, reward: 1800 },
  { id: 's5', name: 'Bab 5: Pelarian Akhir', story: 'Kabur ke zona aman di utara kota!', type: 'reach', target: new THREE.Vector3(20, 0, 140), reward: 3000, radius: 8 }
];

const FREE_MISSIONS = [
  { id: 'f1', name: 'Antar Paket', type: 'reach', target: new THREE.Vector3(60, 0, 20), reward: 500, radius: 5 },
  { id: 'f2', name: 'Checkpoint Kota', type: 'reach', target: new THREE.Vector3(-70, 0, -30), reward: 800, radius: 6 },
  { id: 'f3', name: 'Buru 3 NPC', type: 'kill', count: 3, reward: 1200 },
  { id: 'f4', name: 'Ledakkan 2 Barrel', type: 'barrels', count: 2, reward: 1500 },
  { id: 'f5', name: 'Zona Akhir', type: 'reach', target: new THREE.Vector3(-120, 0, 100), reward: 2200, radius: 8 }
];

const SANDBOX_MISSIONS = [
  { id: 'sb1', name: 'Sandbox: Jelajahi Kota', type: 'reach', target: new THREE.Vector3(50, 0, 50), reward: 1000, radius: 12 },
  { id: 'sb2', name: 'Sandbox: Bebas Bereksperimen', type: 'kill', count: 2, reward: 1000 }
];

const MODE_DEFINITIONS = Object.freeze({
  free: Object.freeze({ label: 'Free Roam', description: 'Jelajahi kota, temukan lokasi, dan selesaikan aktivitas dengan ritme sendiri.' }),
  storyline: Object.freeze({ label: 'Storyline', description: 'Ikuti urutan cerita, checkpoint, dan dialog yang sudah tersedia.' }),
  sandbox: Object.freeze({ label: 'Sandbox', description: 'Jelajahi dunia dan coba fitur lingkungan dalam sesi bebas.' }),
  explore: Object.freeze({ label: 'Explorer', description: 'Selesaikan empat checkpoint penjelajahan dan temukan lokasi di setiap map.' })
});
const EXPLORATION_MISSION_DEFS = Object.freeze([
  Object.freeze({ id: 'ex1', name: 'Kunjungi area utara', offset: -84, reward: 250, radius: 8 }),
  Object.freeze({ id: 'ex2', name: 'Jelajahi jalan penghubung', offset: -42, reward: 250, radius: 8 }),
  Object.freeze({ id: 'ex3', name: 'Temukan pusat distrik', offset: 42, reward: 250, radius: 8 }),
  Object.freeze({ id: 'ex4', name: 'Capai area selatan', offset: 84, reward: 250, radius: 8 })
]);

function isValidGameMode(modeId) {
  return Object.prototype.hasOwnProperty.call(MODE_DEFINITIONS, modeId);
}

function getActiveMissions() {
  if (worldConfig.mode === 'storyline') return STORY_MISSIONS;
  if (worldConfig.mode === 'sandbox') return SANDBOX_MISSIONS;
  if (worldConfig.mode === 'explore') {
    const axis = COURIER_CONTRACT_PROFILES[worldConfig.mapId]?.axis || 'z';
    return EXPLORATION_MISSION_DEFS.map(item => ({
      id: item.id,
      name: item.name,
      type: 'reach',
      target: new THREE.Vector3(axis === 'x' ? item.offset : 0, 0, axis === 'z' ? item.offset : 0),
      reward: item.reward,
      radius: item.radius
    }));
  }
  return FREE_MISSIONS;
}

function getMissionProgressScope(mapId = worldConfig.mapId, modeId = worldConfig.mode) {
  return String(mapId || 'hillside') + ':' + String(modeId || 'free');
}

function getCompletedMissionIds(mapId = worldConfig.mapId, modeId = worldConfig.mode) {
  return missionProgress[getMissionProgressScope(mapId, modeId)] || [];
}

function getMenuProgressSnapshot() {
  const missionSets = { free: FREE_MISSIONS, storyline: STORY_MISSIONS, sandbox: SANDBOX_MISSIONS, explore: EXPLORATION_MISSION_DEFS };
  return Object.entries(MAPS).map(([mapId, map]) => {
    const modeProgress = Object.entries(missionSets).map(([modeId, missions]) => {
      const completed = getCompletedMissionIds(mapId, modeId);
      return { modeId, completed: missions.filter(mission => completed.includes(mission.id)).length, total: missions.length };
    });
    return {
      mapId, name: map.name,
      discoveriesFound: Array.isArray(discoveries[mapId]) ? discoveries[mapId].length : 0,
      discoveriesTotal: DISCOVERY_OFFSETS.length,
      modeProgress,
      bestDrivingTime: Number.isFinite(drivingTrialRecords[mapId]) ? drivingTrialRecords[mapId] : null,
      bestCourierTime: Number.isFinite(courierRecords[mapId]) ? courierRecords[mapId] : null
    };
  });
}

function saveMissionProgress() {
  try { localStorage.setItem(MISSION_PROGRESS_KEY, JSON.stringify(missionProgress)); } catch {}
}

function recordMissionCompletion(missionId, mapId = worldConfig.mapId, modeId = worldConfig.mode) {
  const knownMission = [...STORY_MISSIONS, ...FREE_MISSIONS, ...SANDBOX_MISSIONS, ...EXPLORATION_MISSION_DEFS]
    .some(mission => mission.id === missionId);
  if (!knownMission) return false;
  const scope = getMissionProgressScope(mapId, modeId);
  const completed = missionProgress[scope] || [];
  if (completed.includes(missionId)) return false;
  missionProgress[scope] = [...completed, missionId];
  saveMissionProgress();
  return true;
}

function getNextMissionIndex(startIndex, list, completed = getCompletedMissionIds()) {
  if (!Array.isArray(list)) return 0;
  let index = Math.max(0, Math.floor(Number(startIndex) || 0));
  while (index < list.length && completed.includes(list[index]?.id)) index++;
  return Math.min(index, list.length);
}

function startMission(index = 0) {
  clearMissionMarkers();
  const list = getActiveMissions();
  index = getNextMissionIndex(index, list);
  if (index >= list.length) {
    currentMission = null;
    showToast('👑 Semua misi selesai!');
    updateHUD();
    return;
  }
  currentMission = { ...list[index], index };
  if (currentMission.type === 'kill') currentMission.kills = 0;
  if (currentMission.type === 'barrels') currentMission.barrelCount = 0;

  if (currentMission.story) {
    showStoryDialog(currentMission.name, currentMission.story);
  }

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

function showStoryDialog(title, text) {
  const ov = $('story-overlay');
  if (!ov) return;
  ov.innerHTML = `<div class="story-box">
    <h2>📖 ${title}</h2>
    <p>${text}</p>
    <button class="btn-main" id="story-ok">Lanjutkan</button>
  </div>`;
  ov.classList.remove('hidden');
  $('story-ok')?.addEventListener('click', () => {
    ov.classList.add('hidden');
    if (document.pointerLockElement == null && !isTouchDevice) {
      renderer.domElement.requestPointerLock?.();
    }
  });
}

function clearMissionMarkers() {
  missionMarkers.forEach(marker => disposeTransientMesh(marker));
  missionMarkers = [];
}

function completeMission() {
  if (!currentMission) return;
  money += currentMission.reward;
  recordMissionCompletion(currentMission.id);
  showToast(`✅ Misi selesai! +${currentMission.reward}`);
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

function getCourierContractProfile(mapId = worldConfig.mapId) {
  return COURIER_CONTRACT_PROFILES[mapId] || COURIER_CONTRACT_PROFILES.hillside;
}

function formatCourierTime(seconds) {
  const safeSeconds = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalCentiseconds = Math.round(safeSeconds * 100);
  const minutes = Math.floor(totalCentiseconds / 6000);
  const secondsWithinMinute = Math.floor((totalCentiseconds % 6000) / 100);
  const centiseconds = String(totalCentiseconds % 100).padStart(2, '0');
  const secondsText = minutes > 0
    ? String(secondsWithinMinute).padStart(2, '0') + '.' + centiseconds
    : secondsWithinMinute + '.' + centiseconds;
  return minutes > 0 ? minutes + ':' + secondsText : secondsText;
}

function advanceCourierContractStage(contract, playerX, playerZ) {
  if (!contract || contract.status !== 'active'
    || ![playerX, playerZ].every(Number.isFinite)) return false;
  const target = contract.stage === 'pickup'
    ? contract.profile?.pickup : contract.profile?.delivery;
  if (!target) return false;
  if (Math.hypot(playerX - target.x, playerZ - target.z) > contract.profile.radius) return false;
  if (contract.stage === 'pickup') {
    contract.stage = 'delivery';
    return 'picked-up';
  }
  if (contract.stage === 'delivery') {
    contract.status = 'complete';
    return 'delivered';
  }
  return false;
}

function clearCourierContractMarkers() {
  courierContractMarkers.forEach(marker => disposeTransientMesh(marker));
  courierContractMarkers = [];
}

function removeCourierCargo() {
  if (!courierCargo) return;
  if (courierCargo.parent) courierCargo.parent.remove(courierCargo);
  disposeTransientObject(courierCargo);
  courierCargo = null;
}

function attachCourierCargo(vehicle) {
  if (!vehicle?.group) return false;
  if (!courierCargo) {
    const packageGroup = new THREE.Group();
    packageGroup.name = 'ambox-courier-package';
    const cardboard = new THREE.MeshStandardMaterial({
      color: 0xb88758, roughness: 0.9, metalness: 0.02
    });
    const tape = new THREE.MeshStandardMaterial({
      color: 0xe4cf8d, roughness: 0.86, metalness: 0.02
    });
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.5, 0.58), cardboard);
    box.castShadow = true;
    box.receiveShadow = true;
    packageGroup.add(box);
    const verticalTape = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.505, 0.585), tape);
    packageGroup.add(verticalTape);
    const topTape = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.025, 0.13), tape);
    topTape.position.y = 0.255;
    packageGroup.add(topTape);
    courierCargo = packageGroup;
  }
  if (courierCargo.parent) courierCargo.parent.remove(courierCargo);
  vehicle.group.add(courierCargo);
  // Keep the parcel on the rear deck so the first-person driver view stays clear.
  courierCargo.position.set(0, 1.72, -1.62);
  courierCargo.rotation.set(0, 0, 0);
  return true;
}

function showCourierContractTarget() {
  clearCourierContractMarkers();
  if (!activeCourierContract || activeCourierContract.status !== 'active') return;
  const isPickup = activeCourierContract.stage === 'pickup';
  const target = isPickup
    ? activeCourierContract.profile.pickup : activeCourierContract.profile.delivery;
  const color = isPickup ? 0x6ad9a7 : 0xffc857;

  const ground = new THREE.Mesh(
    new THREE.CylinderGeometry(4.1, 4.1, 0.12, 28),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.28, depthWrite: false })
  );
  ground.position.set(target.x, 0.08, target.z);
  ground.name = isPickup ? 'courier-pickup-ground' : 'courier-delivery-ground';
  scene.add(ground);

  const gate = new THREE.Mesh(
    new THREE.TorusGeometry(3.2, 0.22, 8, 28),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 })
  );
  gate.position.set(target.x, 2.7, target.z);
  gate.name = isPickup ? 'courier-pickup-gate' : 'courier-delivery-gate';
  gate.rotation.y = activeCourierContract.profile.axis === 'x' ? Math.PI / 2 : 0;
  scene.add(gate);

  if (isPickup) {
    const parcel = new THREE.Mesh(
      new THREE.BoxGeometry(0.72, 0.58, 0.64),
      new THREE.MeshStandardMaterial({ color: 0xb88758, roughness: 0.9 })
    );
    parcel.position.set(target.x, 0.42, target.z);
    parcel.name = 'courier-pickup-parcel';
    parcel.castShadow = true;
    scene.add(parcel);
    courierContractMarkers.push(ground, gate, parcel);
  } else {
    courierContractMarkers.push(ground, gate);
  }
}

function saveCourierRecord(mapId, elapsed) {
  const previous = courierRecords[mapId];
  const isRecord = !Number.isFinite(previous) || elapsed < previous;
  if (isRecord) {
    courierRecords[mapId] = elapsed;
    try {
      localStorage.setItem(COURIER_RECORDS_KEY, JSON.stringify(courierRecords));
    } catch {}
  }
  return { isRecord, bestTime: courierRecords[mapId] };
}

function startCourierContract() {
  if (!gameStarted || mode === 'online') {
    showToast(mode === 'online'
      ? 'Kontrak kurir tersedia di mode offline'
      : 'Mulai permainan terlebih dahulu');
    return false;
  }
  if (!inVehicle) {
    showToast('Masuk kendaraan untuk mengambil kontrak kurir');
    return false;
  }
  if (activeDrivingTrial?.status === 'active') {
    showToast('Selesaikan atau batalkan Rute Berkendara terlebih dahulu');
    return false;
  }

  clearCourierContractMarkers();
  removeCourierCargo();
  const profile = getCourierContractProfile();
  activeCourierContract = {
    profile, stage: 'pickup', elapsed: 0, status: 'active',
    startedAt: performance.now()
  };
  showCourierContractTarget();
  showToast(profile.name + ' dimulai — ambil paket yang ditandai hijau');
  updateHUD();
  return true;
}

function cancelCourierContract() {
  if (!activeCourierContract || activeCourierContract.status !== 'active') return false;
  clearCourierContractMarkers();
  removeCourierCargo();
  activeCourierContract = null;
  showToast('Kontrak kurir dibatalkan');
  updateHUD();
  return true;
}

function resetCourierContractForWorldChange() {
  const hadActiveContract = activeCourierContract?.status === 'active';
  clearCourierContractMarkers();
  removeCourierCargo();
  activeCourierContract = null;
  return hadActiveContract;
}

function completeCourierContract() {
  if (!activeCourierContract || activeCourierContract.status !== 'complete'
    || activeCourierContract.rewardGranted) return;
  const contract = activeCourierContract;
  contract.rewardGranted = true;
  const record = saveCourierRecord(contract.profile.id, contract.elapsed);
  const timeBonus = contract.elapsed <= contract.profile.bonusLimit
    ? contract.profile.timeBonus : 0;
  contract.status = 'complete';
  contract.bestTime = record.bestTime;
  contract.isRecord = record.isRecord;
  contract.timeBonus = timeBonus;
  contract.reward = contract.profile.reward + timeBonus;
  clearCourierContractMarkers();
  removeCourierCargo();
  money += contract.reward;
  if (!suppressCourierPersistenceForTest) saveUserProgress();
  showToast(
    'Paket terkirim: ' + formatCourierTime(contract.elapsed)
    + (record.isRecord ? ' — rekor baru' : '')
    + ' | +' + contract.reward
  );
  updateHUD();
}

function findDiscovery(mapId, x, z) {
  const axis = COURIER_CONTRACT_PROFILES[mapId]?.axis;
  if (!axis) return -1;
  return DISCOVERY_OFFSETS.findIndex(offset =>
    Math.hypot(x - (axis === 'x' ? offset : 0), z - (axis === 'z' ? offset : 0)) <= DISCOVERY_RADIUS);
}

function buildDiscoveryMarkers(mapId) {
  discoveryMarkers = [];
  const profile = COURIER_CONTRACT_PROFILES[mapId];
  if (!profile || !worldGroup) return;
  const color = mapId === 'hillside' ? 0x82e6a8 : mapId === 'railway' ? 0xf2c36d : 0x83b8ff;
  const found = new Set(discoveries[mapId] || []);

  for (let index = 0; index < DISCOVERY_OFFSETS.length; index++) {
    const offset = DISCOVERY_OFFSETS[index];
    const marker = new THREE.Group();
    marker.name = 'ambox-discovery-' + mapId + '-' + index;
    marker.userData.discoveryIndex = index;
    marker.position.set(profile.axis === 'x' ? offset : 0, 0, profile.axis === 'z' ? offset : 0);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.05, 0.105, 7, 24),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.16;
    marker.add(ring);

    const beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.14, 2.25, 8),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.58, depthWrite: false })
    );
    beacon.position.y = 1.25;
    marker.add(beacon);

    const crown = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.42, 0),
      new THREE.MeshStandardMaterial({
        color: 0xffffff, emissive: color, emissiveIntensity: 1.25,
        metalness: 0.18, roughness: 0.3
      })
    );
    crown.position.y = 2.55;
    marker.add(crown);

    marker.visible = !found.has(index);
    worldGroup.add(marker);
    discoveryMarkers.push(marker);
  }
}

function recordDiscovery(mapId, index) {
  if (!Object.prototype.hasOwnProperty.call(COURIER_CONTRACT_PROFILES, mapId)
    || !Number.isInteger(index) || index < 0 || index >= DISCOVERY_OFFSETS.length) return false;
  const found = discoveries[mapId] || [];
  if (found.includes(index)) return false;
  discoveries[mapId] = [...found, index].sort((a, b) => a - b);
  try { localStorage.setItem(DISCOVERY_KEY, JSON.stringify(discoveries)); } catch {}
  if (mapId === worldConfig.mapId) {
    const marker = discoveryMarkers[index];
    if (marker) marker.visible = false;
  }
  return true;
}

function updateDiscovery() {
  if (mode !== 'local' || downtownInteriorActive) return;
  const position = inVehicle?.group?.position || localRig?.root?.position;
  if (!position) return;
  const mapId = worldConfig.mapId;
  const index = findDiscovery(mapId, position.x, position.z);
  if (index < 0 || !recordDiscovery(mapId, index)) return;
  const count = discoveries[mapId]?.length || 0;
  showToast('Lokasi ditemukan ' + count + '/' + DISCOVERY_OFFSETS.length);
  updateHUD();
}

function updateCourierContract(dt) {
  if (!activeCourierContract || activeCourierContract.status !== 'active') return;
  if (!Number.isFinite(dt) || dt <= 0) return;
  activeCourierContract.elapsed += Math.min(dt, 0.25);
  // Time keeps running if the driver steps out; checkpoint checks wait for a vehicle.
  if (!inVehicle?.group?.position) return;
  const position = inVehicle.group.position;
  const progress = advanceCourierContractStage(activeCourierContract, position.x, position.z);
  if (progress === 'picked-up') {
    attachCourierCargo(inVehicle);
    showCourierContractTarget();
    showToast('Paket diambil — antar ke tujuan berwarna kuning');
    updateHUD();
  } else if (progress === 'delivered') {
    completeCourierContract();
  }
}

function getDrivingTrialProfile(mapId = worldConfig.mapId) {
  return DRIVING_TRIAL_PROFILES[mapId] || DRIVING_TRIAL_PROFILES.hillside;
}

function formatDrivingTrialTime(seconds) {
  const safeSeconds = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalCentiseconds = Math.round(safeSeconds * 100);
  const minutes = Math.floor(totalCentiseconds / 6000);
  const secondsWithinMinute = Math.floor((totalCentiseconds % 6000) / 100);
  const centiseconds = String(totalCentiseconds % 100).padStart(2, '0');
  const secondsText = minutes > 0
    ? String(secondsWithinMinute).padStart(2, '0') + '.' + centiseconds
    : secondsWithinMinute + '.' + centiseconds;
  return minutes > 0 ? minutes + ':' + secondsText : secondsText;
}

function advanceDrivingTrialCheckpoint(trial, playerX, playerZ) {
  if (!trial || trial.status !== 'active'
    || ![playerX, playerZ].every(Number.isFinite)) return false;
  const checkpoint = trial.profile?.checkpoints?.[trial.checkpointIndex];
  if (!checkpoint) return false;
  const distance = Math.hypot(playerX - checkpoint.x, playerZ - checkpoint.z);
  if (distance > trial.profile.radius) return false;
  trial.checkpointIndex += 1;
  return true;
}

function clearDrivingTrialMarkers() {
  drivingTrialMarkers.forEach(marker => disposeTransientMesh(marker));
  drivingTrialMarkers = [];
}

function resetDrivingTrialForWorldChange() {
  const hadActiveTrial = activeDrivingTrial?.status === 'active';
  clearDrivingTrialMarkers();
  activeDrivingTrial = null;
  return hadActiveTrial;
}

function showDrivingTrialCheckpoint() {
  clearDrivingTrialMarkers();
  if (!activeDrivingTrial || activeDrivingTrial.status !== 'active') return;
  const checkpoint = activeDrivingTrial.profile.checkpoints[activeDrivingTrial.checkpointIndex];
  if (!checkpoint) return;

  const ground = new THREE.Mesh(
    new THREE.CylinderGeometry(5.1, 5.1, 0.12, 32),
    new THREE.MeshBasicMaterial({ color: 0xffc857, transparent: true, opacity: 0.28, depthWrite: false })
  );
  ground.position.set(checkpoint.x, 0.08, checkpoint.z);
  ground.name = 'driving-trial-ground';
  scene.add(ground);

  const gate = new THREE.Mesh(
    new THREE.TorusGeometry(4.5, 0.24, 8, 32),
    new THREE.MeshBasicMaterial({ color: 0xffd36b, transparent: true, opacity: 0.95 })
  );
  gate.position.set(checkpoint.x, 3.4, checkpoint.z);
  gate.rotation.y = activeDrivingTrial.profile.axis === 'x' ? Math.PI / 2 : 0;
  gate.name = 'driving-trial-gate';
  scene.add(gate);
  drivingTrialMarkers.push(ground, gate);
}

function saveDrivingTrialRecord(mapId, elapsed) {
  const previous = drivingTrialRecords[mapId];
  const isRecord = !Number.isFinite(previous) || elapsed < previous;
  if (isRecord) {
    drivingTrialRecords[mapId] = elapsed;
    try {
      localStorage.setItem(DRIVING_TRIAL_RECORDS_KEY, JSON.stringify(drivingTrialRecords));
    } catch {}
  }
  return {
    isRecord,
    bestTime: drivingTrialRecords[mapId]
  };
}

function startDrivingTrial() {
  if (!gameStarted || mode === 'online') {
    showToast(mode === 'online'
      ? 'Rute berkendara tersedia di mode offline'
      : 'Mulai permainan terlebih dahulu');
    return false;
  }
  if (!inVehicle) {
    showToast('Masuk kendaraan untuk memulai rute');
    return false;
  }
  if (activeCourierContract?.status === 'active') {
    showToast('Selesaikan atau batalkan kontrak kurir terlebih dahulu');
    return false;
  }

  clearDrivingTrialMarkers();
  const profile = getDrivingTrialProfile();
  activeDrivingTrial = {
    profile,
    checkpointIndex: 0,
    elapsed: 0,
    status: 'active',
    startedAt: performance.now()
  };
  showDrivingTrialCheckpoint();
  showToast(profile.name + ' dimulai — lewati 4 checkpoint');
  updateHUD();
  return true;
}

function cancelDrivingTrial() {
  if (!activeDrivingTrial || activeDrivingTrial.status !== 'active') return false;
  clearDrivingTrialMarkers();
  activeDrivingTrial = null;
  showToast('Rute berkendara dibatalkan');
  updateHUD();
  return true;
}

function completeDrivingTrial() {
  if (!activeDrivingTrial || activeDrivingTrial.status !== 'active') return;
  const trial = activeDrivingTrial;
  const result = saveDrivingTrialRecord(trial.profile.id, trial.elapsed);
  trial.status = 'complete';
  trial.isRecord = result.isRecord;
  trial.bestTime = result.bestTime;
  clearDrivingTrialMarkers();
  money += trial.profile.reward;
  if (!suppressDrivingTrialPersistenceForTest) saveUserProgress();
  showToast(
    'Rute selesai: ' + formatDrivingTrialTime(trial.elapsed)
    + (result.isRecord ? ' — rekor baru' : '')
    + ' | +' + trial.profile.reward
  );
  updateHUD();
}

function updateDrivingTrial(dt) {
  if (!activeDrivingTrial || activeDrivingTrial.status !== 'active') return;
  if (!inVehicle?.group?.position || !Number.isFinite(dt) || dt <= 0) return;

  activeDrivingTrial.elapsed += Math.min(dt, 0.05);
  const position = inVehicle.group.position;
  if (!advanceDrivingTrialCheckpoint(activeDrivingTrial, position.x, position.z)) return;

  if (activeDrivingTrial.checkpointIndex >= activeDrivingTrial.profile.checkpoints.length) {
    completeDrivingTrial();
  } else {
    showDrivingTrialCheckpoint();
    updateHUD();
  }
}

// ================= HUD & MINIMAP =================
function updateHUD() {
  const w = getCurrentWeapon();
  const moneyEl = $('money');
  if (moneyEl) moneyEl.textContent = '$' + money;
  const hpText = $('hp-text');
  const hpFill = $('hp-fill');
  if (hpText) hpText.textContent = `HP ${Math.max(0, Math.round(hp))}/${maxHp}`;
  if (hpFill) hpFill.style.width = `${Math.max(0, (hp / maxHp) * 100)}%`;

  const ammoEl = $('ammo');
  if (ammoEl) ammoEl.textContent = reloading ? '↻ Reload...' : `🔫 ${w.ammo} / ${w.reserve}`;

  const wantedEl = $('wanted');
  if (wantedEl) wantedEl.textContent = '⭐ ' + wantedLevel;

  const wName = $('weapon-name');
  if (wName) wName.textContent = w.name + (adsActive ? ' [ADS]' : '');

  const charBadge = $('character-badge');
  const charSpec = CHARACTERS[selectedCharacter] || CHARACTERS.jett;
  if (charBadge) charBadge.textContent = `${charSpec.icon} ${charSpec.name}`;

  const abBadge = $('ability-badge');
  if (abBadge) {
    abBadge.classList.remove('active', 'cooldown');
    if (abilityCooldown > 0) {
      abBadge.textContent = `✨ CD ${Math.ceil(abilityCooldown)}s`;
      abBadge.classList.add('cooldown');
    } else if (abilityActiveTimer > 0) {
      abBadge.textContent = `✨ ${charSpec.ability} AKTIF`;
      abBadge.classList.add('active');
    } else {
      abBadge.textContent = `✨ ${charSpec.ability} (Q)`;
    }
  }

  const playersEl = $('players');
  if (playersEl) playersEl.textContent = 'Pemain: ' + (1 + remotePlayers.size);

  const roomEl = $('hud-room-info');
  if (roomEl) {
    if (currentRoomInfo) {
      roomEl.textContent = `🏠 ${currentRoomInfo.name} [${currentRoomInfo.code}] • ${(worldConfig.mapId || 'hillside').toUpperCase()} • ${worldConfig.mode.toUpperCase()}`;
    } else {
      roomEl.textContent = mode === 'online' ? '🌐 Global Online' : '🎮 Offline Mode';
    }
  }

  const missionBar = $('mission-bar');
  if (missionBar) {
    if (activeDrivingTrial?.status === 'active') {
      const profile = activeDrivingTrial.profile;
      const progress = activeDrivingTrial.checkpointIndex + 1;
      const vehicleHint = inVehicle ? '' : ' | masuk kendaraan untuk lanjut';
      missionBar.textContent = profile.name + ' | Checkpoint ' + progress + '/' + profile.checkpoints.length
        + ' | ' + formatDrivingTrialTime(activeDrivingTrial.elapsed) + vehicleHint;
    } else if (activeDrivingTrial?.status === 'complete') {
      missionBar.textContent = activeDrivingTrial.profile.name + ' selesai | '
        + formatDrivingTrialTime(activeDrivingTrial.elapsed)
        + ' | Rekor: ' + formatDrivingTrialTime(activeDrivingTrial.bestTime);
    } else if (currentMission) {
      let extra = '';
      if (currentMission.type === 'kill') extra = ` (${currentMission.kills || 0}/${currentMission.count})`;
      if (currentMission.type === 'barrels') extra = ` (${currentMission.barrelCount || 0}/${currentMission.count})`;
      const list = getActiveMissions();
      const completedCount = getCompletedMissionIds().filter(id => list.some(mission => mission.id === id)).length;
      missionBar.textContent = `🎯 ${completedCount}/${list.length} | ${currentMission.name}${extra} (+${currentMission.reward})`;
    } else {
      const list = getActiveMissions();
      const completedCount = getCompletedMissionIds().filter(id => list.some(mission => mission.id === id)).length;
      missionBar.textContent = 'Semua misi selesai! (' + completedCount + '/' + list.length + ')';
    }
  }

  const drivingTrialButton = $('btn-driving-trial');
  if (drivingTrialButton) {
    drivingTrialButton.textContent = activeDrivingTrial?.status === 'active'
      ? 'Batalkan Rute' : activeDrivingTrial?.status === 'complete' ? 'Ulangi Rute' : 'Rute';
  }
  const discoveryBar = $('discovery-bar');
  if (discoveryBar) {
    const foundCount = (discoveries[worldConfig.mapId] || []).length;
    discoveryBar.textContent = 'Eksplorasi ' + foundCount + '/' + DISCOVERY_OFFSETS.length;
    discoveryBar.classList.toggle('complete', foundCount === DISCOVERY_OFFSETS.length);
    discoveryBar.classList.toggle('hidden', !gameStarted || mode !== 'local');
  }

  const courierBar = $('courier-bar');
  if (courierBar) {
    if (!activeCourierContract) {
      courierBar.classList.add('hidden');
      courierBar.textContent = '';
    } else {
      courierBar.classList.remove('hidden');
      const contract = activeCourierContract;
      if (contract.status === 'active') {
        const stage = contract.stage === 'pickup' ? 'Ambil paket' : 'Antarkan paket';
        const remaining = Math.max(0, contract.profile.bonusLimit - contract.elapsed);
        courierBar.textContent = contract.profile.name + ' | ' + stage
          + ' | ' + formatCourierTime(contract.elapsed)
          + ' | Bonus cepat: ' + formatCourierTime(remaining);
      } else if (contract.status === 'complete') {
        courierBar.textContent = contract.profile.name + ' selesai | '
          + formatCourierTime(contract.elapsed)
          + ' | Rekor: ' + formatCourierTime(contract.bestTime);
      }
    }
  }

  const courierButton = $('btn-courier-contract');
  if (courierButton) {
    courierButton.textContent = activeCourierContract?.status === 'active'
      ? 'Batalkan Kurir'
      : activeCourierContract?.status === 'complete' ? 'Ulangi Kurir' : 'Kurir';
  }

  const hint = $('hint');
  const interactButton = $('btn-interact');
  const nearInterior = getDowntownInteriorInteraction();
  if (interactButton) {
    interactButton.style.display = isTouchDevice && nearInterior ? 'block' : 'none';
    interactButton.textContent = downtownInteriorActive ? 'KELUAR' : 'MASUK';
  }
  if (hint) {
    if (isTouchDevice) {
      hint.textContent = downtownInteriorActive
        ? 'Interior ' + mapInteriorName + ' | tombol KELUAR untuk kembali ke jalan'
        : nearInterior ? 'Dekati pintu ' + mapInteriorName + ' | tekan MASUK'
        : inVehicle ? 'Joystick gas/setir | 🚗 keluar'
        : nearVehicle ? '🚗 naik mobil | 🔫 tembak | ✨ ability | ↻ reload'
        : 'Geser layar lihat | 🔫 tembak | ✨ ability | 🎯 ADS';
    } else {
      hint.textContent = downtownInteriorActive
        ? 'Interior ' + mapInteriorName + ' | E keluar ke jalan | WASD bergerak'
        : nearInterior ? 'E masuk ke ' + mapInteriorName + ' | WASD bergerak'
        : inVehicle ? 'W/S gas/rem | A/D setir | F keluar | H klakson'
        : nearVehicle ? 'F masuk kendaraan | Klik tembak | Q ability | R reload | 1/2/3 senjata | B toko'
        : 'WASD gerak | Shift lari | Mouse lihat | Klik tembak | Q ability | R reload | F mobil | B toko';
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

  const axis = mode === 'local' && COURIER_CONTRACT_PROFILES[worldConfig.mapId]?.axis;
  if (axis) {
    const found = discoveries[worldConfig.mapId] || [];
    DISCOVERY_OFFSETS.forEach((offset, index) => {
      const x = w / 2 + ((axis === 'x' ? offset : 0) - center.x) * scale;
      const y = h / 2 + ((axis === 'z' ? offset : 0) - center.z) * scale;
      if (x < 4 || x > w - 4 || y < 4 || y > h - 4) return;
      ctx.fillStyle = found.includes(index) ? '#7a7f8a' : '#c77dff';
      ctx.fillRect(x - 3, y - 3, 6, 6);
    });
  }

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

// ================= MULTIPLAYER =================
function getReconnectRoomCode(gameStartedState, gameMode, roomInfo) {
  if (!gameStartedState || gameMode !== 'online' || typeof roomInfo?.code !== 'string') return null;
  const code = roomInfo.code.trim().toUpperCase();
  return /^[A-Z0-9]{6}$/.test(code) ? code : null;
}

async function connectSocket() {
  const statusEl = $('menu-status');
  if (socket && socket.connected) return socket;
  if (socket && socket.active) return socket;
  if (socketConnecting && !socket) {
    return new Promise(resolve => {
      const startedAt = Date.now();
      const waitForSocket = () => {
        if (socket) return resolve(socket);
        if (!socketConnecting || Date.now() - startedAt >= 10000) return resolve(null);
        setTimeout(waitForSocket, 25);
      };
      waitForSocket();
    });
  }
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
        code: '',
        character: selectedCharacter,
        carModel: selectedCar
      }
    });

    socket.on('connect', () => {
      socketConnecting = false;
      startPerformancePing();
      if (statusEl) {
        statusEl.textContent = '✅ Terhubung ke server online';
        setTimeout(() => statusEl.textContent = '', 1800);
      }
      if (currentUser?.username && currentUser?.sessionToken) {
        socket.emit('resumeProfile', {
          username: currentUser.username,
          sessionToken: currentUser.sessionToken
        });
      } else if (currentUser?.username && currentUser?.password) {
        const legacyPassword = decodeLegacyPassword(currentUser.password);
        if (legacyPassword) {
          socket.emit('authenticateProfile', {
            username: currentUser.username,
            password: legacyPassword,
            code: currentUser.code
          });
        }
      }
      socket.emit('setCharacter', { character: selectedCharacter });
      socket.emit('setCarModel', { carModel: selectedCar });
      const reconnectRoomCode = getReconnectRoomCode(gameStarted, mode, currentRoomInfo);
      if (reconnectRoomCode) socket.emit('joinWorld', { code: reconnectRoomCode });
      setRoomChatAvailability(false);
    });

    socket.on('disconnect', () => {
      stopPerformancePing();
      setRoomChatAvailability(false);
    });

    socket.on('connect_error', err => {
      socketConnecting = false;
      if (statusEl) statusEl.textContent = '❌ ' + err.message + ' — pakai Mode Lokal';
      showToast('Gagal online, cek backend Railway');
    });

    function renderRoomList(rooms) {
      const html = (!rooms || !rooms.length)
        ? '<div style="opacity:.7">Belum ada dunia aktif. Buat server baru di tab Map & Dunia.</div>'
        : rooms.map(r => `
          <div class="list-row">
            <div>
              <b>${escapeHTML(r.name)}</b>
              <span class="badge-mode"> ${escapeHTML(r.mode || 'free')}</span>
              <span class="badge-code"> ${escapeHTML(r.code)}</span><br>
              <small style="opacity:.75">Map:  ${escapeHTML(r.mapId || 'hillside')} •  ${Number(r.players)||0}/${Number(r.maxPlayers)||16} pemain • by  ${escapeHTML(r.creator || 'Host')}</small>
            </div>
            <button class="btn-sm" data-room="${escapeHTML(r.code)}">Masuk</button>
          </div>
        `).join('');

      [$('servers-list'), $('worlds-list')].forEach(el => {
        if (!el) return;
        el.innerHTML = html;
        el.querySelectorAll('[data-room]').forEach(btn => {
          btn.addEventListener('click', () => {
            openServerCodeModal(btn.dataset.room);
          });
        });
      });
    }

    socket.on('roomsList', renderRoomList);
    socket.on('worldsList', renderRoomList);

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
      showToast(`📨 ${escapeHTML(fromName)} (${escapeHTML(fromCode)}) mengundang ke Room [${roomCode}]`, 4500);
      const modal = $('invite-modal');
      if (modal) {
        modal.textContent = '';
        modal.innerHTML = `<div class="modal-box"><h3>📨 Undangan Server</h3>
          <p><b>${escapeHTML(fromName)}</b> (${escapeHTML(fromCode)}) mengajak masuk room <b>${escapeHTML(roomCode)}</b></p>
          <div class="row" style="margin-top:10px">
            <button class="btn-main" id="inv-accept">Gabung</button>
            <button class="btn-sm alt" id="inv-decline">Tolak</button>
          </div></div>`;
        modal.classList.remove('hidden');
        $('inv-accept')?.addEventListener('click', () => {
          modal.classList.add('hidden');
          window.__joinFriendRoom(roomCode);
        });
        $('inv-decline')?.addEventListener('click', () => modal.classList.add('hidden'));
      }
    });

    socket.on('worldCreated', world => {
      currentRoomInfo = world;
      showToast(`🌍 Dunia dibuat! Kode server: ${escapeHTML(world.code)}`, 4200);
      // Isi form dengan data dunia
      if ($('w-name')) $('w-name').value = world.name;
      if ($('w-code')) $('w-code').value = world.code;
      if ($('w-seed')) $('w-seed').value = world.seed;
      if ($('w-theme')) $('w-theme').value = world.theme;
      if ($('w-map')) $('w-map').value = world.mapId || 'hillside';
      if ($('w-mode')) $('w-mode').value = world.mode || 'free';
    });

    socket.on('roomJoined', world => {
      currentRoomInfo = world;
      setRoomChatAvailability(true);
      worldConfig = {
        ...worldConfig,
        code: world.code,
        name: world.name,
        seed: world.seed ?? 1337,
        theme: world.theme ?? 'sunset',
        mapId: world.mapId ?? 'hillside',
        density: world.density ?? 1,
        gravity: world.grav ?? 22,
        pvp: world.pvp !== false,
        cops: world.cops !== false,
        ragdoll: world.ragdoll !== false,
        mode: world.mode || 'free'
      };
      syncWorldMenuSelection(world);
      if (scene) {
        applyTheme(worldConfig.theme);
        buildWorld();
        // Load missions for the server's actual mode and map.
        startMission(0);
      }
      showToast(`🏠 Masuk server ${world.name} [${world.code}]`);
      updateHUD();
    });

    socket.on('joinError', msg => showToast('❌ ' + msg, 3500));
    socket.on('profileError', msg => {
      pendingAccountOperation = null;
      const message = String(msg || 'Profil tidak dapat diproses');
      if (/sesi (?:berakhir|akun tidak valid|akun berakhir)/i.test(message)) {
        clearRevokedAccountSession();
      }
      showToast('❌ ' + message, 3000);
    });
    socket.on('logoutComplete', () => {
      if (clearRevokedAccountSession()) {
        showToast('Sesi akun telah dicabut. Silakan login kembali.', 3500);
      }
    });
    socket.on('roomLeft', () => {
      currentRoomInfo = null;
      setRoomChatAvailability(false);
      renderRoomChatHistory([]);
    });
    socket.on('roomChatHistory', messages => renderRoomChatHistory(messages));
    socket.on('roomChatMessage', message => {
      appendRoomChatMessage(message);
      if (message?.senderId === socket.id && pendingRoomChatText === message.text) {
        pendingRoomChatText = null;
        if ($('room-chat-input')) $('room-chat-input').value = '';
        if ($('room-chat-send')) $('room-chat-send').disabled = false;
      }
    });
    socket.on('roomChatError', message => {
      pendingRoomChatText = null;
      if ($('room-chat-send')) $('room-chat-send').disabled = false;
      showToast(String(message || 'Pesan tidak dapat dikirim'), 3200);
    });
    socket.on('profileLoaded', prof => {
      if (!acceptServerProfile(prof)) {
        showToast('Sesi profil tidak dapat dipulihkan. Silakan login kembali.', 3500);
        return;
      }
      showToast('Profil dimuat: ' + prof.username);
    });
    socket.on('profileSaved', prof => {
      acceptServerProfile(prof);
    });

    socket.on('init', ({ id, players }) => {
      remotePlayers.forEach(rp => { disposeRemotePlayerLabel(rp); scene.remove(rp.rig.root); });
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
      if (rp) { disposeRemotePlayerLabel(rp); scene.remove(rp.rig.root); remotePlayers.delete(id); }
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

    socket.on('playerAbility', ([id, data]) => {
      addBladeSlashFX(new THREE.Vector3(data.x || 0, 1, data.z || 0));
    });

    socket.on('takeDamage', ({ hp: newHp }) => {
      hp = newHp;
      const vig = $('damage-vignette');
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
          disposeRemotePlayerLabel(rp);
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
    if (statusEl) statusEl.textContent = '❌ ' + err.message + ' — pakai Mode Lokal';
    return null;
  }
}

function disposeRemotePlayerLabel(remotePlayer) {
  const label = remotePlayer?.label;
  if (!label) return;
  label.removeFromParent();
  label.material?.map?.dispose();
  label.material?.dispose();
  remotePlayer.label = null;
}

function createRemotePlayer(id, data) {
  const existing = remotePlayers.get(id);
  if (existing) { disposeRemotePlayerLabel(existing); scene.remove(existing.rig.root); }

  const rig = createRig({
    character: data.character || 'ghost',
    shirt: 0x2f6f9f
  });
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
    label,
    group: rig.root,
    current: rig.root.position.clone(),
    target: new THREE.Vector3(data.x || 0, data.y || 0, data.z || 0),
    targetYaw: data.yaw || 0
  });
}

function updateRemotePlayers(dt) {
  const safeDt = Math.max(0.001, dt);
  const blend = Math.min(1, dt * 12);
  remotePlayers.forEach(rp => {
    // Measure the interpolation delta before mutating current, without allocating
    // a temporary Vector3 on every player on every rendered frame.
    const dx = rp.target.x - rp.current.x;
    const dy = rp.target.y - rp.current.y;
    const dz = rp.target.z - rp.current.z;
    rp.current.lerp(rp.target, blend);
    rp.rig.root.position.copy(rp.current);
    rp.rig.root.rotation.y = rp.targetYaw;
    const speed = Math.hypot(dx, dy, dz) * blend / safeDt;
    animateRigWalk(rp.rig, dt, speed, false);
  });
}

// ================= SERVER CODE MODAL (6 KARAKTER) =================
function openServerCodeModal(preselectedCode = '') {
  const modal = $('server-code-modal');
  if (!modal) return;
  modal.innerHTML = `<div class="modal-box">
    <h3>🔑 Masukkan Kode Server (6 Karakter)</h3>
    <p>Ketik kode 6 huruf/angka untuk bergabung dengan server tersebut.</p>
    <input id="modal-code-input" class="code-input-big" maxlength="6" placeholder="XXXXXX" value="${preselectedCode}">
    <div class="row" style="margin-top:8px;">
      <button class="btn-main" id="modal-code-go">Gabung Server</button>
      <button class="btn-sm alt" id="modal-code-cancel">Batal</button>
    </div>
  </div>`;
  modal.classList.remove('hidden');

  const doJoin = async () => {
    const code = ($('modal-code-input')?.value || '').trim().toUpperCase();
    if (code.length !== 6) {
      showToast('Kode server harus 6 karakter');
      return;
    }
    const s = await connectSocket();
    if (!s) { showToast('Backend belum tersambung'); return; }
    s.emit('joinWorld', { code });
    modal.classList.add('hidden');
    if (!gameStarted) startGame('online');
  };

  $('modal-code-go')?.addEventListener('click', doJoin);
  $('modal-code-cancel')?.addEventListener('click', () => modal.classList.add('hidden'));
  setTimeout(() => $('modal-code-input')?.focus(), 60);
}

// ================= SHOP =================
function openShop() {
  const modal = $('shop-modal');
  if (!modal) return;
  $('shop-money').textContent = '$' + money;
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
  $('shop-money').textContent = '$' + money;
  updateAccountUI();
}

// ================= TOUCH CONTROLS =================
function setupTouchControls() {
  $('touch-controls')?.classList.remove('hidden');
  const joyBase = $('joystick-base');
  const joyKnob = $('joystick-knob');
  if (!joyBase || !joyKnob) return;

  let cx = 0, cy = 0;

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
    touchJoystickPointerId = e.pointerId;
    joyBase.setPointerCapture(e.pointerId);
    const r = joyBase.getBoundingClientRect();
    cx = r.left + r.width / 2;
    cy = r.top + r.height / 2;
    updateJoy(e.clientX, e.clientY);
  });
  joyBase.addEventListener('pointermove', e => {
    if (e.pointerId !== touchJoystickPointerId) return;
    e.preventDefault();
    updateJoy(e.clientX, e.clientY);
  });
  const resetJoy = e => {
    if (e.pointerId !== touchJoystickPointerId) return;
    touchJoystickPointerId = null; joyVec.x = 0; joyVec.y = 0;
    joyKnob.style.transform = 'translate(-50%, -50%)';
  };
  joyBase.addEventListener('pointerup', resetJoy);
  joyBase.addEventListener('pointercancel', resetJoy);

  const btnShoot = $('btn-shoot');
  btnShoot?.addEventListener('pointerdown', e => { e.preventDefault(); touchShoot = true; btnShoot.setPointerCapture?.(e.pointerId); });
  btnShoot?.addEventListener('pointerup', () => touchShoot = false);
  btnShoot?.addEventListener('pointercancel', () => touchShoot = false);

  $('btn-ability')?.addEventListener('pointerdown', e => { e.preventDefault(); useAbility(); });
  $('btn-vehicle')?.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (inVehicle) exitVehicle();
    else if (nearVehicle) enterVehicle(nearVehicle);
  });
  $('btn-jump')?.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (localPlayer && localPlayer.onGround && !inVehicle && !dead) {
      localPlayer.velocity.y = 7.8;
      localPlayer.onGround = false;
    }
  });
  $('btn-reload')?.addEventListener('pointerdown', e => {
    e.preventDefault();
    startReload();
  });
  const interactButton = document.createElement('button');
  interactButton.id = 'btn-interact';
  interactButton.type = 'button';
  interactButton.textContent = 'MASUK';
  interactButton.style.cssText = 'position:fixed;right:18px;bottom:154px;z-index:30;display:none;padding:12px 16px;border:1px solid rgba(255,255,255,.35);border-radius:12px;background:rgba(18,35,55,.9);color:#fff;font-weight:800;touch-action:none;';
  interactButton.addEventListener('pointerdown', e => { e.preventDefault(); toggleDowntownInterior(); });
  document.body.appendChild(interactButton);

  const btnAds = $('btn-ads');
  btnAds?.addEventListener('pointerdown', e => { e.preventDefault(); adsActive = true; btnAds.setPointerCapture?.(e.pointerId); updateHUD(); });
  btnAds?.addEventListener('pointerup', () => { adsActive = false; updateHUD(); });
  btnAds?.addEventListener('pointercancel', () => { adsActive = false; updateHUD(); });

  let lx = 0, ly = 0;
  renderer.domElement.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    e.preventDefault();
    touchLookPointerId = e.pointerId; lx = e.clientX; ly = e.clientY;
    renderer.domElement.setPointerCapture(e.pointerId);
  });
  renderer.domElement.addEventListener('pointermove', e => {
    if (e.pointerId !== touchLookPointerId) return;
    e.preventDefault();
    const dx = e.clientX - lx, dy = e.clientY - ly;
    lx = e.clientX; ly = e.clientY;
    const sens = (adsActive ? 0.003 : 0.0045) * Number(gameSettings.sensitivity || 1);
    yaw -= dx * sens;
    pitch -= dy * sens;
    pitch = clamp(pitch, -1.5, 1.5);
    lookDeltaX += dx;
    lookDeltaY += dy;
  });
  const endLook = e => { if (e.pointerId === touchLookPointerId) touchLookPointerId = null; };
  renderer.domElement.addEventListener('pointerup', endLook);
  renderer.domElement.addEventListener('pointercancel', endLook);
}

// ================= UPDATE PLAYER =================
function isDowntownBuildingCollision(x, z, radius = 0.7, colliders = null) {
  if (![x, z, radius].every(Number.isFinite) || radius < 0) return false;
  const testBounds = bounds => {
    const closestX = clamp(x, bounds.minX, bounds.maxX);
    const closestZ = clamp(z, bounds.minZ, bounds.maxZ);
    const dx = x - closestX;
    const dz = z - closestZ;
    return dx * dx + dz * dz < radius * radius;
  };
  if (colliders) return colliders.some(testBounds);
  if (downtownInteriorActive) return downtownInteriorColliders.some(testBounds);
  return downtownBuildingColliders.some(testBounds)
    || mapInteriorExteriorColliders.some(testBounds);
}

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
  let maxSpd = (sprint ? localPlayer.sprintSpeed : localPlayer.speed) * speedMultiplier;
  if (abilityActiveTimer > 0 && abilityType === 'runner') maxSpd *= 2.2;

  const mag = Math.min(1, Math.hypot(fwd, strafe));
  if (mag > 0.01) {
    const len = Math.hypot(fwd, strafe) || 1;
    const nF = fwd / len, nS = strafe / len;
    const spd = maxSpd * mag * dt;
    const fX = -Math.sin(yaw), fZ = -Math.cos(yaw);
    const rX = Math.cos(yaw), rZ = -Math.sin(yaw);
    const nextX = localRig.root.position.x + (fX * nF + rX * nS) * spd;
    const nextZ = localRig.root.position.z + (fZ * nF + rZ * nS) * spd;
    resolveBuildingCollisionMovement(localRig.root.position, nextX, nextZ, 0.7);
    playerBob += dt * (sprint ? 12 : 9) * mag;
  } else {
    playerBob *= Math.pow(0.85, dt * 60);
  }

  localRig.root.rotation.y = yaw;

  if ((keys[' '] || keys['arrowup']) && localPlayer.onGround) {
    localPlayer.velocity.y = 7.8;
    localPlayer.onGround = false;
  }

  localPlayer.velocity.y -= worldConfig.gravity * dt;
  localRig.root.position.y += localPlayer.velocity.y * dt;
  if (localRig.root.position.y <= 0) {
    localRig.root.position.y = 0;
    localPlayer.velocity.y = 0;
    localPlayer.onGround = true;
  }

  localRig.root.position.x = clamp(localRig.root.position.x, -490, 490);
  localRig.root.position.z = clamp(localRig.root.position.z, -490, 490);

  const movementSpeed = mag * maxSpd;
  animateRigWalk(localRig, dt, movementSpeed, adsActive);
  const bobScale = gameSettings.cameraStyle === 'bodycam' ? 1.35 : 1;
  const bobY = gameSettings.cameraShake ? Math.abs(Math.sin(playerBob)) * (isTouchDevice ? 0.035 : 0.045) * bobScale : 0;
  camera.position.set(
    localRig.root.position.x,
    localRig.root.position.y + (adsActive ? 1.58 : 1.64) + bobY,
    localRig.root.position.z
  );
  const bodycam = gameSettings.cameraStyle === 'bodycam';
  camera.rotation.order = 'YXZ';
  camera.rotation.y = yaw;
  camera.rotation.x = pitch;
  camera.rotation.z = gameSettings.cameraShake ? Math.sin(playerBob * 0.5) * (bodycam ? 0.009 : 0.004) : 0;
  const baseFov = Number(gameSettings.fov) || 78;
  const targetFov = adsActive ? Math.max(48, baseFov - 22) : (sprint ? Math.min(100, baseFov + (bodycam ? 7 : 2)) : baseFov);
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
      yaw,
      inVehicle: false,
      carModel: selectedCar
    });
  }
}

function updateWeatherFX(dt) {
  if (worldConfig.theme !== 'storm') return;
  lightningTimer -= dt;
  if (lightningTimer <= 0) {
    lightningTimer = 3 + Math.random() * 6;
    if (sunLight) sunLight.intensity = 6;
    setTimeout(() => { applyTheme('storm'); }, 90);
  }
}

// ================= INIT THREE =================
function handleRendererContextLost(event) {
  event.preventDefault();
  if (rendererContextLost) return;

  rendererContextLost = true;
  resumeAfterContextRestore = gameLoopRunning;
  gameLoopRunning = false;
  if (animationFrameId) cancelAnimationFrame(animationFrameId);
  animationFrameId = 0;
  resetModeSwitchInputs();
  if (document.pointerLockElement === renderer?.domElement) {
    document.exitPointerLock?.();
  }
  showToast('Grafis terputus sementara. Menunggu pemulihan perangkat…', 5000);
}

function handleRendererContextRestored() {
  if (!rendererContextLost) return;
  rendererContextLost = false;

  // Reset the clock so the first restored frame does not simulate the lost interval.
  clock?.start();
  const shouldResume = resumeAfterContextRestore;
  resumeAfterContextRestore = false;
  if (shouldResume && gameStarted) {
    gameLoopRunning = true;
    animate();
    showToast('Grafis berhasil dipulihkan');
  }
}

function initThree() {
  rng = mulberry32(Number(worldConfig.seed) || 1337);

  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x9aa9b6, 0.0018);
  camera = new THREE.PerspectiveCamera(Number(gameSettings.fov), innerWidth / innerHeight, 0.04, 1800);
  camera.rotation.order = 'YXZ';

  renderer = new THREE.WebGLRenderer({
    antialias: !isTouchDevice,
    powerPreference: 'high-performance',
    precision: isTouchDevice ? 'mediump' : 'highp'
  });
  renderer.setSize(innerWidth, innerHeight);
  applyRenderResolution();
  renderer.shadowMap.enabled = !isTouchDevice && gameSettings.quality !== 'low';
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = true;
  renderer.setClearColor(0x9bb8d0, 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.id = 'game-canvas';
  renderer.domElement.setAttribute('aria-hidden', 'true');
  renderer.domElement.addEventListener('webglcontextlost', handleRendererContextLost, false);
  renderer.domElement.addEventListener('webglcontextrestored', handleRendererContextRestored, false);
  rendererContextLost = false;
  resumeAfterContextRestore = false;
  document.body.appendChild(renderer.domElement);
  initPerformanceOverlay();

  clock = new THREE.Clock();
  minimapCtx = $('minimap')?.getContext('2d');

  buildEnvironmentMap();

  hemiLight = new THREE.HemisphereLight(0xbdd7ff, 0x3a5f2a, 0.9);
  scene.add(hemiLight);

  sunLight = new THREE.DirectionalLight(0xfff2dd, 2.8);
  sunLight.position.set(70, 110, 50);
  scene.add(sunLight);
  applyShadowQualitySettings();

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
  initAdvancedGraphics(scene, camera, renderer);

  window.addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    applyRenderResolution();
    resizeAdvancedGraphics(innerWidth, innerHeight);
  });

  window.addEventListener('keydown', e => {
    if (!gameStarted || !gameLoopRunning) return;
    const k = e.key.toLowerCase();
    keys[k] = true;
    if (k === 'f') {
      if (inVehicle) exitVehicle();
      else if (nearVehicle) enterVehicle(nearVehicle);
    }
    if (k === 'e' && !e.repeat && !inVehicle) toggleDowntownInterior();
    if (k === 'r') startReload();
    if (k === 't') addWanted(1);
    if (k === 'h' && inVehicle) playSynth('horn');
    if (k === 'q') useAbility();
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
      if (e.pointerType !== 'mouse' || !gameStarted || !gameLoopRunning) return;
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
        const sens = (adsActive ? 0.0014 : 0.0022) * Number(gameSettings.sensitivity || 1);
        yaw -= dx * sens;
        pitch -= dy * sens;
        pitch = clamp(pitch, -1.5, 1.5);
        lookDeltaX += dx;
        lookDeltaY += dy;
      }
    });
  }

  try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch {}
  applyGameSettings();
}

// ================= ANIMATE =================
function animate() {
  if (!gameLoopRunning || animationFrameId) return;
  const frame = () => {
    animationFrameId = 0;
    if (!gameLoopRunning) return;
    animationFrameId = requestAnimationFrame(frame);

    const now = performance.now();
    if (isTouchDevice && now - lastMobileFrameAt < 32) return;
    const frameDelta = clock.getDelta();
    if (isTouchDevice) {
      lastMobileFrameAt = now;
      updateMobilePerformance(frameDelta, now);
    }
    const dt = Math.min(frameDelta, 0.05);

  if (inVehicle) updateVehicle(dt);
  else { updatePlayer(dt); nearVehicle = findNearVehicle(); }

  updateAmbientTraffic(dt);
  updateDowntownPedestrians(dt);
  updateAmbientEvent(dt);
  updateDynamicWorld(dt);
  updateVehicleLighting();
  updateViewmodel(dt);
  updateRemotePlayers(dt);
  updateNPCs(dt);
  updateWanted(dt);
  updateAbility(dt);
  updateTracersAndParticles(dt);
  updateRagdolls(dt);
  updatePickups(dt);
  updateWeatherFX(dt);
  checkMission();
  updateDrivingTrial(dt);
  updateCourierContract(dt);
  updateDiscovery();
  // DOM HUD and canvas minimap are presentation work, not simulation work.
  // Refresh at 10 Hz on both platforms instead of repainting every desktop frame.
  if (shouldRefreshGameUI(dt)) {
    drawMinimap();
    updateHUD();
  }

  renderAdvancedGraphics(dt, camera, renderer, scene);
  updatePerformanceOverlay(frameDelta, now);
  };
  animationFrameId = requestAnimationFrame(frame);
}

function setGamePaused(paused) {
  if (!gameStarted || gameLoopRunning === !paused) return;
  gameLoopRunning = !paused;
  if (paused) {
    // Drop held inputs and captured touch pointers before pausing simulation.
    resetModeSwitchInputs();
    if (animationFrameId) cancelAnimationFrame(animationFrameId);
    animationFrameId = 0;
    if (document.pointerLockElement) document.exitPointerLock?.();
    updateHUD();
    if (!pauseOverlay) {
      pauseOverlay = document.createElement('section');
      pauseOverlay.id = 'ambox-pause-overlay';
      pauseOverlay.setAttribute('role', 'dialog');
      pauseOverlay.setAttribute('aria-modal', 'true');
      pauseOverlay.setAttribute('aria-labelledby', 'ambox-pause-title');
      pauseOverlay.innerHTML = '<div class="pause-card"><h2 id="ambox-pause-title">Game dijeda</h2><p>Permainan sedang dijeda.</p><button type="button" id="ambox-resume">Lanjutkan</button><button type="button" id="ambox-settings">Pengaturan</button><button type="button" id="ambox-menu">Kembali ke Menu</button></div>';
      document.body.appendChild(pauseOverlay);
      pauseOverlay.querySelector('#ambox-resume').addEventListener('click', () => setGamePaused(false));
      pauseOverlay.querySelector('#ambox-settings').addEventListener('click', openSettings);
      pauseOverlay.querySelector('#ambox-menu').addEventListener('click', () => window.location.reload());
    }
    pauseOverlay.hidden = false;
  } else {
    if (pauseOverlay) pauseOverlay.hidden = true;
    animate();
  }
}

// ================= START GAME =================
function startGame(selectedMode) {
  worldConfig.mode = isValidGameMode(worldConfig.mode) ? worldConfig.mode : 'free';
  isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  // First-time touch players start on Low; an explicit saved/user choice always wins.
  if (isTouchDevice && !hasExplicitQualitySetting) {
    gameSettings.quality = 'low';
    hasExplicitQualitySetting = true;
    saveGameSettings();
  }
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

    const list = getActiveMissions();
    const firstTarget = list[0]?.target || { x: 40, z: 20 };
    const d = Math.hypot(firstTarget.x || 0, firstTarget.z || 0) || 1;
    yaw = Math.atan2(-(firstTarget.x || 0) / d, -(firstTarget.z || 0) / d);
    pitch = -0.05;

    gameLoopRunning = true;
    animate();
  } else {
    applyTheme(worldConfig.theme);
    buildWorld();
  }

  if (!currentUser) {
    if (!localStorage.getItem('ambox_guest_name')) {
      localStorage.setItem('ambox_guest_name', 'Guest' + Math.floor(Math.random() * 900 + 100));
    }
  }

  updateHUD();
  updateAccountUI();
  if (mode === 'online' && currentRoomInfo && socket?.connected) setRoomChatAvailability(true);
}

function syncSelectedMode(modeId, options = {}) {
  const safeMode = isValidGameMode(modeId) ? modeId : 'free';
  worldConfig.mode = safeMode;
  const definition = MODE_DEFINITIONS[safeMode];
  document.querySelectorAll('.mode-card').forEach(card => {
    const active = card.dataset.mode === safeMode;
    card.classList.toggle('active', active);
    card.setAttribute('aria-pressed', String(active));
  });
  if ($('mode-desc')) $('mode-desc').textContent = definition.description;
  if ($('mode-selected-label')) $('mode-selected-label').textContent = definition.label;
  if ($('mode-selected-summary')) $('mode-selected-summary').textContent = definition.description;
  if ($('w-mode') && options.syncWorldSelect !== false) $('w-mode').value = safeMode;
  return safeMode;
}

function syncWorldMenuSelection(world = worldConfig) {
  const mapId = Object.prototype.hasOwnProperty.call(MAPS, world?.mapId) ? world.mapId : 'hillside';
  selectedMap = mapId;
  worldConfig.mapId = mapId;
  document.querySelectorAll('.map-card').forEach(card => {
    const active = card.dataset.map === mapId;
    card.classList.toggle('active', active);
    card.setAttribute('aria-pressed', String(active));
  });
  if ($('selected-map-name')) $('selected-map-name').textContent = MAPS[mapId].name;
  if ($('w-map')) $('w-map').value = mapId;
  if ($('w-theme') && world?.theme) $('w-theme').value = world.theme;
  if ($('w-name') && world?.name) $('w-name').value = world.name;
  if ($('w-code') && world?.code) $('w-code').value = world.code;
  if ($('w-seed') && Number.isFinite(Number(world?.seed))) $('w-seed').value = String(world.seed);
  syncSelectedMode(world?.mode || 'free');
  renderMenuProgress();
}

function renderMenuProgress() {
  const container = $('menu-progress-overview');
  if (!container) return;
  const fragment = document.createDocumentFragment();
  for (const map of getMenuProgressSnapshot()) {
    const card = document.createElement('article');
    card.className = 'progress-map-card';
    const heading = document.createElement('h4');
    heading.textContent = map.name;
    card.appendChild(heading);
    const discoveryLabel = document.createElement('p');
    discoveryLabel.textContent = 'Lokasi ditemukan: ' + map.discoveriesFound + '/' + map.discoveriesTotal;
    card.appendChild(discoveryLabel);
    const discoveryProgress = document.createElement('progress');
    discoveryProgress.max = map.discoveriesTotal;
    discoveryProgress.value = map.discoveriesFound;
    discoveryProgress.setAttribute('aria-label', 'Progres penemuan ' + map.name);
    card.appendChild(discoveryProgress);
    const modeList = document.createElement('div');
    modeList.className = 'progress-mode-list';
    for (const item of map.modeProgress) {
      const row = document.createElement('div');
      row.className = 'progress-mode-row';
      const label = document.createElement('span');
      label.textContent = MODE_DEFINITIONS[item.modeId].label;
      const value = document.createElement('strong');
      value.textContent = item.completed + '/' + item.total;
      row.append(label, value);
      modeList.appendChild(row);
    }
    card.appendChild(modeList);
    const records = document.createElement('div');
    records.className = 'progress-records';
    const driving = document.createElement('p');
    driving.textContent = 'Rekor rute: ' + (map.bestDrivingTime ? formatCourierTime(map.bestDrivingTime) : 'Belum ada');
    const courier = document.createElement('p');
    courier.textContent = 'Rekor kurir: ' + (map.bestCourierTime ? formatCourierTime(map.bestCourierTime) : 'Belum ada');
    records.append(driving, courier);
    card.appendChild(records);
    fragment.appendChild(card);
  }
  container.replaceChildren(fragment);
}

function toggleDrivingTrialActivity() {
  if (activeDrivingTrial?.status === 'active') cancelDrivingTrial();
  else startDrivingTrial();
}

function toggleCourierContractActivity() {
  if (activeCourierContract?.status === 'active') cancelCourierContract();
  else startCourierContract();
}

// ================= SETUP UI & TABS =================
function setupUI() {
  loadCurrentUser();
  loadFriendsStorage();
  loadRoomChatMutes();
  applyUserToGame();
  updateAccountUI();
  syncSettingsUI();
  syncWorldMenuSelection(worldConfig);

  function activateMenuTab(tabId) {
    const button = [...document.querySelectorAll('.tab-btn[data-tab]')].find(item => item.dataset.tab === tabId);
    const panel = $('tab-' + tabId);
    if (!button || !panel) return false;
    document.querySelectorAll('.tab-btn[data-tab]').forEach(item => {
      const selected = item === button;
      item.classList.toggle('active', selected);
      item.setAttribute('aria-selected', String(selected));
      item.tabIndex = selected ? 0 : -1;
    });
    document.querySelectorAll('.tab-content').forEach(item => item.classList.toggle('hidden', item !== panel));
    if (tabId === 'progress') renderMenuProgress();
    return true;
  }
  const menuTabButtons = [...document.querySelectorAll('.tab-btn[data-tab]')];
  menuTabButtons.forEach((btn, index) => {
    btn.tabIndex = index === 0 ? 0 : -1;
    btn.addEventListener('click', () => activateMenuTab(btn.dataset.tab));
    btn.addEventListener('keydown', event => {
      if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const current = menuTabButtons.indexOf(btn);
      const nextIndex = event.key === 'Home' ? 0
        : event.key === 'End' ? menuTabButtons.length - 1
        : (current + (event.key === 'ArrowRight' ? 1 : -1) + menuTabButtons.length) % menuTabButtons.length;
      menuTabButtons[nextIndex].focus();
      activateMenuTab(menuTabButtons[nextIndex].dataset.tab);
    });
  });
  document.querySelectorAll('[data-go-tab]').forEach(btn => {
    btn.addEventListener('click', () => activateMenuTab(btn.dataset.goTab));
  });

  $('btn-open-settings')?.addEventListener('click', openSettings);
  $('btn-settings-ingame')?.addEventListener('click', openSettings);
  $('btn-close-settings')?.addEventListener('click', closeSettings);
  $('settings-modal')?.addEventListener('click', e => {
    if (e.target.id === 'settings-modal') closeSettings();
  });
  $('setting-quality')?.addEventListener('change', e => updateSetting('quality', e.target.value));
  $('setting-camera')?.addEventListener('change', e => updateSetting('cameraStyle', e.target.value));
  $('setting-fov')?.addEventListener('input', e => updateSetting('fov', clamp(Number(e.target.value), 65, 100)));
  $('setting-sensitivity')?.addEventListener('input', e => updateSetting('sensitivity', clamp(Number(e.target.value), 0.5, 2)));
  $('setting-shake')?.addEventListener('change', e => updateSetting('cameraShake', e.target.checked));
  $('setting-crosshair')?.addEventListener('change', e => updateSetting('crosshair', e.target.checked));
  $('setting-volume')?.addEventListener('input', e => updateSetting('volume', clamp(Number(e.target.value), 0, 100)));
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!$('settings-modal')?.classList.contains('hidden')) { closeSettings(); return; }
    if (!$('shop-modal')?.classList.contains('hidden')) return;
    if (gameStarted) setGamePaused(gameLoopRunning);
  });
  $('btn-pause')?.addEventListener('click', () => setGamePaused(gameLoopRunning));
  $('btn-driving-trial')?.addEventListener('click', toggleDrivingTrialActivity);
  $('btn-courier-contract')?.addEventListener('click', toggleCourierContractActivity);
  $('btn-reset-settings')?.addEventListener('click', () => {
    gameSettings = { ...DEFAULT_SETTINGS };
    saveGameSettings();
    applyGameSettings();
    syncSettingsUI();
    showToast('Pengaturan dikembalikan ke default');
  });

  // Mode cards
  document.querySelectorAll('.mode-card').forEach(card => {
    card.addEventListener('click', () => syncSelectedMode(card.dataset.mode));
  });
  $('w-mode')?.addEventListener('change', event => syncSelectedMode(event.target.value));
  $('w-map')?.addEventListener('change', event => {
    const mapId = event.target.value;
    if (!Object.prototype.hasOwnProperty.call(MAPS, mapId)) return syncWorldMenuSelection(worldConfig);
    selectedMap = worldConfig.mapId = mapId;
    worldConfig.theme = MAPS[mapId].theme;
    if ($('w-theme')) $('w-theme').value = worldConfig.theme;
    if ($('selected-map-name')) $('selected-map-name').textContent = MAPS[mapId].name;
    document.querySelectorAll('.map-card').forEach(card => {
      const active = card.dataset.map === mapId;
      card.classList.toggle('active', active);
      card.setAttribute('aria-pressed', String(active));
    });
  });

  // Character selection
  document.querySelectorAll('.char-card').forEach(card => {
    card.addEventListener('click', () => {
      document.querySelectorAll('.char-card').forEach(c => c.classList.remove('active'));
      card.classList.add('active');
      selectedCharacter = card.dataset.char;
      const spec = CHARACTERS[selectedCharacter];
      if ($('selected-char-name')) $('selected-char-name').textContent = spec.name;

      if (gameStarted && localRig) {
        // Ganti rig saat in-game
        scene.remove(localRig.root);
        localRig = createRig({ character: selectedCharacter });
        localRig.root.visible = false;
        scene.add(localRig.root);
        maxHp = currentUser?.maxHp || spec.hp;
        hp = Math.min(hp, maxHp);
        localPlayer.speed = 9.5 * spec.speed * speedMultiplier;
        localPlayer.sprintSpeed = 14 * spec.speed * speedMultiplier;
        if (mode === 'online' && socket?.connected) {
          socket.emit('setCharacter', { character: selectedCharacter });
        }
        updateHUD();
      }
    });
  });

  // Car selection
  document.querySelectorAll('.car-card').forEach(card => {
    card.addEventListener('click', () => {
      document.querySelectorAll('.car-card').forEach(c => c.classList.remove('active'));
      card.classList.add('active');
      selectedCar = card.dataset.car;
      if ($('selected-car-name')) $('selected-car-name').textContent = CARS[selectedCar].name;
      if (gameStarted && inVehicle) {
        // Ganti mobil yang sedang dipakai
        const v = inVehicle;
        const pos = v.group.position.clone();
        const rot = v.group.rotation.y;
        scene.remove(v.group);
        vehicles.splice(vehicles.indexOf(v), 1);
        const newV = createVehicle(pos.x, pos.z, selectedCar, selectedCarColor, rot);
        inVehicle = newV;
        newV.occupied = true;
        if (activeCourierContract?.stage === 'delivery') attachCourierCargo(newV);
      }

      if (mode === 'online' && socket?.connected) {
        socket.emit('setCarModel', { carModel: selectedCar });
      }
      saveUserProgress();
    });
  });

  $('car-color-select')?.addEventListener('change', e => {
    selectedCarColor = e.target.value;

  });

  // Map selection
  document.querySelectorAll('.map-card').forEach(card => {
    card.addEventListener('click', () => {
        document.querySelectorAll('.map-card').forEach(item => {
        const active = item === card;
        item.classList.toggle('active', active);
        item.setAttribute('aria-pressed', String(active));
      });
      selectedMap = card.dataset.map;
      worldConfig.mapId = selectedMap;
      worldConfig.theme = MAPS[selectedMap].theme;
      if ($('selected-map-name')) $('selected-map-name').textContent = MAPS[selectedMap].name;
      if ($('w-map')) $('w-map').value = selectedMap;
      if ($('w-theme')) $('w-theme').value = worldConfig.theme;
      if (gameStarted) {
        applyTheme(worldConfig.theme);
        buildWorld();
        localRig.root.position.set(0, 0, 0);
      }
      showToast('Map dipilih: ' + MAPS[selectedMap].name);
    });
  });

  // Profile buttons
  $('btn-register')?.addEventListener('click', async () => {
    const button = $('btn-register');
    if (button) button.disabled = true;
    try {
      const res = await createAccount($('inp-user')?.value, $('inp-pass')?.value);
      showToast(res.msg);
    } finally {
      if (button) button.disabled = false;
    }
  });

  $('btn-login')?.addEventListener('click', async () => {
    const button = $('btn-login');
    if (button) button.disabled = true;
    try {
      const res = await loginAccount($('inp-user')?.value, $('inp-pass')?.value);
      showToast(res.msg);
    } finally {
      if (button) button.disabled = false;
    }
  });

  $('btn-logout')?.addEventListener('click', () => {
    saveUserProgress();
    if (socket?.connected && currentUser?.sessionToken) socket.emit('logoutProfile', {});
    currentUser = null;
    pendingAccountOperation = null;
    saveCurrentUser();
    applyUserToGame();
    updateAccountUI();
    showToast('Logout berhasil');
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

  $('btn-add-friend')?.addEventListener('click', () => {
    const inp = $('inp-friend-code');
    addFriendByCode(inp.value);
    inp.value = '';
  });

  // Host server / world
  $('btn-host-server')?.addEventListener('click', async () => {
    const cfg = {
      name: ($('w-name')?.value || 'Ambox World').slice(0, 24),
      code: ($('w-code')?.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6),
      seed: Number($('w-seed')?.value) || 1337,
      theme: $('w-theme')?.value || 'day',
      mapId: $('w-map')?.value || selectedMap || 'hillside',
      density: Number($('w-density')?.value) || 1,
      grav: clamp(Number($('w-grav')?.value) || 22, 5, 25),
      mode: $('w-mode')?.value || worldConfig.mode,
      maxPlayers: Number($('w-max')?.value) || 16,
      pvp: !!$('w-pvp')?.checked,
      cops: !!$('w-cops')?.checked,
      ragdoll: !!$('w-ragdoll')?.checked
    };
    worldConfig = { ...worldConfig, ...cfg, gravity: cfg.grav };
    syncWorldMenuSelection(worldConfig);

    const s = await connectSocket();
    if (!s) {
      showToast('Backend belum tersambung — main offline dulu');
      startGame('local');
      return;
    }
    s.emit('createWorld', cfg);
    startGame('online');
  });

  $('btn-save-world')?.addEventListener('click', async () => {
    if (!currentRoomInfo) {
      showToast('Buat atau masuk server dulu');
      return;
    }
    const cfg = {
      code: currentRoomInfo.code,
      name: $('w-name')?.value || currentRoomInfo.name,
      seed: Number($('w-seed')?.value) || currentRoomInfo.seed,
      theme: $('w-theme')?.value || currentRoomInfo.theme,
      mapId: $('w-map')?.value || currentRoomInfo.mapId,
      density: Number($('w-density')?.value) || currentRoomInfo.density,
      grav: clamp(Number($('w-grav')?.value) || 22, 5, 25),
      mode: $('w-mode')?.value || currentRoomInfo.mode,
      maxPlayers: Number($('w-max')?.value) || 16,
      pvp: !!$('w-pvp')?.checked,
      cops: !!$('w-cops')?.checked,
      ragdoll: !!$('w-ragdoll')?.checked
    };
    worldConfig = { ...worldConfig, ...cfg, gravity: cfg.grav };
    syncSelectedMode(cfg.mode);
    if (socket && socket.connected) {
      socket.emit('updateWorld', cfg);
      showToast('💾 Dunia disimpan ke server');
    } else {
      showToast('Belum tersambung online');
    }
  });

  $('btn-delete-world')?.addEventListener('click', () => {
    if (!currentRoomInfo) return;
    if (socket && socket.connected) {
      socket.emit('deleteWorld', { code: currentRoomInfo.code });
      showToast('🗑️ Dunia dihapus');
      currentRoomInfo = null;
    }
  });

  // Join room manual (6 karakter)
  $('btn-join-room')?.addEventListener('click', async () => {
    const code = ($('inp-join-code')?.value || '').trim().toUpperCase();
    if (code.length !== 6) { showToast('Kode server harus 6 karakter'); return; }
    const s = await connectSocket();
    if (!s) { startGame('local'); return; }
    s.emit('joinWorld', { code });
    startGame('online');
  });

  $('btn-global-online')?.addEventListener('click', async () => {
    const s = await connectSocket();
    if (!s) { startGame('local'); return; }
    startGame('online');
  });

  $('btn-solo')?.addEventListener('click', () => {
    worldConfig.mapId = selectedMap;
    worldConfig.theme = MAPS[selectedMap]?.theme || 'sunset';
    syncSelectedMode(worldConfig.mode);
    startGame('local');
  });

  $('btn-shop')?.addEventListener('click', openShop);
  $('btn-wanted-test')?.addEventListener('click', () => addWanted(1));
  $('btn-close-shop')?.addEventListener('click', () => $('shop-modal')?.classList.add('hidden'));
  document.querySelectorAll('.shop-item').forEach(btn => {
    btn.addEventListener('click', () => buyShopItem(btn.dataset.item));
  });

  $('btn-room-chat')?.addEventListener('click', () => {
    if (!setRoomChatAvailability(true)) {
      showToast('Chat tersedia setelah masuk ke room online.');
      return;
    }
    const panel = $('room-chat-panel');
    const open = !!panel?.classList.contains('hidden');
    panel?.classList.toggle('hidden', !open);
    $('btn-room-chat')?.setAttribute('aria-expanded', String(open));
    if (open) $('room-chat-input')?.focus();
  });
  $('btn-room-chat-close')?.addEventListener('click', () => {
    $('room-chat-panel')?.classList.add('hidden');
    $('btn-room-chat')?.setAttribute('aria-expanded', 'false');
  });
  $('btn-room-chat-clear')?.addEventListener('click', () => renderRoomChatHistory([]));
  $('btn-room-chat-unmute')?.addEventListener('click', () => {
    mutedRoomChatCodes.clear();
    saveRoomChatMutes();
    if (socket?.connected && currentRoomInfo) socket.emit('requestRoomChatHistory', {});
    showToast('Daftar senyap lokal dikosongkan.');
  });
  $('room-chat-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const input = $('room-chat-input');
    const text = String(input?.value || '').trim();
    if (!text || pendingRoomChatText) return;
    if (!setRoomChatAvailability(true)) {
      showToast('Kamu belum berada di room online.');
      return;
    }
    pendingRoomChatText = text;
    $('room-chat-send').disabled = true;
    socket.emit('sendRoomMessage', { text });
  });

  $('btn-invite-friend')?.addEventListener('click', () => {
    if (!currentRoomInfo) { showToast('Buat/join room dulu untuk mengundang'); return; }
    const onlineFriends = friendsList.filter(f => f.online);
    if (!onlineFriends.length) { showToast('Belum ada teman yang online'); return; }
    if (socket && socket.connected) {
      onlineFriends.forEach(f => socket.emit('inviteFriend', { code: f.code, roomCode: currentRoomInfo.code }));
      showToast('📨 Undangan dikirim ke ' + onlineFriends.length + ' teman');
    } else {
      showToast('Belum terhubung online');
    }
  });

  window.__joinFriendRoom = async (code) => {
    const c = String(code || '').toUpperCase().slice(0, 6);
    if (c.length !== 6) { showToast('Kode server tidak valid'); return; }
    const s = await connectSocket();
    if (s) s.emit('joinWorld', { code: c });
    const modal = $('invite-modal');
    if (modal) modal.classList.add('hidden');
    if (!gameStarted) startGame('online');
  };

  window.__inviteFriend = (code) => {
    if (!currentRoomInfo) { showToast('Belum di dalam room'); return; }
    if (socket && socket.connected) {
      socket.emit('inviteFriend', { code, roomCode: currentRoomInfo.code });
      showToast('📨 Undangan dikirim');
    }
  };
}

// ================= BOOT =================
setupUI();

animate();
console.log('Ambox v6 main.js loaded ✅');