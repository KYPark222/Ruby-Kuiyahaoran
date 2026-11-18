const test = require("node:test");
const assert = require("node:assert/strict");
const config = require("../../app/assets/javascripts/pachinko_physics_config.js");
require("../../app/assets/javascripts/pachinko_entry_detector.js");
require("../../app/assets/javascripts/pachinko_trial_stats.js");
const boardLayout = require("../../app/assets/data/pachinko-board-layout.json");
const Matter = require("../../app/assets/javascripts/vendor/matter.min.js");
const { createSimulation, maxBalls, defaultLaunch } = require("../../app/assets/javascripts/pachinko_physics.js");

function createCanvas() {
  const context = {
    setTransform() {},
    clearRect() {},
    createRadialGradient() { return { addColorStop() {} }; },
    beginPath() {},
    arc() {},
    fill() {},
    stroke() {},
    ellipse() {},
    save() {},
    restore() {},
    setLineDash() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fillText() {}
  };
  return { dataset: {}, getContext: () => context };
}

function makeCurveElement({ id, role, points, thickness, friction, frictionStatic, classes = ["physics-rail"], disabled = false }) {
  const lengths = points.slice(1).map((point, index) => Math.hypot(point[0] - points[index][0], point[1] - points[index][1]));
  const totalLength = lengths.reduce((sum, length) => sum + length, 0);
  return {
    id,
    dataset: { physicsRole: role },
    classList: { contains: (name) => classes.includes(name) },
    getAttribute(name) {
      if (name === "data-physics-disabled") return disabled ? "true" : null;
      if (name === "data-physics-thickness") return thickness == null ? null : String(thickness);
      if (name === "data-physics-friction") return friction == null ? null : String(friction);
      if (name === "data-physics-static-friction") return frictionStatic == null ? null : String(frictionStatic);
      return null;
    },
    getTotalLength: () => totalLength,
    getPointAtLength(distance) {
      let remaining = Math.min(distance, totalLength);
      for (let index = 0; index < lengths.length; index += 1) {
        if (remaining <= lengths[index]) {
          const ratio = lengths[index] === 0 ? 0 : remaining / lengths[index];
          return { x: points[index][0] + (points[index + 1][0] - points[index][0]) * ratio, y: points[index][1] + (points[index + 1][1] - points[index][1]) * ratio };
        }
        remaining -= lengths[index];
      }
      return { x: points.at(-1)[0], y: points.at(-1)[1] };
    }
  };
}

