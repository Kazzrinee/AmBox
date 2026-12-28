import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist']
});

async function openGame({ touch = false } = {}) {
  const page = await browser.newPage({ viewport: { width: touch ? 390 : 1365, height: touch ? 844 : 900 } });
  const pageErrors = [];
  const consoleMessages = [];
  const failedRequests = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('console', message => {
    const entry = { type: message.type(), text: message.text() };
    if (entry.type === 'error' || entry.type === 'warning') consoleMessages.push(entry);
  });
  page.on('requestfailed', request => failedRequests.push({
    url: request.url(),
    error: request.failure()?.errorText || 'unknown'
  }));
  if (touch) {
    await page.addInitScript(() => {
      try { localStorage.removeItem('ambox_settings_v1'); } catch {}
      Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => 5 });
    });
  }
  const booted = page.waitForEvent('console', message =>
    message.type() === 'log' && message.text().includes('Ambox v6 main.js loaded'),
    { timeout: 30000 }
  );
  await page.goto('http://127.0.0.1:4173/?ambox-test=1', { waitUntil: 'domcontentloaded' });
  try {
    await booted;
  } catch (error) {
    const documentState = await page.evaluate(() => ({
      readyState: document.readyState,
      title: document.title,
      testHookAvailable: !!window.__AMBOX_TEST__,
      bodyText: document.body?.innerText?.slice(0, 700) || '',
      scripts: [...document.scripts].map(script => script.src || 'inline')
    })).catch(e => ({ evaluationError: e.message }));
    throw new Error([
      'AmBox browser startup did not complete.',
      'Page errors: ' + JSON.stringify(pageErrors),
      'Console errors: ' + JSON.stringify(consoleMessages),
      'Failed requests: ' + JSON.stringify(failedRequests),
      'Document state: ' + JSON.stringify(documentState),
      'Original error: ' + error.message
    ].join('\n'));
  }
  return { page, pageErrors };
}

