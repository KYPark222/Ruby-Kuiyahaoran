const test = require("node:test");
const assert = require("node:assert/strict");
const detector = require("../../app/assets/javascripts/pachinko_entry_detector.js");

const apertureElement = {
  getAttribute(name) { return ({ cx: "508", cy: "1392", rx: "23", ry: "13" })[name]; }
};

const awardElement = {
  getAttribute(name) { return ({ cx: "886", cy: "841", rx: "28", ry: "22" })[name]; }
};

test("requires a radius-adjusted downward passage through the SVG opening", () => {
  const aperture = detector.readEllipse(apertureElement);
  assert.deepEqual(aperture, { cx: 508, cy: 1392, rx: 23, ry: 13 });
  assert.equal(detector.passedThrough({ x: 508, y: 1370 }, { x: 508, y: 1410 }, aperture, 8), true);
  assert.equal(detector.passedThrough({ x: 530, y: 1370 }, { x: 530, y: 1410 }, aperture, 8), false);
  assert.equal(detector.passedThrough({ x: 508, y: 1410 }, { x: 508, y: 1370 }, aperture, 8), false);
});

test("detects a side entry regardless of travel direction", () => {
  const award = detector.readEllipse(awardElement);
  assert.deepEqual(award, { cx: 886, cy: 841, rx: 28, ry: 22 });

  // From the left into the pocket.
  assert.equal(detector.crossedInto({ x: 830, y: 841 }, { x: 886, y: 841 }, award, 8), true);
  // From the right into the pocket.
  assert.equal(detector.crossedInto({ x: 940, y: 841 }, { x: 886, y: 841 }, award, 8), true);
  // Starting inside is not a fresh crossing.
  assert.equal(detector.crossedInto({ x: 886, y: 841 }, { x: 890, y: 845 }, award, 8), false);
  // Staying outside is not an entry.
  assert.equal(detector.crossedInto({ x: 800, y: 841 }, { x: 810, y: 841 }, award, 8), false);
});