function createSvg() {
  const pins = [...boardLayout.pins, ...boardLayout.returnPins].map((pin) => ({
    id: pin.id,
    getAttribute(name) { return ({
      r: String(pin.radius), cx: String(pin.x), cy: String(pin.y),
      "data-physical-radius": String(pin.physicalRadius || 6),
      "data-physical-restitution": pin.restitution == null ? null : String(pin.restitution),
      "data-physical-friction": pin.friction == null ? null : String(pin.friction),
      "data-physical-static-friction": pin.frictionStatic == null ? null : String(pin.frictionStatic)
    })[name]; }
  }));
  const paths = [
    makeCurveElement({
      id: "left-board-boundary", role: "board-boundary",
      points: [[78, 1300], [20, 1160], [5, 1000], [5, 840], [5, 650], [25, 500], [80, 400], [155, 350], [235, 300], [285, 260]]
    }),
    makeCurveElement({
      id: "left-outer-rail", role: "outer-rail",
      points: [[146, 404], [81, 512], [67, 699], [90, 867], [106, 988], [175, 1090], [292, 1187]]
    }),
    makeCurveElement({
      id: "right-outer-rail", role: "outer-rail",
      points: [[869, 403], [936, 520], [951, 693], [927, 863], [910, 986], [844, 1090], [724, 1187]]
    }),
    makeCurveElement({
      id: "right-board-boundary", role: "board-boundary",
      points: [[937, 1300], [995, 1160], [1010, 1000], [1010, 840], [1010, 650], [990, 500], [935, 400], [860, 350], [780, 300], [730, 260]]
    }),
    makeCurveElement({
      id: "left-flow-lane-inner", role: "ball-lane-inner-edge", classes: [], disabled: true,
      points: [[143, 558], [132, 733], [151, 881], [209, 1002], [253, 1090], [318, 1142], [402, 1194]]
    }),
    makeCurveElement({
      id: "lcd-top-guard", role: "lcd-guard", classes: ["lcd-guard"], disabled: true,
      points: [[230, 365], [338, 350], [677, 350], [832, 365]]
    }),
    makeCurveElement({
      id: "lcd-left-guard", role: "lcd-guard", classes: ["lcd-guard"], disabled: true,
      points: [[230, 365], [215, 410], [192, 450], [166, 574], [168, 793], [184, 917], [199, 960]]
    }),
    makeCurveElement({
      id: "lcd-right-guard", role: "lcd-guard", classes: ["lcd-guard"], disabled: true,
      points: [[832, 365], [854, 515], [852, 790], [814, 960]]
    }),
    makeCurveElement({
      id: "lcd-bottom-guard", role: "lcd-guard", classes: ["lcd-guard"], disabled: true,
      points: [[199, 960], [350, 1004], [663, 1004], [814, 960]]
    })
  ];

  boardLayout.returnRails.forEach((rail) => {
    paths.push(makeCurveElement({
      id: rail.id, role: rail.role, points: rail.points,
      thickness: rail.thickness, friction: rail.friction, frictionStatic: rail.frictionStatic
    }));
  });

  boardLayout.entry.funnelWalls.forEach((rail) => {
    paths.push(makeCurveElement({
      id: rail.id, role: rail.role, points: rail.points,
      thickness: rail.thickness, friction: rail.friction, frictionStatic: rail.frictionStatic
    }));
  });

  [boardLayout.lcdProtection.collider, ...boardLayout.lcdProtection.sideGuides].forEach((rail) => {
    paths.push(makeCurveElement({
      id: rail.id, role: rail.role, points: rail.points,
      thickness: rail.thickness, friction: rail.friction, frictionStatic: rail.frictionStatic
    }));
  });

  return {
    querySelector(selector) {
      if (selector.includes("award-entry-sensor")) return null;
      if (selector.includes("entry-sensor")) {
        return { getAttribute(name) { return ({ cx: "508", cy: "1194", rx: "23", ry: "13" })[name]; } };
      }
      return null;
    },
    querySelectorAll(selector) {
      if (selector === ".physics-pin") return pins;
      if (selector.includes("physics-lane") || selector.includes("physics-rail")) return paths;
      return [];
    }
  };
}

function createEmptySvg() {
  return { querySelector: () => null, querySelectorAll: () => [] };
}

function launchUnit(mode) {
  const velocity = config.velocityForMode(mode);
  const speed = Math.hypot(velocity.x, velocity.y);
  return { velocity, speed, direction: { x: velocity.x / speed, y: velocity.y / speed } };
}

function alongLaunch(ball, direction) {
  return ball.velocity.x * direction.x + ball.velocity.y * direction.y;
}

function runUntilSettled(simulation, limit = 3000) {
  for (let index = 0; index < limit && simulation.ballCount > 0; index += 1) simulation.step();
  return simulation.ballCount;
}