try {
  {
    const { page, pageErrors } = await openGame();
    assert.equal(await page.locator('#menu').isVisible(), true, 'menu should be visible on boot');
    assert.equal(await page.evaluate(() => {
      const canvas = document.querySelector('#game-canvas');
      if (!canvas) return true;
      const style = getComputedStyle(canvas);
      return style.visibility === 'hidden' && style.pointerEvents === 'none';
    }), true, 'game canvas should not intercept menu interaction before gameplay');
    await page.locator('#btn-open-settings').click();
    assert.equal(await page.locator('#settings-modal').isVisible(), true, 'settings should open');
    await page.locator('#setting-quality').selectOption('high');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('ambox_settings_v1')).quality), 'high');
    await page.locator('#btn-close-settings').click();
    await page.locator('[data-tab="character"]').click();
    assert.equal(await page.locator('#tab-character').evaluate(el => !el.classList.contains('hidden')), true);
    await page.locator('[data-tab="worlds"]').click();
    await page.locator('.map-card[data-map="downtown"]').click();
    await page.locator('[data-tab="play"]').click();
    assert.equal(await page.locator('#tab-play').evaluate(el => !el.classList.contains('hidden')), true);

    await page.locator('#btn-solo').click();
    await page.waitForFunction(() => document.body.classList.contains('in-game') && !!document.querySelector('#game-canvas'), null, { timeout: 90000 });
    assert.equal(await page.locator('#menu').evaluate(el => el.classList.contains('hidden')), true);
    const contextRecovery = await page.evaluate(() => {
      const canvas = document.querySelector('#game-canvas');
      window.__AMBOX_TEST__.seedInputStateForTest();
      const lostEvent = new Event('webglcontextlost', { cancelable: true });
      canvas.dispatchEvent(lostEvent);
      const afterLoss = window.__AMBOX_TEST__.getGraphicsLifecycleState();
      canvas.dispatchEvent(new Event('webglcontextrestored'));
      const afterRestore = window.__AMBOX_TEST__.getGraphicsLifecycleState();
      return { prevented: lostEvent.defaultPrevented, afterLoss, afterRestore };
    });
    assert.equal(contextRecovery.prevented, true, 'browser should retain the WebGL context for restoration');
    assert.equal(contextRecovery.afterLoss.contextLost, true, 'lost context should be tracked');
    assert.equal(contextRecovery.afterLoss.loopRunning, false, 'render loop should pause while the context is lost');
    assert.equal(contextRecovery.afterLoss.frameScheduled, false, 'pending animation frame should be cancelled');
    assert.equal(contextRecovery.afterLoss.inputsCleared, true, 'context loss should clear held keys and captured touch pointers');
    assert.equal(contextRecovery.afterRestore.contextLost, false, 'restored context should clear the lost state');
    assert.equal(contextRecovery.afterRestore.loopRunning, true, 'gameplay should resume after context restoration');
    assert.equal(await page.evaluate(() => window.__AMBOX_TEST__?.beginPedestrianWalk()), true, 'Downtown pedestrian walk phase should be available');
    const crossingState = await page.evaluate(() => window.__AMBOX_TEST__.getPedestrianState());
    assert.equal(crossingState.phase, 'ped', 'traffic controller should enter the pedestrian walk phase');
    assert.equal(crossingState.crossings.length, 4, 'desktop High should create four crossing pedestrians');
    assert.ok(crossingState.crossings.every(pedestrian => pedestrian.crossing && pedestrian.position > -7.6),
      'pedestrians should begin moving across the crosswalk');
    const pedestrianYield = await page.evaluate(() => window.__AMBOX_TEST__.testTrafficPedestrianYield());
    assert.ok(pedestrianYield.approaching > 0 && pedestrianYield.approaching < 10,
      'traffic should slow when an active pedestrian is approaching its lane');
    assert.equal(pedestrianYield.noActiveCrossing, 10,
      'traffic should not yield to pedestrians who are waiting');
    assert.equal(pedestrianYield.noLaneConflict, 10,
      'traffic should not yield to pedestrians outside its crossing path');
    assert.equal(pedestrianYield.nearCrosswalk, 0,
      'traffic should stop before an active pedestrian crossing');
    assert.equal(pedestrianYield.passedCrosswalk, 10,
      'traffic should not brake for a crossing it has already passed');
    assert.equal(pedestrianYield.finite, true,
      'pedestrian yield speed should remain finite');
    const yellowDecision = await page.evaluate(() => window.__AMBOX_TEST__.testTrafficYellowDecision());
    assert.equal(yellowDecision.approaching, false,
      'traffic should stop on yellow when comfortable braking distance remains');
    assert.equal(yellowDecision.dilemmaZone, true,
      'traffic inside the yellow-light stopping distance should clear the junction');
    assert.equal(yellowDecision.slowFar, false,
      'slow traffic should stop for yellow when enough distance remains');
    assert.equal(yellowDecision.slowNear, true,
      'slow traffic close to the stop line should proceed rather than stop abruptly');
    assert.equal(yellowDecision.beyondLine, true,
      'traffic beyond the stop line should clear the junction');
    assert.equal(yellowDecision.finite, true, 'yellow-light decision should remain deterministic');
    const signalCatchup = await page.evaluate(() => window.__AMBOX_TEST__.testTrafficSignalPhaseCatchup());
    assert.equal(signalCatchup.onePhaseChanged, true,
      'signal should advance through every elapsed phase after a normal frame');
    assert.equal(signalCatchup.afterOnePhase.phaseIndex, 2,
      '23 seconds should advance beyond the green and yellow phases');
    assert.equal(signalCatchup.afterOnePhase.elapsed, 1,
      'signal should preserve the remainder within the active phase');
    assert.equal(signalCatchup.longStallChanged, true,
      'signal should catch up after a long frame stall spanning multiple cycles');
    assert.equal(signalCatchup.afterLongStall.phaseIndex, 3,
      '145 seconds after the first update should land in the expected phase');
    assert.equal(signalCatchup.afterLongStall.elapsed, 4,
      'long-stall catch-up should preserve elapsed time within the phase');
    assert.equal(signalCatchup.invalidDeltaChanged, false,
      'invalid frame deltas should not mutate signal timing');
    assert.equal(signalCatchup.finite, true,
      'signal timing should remain finite after catch-up');
    const pedestrianClearance = await page.evaluate(() => window.__AMBOX_TEST__.testPedestrianCrossingClearance());
    assert.equal(pedestrianClearance.advancedAfterWalk, true,
      'pedestrians already crossing should continue after the walk phase ends');
    assert.ok(pedestrianClearance.positionAfterWalk > 6,
      'active pedestrian position should advance after the signal changes to stop');
    assert.equal(pedestrianClearance.completed, true,
      'active pedestrian should continue advancing until reaching the far curb');
    assert.equal(pedestrianClearance.finalPosition, 7.6,
      'crossing pedestrian should stop at the far curb');
    assert.equal(pedestrianClearance.stillCrossing, false,
      'pedestrian should no longer block traffic after clearing the crossing');
    assert.equal(pedestrianClearance.invalidDeltaAdvanced, false,
      'invalid frame delta should not advance a pedestrian');
    assert.equal(pedestrianClearance.visualPosition, 7.6,
      'pedestrian model should stay aligned with its crossing position');
    assert.equal(pedestrianClearance.finite, true,
      'pedestrian crossing position should remain finite');
    const signalPriority = await page.evaluate(() => window.__AMBOX_TEST__.testTrafficSignalYieldPriority());
    assert.equal(signalPriority.preservedYield, 4,
      'red-light braking must not override a stricter pedestrian or following speed');
    assert.ok(signalPriority.signalLimited > 0 && signalPriority.signalLimited < 10,
      'red-light approach should apply its braking speed limit');
    assert.equal(signalPriority.stopLine, 0,
      'traffic should reach zero target speed at the stop line');
    assert.equal(signalPriority.clearingJunction, 4,
      'vehicles already inside the junction should retain their existing speed target');
    assert.equal(signalPriority.finite, true, 'traffic signal speed limits should remain finite');
    const trafficFollowing = await page.evaluate(() => window.__AMBOX_TEST__.testTrafficFollowing());
    assert.ok(trafficFollowing.followingSpeed > 0 && trafficFollowing.followingSpeed < 10,
      'traffic should reduce speed when following a vehicle in the same lane');
    assert.equal(trafficFollowing.clearLaneSpeed, 10,
      'traffic in another lane, behind, or in the opposite direction should not slow a car');
    assert.equal(trafficFollowing.stoppedGapSpeed, 0,
      'traffic should stop when the following gap reaches the safe distance');
    assert.equal(trafficFollowing.finite, true, 'traffic following speed should remain finite');
    const vehicleHandling = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleBraking());
    assert.ok(vehicleHandling.forwardAfter > -8 && vehicleHandling.forwardAfter < 0,
      'forward throttle should brake before changing direction from reverse');
    assert.ok(vehicleHandling.reverseAfter < 8 && vehicleHandling.reverseAfter > 0,
      'reverse throttle should brake before changing direction from forward');
    assert.ok(vehicleHandling.reverseLaunch < 0,
      'reverse throttle should move backward after the vehicle stops');
    const courierSystems = await page.evaluate(() => window.__AMBOX_TEST__.testCourierContractSystems());
    assert.equal(courierSystems.allMapsCovered, true, 'courier contract should use asphalt pickup and delivery points on all three maps');
    assert.equal(courierSystems.activeMapId, 'downtown', 'Downtown courier contract should match the active map');
    assert.equal(courierSystems.pickupClear, true, 'Downtown courier pickup should avoid building colliders');
    assert.equal(courierSystems.deliveryClear, true, 'Downtown courier delivery should avoid building colliders');
    assert.equal(courierSystems.missedTargetIgnored, true, 'courier contract should ignore distant pickup/delivery targets');
    assert.equal(courierSystems.pickupAdvancesStage, true, 'collecting a parcel should advance the contract to delivery');
    assert.equal(courierSystems.deliveryCompletesContract, true, 'reaching the delivery point should complete the courier contract');
    assert.equal(courierSystems.timerContinuesOutsideVehicle, true, 'courier timer should keep counting after the driver exits the car');
    assert.equal(courierSystems.timeFormats, true, 'courier timer should format minutes, seconds and rollover correctly');
    const courierEntryGate = await page.evaluate(() => window.__AMBOX_TEST__.testCourierContractEntryGate());
    assert.equal(courierEntryGate.noVehicleRejected, true, 'courier contract should require a vehicle');
    assert.equal(courierEntryGate.onlineRejected, true, 'courier rewards should remain offline-only until server validation exists');
    assert.equal(courierEntryGate.drivingTrialConflictRejected, true, 'courier and driving trial should not run at the same time');
    assert.equal(courierEntryGate.courierConflictRejected, true, 'driving trial should not start during an active courier contract');
    const courierRecords = await page.evaluate(() => window.__AMBOX_TEST__.testCourierRecordStorage());
    assert.equal(courierRecords.firstSetsRecord, true, 'first courier run should save a local map record');
    assert.equal(courierRecords.slowerKeepsRecord, true, 'slower courier run should not replace the best time');
    assert.equal(courierRecords.fasterReplacesRecord, true, 'faster courier run should improve the best time');
    assert.equal(courierRecords.persistsPerMap, true, 'courier records should persist per map');
    const courierReset = await page.evaluate(() => window.__AMBOX_TEST__.testCourierWorldReset());
    assert.equal(courierReset.cancelled, true, 'changing maps should cancel an active courier contract');
    assert.equal(courierReset.markersCleared, true, 'changing maps should dispose courier route markers');
    assert.equal(courierReset.cargoCleared, true, 'changing maps should remove the courier package from its vehicle');
    assert.equal(await page.locator('#btn-courier-contract').isVisible(), true, 'courier contracts should be available from the quick controls');
    const courierRun = await page.evaluate(() => window.__AMBOX_TEST__.testCourierContractRun());
    assert.equal(courierRun.started, true, 'courier contract should start from an occupied vehicle');
    assert.equal(courierRun.pickedUp, true, 'reaching the pickup point should collect the package');
    assert.equal(courierRun.cargoAttached, true, 'collected parcel should visibly attach to the player vehicle');
    assert.equal(courierRun.cargoTransfersToReplacement, true, 'courier cargo should transfer when the player changes vehicles');
    assert.equal(courierRun.completed, true, 'courier contract should complete at the delivery point');
    assert.equal(courierRun.reward, courierRun.expectedReward, 'courier contract should award the base reward and time bonus exactly once');
    const drivingTrialSystems = await page.evaluate(() => window.__AMBOX_TEST__.testDrivingTrialSystems());
    assert.equal(drivingTrialSystems.allMapsCovered, true, 'driving trial should include valid asphalt checkpoints on all three maps');
    assert.equal(drivingTrialSystems.activeMapId, 'downtown', 'Downtown trial test should run on the selected Downtown map');
    assert.equal(drivingTrialSystems.activeMapWaypointsClear, true, 'Downtown driving trial checkpoints should be clear of building colliders');
    assert.equal(drivingTrialSystems.missedCheckpointIgnored, true, 'driving trial should ignore a player outside the active checkpoint');
    assert.equal(drivingTrialSystems.checkpointsAdvanceInOrder, true, 'driving trial should advance each checkpoint in order');
    assert.equal(drivingTrialSystems.finalCheckpointCompletes, true, 'driving trial should finish after its final checkpoint');
    assert.equal(drivingTrialSystems.timeFormats, true, 'driving trial timer should format minutes and seconds consistently');
    const drivingTrialEntryGate = await page.evaluate(() => window.__AMBOX_TEST__.testDrivingTrialEntryGate());
    assert.equal(drivingTrialEntryGate.requiresVehicle, true, 'Downtown driving trial should require a vehicle');
    assert.equal(drivingTrialEntryGate.offlineOnly, true, 'Downtown driving trial rewards should remain local until server validation exists');
    assert.equal(await page.locator('#btn-driving-trial').isVisible(), true, 'driving trial should be available in the in-game quick controls');
    const drivingTrialRecords = await page.evaluate(() => window.__AMBOX_TEST__.testDrivingTrialRecordStorage());
    assert.equal(drivingTrialRecords.firstRunSetsRecord, true, 'first driving trial should save an initial best time');
    assert.equal(drivingTrialRecords.slowerRunKeepsRecord, true, 'slower driving trial should not replace the best time');
    assert.equal(drivingTrialRecords.fasterRunReplacesRecord, true, 'faster driving trial should replace the best time');
    assert.equal(drivingTrialRecords.persistsPerMap, true, 'driving trial best time should persist under the active map');
    const drivingTrialWorldReset = await page.evaluate(() => window.__AMBOX_TEST__.testDrivingTrialWorldReset());
    assert.equal(drivingTrialWorldReset.cancelled, true, 'rebuilding the selected world should cancel an active driving trial');
    assert.equal(drivingTrialWorldReset.clearedMarkers, true, 'rebuilding the selected world should dispose old checkpoint markers');
    const drivingTrialRun = await page.evaluate(() => window.__AMBOX_TEST__.testDrivingTrialRun());
    assert.equal(drivingTrialRun.started, true, 'driving trial should start when a vehicle is occupied');
    assert.equal(drivingTrialRun.completed, true, 'driving trial should complete after all Downtown checkpoints');
    assert.equal(drivingTrialRun.checkpointCount, 4, 'driving trial should count all four checkpoints');
    assert.equal(drivingTrialRun.reward, drivingTrialRun.expectedReward, 'driving trial should award the map reward exactly once');
    const vehicleBuilding = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleBuildingCollision());
    assert.equal(vehicleBuilding.cornerCollisionDetected, true,
      'vehicle should detect building collision on a diagonal approach');
    assert.equal(vehicleBuilding.slidesAlongClearAxis, true,
      'vehicle should advance to the wall and slide safely along its open side');
    assert.equal(vehicleBuilding.blockedByWall, true,
      'vehicle should stop when a wall blocks its full movement');
    assert.equal(vehicleBuilding.remainsOutsideWall, true,
      'vehicle should not cross a building wall');
    assert.equal(vehicleBuilding.finite, true,
      'vehicle building collision should keep finite coordinates');
    const downtownVehicleLighting = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleLighting());
    assert.ok(downtownVehicleLighting.vehicleCount >= 3, 'Downtown should create all player vehicle models');
    assert.equal(downtownVehicleLighting.cockpitAssetsPresent, true, 'Downtown vehicles should include driver cockpits');
    assert.equal(downtownVehicleLighting.lightAssetsPresent, true, 'Downtown vehicles should include all lamp assemblies');
    assert.equal(downtownVehicleLighting.headlightMatchesTheme, true, 'Downtown headlight intensity should match night theme');
    assert.ok(downtownVehicleLighting.nightAmount > 0.9, 'Downtown should use the night headlight profile');
    assert.equal(downtownVehicleLighting.brakeLampBrightens, true, 'Downtown brake lamps should brighten under braking');
    assert.equal(downtownVehicleLighting.reverseLampBrightens, true, 'Downtown reverse lamps should brighten while reversing');
    assert.equal(await page.evaluate(() => window.__AMBOX_TEST__.testVehicleCameraYaw()), true,
      'Downtown vehicle camera should preserve world-facing direction across mode switches');
    assert.equal(vehicleBuilding.sweptWallDetected, true,
      'fast vehicle movement should detect a thin wall between frames');
    assert.equal(vehicleBuilding.vehicleDoesNotTunnel, true,
      'vehicle should remain outside a thin building wall at high speed');
    const playerBuilding = await page.evaluate(() => window.__AMBOX_TEST__.testPlayerBuildingCollision());
    assert.equal(playerBuilding.collisionDetected, true,
      'player movement should detect a thin wall between frames');
    assert.equal(playerBuilding.endpointIsClear, true,
      'swept collision regression should cover a clear endpoint beyond the wall');
    assert.equal(playerBuilding.doesNotTunnel, true,
      'player and first-person camera should not tunnel through a thin building wall');
    assert.equal(playerBuilding.cameraRemainsOutside, true,
      'first-person camera position should remain outside the building collider');
    assert.equal(playerBuilding.finite, true,
      'player swept collision should keep finite coordinates');
    const vehicleExit = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleExitSafety());
    assert.equal(vehicleExit.fallbackFound, true,
      'vehicle exit should find another side when the preferred side is blocked');
    assert.equal(vehicleExit.fallbackAvoidsBlockedSide, true,
      'vehicle exit should not place the player inside the blocked side');
    assert.equal(vehicleExit.blockedWhenAllSidesBlocked, true,
      'vehicle exit should remain in the car when every exit point is blocked');
    assert.equal(vehicleExit.exitCompleted, true,
      'vehicle exit should complete when a safe position exists');
    assert.equal(vehicleExit.enteredVehicle, true,
      'vehicle entry should activate the selected vehicle');
    assert.equal(vehicleExit.inputClearedOnEnter, true,
      'vehicle entry should clear stale keyboard, touch, ADS and pointer state');
    assert.equal(vehicleExit.inputClearedOnExit, true,
      'vehicle exit should clear stale keyboard, touch, ADS and pointer state');
    assert.equal(vehicleExit.playerVisibleAfterExit, true,
      'player rig should become visible after leaving a vehicle');
    assert.equal(vehicleExit.finite, true,
      'vehicle exit position should remain finite');
    const steeringHandling = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleSteering());
    assert.ok(steeringHandling.highSpeed < steeringHandling.lowSpeed,
      'steering authority should decrease at high speed for stability');
    assert.ok(steeringHandling.highGrip > steeringHandling.lowGrip,
      'higher tire grip should preserve more steering authority');
    const trafficCollision = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleTrafficCollision());
    assert.equal(trafficCollision.collided, true, 'player vehicle should detect a Downtown traffic collision');
    assert.ok(trafficCollision.distance >= 2.59,
      'collision response should separate overlapping vehicle centers');
    assert.ok(trafficCollision.speedAfterImpact < trafficCollision.initialSpeed,
      'impact should reduce player vehicle speed');
    assert.ok(trafficCollision.cooldownAfterImpact > 0,
      'collision response should activate a short cooldown');
    assert.equal(trafficCollision.repeatCollision, false,
      'separated vehicles should not register a duplicate collision on the next update');
    assert.equal(trafficCollision.speedAfterCooldownGuard, trafficCollision.speedAfterImpact,
      'cooldown should prevent repeated impact speed loss');
    assert.equal(trafficCollision.finite, true, 'collision response should keep finite physics state');
    const collisionCooldown = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleCollisionCooldownFrameRate());
    assert.equal(collisionCooldown.collisions, 0,
      'separated traffic should not register a collision while checking cooldown decay');
    assert.ok(Math.abs(collisionCooldown.cooldownAfterFrame - 0.304) < 1e-9,
      'collision cooldown should decay once per frame, not once per traffic vehicle');
    assert.equal(collisionCooldown.finite, true,
      'collision cooldown should remain finite with multiple traffic vehicles');
    const driftHandling = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleDrift());
    assert.ok(driftHandling.peak.hellcat > driftHandling.peak.e30,
      'Hellcat should have a more expressive drift response than E30');
    assert.ok(driftHandling.peak.e30 > driftHandling.peak.supra,
      'E30 should drift more than the more stable Supra');
    assert.ok(driftHandling.recovered.hellcat < driftHandling.peak.hellcat * 0.2,
      'Hellcat lateral slip should recover after steering is released');
    assert.ok(Math.abs(driftHandling.lowSpeedSlip) < 0.01,
      'low-speed steering should not create meaningful drift');
    assert.equal(driftHandling.finite, true, 'drift state should remain finite');
    const vehiclePhysics = await page.evaluate(() => window.__AMBOX_TEST__.testVehiclePhysics());
    assert.ok(vehiclePhysics.highSpeedTraction < vehiclePhysics.lowSpeedTraction,
      'high lateral demand at speed should reduce available traction');
    assert.ok(vehiclePhysics.highGripTraction > vehiclePhysics.highSpeedTraction,
      'higher grip should reduce the simulated traction loss');
    assert.notEqual(vehiclePhysics.frontLoad, vehiclePhysics.rearLoad,
      'longitudinal weight transfer should load front and rear suspension differently');
    assert.ok(vehiclePhysics.leftLoad < vehiclePhysics.rightLoad,
      'cornering should transfer suspension load between left and right wheels');
    const proceduralSurfaces = await page.evaluate(() => window.__AMBOX_TEST__.testProceduralSurfaceLibrary());
    assert.deepEqual(proceduralSurfaces.keys, ['asphalt', 'concrete', 'paintedMetal', 'foliage', 'wetAsphalt', 'glass']);
    assert.equal(proceduralSurfaces.shared, true, 'procedural surface materials should be centrally shared');
    assert.deepEqual(proceduralSurfaces.missingTextureKeys, [], 'every shared surface should retain its procedural texture');
    assert.equal(proceduralSurfaces.textureBacked, true, 'surface materials should reuse their roughness texture for subtle bump detail');
    assert.deepEqual(proceduralSurfaces.textureSizes, Array(6).fill([64, 64]), 'surface maps should stay at a mobile-friendly 64px resolution');
    assert.equal(proceduralSurfaces.repeatWrapping, true, 'procedural surface maps should tile');
    assert.equal(proceduralSurfaces.wetPhysical, true, 'wet asphalt should use a physical clearcoat material');
    assert.equal(proceduralSurfaces.glassTransparent, true, 'existing glass transparency should remain intact');

    const roadSurfaceSelection = await page.evaluate(() => window.__AMBOX_TEST__.testRoadSurfaceMaterialSelection());
    assert.equal(roadSurfaceSelection.stormUsesWet, true, 'storm roads should reuse the shared wet asphalt material');
    assert.equal(roadSurfaceSelection.dryUsesAsphalt, true, 'day roads should retain the shared dry asphalt material');
    assert.equal(roadSurfaceSelection.nightUsesAsphalt, true, 'night roads should retain the shared dry asphalt material');

    const shadowProfiles = await page.evaluate(() => window.__AMBOX_TEST__.testShadowQualityProfiles());
    assert.equal(shadowProfiles.lowDesktop.enabled, false, 'desktop Low should disable dynamic shadows');
    assert.equal(shadowProfiles.mediumDesktop.enabled, true, 'desktop Medium should enable shadows');
    assert.equal(shadowProfiles.mediumDesktop.mapSize, 1024, 'desktop Medium should use a 1024px shadow map');
    assert.equal(shadowProfiles.mediumDesktop.coverage, 100, 'desktop Medium should use a balanced shadow coverage volume');
    assert.equal(shadowProfiles.highDesktop.mapSize, 2048, 'desktop High should use a 2048px shadow map');
    assert.equal(shadowProfiles.highDesktop.coverage, 140, 'desktop High should cover a wider world area');
    assert.equal(shadowProfiles.highTouch.enabled, false, 'touch devices should keep dynamic shadows disabled');
    const downtownSidewalks = await page.evaluate(() => window.__AMBOX_TEST__.testDowntownSidewalkLayout());
    assert.equal(downtownSidewalks.count, 160, 'downtown should build a bounded sidewalk grid around both main streets');
    assert.equal(downtownSidewalks.hasNorthSouth, true, 'downtown sidewalks should cover the north-south street');
    assert.equal(downtownSidewalks.hasEastWest, true, 'downtown sidewalks should cover the east-west street');
    assert.equal(downtownSidewalks.finite, true, 'sidewalk transforms should remain finite');
    assert.equal(downtownSidewalks.bounds, true, 'sidewalk segments should stay inside the district bounds');

    const downtownInterior = await page.evaluate(() => window.__AMBOX_TEST__.testDowntownInterior());
    assert.equal(downtownInterior.built, true, 'Downtown should build the enterable cafe interior');
    assert.equal(downtownInterior.interactionWorks, true, 'player should be able to enter and exit the cafe');
    assert.equal(downtownInterior.initiallyHidden, true, 'cafe interior should remain hidden until entered');
    assert.equal(downtownInterior.colliderCount, 5, 'cafe interior should have bounded wall collision segments');
    assert.equal(downtownInterior.doorwayGap, true, 'cafe interior should retain a clear exit doorway');
    assert.equal(downtownInterior.reservedCafeLot, true, 'cafe should reserve its deterministic exterior lot');
    assert.equal(downtownInterior.finite, true, 'cafe interior collision bounds should remain finite');
    assert.equal(downtownInterior.doorConfigured, true, 'Downtown cafe should register its map-specific entrance');
    const downtownInteriorAvailability = await page.evaluate(() => window.__AMBOX_TEST__.testMapInteriorAvailability());
    assert.equal(downtownInteriorAvailability.mapId, 'downtown');
    assert.equal(downtownInteriorAvailability.built, true);
    assert.equal(downtownInteriorAvailability.doorMatchesMap, true);
    assert.equal(downtownInteriorAvailability.colliderBoundsFinite, true);
    assert.equal(downtownInteriorAvailability.doorClear, true, 'Downtown entrance should remain clear');
    const downtownInteriorInteraction = await page.evaluate(() => window.__AMBOX_TEST__.testMapInteriorInteraction());
    assert.equal(downtownInteriorInteraction.works, true, 'Downtown interior should support enter and exit');
    const downtownLivingCity = await page.evaluate(() => window.__AMBOX_TEST__.testLivingCityMapSystems());
    assert.equal(downtownLivingCity.mapId, 'downtown');
    assert.ok(downtownLivingCity.trafficCount >= 3, 'Downtown should retain its traffic budget');
    assert.ok(downtownLivingCity.pedestrianCount >= 4, 'Downtown should retain its pedestrian budget');
    assert.equal(downtownLivingCity.trafficFinite, true);
    assert.equal(downtownLivingCity.pedestrianFinite, true);
    assert.equal(downtownLivingCity.signalControlled, true, 'Downtown should retain its traffic signal system');
    const downtownEvent = await page.evaluate(() => window.__AMBOX_TEST__.testAmbientEvent());
    assert.equal(downtownEvent.built, true);
    assert.equal(downtownEvent.mapId, 'downtown');
    assert.equal(downtownEvent.startsVisible, true);
    assert.equal(downtownEvent.closesOnSchedule, true);
    assert.equal(downtownEvent.reopensOnSchedule, true);
    assert.equal(downtownEvent.finite, true);

    const downtownBuildingCollision = await page.evaluate(() => window.__AMBOX_TEST__.testDowntownBuildingCollision());
    assert.equal(downtownBuildingCollision.blockedInside, true, 'building collision should block the building footprint');
    assert.equal(downtownBuildingCollision.blockedNearEdge, true, 'building collision should include the player radius');
    assert.equal(downtownBuildingCollision.clearRoad, true, 'building collision should keep road space clear');
    assert.equal(downtownBuildingCollision.clearSidewalk, true, 'building collision should preserve sidewalk clearance');
    assert.ok(downtownBuildingCollision.worldColliderCount > 0, 'Downtown should register generated building colliders');
    assert.equal(downtownBuildingCollision.worldCollidersFinite, true, 'generated building collider bounds should remain finite');
    assert.equal(downtownBuildingCollision.finite, true, 'invalid collision query coordinates should fail open safely');

    const downtownChunks = await page.evaluate(() => window.__AMBOX_TEST__.testDowntownSpatialChunks());
    assert.equal(downtownChunks.deterministic, true,
      'spatial chunk grouping should remain deterministic regardless of input order');
    assert.equal(downtownChunks.totalItems, 6,
      'spatial chunk grouping should retain every valid item');
    assert.equal(downtownChunks.validKeys, true,
      'spatial chunk identifiers should use stable integer grid coordinates');
    assert.equal(downtownChunks.finite, true,
      'spatial chunk lookup should reject invalid coordinates');
    assert.ok(downtownChunks.stats.buildingChunks > 1,
      'Downtown building batches should be split across spatial chunks');
    assert.ok(downtownChunks.stats.signChunks > 0,
      'Downtown neon sign batches should use spatial chunks');
    assert.ok(downtownChunks.stats.maxInstancesPerChunk <= 32,
      'Downtown building instance batches should remain bounded per chunk');

    const downtownAlleys = await page.evaluate(() => window.__AMBOX_TEST__.testDowntownAlleyNetwork());
    assert.equal(downtownAlleys.count >= downtownAlleys.minimum, true, 'downtown should generate a useful alley network');
    assert.equal(downtownAlleys.count <= downtownAlleys.maximum, true, 'downtown alley count should stay bounded for mobile');
    assert.equal(downtownAlleys.finite, true, 'downtown alley transforms should remain finite');
    assert.equal(downtownAlleys.insideDistrict, true, 'downtown alleys should stay inside district bounds');
    assert.equal(downtownAlleys.roadClear, true, 'downtown alleys should not overlap main roads');
    assert.equal(downtownAlleys.plazaClear, true, 'downtown alleys should not overlap the landmark plaza');
    assert.equal(downtownAlleys.bothAxes, true, 'downtown alleys should connect blocks along both axes');

    const downtownPlaza = await page.evaluate(() => window.__AMBOX_TEST__.testDowntownLandmarkPlaza());
    assert.deepEqual(downtownPlaza.center, [30, 30], 'downtown landmark plaza should use its deterministic reserved location');
    assert.equal(downtownPlaza.footprint, 18, 'downtown landmark plaza should stay within its planned footprint');
    assert.equal(downtownPlaza.insideDistrict, true, 'downtown landmark plaza should stay inside district bounds');
    assert.equal(downtownPlaza.clearOfMainRoads, true, 'downtown landmark plaza should not overlap the main roads');
    assert.equal(downtownPlaza.benchCount, 4, 'downtown landmark plaza should include four seating positions');
    assert.equal(downtownPlaza.finite, true, 'downtown landmark transforms should remain finite');

    const atmosphereLayers = await page.evaluate(() => window.__AMBOX_TEST__.testAtmosphereVisualLayers());
    assert.equal(atmosphereLayers.desktopActive, true, 'desktop should build the advanced atmosphere group');
    assert.equal(atmosphereLayers.skyDome, true, 'desktop atmosphere should include the sky dome');
    assert.equal(atmosphereLayers.lowerCloud, true, 'desktop atmosphere should include the lower cloud sheet');
    assert.equal(atmosphereLayers.upperCloud, true, 'desktop atmosphere should include the upper cloud sheet');
    assert.equal(atmosphereLayers.cloudLayers >= 3, true, 'both cloud sheets and the light shaft should update over time');

    const dynamicWorldProfile = await page.evaluate(() => window.__AMBOX_TEST__.testDynamicWorldProfile());
    assert.equal(dynamicWorldProfile.frozen, true, 'dynamic world lighting profiles should be immutable and shared');
    assert.equal(dynamicWorldProfile.count, 7, 'dynamic world should retain all seven day/night keyframes');
    assert.equal(dynamicWorldProfile.ordered, true, 'dynamic world keyframes should remain time ordered');
    assert.equal(dynamicWorldProfile.firstTime, 0);
    assert.equal(dynamicWorldProfile.lastTime, 24);
    const uiRefreshCadence = await page.evaluate(() => window.__AMBOX_TEST__.testGameUiRefreshCadence());
    assert.deepEqual(uiRefreshCadence, [false, false, true, false, true],
      'HUD and minimap refresh should run at a stable 10 Hz cadence without dropping elapsed time');
    const shotProjection = await page.evaluate(() => window.__AMBOX_TEST__.testShotTargetProjection());
    assert.equal(shotProjection.centered, 10,
      'centered targets should preserve the original shot distance');
    assert.equal(shotProjection.offAxis, Infinity,
      'targets outside the shot cone should be rejected');
    assert.equal(shotProjection.behind, Infinity,
      'targets behind the shot origin should be rejected');
    assert.equal(shotProjection.beyondRange, Infinity,
      'targets beyond the maximum shot distance should be rejected');
    assert.ok(Math.abs(shotProjection.headOffset - Math.sqrt(145)) < 1e-9,
      'target head offsets should be included in shot distance');
    const surfaceHandling = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleSurfaces());
    assert.deepEqual(surfaceHandling.ids, ['asphalt', 'grass', 'gravel', 'rail', 'concrete']);
    assert.ok(surfaceHandling.asphaltLaunch > surfaceHandling.grassLaunch,
      'grass should reduce acceleration compared with asphalt');
    assert.ok(surfaceHandling.grassCoast < surfaceHandling.asphaltCoast,
      'grass should increase rolling resistance compared with asphalt');
    assert.ok(surfaceHandling.railTraction < surfaceHandling.asphaltTraction,
      'rail crossing should provide less traction than asphalt');
    const surfaceFx = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleSurfaceFX());
    assert.equal(surfaceFx.grass, 'dust');
    assert.equal(surfaceFx.gravel, 'dust');
    assert.equal(surfaceFx.rail, 'spark');
    assert.equal(surfaceFx.asphaltCorner, 'skid');
    assert.equal(surfaceFx.slowAsphalt, 'none');
    assert.ok(surfaceFx.limits.particles <= 40 && surfaceFx.limits.tireMarks <= 64,
      'surface visual effects should stay within bounded particle and tire-mark pools');
    const surfaceFxProfiles = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleSurfaceFxLimitProfiles());
    assert.equal(surfaceFxProfiles.desktopStable, true,
      'desktop FX limits should reuse a stable profile object');
    assert.equal(surfaceFxProfiles.touchStable, true,
      'touch FX limits should reuse a stable profile object');
    assert.equal(surfaceFxProfiles.profilesDistinct, true,
      'desktop and touch FX profiles should remain separate');
    assert.deepEqual(surfaceFxProfiles.desktop, { particles: 40, tireMarks: 64, interval: 0.11 });
    assert.deepEqual(surfaceFxProfiles.touch, { particles: 12, tireMarks: 20, interval: 0.22 });
    assert.equal(surfaceFxProfiles.frozen, true,
      'shared FX limit profiles should be immutable');
    const surfaceParticlePool = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleSurfaceParticlePooling());
    assert.equal(surfaceParticlePool.pooledAfterExpiry, 2,
      'expired surface particles should move into the reusable pool');
    assert.equal(surfaceParticlePool.reusedMeshes, 2,
      'new surface particles should reuse pooled meshes');
    assert.equal(surfaceParticlePool.reusedVelocities, 2,
      'new surface particles should reuse pooled velocity vectors');
    assert.equal(surfaceParticlePool.activeCount, 2,
      'recycled surface particles should return to the active list');
    assert.equal(surfaceParticlePool.finite, true,
      'recycled surface particle state should remain finite');
    const tireMarkPool = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleTireMarkPooling());
    assert.equal(tireMarkPool.pooledAfterExpiry, 2,
      'expired tire marks should move into the reusable pool');
    assert.equal(tireMarkPool.reusedMeshes, 2,
      'new tire marks should reuse pooled meshes');
    assert.equal(tireMarkPool.reusedMaterials, 2,
      'new tire marks should reuse pooled materials');
    assert.equal(tireMarkPool.activeCount, 2,
      'recycled tire marks should return to the active list');
    assert.equal(tireMarkPool.finite, true,
      'recycled tire mark state should remain finite');

    const pauseInputReset = await page.evaluate(() => window.__AMBOX_TEST__.testPauseInputReset());
    assert.equal(pauseInputReset.available, true, 'pause input reset test should run during active gameplay');
    assert.equal(pauseInputReset.clearedWhilePaused, true, 'pausing should clear held keyboard and touch input');
    assert.equal(pauseInputReset.resumed, true, 'game should resume after the pause input reset test');

    await page.locator('#btn-pause').click();
    await page.locator('#ambox-pause-overlay').waitFor({ state: 'visible' });
    await page.locator('#ambox-settings').click();
    await page.locator('#settings-modal').waitFor({ state: 'visible' });
    for (const quality of ['medium', 'low', 'high']) {
      await page.locator('#setting-quality').selectOption(quality);
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('ambox_settings_v1')).quality), quality);
    }
    await page.locator('#btn-close-settings').click();
    await page.locator('#settings-modal').waitFor({ state: 'hidden' });
    await page.locator('#ambox-pause-overlay').waitFor({ state: 'visible' });
    await page.locator('#ambox-resume').click();
    await page.locator('#ambox-pause-overlay').waitFor({ state: 'hidden' });
    await page.keyboard.press('Escape');
    await page.locator('#ambox-pause-overlay').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await page.locator('#ambox-pause-overlay').waitFor({ state: 'hidden' });

    await page.locator('#btn-pause').click();
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
      page.locator('#ambox-menu').click()
    ]);
    await page.waitForFunction(() => !document.body.classList.contains('in-game') && !document.querySelector('#menu')?.classList.contains('hidden'));
    assert.equal(await page.evaluate(() => {
      const canvas = document.querySelector('#game-canvas');
      if (!canvas) return true;
      const style = getComputedStyle(canvas);
      return style.visibility === 'hidden' && style.pointerEvents === 'none';
    }), true, 'game canvas should stop intercepting input after returning to the menu');
    assert.deepEqual(pageErrors, [], 'desktop flow should not produce uncaught page errors');
    await page.close();
  }


  for (const [mapId, expectedName] of [
    ['hillside', 'Hillside Corner Store'],
    ['railway', 'Railway Station Shop']
  ]) {
    const { page, pageErrors } = await openGame();
    await page.locator('[data-tab="worlds"]').click();
    await page.locator('.map-card[data-map="' + mapId + '"]').click();
    await page.locator('[data-tab="play"]').click();
    await page.locator('#btn-solo').click();
    await page.waitForFunction(() => document.body.classList.contains('in-game') && !!document.querySelector('#game-canvas'), null, { timeout: 90000 });
    const availability = await page.evaluate(() => window.__AMBOX_TEST__.testMapInteriorAvailability());
    assert.equal(availability.mapId, mapId, mapId + ' should load the selected map');
    assert.equal(availability.built, true, mapId + ' should build its enterable landmark');
    assert.equal(availability.initiallyHidden, true, mapId + ' interior should stay hidden until entered');
    assert.equal(availability.doorMatchesMap, true, mapId + ' entrance should be registered to the active map');
    assert.equal(availability.doorFinite, true, mapId + ' entrance coordinates should be finite');
    assert.equal(availability.colliderBoundsFinite, true, mapId + ' interior collision bounds should be finite');
    assert.equal(availability.exteriorColliderCount, 5, mapId + ' should have five exterior wall collision segments');
    assert.equal(availability.doorClear, true, mapId + ' should keep its entrance gap clear');
    assert.equal(availability.sideWallBlocked, true, mapId + ' should block walking through exterior side walls');
    assert.equal(availability.name, expectedName, mapId + ' should show its own landmark identity');
    const interaction = await page.evaluate(() => window.__AMBOX_TEST__.testMapInteriorInteraction());
    assert.equal(interaction.works, true, mapId + ' should support entering and exiting its interior');
    assert.deepEqual(pageErrors, [], mapId + ' should not produce uncaught page errors');
    const livingCity = await page.evaluate(() => window.__AMBOX_TEST__.testLivingCityMapSystems());
    assert.equal(livingCity.mapId, mapId, mapId + ' should report its active living-city profile');
    assert.ok(livingCity.trafficCount > 0, mapId + ' should have ambient traffic');
    assert.ok(livingCity.pedestrianCount > 0, mapId + ' should have ambient pedestrians');
    assert.equal(livingCity.trafficFinite, true, mapId + ' traffic state should remain finite');
    assert.equal(livingCity.pedestrianFinite, true, mapId + ' pedestrian state should remain finite');
    assert.equal(livingCity.signalControlled, false, mapId + ' should not inherit Downtown-only traffic signals');
    assert.equal(livingCity.railwayTrafficAvoidsTracks, true, mapId + ' traffic should stay off the railway tracks');
    const courierSystems = await page.evaluate(() => window.__AMBOX_TEST__.testCourierContractSystems());
    assert.equal(courierSystems.allMapsCovered, true, mapId + ' courier contract should use asphalt pickup and delivery points on all maps');
    assert.equal(courierSystems.activeMapId, mapId);
    assert.equal(courierSystems.pickupClear, true, mapId + ' courier pickup should avoid building colliders');
    assert.equal(courierSystems.deliveryClear, true, mapId + ' courier delivery should avoid building colliders');
    assert.equal(courierSystems.missedTargetIgnored, true, mapId + ' courier should ignore distant targets');
    assert.equal(courierSystems.pickupAdvancesStage, true, mapId + ' courier pickup should advance the contract');
    assert.equal(courierSystems.deliveryCompletesContract, true, mapId + ' courier delivery should complete the contract');
    assert.equal(courierSystems.timerContinuesOutsideVehicle, true, mapId + ' courier timer should keep counting after exiting the car');
    assert.equal(courierSystems.timeFormats, true, mapId + ' courier timer should format correctly');
    const courierEntryGate = await page.evaluate(() => window.__AMBOX_TEST__.testCourierContractEntryGate());
    assert.equal(courierEntryGate.noVehicleRejected, true, mapId + ' courier contracts should require a vehicle');
    assert.equal(courierEntryGate.onlineRejected, true, mapId + ' courier contracts should remain offline-only');
    assert.equal(courierEntryGate.drivingTrialConflictRejected, true, mapId + ' courier should not overlap a driving trial');
    assert.equal(courierEntryGate.courierConflictRejected, true, mapId + ' driving trial should not overlap a courier contract');
    const courierRecords = await page.evaluate(() => window.__AMBOX_TEST__.testCourierRecordStorage());
    assert.equal(courierRecords.firstSetsRecord, true, mapId + ' first courier run should save a record');
    assert.equal(courierRecords.slowerKeepsRecord, true, mapId + ' slower courier run should keep its best time');
    assert.equal(courierRecords.fasterReplacesRecord, true, mapId + ' faster courier run should improve its record');
    assert.equal(courierRecords.persistsPerMap, true, mapId + ' courier record should persist per map');
    const courierRun = await page.evaluate(() => window.__AMBOX_TEST__.testCourierContractRun());
    assert.equal(courierRun.started, true, mapId + ' courier contract should start with a vehicle');
    assert.equal(courierRun.pickedUp, true, mapId + ' courier contract should collect its package');
    assert.equal(courierRun.cargoAttached, true, mapId + ' courier package should attach to the vehicle');
    assert.equal(courierRun.cargoTransfersToReplacement, true, mapId + ' courier package should transfer with a vehicle change');
    assert.equal(courierRun.completed, true, mapId + ' courier contract should finish at delivery');
    assert.equal(courierRun.reward, courierRun.expectedReward, mapId + ' courier contract should award the expected reward');
    const drivingTrialSystems = await page.evaluate(() => window.__AMBOX_TEST__.testDrivingTrialSystems());
    assert.equal(drivingTrialSystems.allMapsCovered, true, mapId + ' driving trial should include valid asphalt checkpoints on all three maps');
    assert.equal(drivingTrialSystems.activeMapId, mapId);
    assert.equal(drivingTrialSystems.activeMapWaypointsClear, true, mapId + ' driving trial checkpoints should avoid building colliders');
    assert.equal(drivingTrialSystems.missedCheckpointIgnored, true, mapId + ' driving trial should ignore distant checkpoints');
    assert.equal(drivingTrialSystems.checkpointsAdvanceInOrder, true, mapId + ' driving trial checkpoints should advance in order');
    assert.equal(drivingTrialSystems.finalCheckpointCompletes, true, mapId + ' driving trial should complete its route');
    assert.equal(drivingTrialSystems.timeFormats, true, mapId + ' driving trial timer should handle minute rollover');
    const drivingTrialEntryGate = await page.evaluate(() => window.__AMBOX_TEST__.testDrivingTrialEntryGate());
    assert.equal(drivingTrialEntryGate.requiresVehicle, true, mapId + ' driving trial should require a vehicle');
    assert.equal(drivingTrialEntryGate.offlineOnly, true, mapId + ' driving trial rewards should remain offline-only');
    const drivingTrialRun = await page.evaluate(() => window.__AMBOX_TEST__.testDrivingTrialRun());
    assert.equal(drivingTrialRun.started, true, mapId + ' driving trial should start in an occupied vehicle');
    assert.equal(drivingTrialRun.completed, true, mapId + ' driving trial should complete on its final checkpoint');
    assert.equal(drivingTrialRun.checkpointCount, 4, mapId + ' driving trial should process every checkpoint');
    assert.equal(drivingTrialRun.reward, drivingTrialRun.expectedReward, mapId + ' driving trial should award the correct map reward');
    const mapCollision = await page.evaluate(() => window.__AMBOX_TEST__.testMapBuildingCollision());
    assert.equal(mapCollision.mapId, mapId);
    assert.ok(mapCollision.count > 0, mapId + ' should register generated building colliders');
    assert.equal(mapCollision.finite, true, mapId + ' building collider bounds should be finite');
    assert.equal(mapCollision.centerBlocked, true, mapId + ' should block movement through a building');
    assert.equal(mapCollision.spawnClear, true, mapId + ' should keep the starting road clear');
    assert.equal(mapCollision.sweptStartClear, true, mapId + ' should expose a safe approach to test a building collider');
    assert.equal(mapCollision.sweptMovementBlocked, true, mapId + ' swept movement should stop at a real building collider');
    assert.equal(mapCollision.sweptCameraClear, true, mapId + ' stopped first-person camera position should remain outside the collider');
    const vehicleLighting = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleLighting());
    assert.ok(vehicleLighting.vehicleCount >= 3, mapId + ' should create player vehicles for all car models');
    assert.equal(vehicleLighting.cockpitAssetsPresent, true, mapId + ' vehicles should include a driver cockpit');
    assert.equal(vehicleLighting.lightAssetsPresent, true, mapId + ' vehicles should include headlights, brake and reverse lamps');
    assert.equal(vehicleLighting.forwardBrake, true, 'forward braking should activate brake lights');
    assert.equal(vehicleLighting.reverseBrake, true, 'braking out of reverse should activate brake lights');
    assert.equal(vehicleLighting.reverseLamp, true, 'reverse movement should activate reverse lamps');
    assert.equal(vehicleLighting.coastingNoBrake, true, 'coasting should not falsely illuminate brake or reverse lamps');
    assert.equal(vehicleLighting.brakeLampBrightens, true, 'brake lamps should brighten while braking');
    assert.equal(vehicleLighting.reverseLampBrightens, true, 'reverse lamps should brighten while reversing');
    assert.equal(vehicleLighting.headlightMatchesTheme, true, mapId + ' headlights should match the selected world theme');
    assert.equal(vehicleLighting.nightAmount > 0.9, mapId === 'downtown',
      mapId + ' should use the correct day/night headlight profile');
    assert.equal(await page.evaluate(() => window.__AMBOX_TEST__.testVehicleCameraYaw()), true,
      'vehicle camera yaw should preserve world-facing direction when entering and leaving a car');
    const ambientEvent = await page.evaluate(() => window.__AMBOX_TEST__.testAmbientEvent());
    assert.equal(ambientEvent.built, true, mapId + ' should build its ambient event');
    assert.equal(ambientEvent.mapId, mapId);
    assert.equal(ambientEvent.startsVisible, true, mapId + ' ambient event should start visible');
    assert.equal(ambientEvent.closesOnSchedule, true, mapId + ' ambient event should close on schedule');
    assert.equal(ambientEvent.reopensOnSchedule, true, mapId + ' ambient event should reopen on schedule');
    assert.equal(ambientEvent.finite, true, mapId + ' ambient event state should remain finite');
    await page.close();
  }

  {
    const { page, pageErrors } = await openGame({ touch: true });
    await page.locator('#btn-solo').click();
    await page.waitForFunction(() => document.body.classList.contains('in-game') && !!document.querySelector('#game-canvas'), null, { timeout: 90000 });
    const quality = await page.evaluate(() => JSON.parse(localStorage.getItem('ambox_settings_v1')).quality);
    assert.equal(quality, 'low', 'first-time touch profile should default to Low');
    assert.equal(await page.locator('#touch-controls').evaluate(el => !el.classList.contains('hidden')), true);
    const touchLayout = await page.evaluate(() => {
      const bounds = selector => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
      };
      return {
        viewport: { width: innerWidth, height: innerHeight },
        joystick: bounds('#joystick-base'),
        actions: [...document.querySelectorAll('#action-buttons button')].map(button => {
          const rect = button.getBoundingClientRect();
          return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
        }),
        containerPointerEvents: getComputedStyle(document.querySelector('#touch-controls')).pointerEvents,
        joystickPointerEvents: getComputedStyle(document.querySelector('#joystick-base')).pointerEvents,
        actionsPointerEvents: getComputedStyle(document.querySelector('#action-buttons')).pointerEvents
      };
    });
    const insideViewport = rect =>
      rect.left >= 0 && rect.top >= 0 &&
      rect.right <= touchLayout.viewport.width &&
      rect.bottom <= touchLayout.viewport.height;
    assert.equal(insideViewport(touchLayout.joystick), true,
      'mobile joystick should remain fully inside the viewport');
    assert.ok(touchLayout.actions.length >= 1 &&
      touchLayout.actions.every(insideViewport),
      'mobile action buttons should remain fully inside the viewport');
    assert.equal(touchLayout.containerPointerEvents, 'none',
      'touch-control overlay should not block taps outside its controls');
    assert.equal(touchLayout.joystickPointerEvents, 'auto',
      'mobile joystick should receive touch input');
    assert.equal(touchLayout.actionsPointerEvents, 'auto',
      'mobile action buttons should receive touch input');
    assert.deepEqual(pageErrors, [], 'touch flow should not produce uncaught page errors');
    await page.close();
  }

  console.log('AmBox browser smoke tests passed: desktop flow and touch defaults.');
} finally {
  await browser.close();
}
    assert.equal(drivingTrialSystems.allMapsCovered, true, 'driving trial should include valid asphalt checkpoints on all three maps');
    assert.equal(drivingTrialSystems.activeMapId, 'downtown', 'Downtown trial test should run on the selected Downtown map');
    assert.equal(drivingTrialSystems.activeMapWaypointsClear, true, 'Downtown driving trial checkpoints should be clear of building colliders');
    assert.equal(drivingTrialSystems.missedCheckpointIgnored, true, 'driving trial should ignore a player outside the active checkpoint');
    assert.equal(drivingTrialSystems.checkpointsAdvanceInOrder, true, 'driving trial should advance each checkpoint in order');
    assert.equal(drivingTrialSystems.finalCheckpointCompletes, true, 'driving trial should finish after its final checkpoint');
    assert.equal(drivingTrialSystems.timeFormats, true, 'driving trial timer should format minutes and seconds consistently');
    const drivingTrialEntryGate = await page.evaluate(() => window.__AMBOX_TEST__.testDrivingTrialEntryGate());
    assert.equal(drivingTrialEntryGate.requiresVehicle, true, 'Downtown driving trial should require a vehicle');
    assert.equal(drivingTrialEntryGate.offlineOnly, true, 'Downtown driving trial rewards should remain local until server validation exists');
    assert.equal(await page.locator('#btn-driving-trial').isVisible(), true, 'driving trial should be available in the in-game quick controls');
    const drivingTrialRecords = await page.evaluate(() => window.__AMBOX_TEST__.testDrivingTrialRecordStorage());
    assert.equal(drivingTrialRecords.firstRunSetsRecord, true, 'first driving trial should save an initial best time');
    assert.equal(drivingTrialRecords.slowerRunKeepsRecord, true, 'slower driving trial should not replace the best time');
    assert.equal(drivingTrialRecords.fasterRunReplacesRecord, true, 'faster driving trial should replace the best time');
    assert.equal(drivingTrialRecords.persistsPerMap, true, 'driving trial best time should persist under the active map');
    const drivingTrialWorldReset = await page.evaluate(() => window.__AMBOX_TEST__.testDrivingTrialWorldReset());
    assert.equal(drivingTrialWorldReset.cancelled, true, 'rebuilding the selected world should cancel an active driving trial');
    assert.equal(drivingTrialWorldReset.clearedMarkers, true, 'rebuilding the selected world should dispose old checkpoint markers');
    const drivingTrialRun = await page.evaluate(() => window.__AMBOX_TEST__.testDrivingTrialRun());
    assert.equal(drivingTrialRun.started, true, 'driving trial should start when a vehicle is occupied');
    assert.equal(drivingTrialRun.completed, true, 'driving trial should complete after all Downtown checkpoints');
    assert.equal(drivingTrialRun.checkpointCount, 4, 'driving trial should count all four checkpoints');
    assert.equal(drivingTrialRun.reward, drivingTrialRun.expectedReward, 'driving trial should award the map reward exactly once');
    const vehicleBuilding = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleBuildingCollision());
    assert.equal(vehicleBuilding.cornerCollisionDetected, true,
      'vehicle should detect building collision on a diagonal approach');
    assert.equal(vehicleBuilding.slidesAlongClearAxis, true,
      'vehicle should advance to the wall and slide safely along its open side');
    assert.equal(vehicleBuilding.blockedByWall, true,
      'vehicle should stop when a wall blocks its full movement');
    assert.equal(vehicleBuilding.remainsOutsideWall, true,
      'vehicle should not cross a building wall');
    assert.equal(vehicleBuilding.finite, true,
      'vehicle building collision should keep finite coordinates');
    const downtownVehicleLighting = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleLighting());
    assert.ok(downtownVehicleLighting.vehicleCount >= 3, 'Downtown should create all player vehicle models');
    assert.equal(downtownVehicleLighting.cockpitAssetsPresent, true, 'Downtown vehicles should include driver cockpits');
    assert.equal(downtownVehicleLighting.lightAssetsPresent, true, 'Downtown vehicles should include all lamp assemblies');
    assert.equal(downtownVehicleLighting.headlightMatchesTheme, true, 'Downtown headlight intensity should match night theme');
    assert.ok(downtownVehicleLighting.nightAmount > 0.9, 'Downtown should use the night headlight profile');
    assert.equal(downtownVehicleLighting.brakeLampBrightens, true, 'Downtown brake lamps should brighten under braking');
    assert.equal(downtownVehicleLighting.reverseLampBrightens, true, 'Downtown reverse lamps should brighten while reversing');
    assert.equal(await page.evaluate(() => window.__AMBOX_TEST__.testVehicleCameraYaw()), true,
      'Downtown vehicle camera should preserve world-facing direction across mode switches');
    assert.equal(vehicleBuilding.sweptWallDetected, true,
      'fast vehicle movement should detect a thin wall between frames');
    assert.equal(vehicleBuilding.vehicleDoesNotTunnel, true,
      'vehicle should remain outside a thin building wall at high speed');
    const playerBuilding = await page.evaluate(() => window.__AMBOX_TEST__.testPlayerBuildingCollision());
    assert.equal(playerBuilding.collisionDetected, true,
      'player movement should detect a thin wall between frames');
    assert.equal(playerBuilding.endpointIsClear, true,
      'swept collision regression should cover a clear endpoint beyond the wall');
    assert.equal(playerBuilding.doesNotTunnel, true,
      'player and first-person camera should not tunnel through a thin building wall');
    assert.equal(playerBuilding.cameraRemainsOutside, true,
      'first-person camera position should remain outside the building collider');
    assert.equal(playerBuilding.finite, true,
      'player swept collision should keep finite coordinates');
    const vehicleExit = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleExitSafety());
    assert.equal(vehicleExit.fallbackFound, true,
      'vehicle exit should find another side when the preferred side is blocked');
    assert.equal(vehicleExit.fallbackAvoidsBlockedSide, true,
      'vehicle exit should not place the player inside the blocked side');
    assert.equal(vehicleExit.blockedWhenAllSidesBlocked, true,
      'vehicle exit should remain in the car when every exit point is blocked');
    assert.equal(vehicleExit.exitCompleted, true,
      'vehicle exit should complete when a safe position exists');
    assert.equal(vehicleExit.enteredVehicle, true,
      'vehicle entry should activate the selected vehicle');
    assert.equal(vehicleExit.inputClearedOnEnter, true,
      'vehicle entry should clear stale keyboard, touch, ADS and pointer state');
    assert.equal(vehicleExit.inputClearedOnExit, true,
      'vehicle exit should clear stale keyboard, touch, ADS and pointer state');
    assert.equal(vehicleExit.playerVisibleAfterExit, true,
      'player rig should become visible after leaving a vehicle');
    assert.equal(vehicleExit.finite, true,
      'vehicle exit position should remain finite');
    const steeringHandling = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleSteering());
    assert.ok(steeringHandling.highSpeed < steeringHandling.lowSpeed,
      'steering authority should decrease at high speed for stability');
    assert.ok(steeringHandling.highGrip > steeringHandling.lowGrip,
      'higher tire grip should preserve more steering authority');
    const trafficCollision = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleTrafficCollision());
    assert.equal(trafficCollision.collided, true, 'player vehicle should detect a Downtown traffic collision');
    assert.ok(trafficCollision.distance >= 2.59,
      'collision response should separate overlapping vehicle centers');
    assert.ok(trafficCollision.speedAfterImpact < trafficCollision.initialSpeed,
      'impact should reduce player vehicle speed');
    assert.ok(trafficCollision.cooldownAfterImpact > 0,
      'collision response should activate a short cooldown');
    assert.equal(trafficCollision.repeatCollision, false,
      'separated vehicles should not register a duplicate collision on the next update');
    assert.equal(trafficCollision.speedAfterCooldownGuard, trafficCollision.speedAfterImpact,
      'cooldown should prevent repeated impact speed loss');
    assert.equal(trafficCollision.finite, true, 'collision response should keep finite physics state');
    const collisionCooldown = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleCollisionCooldownFrameRate());
    assert.equal(collisionCooldown.collisions, 0,
      'separated traffic should not register a collision while checking cooldown decay');
    assert.ok(Math.abs(collisionCooldown.cooldownAfterFrame - 0.304) < 1e-9,
      'collision cooldown should decay once per frame, not once per traffic vehicle');
    assert.equal(collisionCooldown.finite, true,
      'collision cooldown should remain finite with multiple traffic vehicles');
    const driftHandling = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleDrift());
    assert.ok(driftHandling.peak.hellcat > driftHandling.peak.e30,
      'Hellcat should have a more expressive drift response than E30');
    assert.ok(driftHandling.peak.e30 > driftHandling.peak.supra,
      'E30 should drift more than the more stable Supra');
    assert.ok(driftHandling.recovered.hellcat < driftHandling.peak.hellcat * 0.2,
      'Hellcat lateral slip should recover after steering is released');
    assert.ok(Math.abs(driftHandling.lowSpeedSlip) < 0.01,
      'low-speed steering should not create meaningful drift');
    assert.equal(driftHandling.finite, true, 'drift state should remain finite');
    const vehiclePhysics = await page.evaluate(() => window.__AMBOX_TEST__.testVehiclePhysics());
    assert.ok(vehiclePhysics.highSpeedTraction < vehiclePhysics.lowSpeedTraction,
      'high lateral demand at speed should reduce available traction');
    assert.ok(vehiclePhysics.highGripTraction > vehiclePhysics.highSpeedTraction,
      'higher grip should reduce the simulated traction loss');
    assert.notEqual(vehiclePhysics.frontLoad, vehiclePhysics.rearLoad,
      'longitudinal weight transfer should load front and rear suspension differently');
    assert.ok(vehiclePhysics.leftLoad < vehiclePhysics.rightLoad,
      'cornering should transfer suspension load between left and right wheels');
    const proceduralSurfaces = await page.evaluate(() => window.__AMBOX_TEST__.testProceduralSurfaceLibrary());
    assert.deepEqual(proceduralSurfaces.keys, ['asphalt', 'concrete', 'paintedMetal', 'foliage', 'wetAsphalt', 'glass']);
    assert.equal(proceduralSurfaces.shared, true, 'procedural surface materials should be centrally shared');
    assert.deepEqual(proceduralSurfaces.missingTextureKeys, [], 'every shared surface should retain its procedural texture');
    assert.equal(proceduralSurfaces.textureBacked, true, 'surface materials should reuse their roughness texture for subtle bump detail');
    assert.deepEqual(proceduralSurfaces.textureSizes, Array(6).fill([64, 64]), 'surface maps should stay at a mobile-friendly 64px resolution');
    assert.equal(proceduralSurfaces.repeatWrapping, true, 'procedural surface maps should tile');
    assert.equal(proceduralSurfaces.wetPhysical, true, 'wet asphalt should use a physical clearcoat material');
    assert.equal(proceduralSurfaces.glassTransparent, true, 'existing glass transparency should remain intact');

    const roadSurfaceSelection = await page.evaluate(() => window.__AMBOX_TEST__.testRoadSurfaceMaterialSelection());
    assert.equal(roadSurfaceSelection.stormUsesWet, true, 'storm roads should reuse the shared wet asphalt material');
    assert.equal(roadSurfaceSelection.dryUsesAsphalt, true, 'day roads should retain the shared dry asphalt material');
    assert.equal(roadSurfaceSelection.nightUsesAsphalt, true, 'night roads should retain the shared dry asphalt material');

    const shadowProfiles = await page.evaluate(() => window.__AMBOX_TEST__.testShadowQualityProfiles());
    assert.equal(shadowProfiles.lowDesktop.enabled, false, 'desktop Low should disable dynamic shadows');
    assert.equal(shadowProfiles.mediumDesktop.enabled, true, 'desktop Medium should enable shadows');
    assert.equal(shadowProfiles.mediumDesktop.mapSize, 1024, 'desktop Medium should use a 1024px shadow map');
    assert.equal(shadowProfiles.mediumDesktop.coverage, 100, 'desktop Medium should use a balanced shadow coverage volume');
    assert.equal(shadowProfiles.highDesktop.mapSize, 2048, 'desktop High should use a 2048px shadow map');
    assert.equal(shadowProfiles.highDesktop.coverage, 140, 'desktop High should cover a wider world area');
    assert.equal(shadowProfiles.highTouch.enabled, false, 'touch devices should keep dynamic shadows disabled');
    const downtownSidewalks = await page.evaluate(() => window.__AMBOX_TEST__.testDowntownSidewalkLayout());
    assert.equal(downtownSidewalks.count, 160, 'downtown should build a bounded sidewalk grid around both main streets');
    assert.equal(downtownSidewalks.hasNorthSouth, true, 'downtown sidewalks should cover the north-south street');
    assert.equal(downtownSidewalks.hasEastWest, true, 'downtown sidewalks should cover the east-west street');
    assert.equal(downtownSidewalks.finite, true, 'sidewalk transforms should remain finite');
    assert.equal(downtownSidewalks.bounds, true, 'sidewalk segments should stay inside the district bounds');

    const downtownInterior = await page.evaluate(() => window.__AMBOX_TEST__.testDowntownInterior());
    assert.equal(downtownInterior.built, true, 'Downtown should build the enterable cafe interior');
    assert.equal(downtownInterior.interactionWorks, true, 'player should be able to enter and exit the cafe');
    assert.equal(downtownInterior.initiallyHidden, true, 'cafe interior should remain hidden until entered');
    assert.equal(downtownInterior.colliderCount, 5, 'cafe interior should have bounded wall collision segments');
    assert.equal(downtownInterior.doorwayGap, true, 'cafe interior should retain a clear exit doorway');
    assert.equal(downtownInterior.reservedCafeLot, true, 'cafe should reserve its deterministic exterior lot');
    assert.equal(downtownInterior.finite, true, 'cafe interior collision bounds should remain finite');
    assert.equal(downtownInterior.doorConfigured, true, 'Downtown cafe should register its map-specific entrance');
    const downtownInteriorAvailability = await page.evaluate(() => window.__AMBOX_TEST__.testMapInteriorAvailability());
    assert.equal(downtownInteriorAvailability.mapId, 'downtown');
    assert.equal(downtownInteriorAvailability.built, true);
    assert.equal(downtownInteriorAvailability.doorMatchesMap, true);
    assert.equal(downtownInteriorAvailability.colliderBoundsFinite, true);
    assert.equal(downtownInteriorAvailability.doorClear, true, 'Downtown entrance should remain clear');
    const downtownInteriorInteraction = await page.evaluate(() => window.__AMBOX_TEST__.testMapInteriorInteraction());
    assert.equal(downtownInteriorInteraction.works, true, 'Downtown interior should support enter and exit');
    const downtownLivingCity = await page.evaluate(() => window.__AMBOX_TEST__.testLivingCityMapSystems());
    assert.equal(downtownLivingCity.mapId, 'downtown');
    assert.ok(downtownLivingCity.trafficCount >= 3, 'Downtown should retain its traffic budget');
    assert.ok(downtownLivingCity.pedestrianCount >= 4, 'Downtown should retain its pedestrian budget');
    assert.equal(downtownLivingCity.trafficFinite, true);
    assert.equal(downtownLivingCity.pedestrianFinite, true);
    assert.equal(downtownLivingCity.signalControlled, true, 'Downtown should retain its traffic signal system');
    const downtownEvent = await page.evaluate(() => window.__AMBOX_TEST__.testAmbientEvent());
    assert.equal(downtownEvent.built, true);
    assert.equal(downtownEvent.mapId, 'downtown');
    assert.equal(downtownEvent.startsVisible, true);
    assert.equal(downtownEvent.closesOnSchedule, true);
    assert.equal(downtownEvent.reopensOnSchedule, true);
    assert.equal(downtownEvent.finite, true);

    const downtownBuildingCollision = await page.evaluate(() => window.__AMBOX_TEST__.testDowntownBuildingCollision());
    assert.equal(downtownBuildingCollision.blockedInside, true, 'building collision should block the building footprint');
    assert.equal(downtownBuildingCollision.blockedNearEdge, true, 'building collision should include the player radius');
    assert.equal(downtownBuildingCollision.clearRoad, true, 'building collision should keep road space clear');
    assert.equal(downtownBuildingCollision.clearSidewalk, true, 'building collision should preserve sidewalk clearance');
    assert.ok(downtownBuildingCollision.worldColliderCount > 0, 'Downtown should register generated building colliders');
    assert.equal(downtownBuildingCollision.worldCollidersFinite, true, 'generated building collider bounds should remain finite');
    assert.equal(downtownBuildingCollision.finite, true, 'invalid collision query coordinates should fail open safely');

    const downtownChunks = await page.evaluate(() => window.__AMBOX_TEST__.testDowntownSpatialChunks());
    assert.equal(downtownChunks.deterministic, true,
      'spatial chunk grouping should remain deterministic regardless of input order');
    assert.equal(downtownChunks.totalItems, 6,
      'spatial chunk grouping should retain every valid item');
    assert.equal(downtownChunks.validKeys, true,
      'spatial chunk identifiers should use stable integer grid coordinates');
    assert.equal(downtownChunks.finite, true,
      'spatial chunk lookup should reject invalid coordinates');
    assert.ok(downtownChunks.stats.buildingChunks > 1,
      'Downtown building batches should be split across spatial chunks');
    assert.ok(downtownChunks.stats.signChunks > 0,
      'Downtown neon sign batches should use spatial chunks');
    assert.ok(downtownChunks.stats.maxInstancesPerChunk <= 32,
      'Downtown building instance batches should remain bounded per chunk');

    const downtownAlleys = await page.evaluate(() => window.__AMBOX_TEST__.testDowntownAlleyNetwork());
    assert.equal(downtownAlleys.count >= downtownAlleys.minimum, true, 'downtown should generate a useful alley network');
    assert.equal(downtownAlleys.count <= downtownAlleys.maximum, true, 'downtown alley count should stay bounded for mobile');
    assert.equal(downtownAlleys.finite, true, 'downtown alley transforms should remain finite');
    assert.equal(downtownAlleys.insideDistrict, true, 'downtown alleys should stay inside district bounds');
    assert.equal(downtownAlleys.roadClear, true, 'downtown alleys should not overlap main roads');
    assert.equal(downtownAlleys.plazaClear, true, 'downtown alleys should not overlap the landmark plaza');
    assert.equal(downtownAlleys.bothAxes, true, 'downtown alleys should connect blocks along both axes');

    const downtownPlaza = await page.evaluate(() => window.__AMBOX_TEST__.testDowntownLandmarkPlaza());
    assert.deepEqual(downtownPlaza.center, [30, 30], 'downtown landmark plaza should use its deterministic reserved location');
    assert.equal(downtownPlaza.footprint, 18, 'downtown landmark plaza should stay within its planned footprint');
    assert.equal(downtownPlaza.insideDistrict, true, 'downtown landmark plaza should stay inside district bounds');
    assert.equal(downtownPlaza.clearOfMainRoads, true, 'downtown landmark plaza should not overlap the main roads');
    assert.equal(downtownPlaza.benchCount, 4, 'downtown landmark plaza should include four seating positions');
    assert.equal(downtownPlaza.finite, true, 'downtown landmark transforms should remain finite');

    const atmosphereLayers = await page.evaluate(() => window.__AMBOX_TEST__.testAtmosphereVisualLayers());
    assert.equal(atmosphereLayers.desktopActive, true, 'desktop should build the advanced atmosphere group');
    assert.equal(atmosphereLayers.skyDome, true, 'desktop atmosphere should include the sky dome');
    assert.equal(atmosphereLayers.lowerCloud, true, 'desktop atmosphere should include the lower cloud sheet');
    assert.equal(atmosphereLayers.upperCloud, true, 'desktop atmosphere should include the upper cloud sheet');
    assert.equal(atmosphereLayers.cloudLayers >= 3, true, 'both cloud sheets and the light shaft should update over time');

    const dynamicWorldProfile = await page.evaluate(() => window.__AMBOX_TEST__.testDynamicWorldProfile());
    assert.equal(dynamicWorldProfile.frozen, true, 'dynamic world lighting profiles should be immutable and shared');
    assert.equal(dynamicWorldProfile.count, 7, 'dynamic world should retain all seven day/night keyframes');
    assert.equal(dynamicWorldProfile.ordered, true, 'dynamic world keyframes should remain time ordered');
    assert.equal(dynamicWorldProfile.firstTime, 0);
    assert.equal(dynamicWorldProfile.lastTime, 24);
    const uiRefreshCadence = await page.evaluate(() => window.__AMBOX_TEST__.testGameUiRefreshCadence());
    assert.deepEqual(uiRefreshCadence, [false, false, true, false, true],
      'HUD and minimap refresh should run at a stable 10 Hz cadence without dropping elapsed time');
    const shotProjection = await page.evaluate(() => window.__AMBOX_TEST__.testShotTargetProjection());
    assert.equal(shotProjection.centered, 10,
      'centered targets should preserve the original shot distance');
    assert.equal(shotProjection.offAxis, Infinity,
      'targets outside the shot cone should be rejected');
    assert.equal(shotProjection.behind, Infinity,
      'targets behind the shot origin should be rejected');
    assert.equal(shotProjection.beyondRange, Infinity,
      'targets beyond the maximum shot distance should be rejected');
    assert.ok(Math.abs(shotProjection.headOffset - Math.sqrt(145)) < 1e-9,
      'target head offsets should be included in shot distance');
    const surfaceHandling = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleSurfaces());
    assert.deepEqual(surfaceHandling.ids, ['asphalt', 'grass', 'gravel', 'rail', 'concrete']);
    assert.ok(surfaceHandling.asphaltLaunch > surfaceHandling.grassLaunch,
      'grass should reduce acceleration compared with asphalt');
    assert.ok(surfaceHandling.grassCoast < surfaceHandling.asphaltCoast,
      'grass should increase rolling resistance compared with asphalt');
    assert.ok(surfaceHandling.railTraction < surfaceHandling.asphaltTraction,
      'rail crossing should provide less traction than asphalt');
    const surfaceFx = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleSurfaceFX());
    assert.equal(surfaceFx.grass, 'dust');
    assert.equal(surfaceFx.gravel, 'dust');
    assert.equal(surfaceFx.rail, 'spark');
    assert.equal(surfaceFx.asphaltCorner, 'skid');
    assert.equal(surfaceFx.slowAsphalt, 'none');
    assert.ok(surfaceFx.limits.particles <= 40 && surfaceFx.limits.tireMarks <= 64,
      'surface visual effects should stay within bounded particle and tire-mark pools');
    const surfaceFxProfiles = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleSurfaceFxLimitProfiles());
    assert.equal(surfaceFxProfiles.desktopStable, true,
      'desktop FX limits should reuse a stable profile object');
    assert.equal(surfaceFxProfiles.touchStable, true,
      'touch FX limits should reuse a stable profile object');
    assert.equal(surfaceFxProfiles.profilesDistinct, true,
      'desktop and touch FX profiles should remain separate');
    assert.deepEqual(surfaceFxProfiles.desktop, { particles: 40, tireMarks: 64, interval: 0.11 });
    assert.deepEqual(surfaceFxProfiles.touch, { particles: 12, tireMarks: 20, interval: 0.22 });
    assert.equal(surfaceFxProfiles.frozen, true,
      'shared FX limit profiles should be immutable');
    const surfaceParticlePool = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleSurfaceParticlePooling());
    assert.equal(surfaceParticlePool.pooledAfterExpiry, 2,
      'expired surface particles should move into the reusable pool');
    assert.equal(surfaceParticlePool.reusedMeshes, 2,
      'new surface particles should reuse pooled meshes');
    assert.equal(surfaceParticlePool.reusedVelocities, 2,
      'new surface particles should reuse pooled velocity vectors');
    assert.equal(surfaceParticlePool.activeCount, 2,
      'recycled surface particles should return to the active list');
    assert.equal(surfaceParticlePool.finite, true,
      'recycled surface particle state should remain finite');
    const tireMarkPool = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleTireMarkPooling());
    assert.equal(tireMarkPool.pooledAfterExpiry, 2,
      'expired tire marks should move into the reusable pool');
    assert.equal(tireMarkPool.reusedMeshes, 2,
      'new tire marks should reuse pooled meshes');
    assert.equal(tireMarkPool.reusedMaterials, 2,
      'new tire marks should reuse pooled materials');
    assert.equal(tireMarkPool.activeCount, 2,
      'recycled tire marks should return to the active list');
    assert.equal(tireMarkPool.finite, true,
      'recycled tire mark state should remain finite');

    const pauseInputReset = await page.evaluate(() => window.__AMBOX_TEST__.testPauseInputReset());
    assert.equal(pauseInputReset.available, true, 'pause input reset test should run during active gameplay');
    assert.equal(pauseInputReset.clearedWhilePaused, true, 'pausing should clear held keyboard and touch input');
    assert.equal(pauseInputReset.resumed, true, 'game should resume after the pause input reset test');

    await page.locator('#btn-pause').click();
    await page.locator('#ambox-pause-overlay').waitFor({ state: 'visible' });
    await page.locator('#ambox-settings').click();
    await page.locator('#settings-modal').waitFor({ state: 'visible' });
    for (const quality of ['medium', 'low', 'high']) {
      await page.locator('#setting-quality').selectOption(quality);
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('ambox_settings_v1')).quality), quality);
    }
    await page.locator('#btn-close-settings').click();
    await page.locator('#settings-modal').waitFor({ state: 'hidden' });
    await page.locator('#ambox-pause-overlay').waitFor({ state: 'visible' });
    await page.locator('#ambox-resume').click();
    await page.locator('#ambox-pause-overlay').waitFor({ state: 'hidden' });
    await page.keyboard.press('Escape');
    await page.locator('#ambox-pause-overlay').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await page.locator('#ambox-pause-overlay').waitFor({ state: 'hidden' });

    await page.locator('#btn-pause').click();
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
      page.locator('#ambox-menu').click()
    ]);
    await page.waitForFunction(() => !document.body.classList.contains('in-game') && !document.querySelector('#menu')?.classList.contains('hidden'));
    assert.equal(await page.evaluate(() => {
      const canvas = document.querySelector('#game-canvas');
      if (!canvas) return true;
      const style = getComputedStyle(canvas);
      return style.visibility === 'hidden' && style.pointerEvents === 'none';
    }), true, 'game canvas should stop intercepting input after returning to the menu');
    assert.deepEqual(pageErrors, [], 'desktop flow should not produce uncaught page errors');
    await page.close();
  }


  for (const [mapId, expectedName] of [
    ['hillside', 'Hillside Corner Store'],
    ['railway', 'Railway Station Shop']
  ]) {
    const { page, pageErrors } = await openGame();
    await page.locator('[data-tab="worlds"]').click();
    await page.locator('.map-card[data-map="' + mapId + '"]').click();
    await page.locator('[data-tab="play"]').click();
    await page.locator('#btn-solo').click();
    await page.waitForFunction(() => document.body.classList.contains('in-game') && !!document.querySelector('#game-canvas'), null, { timeout: 90000 });
    const availability = await page.evaluate(() => window.__AMBOX_TEST__.testMapInteriorAvailability());
    assert.equal(availability.mapId, mapId, mapId + ' should load the selected map');
    assert.equal(availability.built, true, mapId + ' should build its enterable landmark');
    assert.equal(availability.initiallyHidden, true, mapId + ' interior should stay hidden until entered');
    assert.equal(availability.doorMatchesMap, true, mapId + ' entrance should be registered to the active map');
    assert.equal(availability.doorFinite, true, mapId + ' entrance coordinates should be finite');
    assert.equal(availability.colliderBoundsFinite, true, mapId + ' interior collision bounds should be finite');
    assert.equal(availability.exteriorColliderCount, 5, mapId + ' should have five exterior wall collision segments');
    assert.equal(availability.doorClear, true, mapId + ' should keep its entrance gap clear');
    assert.equal(availability.sideWallBlocked, true, mapId + ' should block walking through exterior side walls');
    assert.equal(availability.name, expectedName, mapId + ' should show its own landmark identity');
    const interaction = await page.evaluate(() => window.__AMBOX_TEST__.testMapInteriorInteraction());
    assert.equal(interaction.works, true, mapId + ' should support entering and exiting its interior');
    assert.deepEqual(pageErrors, [], mapId + ' should not produce uncaught page errors');
    const livingCity = await page.evaluate(() => window.__AMBOX_TEST__.testLivingCityMapSystems());
    assert.equal(livingCity.mapId, mapId, mapId + ' should report its active living-city profile');
    assert.ok(livingCity.trafficCount > 0, mapId + ' should have ambient traffic');
    assert.ok(livingCity.pedestrianCount > 0, mapId + ' should have ambient pedestrians');
    assert.equal(livingCity.trafficFinite, true, mapId + ' traffic state should remain finite');
    assert.equal(livingCity.pedestrianFinite, true, mapId + ' pedestrian state should remain finite');
    assert.equal(livingCity.signalControlled, false, mapId + ' should not inherit Downtown-only traffic signals');
    assert.equal(livingCity.railwayTrafficAvoidsTracks, true, mapId + ' traffic should stay off the railway tracks');
    const courierSystems = await page.evaluate(() => window.__AMBOX_TEST__.testCourierContractSystems());
    assert.equal(courierSystems.allMapsCovered, true, mapId + ' courier contract should use asphalt pickup and delivery points on all maps');
    assert.equal(courierSystems.activeMapId, mapId);
    assert.equal(courierSystems.pickupClear, true, mapId + ' courier pickup should avoid building colliders');
    assert.equal(courierSystems.deliveryClear, true, mapId + ' courier delivery should avoid building colliders');
    assert.equal(courierSystems.missedTargetIgnored, true, mapId + ' courier should ignore distant targets');
    assert.equal(courierSystems.pickupAdvancesStage, true, mapId + ' courier pickup should advance the contract');
    assert.equal(courierSystems.deliveryCompletesContract, true, mapId + ' courier delivery should complete the contract');
    assert.equal(courierSystems.timerContinuesOutsideVehicle, true, mapId + ' courier timer should keep counting after exiting the car');
    assert.equal(courierSystems.timeFormats, true, mapId + ' courier timer should format correctly');
    const courierEntryGate = await page.evaluate(() => window.__AMBOX_TEST__.testCourierContractEntryGate());
    assert.equal(courierEntryGate.noVehicleRejected, true, mapId + ' courier contracts should require a vehicle');
    assert.equal(courierEntryGate.onlineRejected, true, mapId + ' courier contracts should remain offline-only');
    const courierRecords = await page.evaluate(() => window.__AMBOX_TEST__.testCourierRecordStorage());
    assert.equal(courierRecords.firstSetsRecord, true, mapId + ' first courier run should save a record');
    assert.equal(courierRecords.slowerKeepsRecord, true, mapId + ' slower courier run should keep its best time');
    assert.equal(courierRecords.fasterReplacesRecord, true, mapId + ' faster courier run should improve its record');
    assert.equal(courierRecords.persistsPerMap, true, mapId + ' courier record should persist per map');
    const courierRun = await page.evaluate(() => window.__AMBOX_TEST__.testCourierContractRun());
    assert.equal(courierRun.started, true, mapId + ' courier contract should start with a vehicle');
    assert.equal(courierRun.pickedUp, true, mapId + ' courier contract should collect its package');
    assert.equal(courierRun.cargoAttached, true, mapId + ' courier package should attach to the vehicle');
    assert.equal(courierRun.completed, true, mapId + ' courier contract should finish at delivery');
    assert.equal(courierRun.reward, courierRun.expectedReward, mapId + ' courier contract should award the expected reward');
    const drivingTrialSystems = await page.evaluate(() => window.__AMBOX_TEST__.testDrivingTrialSystems());
    assert.equal(drivingTrialSystems.allMapsCovered, true, mapId + ' driving trial should include valid asphalt checkpoints on all three maps');
    assert.equal(drivingTrialSystems.activeMapId, mapId);
    assert.equal(drivingTrialSystems.activeMapWaypointsClear, true, mapId + ' driving trial checkpoints should avoid building colliders');
    assert.equal(drivingTrialSystems.missedCheckpointIgnored, true, mapId + ' driving trial should ignore distant checkpoints');
    assert.equal(drivingTrialSystems.checkpointsAdvanceInOrder, true, mapId + ' driving trial checkpoints should advance in order');
    assert.equal(drivingTrialSystems.finalCheckpointCompletes, true, mapId + ' driving trial should complete its route');
    assert.equal(drivingTrialSystems.timeFormats, true, mapId + ' driving trial timer should handle minute rollover');
    const drivingTrialEntryGate = await page.evaluate(() => window.__AMBOX_TEST__.testDrivingTrialEntryGate());
    assert.equal(drivingTrialEntryGate.requiresVehicle, true, mapId + ' driving trial should require a vehicle');
    assert.equal(drivingTrialEntryGate.offlineOnly, true, mapId + ' driving trial rewards should remain offline-only');
    const drivingTrialRun = await page.evaluate(() => window.__AMBOX_TEST__.testDrivingTrialRun());
    assert.equal(drivingTrialRun.started, true, mapId + ' driving trial should start in an occupied vehicle');
    assert.equal(drivingTrialRun.completed, true, mapId + ' driving trial should complete on its final checkpoint');
    assert.equal(drivingTrialRun.checkpointCount, 4, mapId + ' driving trial should process every checkpoint');
    assert.equal(drivingTrialRun.reward, drivingTrialRun.expectedReward, mapId + ' driving trial should award the correct map reward');
    const mapCollision = await page.evaluate(() => window.__AMBOX_TEST__.testMapBuildingCollision());
    assert.equal(mapCollision.mapId, mapId);
    assert.ok(mapCollision.count > 0, mapId + ' should register generated building colliders');
    assert.equal(mapCollision.finite, true, mapId + ' building collider bounds should be finite');
    assert.equal(mapCollision.centerBlocked, true, mapId + ' should block movement through a building');
    assert.equal(mapCollision.spawnClear, true, mapId + ' should keep the starting road clear');
    assert.equal(mapCollision.sweptStartClear, true, mapId + ' should expose a safe approach to test a building collider');
    assert.equal(mapCollision.sweptMovementBlocked, true, mapId + ' swept movement should stop at a real building collider');
    assert.equal(mapCollision.sweptCameraClear, true, mapId + ' stopped first-person camera position should remain outside the collider');
    const vehicleLighting = await page.evaluate(() => window.__AMBOX_TEST__.testVehicleLighting());
    assert.ok(vehicleLighting.vehicleCount >= 3, mapId + ' should create player vehicles for all car models');
    assert.equal(vehicleLighting.cockpitAssetsPresent, true, mapId + ' vehicles should include a driver cockpit');
    assert.equal(vehicleLighting.lightAssetsPresent, true, mapId + ' vehicles should include headlights, brake and reverse lamps');
    assert.equal(vehicleLighting.forwardBrake, true, 'forward braking should activate brake lights');
    assert.equal(vehicleLighting.reverseBrake, true, 'braking out of reverse should activate brake lights');
    assert.equal(vehicleLighting.reverseLamp, true, 'reverse movement should activate reverse lamps');
    assert.equal(vehicleLighting.coastingNoBrake, true, 'coasting should not falsely illuminate brake or reverse lamps');
    assert.equal(vehicleLighting.brakeLampBrightens, true, 'brake lamps should brighten while braking');
    assert.equal(vehicleLighting.reverseLampBrightens, true, 'reverse lamps should brighten while reversing');
    assert.equal(vehicleLighting.headlightMatchesTheme, true, mapId + ' headlights should match the selected world theme');
    assert.equal(vehicleLighting.nightAmount > 0.9, mapId === 'downtown',
      mapId + ' should use the correct day/night headlight profile');
    assert.equal(await page.evaluate(() => window.__AMBOX_TEST__.testVehicleCameraYaw()), true,
      'vehicle camera yaw should preserve world-facing direction when entering and leaving a car');
    const ambientEvent = await page.evaluate(() => window.__AMBOX_TEST__.testAmbientEvent());
    assert.equal(ambientEvent.built, true, mapId + ' should build its ambient event');
    assert.equal(ambientEvent.mapId, mapId);
    assert.equal(ambientEvent.startsVisible, true, mapId + ' ambient event should start visible');
    assert.equal(ambientEvent.closesOnSchedule, true, mapId + ' ambient event should close on schedule');
    assert.equal(ambientEvent.reopensOnSchedule, true, mapId + ' ambient event should reopen on schedule');
    assert.equal(ambientEvent.finite, true, mapId + ' ambient event state should remain finite');
    await page.close();
  }

  {
    const { page, pageErrors } = await openGame({ touch: true });
    await page.locator('#btn-solo').click();
    await page.waitForFunction(() => document.body.classList.contains('in-game') && !!document.querySelector('#game-canvas'), null, { timeout: 90000 });
    const quality = await page.evaluate(() => JSON.parse(localStorage.getItem('ambox_settings_v1')).quality);
    assert.equal(quality, 'low', 'first-time touch profile should default to Low');
    assert.equal(await page.locator('#touch-controls').evaluate(el => !el.classList.contains('hidden')), true);
    const touchLayout = await page.evaluate(() => {
      const bounds = selector => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
      };
      return {
        viewport: { width: innerWidth, height: innerHeight },
        joystick: bounds('#joystick-base'),
        actions: [...document.querySelectorAll('#action-buttons button')].map(button => {
          const rect = button.getBoundingClientRect();
          return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
        }),
        containerPointerEvents: getComputedStyle(document.querySelector('#touch-controls')).pointerEvents,
        joystickPointerEvents: getComputedStyle(document.querySelector('#joystick-base')).pointerEvents,
        actionsPointerEvents: getComputedStyle(document.querySelector('#action-buttons')).pointerEvents
      };
    });
    const insideViewport = rect =>
      rect.left >= 0 && rect.top >= 0 &&
      rect.right <= touchLayout.viewport.width &&
      rect.bottom <= touchLayout.viewport.height;
    assert.equal(insideViewport(touchLayout.joystick), true,
      'mobile joystick should remain fully inside the viewport');
    assert.ok(touchLayout.actions.length >= 1 &&
      touchLayout.actions.every(insideViewport),
      'mobile action buttons should remain fully inside the viewport');
    assert.equal(touchLayout.containerPointerEvents, 'none',
      'touch-control overlay should not block taps outside its controls');
    assert.equal(touchLayout.joystickPointerEvents, 'auto',
      'mobile joystick should receive touch input');
    assert.equal(touchLayout.actionsPointerEvents, 'auto',
      'mobile action buttons should receive touch input');
    assert.deepEqual(pageErrors, [], 'touch flow should not produce uncaught page errors');
    await page.close();
  }

  console.log('AmBox browser smoke tests passed: desktop flow and touch defaults.');
} finally {
  await browser.close();
}
