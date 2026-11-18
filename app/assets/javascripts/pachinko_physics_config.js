(function (root) {
  "use strict";

  // 見た目合わせ用の仮初期値。形状は実機の実測値ではありませんが、重力と発射速度は
  // 玉径11mm・表示半径8px（1px≒0.6875mm）を基準に実スケールへ換算し、視認性のため
  // 時間スケールを1/3（3倍スロー）にして表示しています。
  const CONFIG = {
    viewBox: { width: 1015, height: 1550 },
    timing: { stepMs: 1000 / 60, subSteps: 6, maxFrameMs: 100 },
    capacity: { maxBalls: 50, maxSpeed: 46, stallSpeed: 0.2, stallSteps: 720 },
    engine: {
      // 実重力換算は 9.80665m/s² × 1.4545px/mm ≒ 14,264px/s²（scale 0.01426）。
      // Matter.jsの有効加速度は scale × 10^6 px/s²。3倍スローなので 1/9 の 0.001585。
      gravity: { x: 0, y: 1, scale: 0.001585 },
      positionIterations: 8,
      velocityIterations: 6,
      constraintIterations: 2,
      enableSleeping: true
    },
    ball: { radius: 8, restitution: 0.35, friction: 0.025, frictionStatic: 0.01, frictionAir: 0.001, density: 0.001 },
    pin: { radius: 6, visualClearance: 1, restitution: 0.35, friction: 0.04 },
    rail: { thickness: 8, laneThickness: 5, restitution: 0.08, friction: 0.02, frictionStatic: 0.01, sampleGap: 10, segmentSizeFactor: 1.5 },
    lcdGuard: { thickness: 7, restitution: 0.15, friction: 0.005 },
    launcher: {
      defaultMode: "left",
      // 打ち出し位置・角度は左右とも共通で、右打ちは初速だけを上げて
      // 玉が上部ステージを横切って右側へ落ちるようにしています。
      // 左打ち30（約1.2m/s）・右打ち36（約1.5m/s）は3倍スロー時の調整値です。
      modes: {
        left: { position: { x: 145, y: 1280 }, angleDegrees: -101.31, speed: 30 },
        right: { position: { x: 145, y: 1280 }, angleDegrees: -101.31, speed: 36 }
      },
      // 先行玉が共有レール上に残っていると、発射直後の玉が衝突で押し戻され、
      // 発射口方向へ逆流することがある。発射方向の速度成分だけを最低速度まで
      // 補正し、位置の移動や衝突判定は通常どおり行う。
      // 400ms（24フレーム）は先行玉が低い位置から共有区間を抜けるまでの目安。
      // 22 は左打ち初速30の約73%で、重力だけでは発射方向成分が負になる区間を補う。
      // laneExitY より上（上部ステージ側）では補正を止め、通常の軌道と
      // 左右の落ち分けに影響を与えない。
      stabilization: { durationMs: 400, minSpeed: 22, laneExitY: 800 }
    },
    entry: {
      selector: "[data-physics-role='entry-sensor']",
      awardSelector: "[data-physics-role='award-entry-sensor']",
      ballClearance: 0,
      // RUSH中は右打ちの玉をレール状のガイドで矯正し、必ず右のボーナス
      // 表示へ入賞させる。path は発射口から右打ちルートを通って入賞口へ
      // 至る盤面上の軌道で、speed は1ステップあたりの移動量。
      rushGuide: {
        speed: 7,
        path: [
          [145, 1280],
          [128, 1150],
          [112, 1000],
          [104, 850],
          [100, 700],
          [104, 560],
          [120, 470],
          [155, 410],
          [210, 372],
          [280, 350],
          [380, 340],
          [500, 337],
          [620, 340],
          [720, 346],
          [790, 352],
          [840, 368],
          [872, 420],
          [888, 490],
          [895, 580],
          [895, 680],
          [890, 760],
          [886, 800],
          [886, 825],
          [886, 841]
        ]
      },
      guideWalls: { offsetX: 26, startY: -15, endY: 18, thickness: 6 }
    },
    // 1分間100発（約0.6秒に1発）。ストップボタンは最低0.6秒間は発射を
    // 止めず、保留が4個で自動停止、3個以下で自動再開します。
    autoLaunch: {
      intervalMs: 600,
      stopDelayMs: 600,
      holdLimit: 4,
      resumeHoldCount: 3,
      maxConcurrent: 20,
      angleJitterDegrees: 0.2
    },
    exit: { margin: 8 },
    targetHitRatePercent: null
  };

  function copy(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function launchMode(mode = CONFIG.launcher.defaultMode) {
    const profile = CONFIG.launcher.modes[mode];
    if (!profile) throw new RangeError(`Unknown launch mode: ${mode}`);
    return profile;
  }

  function velocityForMode(mode = CONFIG.launcher.defaultMode) {
    const profile = launchMode(mode);
    const radians = profile.angleDegrees * Math.PI / 180;
    return { x: Math.cos(radians) * profile.speed, y: Math.sin(radians) * profile.speed };
  }

  const api = Object.freeze({
    values: Object.freeze(CONFIG),
    copy,
    launchMode,
    velocityForMode
  });
  root.PachinkoPhysicsConfig = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