test("creates a capped physics world and removes balls on request or after leaving the board", () => {
  const simulation = createSimulation({ Matter, svg: createSvg(), canvas: createCanvas() });
  const ball = simulation.launchBall({ kind: "test" });
  let railContacts = 0;
  Matter.Events.on(simulation.engine, "collisionStart", ({ pairs }) => {
    if (pairs.some(({ bodyA, bodyB }) => ["outer-rail", "board-boundary"].includes(bodyA.label) || ["outer-rail", "board-boundary"].includes(bodyB.label))) railContacts += 1;
  });

  assert.ok(ball);
  assert.equal(ball.position.x, defaultLaunch.x);
  assert.equal(ball.position.y, defaultLaunch.y);
  assert.ok(ball.velocity.x < 0 && ball.velocity.y < 0, "the launch impulse should point up and left");
  assert.equal(simulation.ballCount, 1);
  for (let index = 0; index < 30; index += 1) simulation.step();
  assert.ok(ball.position.y < 1355, "the launched ball should rise into the board");
  assert.ok(ball.position.y < 1000, "the launch path should climb to the left-side rail area");
  assert.ok(ball.position.x < defaultLaunch.x, "the launched ball should travel toward the left rail");
  assert.ok(ball.position.x > 0, "the launched ball should remain inside the board");
  assert.ok(railContacts > 0, "the launched ball should collide with the outer rail");

  assert.equal(simulation.engine.world.bodies.filter((body) => body.label === "lcd-guard").length, 0);
  assert.ok(simulation.engine.world.bodies.filter((body) => body.label === "outer-rail").length > 0);
  assert.ok(simulation.engine.world.bodies.some((body) => body.label === "lcd-collider"));
  assert.ok(simulation.engine.world.bodies.some((body) => body.label === "lcd-side-guide-left"));
  assert.ok(simulation.engine.world.bodies.some((body) => body.label === "lcd-side-guide-right"));
  assert.deepEqual(
    simulation.engine.world.bodies.filter((body) => body.label.startsWith("entry-guide:")).map((body) => body.label).sort(),
    ["entry-guide:left", "entry-guide:right"]
  );
  assert.ok(simulation.engine.world.bodies.some((body) => body.label === "upper-feed-rail"));
  assert.ok(simulation.engine.world.bodies.some((body) => body.label === "upper-feed-return-edge"));
  assert.ok(simulation.engine.world.bodies.some((body) => body.label === "heso-funnel-left"));
  assert.ok(simulation.engine.world.bodies.some((body) => body.label === "heso-funnel-right"));
  assert.equal(simulation.engine.world.bodies.filter((body) => body.label.startsWith("pin:N10")).length, 4);
  assert.equal(simulation.engine.world.bodies.filter((body) => body.label === "pin:lower-1-7").length, 0);
  assert.equal(simulation.engine.world.bodies.filter((body) => body.label === "pin:lower-1-8").length, 0);

  assert.equal(simulation.removeBall(ball), true);
  assert.equal(simulation.removeBall(ball), false);
  assert.equal(simulation.ballCount, 0);

  const pinProbe = simulation.addBall({ x: 506, y: 238, velocity: { x: 0, y: 5 } });
  let pinHits = 0;
  Matter.Events.on(simulation.engine, "collisionStart", ({ pairs }) => {
    pinHits += pairs.filter(({ bodyA, bodyB }) => {
      if (bodyA !== pinProbe && bodyB !== pinProbe) return false;
      const other = bodyA === pinProbe ? bodyB : bodyA;
      return other.label.startsWith("pin:");
    }).length;
  });
  for (let index = 0; index < 10; index += 1) simulation.step();
  assert.ok(pinHits > 0, "the test ball should collide with the pin");
  assert.ok(Math.abs(pinProbe.velocity.x) > 1, "the pin collision should deflect the ball sideways");
  simulation.removeBall(pinProbe);

  const entryBall = simulation.launchBall({ kind: "trial", x: 508, y: 1172, velocity: { x: 0, y: 3 } });
  for (let index = 0; index < 12 && simulation.ballCount > 0; index += 1) simulation.step();
  assert.equal(simulation.ballCount, 0, "a ball passing through the opening should be removed once");
  assert.equal(simulation.stats.snapshot().overall.hits, 1);
  assert.equal(simulation.stats.resolve(entryBall.id, "hit"), false, "a resolved entry must not be counted twice");

  const escapedBall = simulation.addBall({ x: 500, y: 1552 });
  Matter.Body.setVelocity(escapedBall, { x: 0, y: 30 });
  simulation.step();
  assert.equal(simulation.ballCount, 0);

  for (let index = 0; index < maxBalls; index += 1) simulation.addBall({ x: 100, y: 100 });
  assert.equal(simulation.ballCount, maxBalls);
  assert.equal(simulation.addBall({ x: 100, y: 100 }), null);
  simulation.destroy();
  assert.equal(simulation.isDestroyed, true);
});

test("a return-pin strike redirects a leftward ball into the left passage", () => {
  const simulation = createSimulation({ Matter, svg: createSvg(), canvas: createCanvas(), options: { enableSleeping: false } });
  const ball = simulation.addBall({ x: 200, y: 315, velocity: { x: -8, y: 0 } });
  let returnPinContacts = 0;
  Matter.Events.on(simulation.engine, "collisionStart", ({ pairs }) => {
    returnPinContacts += pairs.filter(({ bodyA, bodyB }) => bodyA.label.startsWith("pin:N10") || bodyB.label.startsWith("pin:N10")).length;
  });

  for (let index = 0; index < 20 && simulation.ballCount > 0 && returnPinContacts === 0; index += 1) simulation.step();

  assert.ok(returnPinContacts > 0, `the incoming ball should contact a return pin (x=${ball.position.x.toFixed(1)}, y=${ball.position.y.toFixed(1)})`);
  simulation.removeBall(ball);
  simulation.destroy();
});

test("a ball dropped toward the heso follows the funnel and is accepted without teleporting", () => {
  const entries = [];
  const simulation = createSimulation({ Matter, svg: createSvg(), canvas: createCanvas(), options: { onEntry: (entry) => entries.push(entry) } });
  const ball = simulation.launchBall({ kind: "trial", x: 508, y: 1080, velocity: { x: 0, y: 4 } });
  assert.ok(ball);

  for (let index = 0; index < 90 && simulation.ballCount > 0; index += 1) simulation.step();

  assert.equal(simulation.ballCount, 0, "the ball should fall into the heso and leave the board");
  assert.equal(entries.length, 1);
  assert.equal(entries[0].ballId, String(ball.id));
  assert.equal(entries[0].fallback, undefined);
  assert.equal(simulation.stats.snapshot().overall.hits, 1);
  simulation.destroy();
});

test("a side entry is resolved through the right award sensor", () => {
  const entries = [];
  const awardSvg = {
    querySelector(selector) {
      if (selector.includes("award-entry-sensor")) {
        return { getAttribute(name) { return ({ cx: "886", cy: "841", rx: "28", ry: "22" })[name]; } };
      }
      if (selector.includes("entry-sensor")) {
        return { getAttribute(name) { return ({ cx: "508", cy: "1194", rx: "23", ry: "13" })[name]; } };
      }
      return null;
    },
    querySelectorAll() { return []; }
  };
  const simulation = createSimulation({
    Matter,
    svg: awardSvg,
    canvas: createCanvas(),
    options: { onEntry: (entry) => entries.push(entry) }
  });

  const ball = simulation.launchBall({ kind: "trial", x: 790, y: 841, velocity: { x: 20, y: 0 } });
  for (let index = 0; index < 20 && simulation.ballCount > 0; index += 1) simulation.step();

  assert.equal(simulation.ballCount, 0, "the ball should be removed after the right award");
  assert.equal(entries.length, 1);
  assert.equal(entries[0].ballId, String(ball.id));
  assert.equal(entries[0].source, "right");
  assert.equal(entries[0].sensor, "award");
  assert.equal(simulation.stats.snapshot().overall.awarded, 1);
  assert.equal(simulation.stats.snapshot().overall.hits, 0);
  simulation.destroy();
});

test("guides every RUSH launch along the rail into the right bonus display", () => {
  const entries = [];
  const awardSvg = {
    querySelector(selector) {
      if (selector.includes("award-entry-sensor")) {
        return { getAttribute(name) { return ({ cx: "886", cy: "841", rx: "28", ry: "22" })[name]; } };
      }
      if (selector.includes("entry-sensor")) {
        return { getAttribute(name) { return ({ cx: "508", cy: "1194", rx: "23", ry: "13" })[name]; } };
      }
      return null;
    },
    querySelectorAll() { return []; }
  };
  const simulation = createSimulation({
    Matter,
    svg: awardSvg,
    canvas: createCanvas(),
    options: { onEntry: (entry) => entries.push(entry) }
  });
  const guidePath = config.values.entry.rushGuide.path;
  const guideStart = guidePath[0];

  for (let launch = 0; launch < 3; launch += 1) {
    const ball = simulation.launchBall({ kind: "game", mode: "right", rushGuide: true });
    assert.ok(ball, "the RUSH ball should be created");
    // The ball starts at the launcher, not at the award pocket.
    assert.equal(ball.position.x, guideStart[0]);
    assert.equal(ball.position.y, guideStart[1]);

    // It stays visible and actually travels the route instead of teleporting.
    simulation.step();
    assert.equal(simulation.ballCount, 1, "the guided ball must stay in play while travelling");
    assert.ok(ball.position.y < guideStart[1], "the guided ball should climb the right route");
    assert.ok(ball.position.x < 886, "the guided ball must not jump to the award pocket");
    assert.equal(entries.length, launch, "the ball must not enter on the first step");

    for (let index = 0; index < 120 && simulation.ballCount > 0; index += 1) simulation.step();
    assert.equal(simulation.ballCount, 0, "every RUSH ball must be accepted by the award");
  }

  assert.equal(entries.length, 3);
  assert.ok(entries.every((entry) => entry.source === "right" && entry.sensor === "award"));
  assert.equal(simulation.stats.snapshot().overall.awarded, 3);
  assert.equal(simulation.stats.snapshot().overall.escaped, 0);
  simulation.destroy();
});

test("a launched game ball is not teleported to the heso and stays in play until it resolves", () => {
  const entries = [];
  const simulation = createSimulation({ Matter, svg: createSvg(), canvas: createCanvas(), options: { onEntry: (entry) => entries.push(entry) } });
  const ball = simulation.launchBall({ kind: "game", mode: "left" });
  assert.ok(ball.velocity.x < 0 && ball.velocity.y < 0);

  for (let index = 0; index < 10; index += 1) simulation.step();
  assert.equal(simulation.ballCount, 1, "the ball must still be falling shortly after launch");
  assert.equal(entries.length, 0, "the ball must not be teleported into the heso");

  const remaining = runUntilSettled(simulation, 3000);
  assert.equal(remaining, 0, "the ball should eventually enter the heso or drain");
  const overall = simulation.stats.snapshot().overall;
  assert.equal(overall.completed, 1);
  assert.equal(overall.hits + overall.escaped, 1);
  simulation.destroy();
});

function sideWhenDescending(mode, angleOffsetDegrees = 0) {
  const simulation = createSimulation({ Matter, svg: createSvg(), canvas: createCanvas() });
  const base = config.velocityForMode(mode);
  const radians = (angleOffsetDegrees * Math.PI) / 180;
  const velocity = {
    x: base.x * Math.cos(radians) - base.y * Math.sin(radians),
    y: base.x * Math.sin(radians) + base.y * Math.cos(radians)
  };
  const ball = simulation.launchBall({ kind: "game", mode, velocity });
  let side = null;
  for (let index = 0; index < 3000 && simulation.ballCount > 0; index += 1) {
    simulation.step();
    const body = simulation.engine.world.bodies.find(({ id }) => id === ball.id);
    if (!body) break;
    if (side === null && body.position.y > 700 && body.velocity.y > 0.5) {
      side = body.position.x > config.values.viewBox.width / 2 ? "right" : "left";
    }
  }
  simulation.destroy();
  return side;
}

test("both launch modes start from the bottom-left and the right mode is the stronger impulse", () => {
  const simulation = createSimulation({ Matter, svg: createSvg(), canvas: createCanvas() });
  const mode = config.values.launcher.modes.right;
  const ball = simulation.launchBall({ kind: "game", mode: "right" });

  assert.deepEqual({ x: ball.position.x, y: ball.position.y }, { x: 145, y: 1280 });
  assert.equal(ball.position.x, mode.position.x);
  assert.equal(ball.position.y, mode.position.y);
  assert.ok(ball.velocity.y < 0, "the right launch impulse should still point upward");
  assert.ok(Math.hypot(ball.velocity.x, ball.velocity.y) > Math.hypot(
    config.velocityForMode("left").x,
    config.velocityForMode("left").y
  ));

  const remaining = runUntilSettled(simulation, 3000);
  assert.equal(remaining, 0, "the right-launched ball should eventually enter the heso or drain");
  const byMode = simulation.stats.snapshot().byMode;
  assert.equal(byMode.right.completed, 1);
  assert.equal(byMode.left, undefined);
  simulation.destroy();
});

test("right-mode launches mostly fall on the right side while left-mode launches stay on the left", () => {
  const jitter = config.values.autoLaunch.angleJitterDegrees;
  const offsets = [-jitter, -jitter / 2, 0, jitter / 2, jitter];

  const rightSides = offsets.map((offset) => sideWhenDescending("right", offset));
  assert.ok(rightSides.filter((side) => side === "right").length >= 4, `right mode should fall right: ${rightSides.join(",")}`);

  const leftSides = offsets.map((offset) => sideWhenDescending("left", offset));
  assert.equal(leftSides.filter((side) => side === "right").length, 0, `left mode should stay left: ${leftSides.join(",")}`);
});

function pointInPolygon(x, y, points) {
  let inside = false;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index, index += 1) {
    const [xi, yi] = points[index];
    const [xj, yj] = points[previous];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

test("the LCD collider keeps balls out of the center display", () => {
  const display = boardLayout.lcdProtection.collider.points.slice(0, -1);
  const simulation = createSimulation({ Matter, svg: createSvg(), canvas: createCanvas() });
  const ball = simulation.addBall({ x: 500, y: 300, velocity: { x: 0, y: 6 } });
  let contacts = 0;
  Matter.Events.on(simulation.engine, "collisionStart", ({ pairs }) => {
    contacts += pairs.filter(({ bodyA, bodyB }) => bodyA.label === "lcd-collider" || bodyB.label === "lcd-collider").length;
  });

  let enteredDisplay = false;
  for (let index = 0; index < 120 && simulation.ballCount > 0; index += 1) {
    simulation.step();
    if (pointInPolygon(ball.position.x, ball.position.y, display)) enteredDisplay = true;
  }

  assert.ok(contacts > 0, "the falling ball should collide with the LCD collider");
  assert.equal(enteredDisplay, false, "the ball must stay outside the LCD area");
  simulation.destroy();
});

test("every launch sets the configured constant velocity and direction", () => {
  const simulation = createSimulation({ Matter, svg: createSvg(), canvas: createCanvas() });
  const { velocity, speed, direction } = launchUnit("left");

  for (let index = 0; index < 5; index += 1) {
    const ball = simulation.launchBall({ kind: "game", mode: "left", trackTrial: false });
    assert.ok(ball);
    assert.ok(Math.abs(ball.velocity.x - velocity.x) < 1e-9, `launch ${index} vx should be constant`);
    assert.ok(Math.abs(ball.velocity.y - velocity.y) < 1e-9, `launch ${index} vy should be constant`);
    assert.ok(Math.abs(Math.hypot(ball.velocity.x, ball.velocity.y) - speed) < 1e-9, `launch ${index} speed should be constant`);

    const stabilization = simulation.getLaunchStabilization(ball);
    assert.ok(stabilization, "a launcher launch should start its stabilization window");
    assert.ok(Math.abs(stabilization.direction.x - direction.x) < 1e-9);
    assert.ok(Math.abs(stabilization.direction.y - direction.y) < 1e-9);
    assert.equal(stabilization.durationMs, config.values.launcher.stabilization.durationMs);

    for (let step = 0; step < 4; step += 1) simulation.step();
  }

  simulation.destroy();
});

test("a prior ball in the launch lane cannot reverse a new ball", () => {
  const { velocity, direction } = launchUnit("left");
  const blockers = [[80, 800], [80, 900], [80, 1000], [100, 1100], [120, 1200], [135, 1240], [145, 1265]];

  for (const [x, y] of blockers) {
    const simulation = createSimulation({ Matter, svg: createSvg(), canvas: createCanvas() });
    simulation.addBall({ x, y, velocity: { x: 0, y: 0 } });
    const ball = simulation.launchBall({ kind: "game", mode: "left", trackTrial: false });
    assert.ok(Math.abs(ball.velocity.x - velocity.x) < 1e-9, "a prior ball must not change the new ball's initial velocity");
    assert.ok(Math.abs(ball.velocity.y - velocity.y) < 1e-9, "a prior ball must not change the new ball's initial velocity");
    let minimumAlongLaunch = Infinity;
    let minimumY = Infinity;

    for (let index = 0; index < 40; index += 1) {
      simulation.step();
      if (!simulation.engine.world.bodies.some(({ id }) => id === ball.id)) break;
      minimumAlongLaunch = Math.min(minimumAlongLaunch, alongLaunch(ball, direction));
      minimumY = Math.min(minimumY, ball.position.y);
    }

    assert.ok(minimumAlongLaunch > 0, `blocker (${x},${y}) must not reverse the new ball (min=${minimumAlongLaunch.toFixed(2)})`);
    assert.ok(minimumY < 600, `blocker (${x},${y}) should not stop the ball from reaching the upper lane (minY=${minimumY.toFixed(0)})`);
    simulation.destroy();
  }
});

test("probe launches with an explicit position keep plain physics", () => {
  const simulation = createSimulation({ Matter, svg: createSvg(), canvas: createCanvas() });
  const probe = simulation.launchBall({ kind: "trial", x: 508, y: 1080, velocity: { x: 0, y: 4 }, trackTrial: false });
  assert.ok(probe);
  assert.equal(simulation.getLaunchStabilization(probe), null);
  simulation.destroy();
});

test("launch stabilization ends after its duration and normal physics resumes", () => {
  const simulation = createSimulation({ Matter, svg: createEmptySvg(), canvas: createCanvas() });
  // A horizontal launch stays below the lane exit height, so this exercises the
  // configured duration rather than the lane-exit shortcut.
  const ball = simulation.launchBall({ kind: "game", mode: "left", trackTrial: false, velocity: { x: 10, y: 0 } });
  const initial = simulation.getLaunchStabilization(ball);
  assert.ok(initial);
  assert.equal(initial.remainingMs, config.values.launcher.stabilization.durationMs);

  simulation.step();
  assert.ok(simulation.getLaunchStabilization(ball).remainingMs < initial.remainingMs, "the stabilization timer should count down");

  for (let index = 0; index < 30 && simulation.getLaunchStabilization(ball); index += 1) simulation.step();
  assert.equal(simulation.getLaunchStabilization(ball), null, "the stabilization window should expire");

  Matter.Body.setVelocity(ball, { x: -10, y: 0 });
  simulation.step();
  assert.ok(ball.velocity.x < 0, "after expiry the ball must keep the velocity produced by normal physics");
  simulation.destroy();
});

test("continuous launches keep every ball moving toward the upper lane", () => {
  const simulation = createSimulation({ Matter, svg: createSvg(), canvas: createCanvas() });
  const { speed, direction } = launchUnit("left");
  const launched = [];
  const interval = Math.round(config.values.autoLaunch.intervalMs / config.values.timing.stepMs);
  const assistSteps = Math.ceil(config.values.launcher.stabilization.durationMs / config.values.timing.stepMs);

  for (let tick = 0; tick < interval * 15; tick += 1) {
    if (tick % interval === 0) {
      const ball = simulation.launchBall({ kind: "game", mode: "left", trackTrial: false });
      if (ball) {
        assert.ok(Math.abs(Math.hypot(ball.velocity.x, ball.velocity.y) - speed) < 1e-9, "continuous launches should keep the same initial speed");
        launched.push({ ball, tick, reversed: false, minimumY: Infinity });
      }
    }

    simulation.step();
    for (const record of launched) {
      if (!simulation.engine.world.bodies.some(({ id }) => id === record.ball.id)) continue;
      record.minimumY = Math.min(record.minimumY, record.ball.position.y);
      if (tick - record.tick < assistSteps && alongLaunch(record.ball, direction) < 0) record.reversed = true;
    }
  }

  assert.equal(launched.length, 15);
  assert.deepEqual(launched.filter(({ reversed }) => reversed).map(({ tick }) => tick), [], "no ball should reverse during the stabilization window");
  assert.deepEqual(launched.filter(({ minimumY }) => minimumY >= 700).map(({ tick, minimumY }) => ({ tick, minimumY })), [], "every ball should climb out of the lower lane");
  simulation.destroy();
});
