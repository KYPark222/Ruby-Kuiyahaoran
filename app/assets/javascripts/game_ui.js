document.addEventListener("DOMContentLoaded", () => {
  const board = document.querySelector("[data-board-scene]");
  const simulation = board ? window.PachinkoPhysics?.get(board) : null;
  const targetInput = document.querySelector("#target-hit-rate");
  const applyTarget = document.querySelector("#apply-target-rate");
  const targetStatus = document.querySelector("#target-rate-status");
  const lcdInterface = document.querySelector("#lcd-interface");
  const firstHitJudgmentVideo = document.querySelector("#first-hit-judgment-video");
  const reachDevelopmentScreen = document.querySelector("#reach-development-screen");
  const reachDevelopmentVideo = document.querySelector("#reach-development-video");
  const reachDevelopmentPrompt = document.querySelector("#reach-development-prompt");
  const reachDevelopmentResult = document.querySelector("#reach-development-result");
  const rushBonusCelebration = document.querySelector("#rush-bonus-celebration");
  const reels = document.querySelector("#symbol-reels");
  const reelColumns = Array.from(document.querySelectorAll("#symbol-reels [data-symbol-column]"));
  const symbolImageSources = new Map(
    Array.from(reels?.querySelectorAll(".symbol-digit[data-symbol-digit]") || []).map((image) => [
      Number(image.dataset.symbolDigit),
      image.currentSrc || image.src
    ])
  );
  const lcdHint = document.querySelector(".lcd-hint");
  const rushSummary = document.querySelector("#rush-summary");
  const roundDisplay = document.querySelector("#jackpot-round-display");
  const roundDanceVideo = document.querySelector("#round-dance-background");
  const resultScreen = document.querySelector("#jackpot-result-screen");
  const lcdStCounter = document.querySelector("#lcd-st-counter");
  const lcdHoldQueueVisual = document.querySelector("#lcd-hold-queue-visual");
  const holdPedestals = Array.from(document.querySelectorAll("#lcd-hold-queue-visual [data-hold-slot]"));
  const activeHoldCenterImage = holdPedestals[0]?.querySelector(".hold-token");
  const HOLD_QUEUE_SLOTS = [1, 2, 3, 4];
  const roundDots = Array.from(document.querySelectorAll("#round-award-dots i"));
  const REEL_TICK_MS = 240;
  const RUSH_REEL_TICK_MS = 70;
  // Column stop order: first, third, then second (縦1・3・2).
  const REEL_STOP_DELAYS_MS = [1600, 3200, 2400];
  const RUSH_REEL_STOP_DELAYS_MS = [700, 1400, 1050];
  const REACH_CENTER_ROLL_MS = 3000;
  const FIRST_HIT_SUCCESS_BONUS = 10500;
  const CHART_WIDTH = 220;
  const CHART_HEIGHT = 92;
  const integerFormatter = new Intl.NumberFormat("ja-JP");
  const historyKindLabels = { normal: "初当たり", rush: "RUSH", lush: "LUSH" };
  let holdCount = 0;
  let pendingSpins = 0;
  let spinInProgress = false;
  let rushSpinInProgress = false;
  let jackpotRoundSession = null;
  let resultScreenTimer = null;

  function renderLcdHoldQueue(entries, count) {
    if (!lcdHoldQueueVisual) return;
    const queue = entries.length > 0
      ? entries.slice(0, count)
      : Array.from({ length: count }, () => ({ color: "normal" }));
    holdPedestals.forEach((pedestal, index) => {
      if (index === 0) return;
      const image = pedestal.querySelector(".hold-token");
      if (image) image.hidden = true;
    });
    queue.slice(0, HOLD_QUEUE_SLOTS.length).forEach((entry, index) => {
      const slotIndex = HOLD_QUEUE_SLOTS[index];
      const image = holdPedestals[slotIndex]?.querySelector(".hold-token");
      if (!image) return;
      image.dataset.color = entry.color || "normal";
      image.hidden = false;
    });
    lcdHoldQueueVisual.setAttribute("aria-label", `液晶保留${count}個`);
  }

  function showActiveHoldAtCenter(color = "normal") {
    if (!activeHoldCenterImage) return;
    activeHoldCenterImage.dataset.color = color || "normal";
    activeHoldCenterImage.hidden = false;
  }

  function hideActiveHoldAtCenter() {
    if (activeHoldCenterImage) activeHoldCenterImage.hidden = true;
  }
  let outOfBalls = false;
  let lastHistorySignature = "";
  let lastRushHistorySignature = "";
  let launchControl = null;
  let autoMode = window.PachinkoPhysicsConfig?.values?.launcher?.defaultMode || "left";
  let autoModeChanged = null;
  const gameCore = window.PachinkoGameCore;
  const statsStore = window.PachinkoSessionStats;
  let useGameCore = Boolean(gameCore && gameCore.isEnabled());

  function renderHoldCount(count, activeCount = count) {
    holdCount = Math.max(0, Math.min(4, Number(count) || 0));
    const active = Math.max(0, Math.min(4, Number(activeCount) || 0));
    const entries = useGameCore && gameCore ? gameCore.holdEntries() : [];
    const colorNames = { normal: "通常", blue: "青", green: "緑", red: "赤", gold: "金", rainbow: "虹" };
    document.querySelectorAll(".hold-lights, .lcd-holds").forEach((meter) => {
      const lights = Array.from(meter.querySelectorAll("i"));
      lights.forEach((light, index) => {
        const color = entries[index]?.color || "normal";
        light.classList.toggle("hold-on", index < holdCount);
        ["blue", "green", "red", "gold", "rainbow"].forEach((name) => light.classList.toggle(`hold-color-${name}`, index < holdCount && color === name));
        light.title = index < holdCount ? `${colorNames[color] || "通常"}保留` : "空き";
      });
      const descriptions = entries.slice(0, holdCount).map((entry, index) => `${index + 1}個目${colorNames[entry.color || "normal"] || "通常"}`);
      meter.setAttribute("aria-label", `保留${holdCount}個${descriptions.length ? `、${descriptions.join("、")}` : ""}`);
    });
    renderLcdHoldQueue(entries, holdCount);
    const rushMode = isRushRound();
    const lcdBottom = document.querySelector(".lcd-bottomline");
    if (lcdBottom) lcdBottom.classList.toggle("is-rush", rushMode);
    // Frozen holds must not keep the launcher stopped, so the launch control
    // only sees holds that the current phase can actually consume.
    launchControl?.setHoldCount(active);
  }

  function refreshActiveHolds() {
    if (useGameCore && gameCore) {
      renderHoldCount(gameCore.holdCount(), gameCore.activeHoldCount());
    }
  }

  function switchLaunchMode(mode) {
    if (mode !== "left" && mode !== "right") return;
    if (autoMode === mode) return;
    autoMode = mode;
    autoModeChanged?.();
  }

  function setGameMessage(message) {
    const lcdMessage = document.querySelector("#lcd-message");
    if (lcdMessage) lcdMessage.textContent = message;
    const machineState = document.querySelector(".machine-state strong");
    if (machineState) machineState.textContent = message;
  }

  /**
   * RUSH (including its jackpot presentation) uses the guaranteed right award
   * lane, so every launched ball enters the right bonus display.
   */
  function isRushRound() {
    if (!useGameCore || !gameCore) return false;
    const phase = gameCore.phase();
    if (phase === "rush") return true;
    return phase === "jackpot" && (jackpotRoundSession !== null || gameCore.pendingJackpot()?.origin === "rush");
  }

  function setLcdState(state) {
    if (lcdInterface) lcdInterface.setAttribute("data-lcd-state", state);
    if (!lcdHint) return;
    lcdHint.textContent = {
      spinning: "抽選中",
      jackpot: "大当たり",
      rush: "RUSH中",
      miss: "抽選完了",
      normal: "静止画面"
    }[state] || "静止画面";
  }

  function playFirstHitJudgment(rushEntered) {
    if (!firstHitJudgmentVideo) return Promise.resolve();
    firstHitJudgmentVideo.src = rushEntered
      ? "/videos/first-hit-success.mp4"
      : "/videos/first-hit-failure.mp4";
    firstHitJudgmentVideo.hidden = false;
    firstHitJudgmentVideo.currentTime = 0;
    firstHitJudgmentVideo.load();

    return new Promise((resolve) => {
      let timeoutId;
      const finish = () => {
        window.clearTimeout(timeoutId);
        firstHitJudgmentVideo.pause();
        firstHitJudgmentVideo.hidden = true;
        firstHitJudgmentVideo.removeAttribute("src");
        firstHitJudgmentVideo.load();
        resolve();
      };
      firstHitJudgmentVideo.addEventListener("ended", finish, { once: true });
      firstHitJudgmentVideo.addEventListener("error", finish, { once: true });
      timeoutId = window.setTimeout(finish, 60000);
      firstHitJudgmentVideo.play().catch(finish);
    });
  }

  function shouldShowReachDevelopment(result, isRushSpin, holdColor, blueReachOnMiss) {
    if (result === "jackpot") return true;
    const hitRate = holdColor === "blue"
      ? (isRushSpin ? 0.18 : 0.08)
      : (isRushSpin ? 1 / 99 : 1 / 399);
    const missReachRate = holdColor === "blue"
      ? blueReachOnMiss
      : ["green", "red", "gold", "rainbow"].includes(holdColor)
        ? 1
        : isRushSpin ? 0.035 : 1 / 9;
    if (missReachRate <= 0) return false;
    const missDevelopmentRate = Math.min(
      1,
      (hitRate * 4) / ((1 - hitRate) * missReachRate)
    );
    return Math.random() < missDevelopmentRate;
  }

  function startReachSuspenseBgm() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return () => {};
    let context;
    let sequenceTimer;
    const activeNodes = new Set();
    try {
      context = new AudioContextClass();
      const master = context.createGain();
      master.gain.value = 0.14;
      master.connect(context.destination);
      const notes = [110, 130.81, 164.81, 146.83, 123.47, 98];
      const playNote = () => {
        if (context.state === "closed") return;
        const oscillator = context.createOscillator();
        const envelope = context.createGain();
        const now = context.currentTime;
        oscillator.type = "triangle";
        oscillator.frequency.value = notes[Math.floor(Math.random() * notes.length)];
        envelope.gain.setValueAtTime(0.0001, now);
        envelope.gain.exponentialRampToValueAtTime(0.11, now + 0.06);
        envelope.gain.exponentialRampToValueAtTime(0.0001, now + 1.1);
        oscillator.connect(envelope);
        envelope.connect(master);
        oscillator.start(now);
        oscillator.stop(now + 1.12);
        activeNodes.add(oscillator);
        oscillator.addEventListener("ended", () => activeNodes.delete(oscillator), { once: true });
      };
      const drone = context.createOscillator();
      const droneGain = context.createGain();
      drone.type = "sine";
      drone.frequency.value = 55;
      droneGain.gain.value = 0.07;
      drone.connect(droneGain);
      droneGain.connect(master);
      drone.start();
      activeNodes.add(drone);
      sequenceTimer = window.setInterval(playNote, 520);
      playNote();
      context.resume().catch(() => {});
    } catch (error) {
      console.warn("Reach BGM could not start", error);
    }
    return () => {
      window.clearInterval(sequenceTimer);
      activeNodes.forEach((node) => {
        try { node.stop(); } catch (_) { /* already stopped */ }
      });
      context?.close().catch(() => {});
    };
  }

  function playReachDevelopment(result) {
    if (!reachDevelopmentScreen || !reachDevelopmentVideo) return Promise.resolve();
    reachDevelopmentScreen.hidden = false;
    reachDevelopmentScreen.classList.remove("is-victory");
    reachDevelopmentPrompt.hidden = false;
    reachDevelopmentResult.hidden = true;
    reachDevelopmentVideo.src = result === "jackpot"
      ? "/videos/reach-development.mp4"
      : "/videos/reach-development-failure.mp4";
    reachDevelopmentVideo.currentTime = 0;
    reachDevelopmentVideo.load();
    const stopBgm = startReachSuspenseBgm();
    let completed = false;
    let resolvePresentation;
    const presentation = new Promise((resolve) => { resolvePresentation = resolve; });
    const finishVideo = () => {
      if (completed) return;
      completed = true;
      window.clearTimeout(videoTimeout);
      window.clearTimeout(promptTimeout);
      stopBgm();
      reachDevelopmentPrompt.hidden = true;
      reachDevelopmentVideo.pause();
      setGameMessage(result === "jackpot" ? "変身成功…！" : "変身するか…！？");
      window.setTimeout(() => {
        reachDevelopmentScreen.classList.toggle("is-victory", result === "jackpot");
        reachDevelopmentResult.textContent = result === "jackpot" ? "変身成功！大当り！！" : "変身失敗…";
        reachDevelopmentResult.hidden = false;
        setGameMessage(result === "jackpot" ? "大当たり！おめでとう！" : "変身失敗… 抽選：はずれ");
        window.setTimeout(() => {
          reachDevelopmentScreen.hidden = true;
          reachDevelopmentScreen.classList.remove("is-victory");
          resolvePresentation();
        }, result === "jackpot" ? 2600 : 1500);
      }, 900);
    };
    const videoTimeout = window.setTimeout(finishVideo, 60000);
    const promptTimeout = window.setTimeout(() => { reachDevelopmentPrompt.hidden = true; }, 2800);
    reachDevelopmentVideo.addEventListener("ended", finishVideo, { once: true });
    reachDevelopmentVideo.addEventListener("error", finishVideo, { once: true });
    reachDevelopmentVideo.play().catch(finishVideo);
    return presentation;
  }

  function playRushBonusDevelopment(result, payoutBalls = 0) {
    if (!reachDevelopmentScreen || !reachDevelopmentVideo || !rushBonusCelebration) return Promise.resolve();
    const isWin = result === "jackpot";
    const isMaximumBonus = isWin && payoutBalls >= 10500;
    reachDevelopmentScreen.hidden = false;
    reachDevelopmentScreen.classList.remove("is-victory", "is-6000-bonus", "is-rush-bonus-celebration");
    reachDevelopmentPrompt.innerHTML = "演出成功で<br>6000BONUS";
    reachDevelopmentPrompt.hidden = false;
    reachDevelopmentResult.hidden = true;
    rushBonusCelebration.hidden = true;
    reachDevelopmentVideo.src = isWin
      ? "/videos/rush-bonus-development-success.mp4"
      : "/videos/rush-bonus-development-failure.mp4";
    reachDevelopmentVideo.currentTime = 0;
    reachDevelopmentVideo.load();
    const stopBgm = startReachSuspenseBgm();
    let completed = false;
    let resolvePresentation;
    const presentation = new Promise((resolve) => { resolvePresentation = resolve; });
    const finishVideo = () => {
      if (completed) return;
      completed = true;
      window.clearTimeout(videoTimeout);
      window.clearTimeout(promptTimeout);
      stopBgm();
      reachDevelopmentPrompt.hidden = true;
      reachDevelopmentVideo.pause();
      if (isWin) {
        if (isMaximumBonus) {
          reachDevelopmentScreen.classList.add("is-victory", "is-rush-bonus-celebration");
          rushBonusCelebration.hidden = false;
          setGameMessage("10500 BONUS！おめでとう！");
          window.setTimeout(() => finishPresentation(), 5200);
        } else {
          reachDevelopmentScreen.classList.add("is-6000-bonus");
          reachDevelopmentResult.textContent = "6000 BONUS！";
          reachDevelopmentResult.hidden = false;
          setGameMessage("6000 BONUS！");
          window.setTimeout(() => finishPresentation(), 2600);
        }
      } else {
        reachDevelopmentResult.textContent = "6000 BONUSならず…";
        reachDevelopmentResult.hidden = false;
        setGameMessage("発展失敗… 次回に期待！");
        window.setTimeout(() => finishPresentation(), 1700);
      }
    };
    const finishPresentation = () => {
      window.clearTimeout(videoTimeout);
      window.clearTimeout(promptTimeout);
      reachDevelopmentScreen.hidden = true;
      reachDevelopmentScreen.classList.remove("is-victory", "is-6000-bonus", "is-rush-bonus-celebration");
      reachDevelopmentPrompt.innerHTML = "変身チャレンジ成功で<br>大当り！？";
      reachDevelopmentPrompt.hidden = false;
      reachDevelopmentResult.hidden = true;
      rushBonusCelebration.hidden = true;
      resolvePresentation();
    };
    const videoTimeout = window.setTimeout(finishVideo, 60000);
    const promptTimeout = window.setTimeout(() => { reachDevelopmentPrompt.hidden = true; }, 3000);
    reachDevelopmentVideo.addEventListener("ended", finishVideo, { once: true });
    reachDevelopmentVideo.addEventListener("error", finishVideo, { once: true });
    reachDevelopmentVideo.play().catch(finishVideo);
    return presentation;
  }

  function formatInteger(value) {
    return integerFormatter.format(Math.abs(Number(value) || 0));
  }

  function formatYen(value) {
    return `¥${formatInteger(value)}`;
  }

  function formatSignedInteger(value) {
    const number = Number(value) || 0;
    const sign = number > 0 ? "+" : number < 0 ? "−" : "±";
    return `${sign}${formatInteger(number)}`;
  }

  function formatSignedYen(value) {
    return formatSignedInteger(value).replace(/^([+−±])/, "$1¥");
  }

  function setText(selector, text) {
    const element = document.querySelector(selector);
    if (element) element.textContent = text;
  }

  function toggleAmountClass(element, value) {
    if (!element) return;
    element.classList.toggle("positive", value > 0);
    element.classList.toggle("negative", value < 0);
  }

  function renderJackpotHistory(snapshot) {
    const list = document.querySelector("#jackpot-history");
    setText("#jackpot-count", String(snapshot.jackpotCount));
    if (!list) return;

    list.replaceChildren();
    if (snapshot.jackpots.length === 0) {
      const empty = document.createElement("li");
      empty.className = "history-empty";
      empty.textContent = "まだ大当たりはありません";
      list.append(empty);
      return;
    }

    snapshot.jackpots.forEach((record) => {
      const item = document.createElement("li");
      const time = document.createElement("time");
      const date = new Date(record.at);
      time.dateTime = date.toISOString();
      time.textContent = date.toLocaleTimeString("ja-JP", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      });
      const type = document.createElement("span");
      type.className = "history-type";
      type.textContent = `${record.roundCount}R`;
      const mode = document.createElement("span");
      mode.className = "history-mode";
      if (record.kind === "normal" && record.rushEntered !== null) {
        mode.textContent = record.rushEntered ? "RUSH CHANCE 成功" : "RUSH CHANCE 失敗";
      } else {
        mode.textContent = historyKindLabels[record.kind] || "通常";
      }
      item.title = `払出 ${formatInteger(record.payoutBalls)}玉`;
      item.append(time, type, mode);
      list.append(item);
    });
  }

  function renderRushHistory(snapshot) {
    const list = document.querySelector("#rush-history");
    setText("#rush-end-count", String(snapshot.rushEnds));
    if (!list) return;

    list.replaceChildren();
    if (snapshot.rushSessions.length === 0) {
      const empty = document.createElement("li");
      empty.className = "history-empty";
      empty.textContent = "まだRUSHはありません";
      list.append(empty);
      return;
    }

    snapshot.rushSessions.forEach((session) => {
      const item = document.createElement("li");
      const time = document.createElement("time");
      const date = new Date(session.at);
      time.dateTime = date.toISOString();
      time.textContent = date.toLocaleTimeString("ja-JP", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      });
      const type = document.createElement("span");
      type.className = "history-type";
      type.textContent = `${session.jackpotCount}連`;
      const mode = document.createElement("span");
      mode.className = "history-mode";
      mode.textContent = `${formatInteger(session.payoutBalls)}玉`;
      item.title = `RUSH ${session.jackpotCount}回・払出 ${formatInteger(session.payoutBalls)}玉`;
      item.append(time, type, mode);
      list.append(item);
    });
  }

  function renderBalanceChart(snapshot, metrics) {
    const panel = document.querySelector("#balance-chart-panel");
    const line = document.querySelector("#balance-chart-line");
    const area = document.querySelector("#balance-chart-area");
    const zero = document.querySelector("#balance-chart-zero");
    const dot = document.querySelector("#balance-chart-dot");
    if (!statsStore || !panel || !line || !area || !zero || !dot) return;

    const geometry = statsStore.chartGeometry({
      width: CHART_WIDTH,
      height: CHART_HEIGHT,
      paddingX: 6,
      paddingY: 10,
      minRangeYen: 1000
    });
    line.setAttribute("d", geometry.linePath);
    area.setAttribute("d", geometry.areaPath);
    zero.setAttribute("y1", String(geometry.zeroY));
    zero.setAttribute("y2", String(geometry.zeroY));
    dot.setAttribute("cx", String(geometry.lastX));
    dot.setAttribute("cy", String(geometry.lastY));
    dot.style.display = geometry.pointCount > 0 ? "" : "none";
    panel.classList.toggle("is-negative", metrics.balanceYen < 0);
    panel.classList.toggle("is-positive", metrics.balanceYen > 0);

    const current = document.querySelector("#balance-chart-current");
    if (current) {
      current.textContent = formatSignedYen(metrics.balanceYen);
      current.classList.toggle("negative", metrics.balanceYen < 0);
    }

    const history = snapshot.balanceHistory;
    const previous = history.length > 1 ? history[history.length - 2] : null;
    const delta = previous ? metrics.balanceYen - previous.balanceYen : 0;
    const trend = delta > 0 ? "▲" : delta < 0 ? "▼" : "±";
    setText("#balance-chart-points", `${trend}${formatYen(Math.abs(delta))}`);
  }

  function renderSessionStats() {
    if (!statsStore) return;
    const snapshot = statsStore.snapshot();
    const metrics = statsStore.metrics();

    setText("#current-balls", formatInteger(metrics.currentBalls));
    setText("#invested-yen", formatYen(metrics.investedYen));
    setText("#payout-balls", formatInteger(metrics.payoutBalls));
    setText("#difference-balls", formatSignedInteger(metrics.differenceBalls));
    setText("#balance-yen", formatSignedYen(metrics.balanceYen));
    toggleAmountClass(document.querySelector("#difference-balls-cell"), metrics.differenceBalls);
    toggleAmountClass(document.querySelector("#balance-yen-cell"), metrics.balanceYen);

    setText("#normal-spins", formatInteger(metrics.normalSpins));
    setText("#rush-spins", formatInteger(metrics.rushSpins));
    setText("#first-hits", formatInteger(metrics.firstHits));
    setText("#chance-wins", formatInteger(metrics.rushEntries));
    setText("#chance-losses", formatInteger(Math.max(0, metrics.firstHits - metrics.rushEntries)));
    setText("#rush-entries", formatInteger(metrics.rushEntries));
    setText("#rush-ends", formatInteger(metrics.rushEnds));
    setText("#rush-jackpots", formatInteger(metrics.rushJackpots));
    setText("#lush-entries", formatInteger(metrics.lushEntries));
    setText("#current-streak", formatInteger(metrics.currentStreak > 1 ? metrics.currentStreak : 0));
    setText("#max-streak", formatInteger(metrics.maxStreak));
    setText("#max-rush-streak", formatInteger(metrics.maxRushStreak));
    setText("#average-rush-jackpots", metrics.rushEnds === 0 ? "—" : metrics.averageRushJackpots.toFixed(1));
    setText(
      "#rush-continuation-rate",
      metrics.rushContinuationRatePercent === null
        ? "—"
        : `${metrics.rushContinuationRatePercent.toFixed(1)}%`
    );
    setText("#launched-balls", formatInteger(metrics.launchedBalls));
    document
      .querySelector("[data-simulation-action='invest']")
      ?.classList.toggle("is-needed", metrics.currentBalls <= 0);

    const historySignature = `${snapshot.jackpotCount}:${snapshot.jackpots[0]?.id || ""}`;
    if (historySignature !== lastHistorySignature) {
      renderJackpotHistory(snapshot);
      lastHistorySignature = historySignature;
    }
    const rushHistorySignature = `${snapshot.rushEnds}:${snapshot.rushSessions[0]?.id || ""}`;
    if (rushHistorySignature !== lastRushHistorySignature) {
      renderRushHistory(snapshot);
      lastRushHistorySignature = rushHistorySignature;
    }
    renderBalanceChart(snapshot, metrics);
  }

  function hasBallsForLaunch() {
    return !statsStore || statsStore.metrics().currentBalls > 0;
  }

  function recordLaunch() {
    if (!statsStore) return;
    statsStore.recordLaunch();
    // RUSH中は玉カウンタ入賞時に1玉戻すため、発射時には相殺しない。
    renderSessionStats();
  }

  function recordConsumedSpin(phase, outcome) {
    if (!statsStore) return;
    statsStore.recordSpin(phase === "rush" ? "rush" : phase === "lush" ? "lush" : "normal");
    if (!useGameCore && outcome === "jackpot") {
      const info = gameCore?.jackpotInfo?.();
      if (info) {
        statsStore.recordJackpot({
          roundCount: info.roundCount,
          payoutBalls: info.payoutBalls,
          phase: "normal"
        });
      }
    }
    renderSessionStats();
  }

  function roundsForPayout(payoutBalls) {
    return ({ 10500: 10, 6000: 6, 1500: 3, 500: 1 })[Number(payoutBalls)] || 0;
  }

  function showResultScreen(bonusCount, payoutBalls) {
    if (!resultScreen) return Promise.resolve();
    window.clearTimeout(resultScreenTimer);
    setText("#result-bonus-count", formatInteger(bonusCount));
    setText("#result-payout-points", formatInteger(payoutBalls));
    resultScreen.hidden = false;
    setGameMessage("RESULT");
    return new Promise((resolve) => {
      resultScreenTimer = window.setTimeout(() => {
        resultScreen.hidden = true;
        resolve();
      }, 6000);
    });
  }

  function renderJackpotRound(session, hitCount = session.hitCount, showNextRound = false) {
    const completedRounds = Math.floor(hitCount / session.ballsPerRound);
    const atRoundBoundary = hitCount > 0 && hitCount % session.ballsPerRound === 0;
    const roundNumber = Math.min(session.roundCount, completedRounds + (showNextRound ? 1 : atRoundBoundary ? 0 : 1));
    const hitsInRound = atRoundBoundary && !showNextRound
      ? session.ballsPerRound
      : hitCount % session.ballsPerRound;
    setText("#jackpot-round-number", `ROUND ${roundNumber}`);
    setText("#jackpot-round-progress", `${roundNumber} / ${session.roundCount} R`);
    setText("#jackpot-round-points", formatInteger(Math.min(session.payoutBalls, Math.floor(hitCount * session.ballsPerBall))));
    roundDots.forEach((dot, index) => dot.classList.toggle("is-active", index >= hitsInRound));
    roundDots.forEach((dot) => dot.setAttribute("aria-hidden", dot.classList.contains("is-active") ? "false" : "true"));
    const remaining = session.ballsPerRound - hitsInRound;
    document.querySelector("#round-award-dots")?.setAttribute("aria-label", `アタッカー入賞残り${remaining}個`);
  }

  function playJackpotRounds(pendingJackpot, displayLabel = null) {
    const payoutBalls = Number(pendingJackpot?.payoutBalls) || 0;
    const roundCount = roundsForPayout(payoutBalls);
    if (!roundDisplay || roundCount === 0) return Promise.resolve();
    const session = {
      payoutBalls,
      roundCount,
      ballsPerRound: 10,
      totalBalls: roundCount * 10,
      ballsPerBall: payoutBalls / (roundCount * 10),
      hitCount: 0,
      resolve: null,
      transitionTimer: null,
      seenBallIds: new Set()
    };
    jackpotRoundSession = session;
    roundDisplay.hidden = false;
    if (roundDanceVideo) {
      roundDanceVideo.currentTime = 0;
      roundDanceVideo.play().catch(() => {});
    }
    setText("#jackpot-round-kind", displayLabel || (pendingJackpot.origin === "normal" ? "FIRST HIT BONUS" : "RUSH BONUS"));
    renderJackpotRound(session);
    updatePhaseUi();
    setGameMessage("大当たりラウンド中・右打ちでアタッカーへ入賞させてください");
    switchLaunchMode("right");
    simulation?.setRushMode(true);

    return new Promise((resolve) => {
      session.resolve = resolve;
    });
  }

  async function playFirstHitSequence(pendingJackpot) {
    await playJackpotRounds(pendingJackpot, "FIRST HIT 1R");
    await playFirstHitJudgment(pendingJackpot.rushEntered === true);
    if (pendingJackpot.rushEntered === true) {
      await playJackpotRounds({ ...pendingJackpot, payoutBalls: FIRST_HIT_SUCCESS_BONUS }, "RUSH CHALLENGE BONUS 10R");
    }
  }

  function handleJackpotRoundEntry(detail) {
    const session = jackpotRoundSession;
    if (!session || session.hitCount >= session.totalBalls || session.seenBallIds.has(detail.ballId)) return;
    session.seenBallIds.add(detail.ballId);
    const previousPayout = Math.floor(session.hitCount * session.ballsPerBall);
    session.hitCount += 1;
    const creditedPayout = Math.floor(session.hitCount * session.ballsPerBall) - previousPayout;
    if (creditedPayout > 0) {
      statsStore?.recordPayout(creditedPayout);
      renderSessionStats();
    }
    renderJackpotRound(session);
    if (session.hitCount % session.ballsPerRound !== 0) return;

    session.transitionTimer = window.setTimeout(() => {
      if (session.hitCount >= session.totalBalls) {
        roundDisplay.hidden = true;
        roundDanceVideo?.pause();
        if (roundDanceVideo) roundDanceVideo.currentTime = 0;
        jackpotRoundSession = null;
        updatePhaseUi();
        session.resolve?.();
        return;
      }
      renderJackpotRound(session, session.hitCount, true);
    }, 350);
  }

  /**
   * Record a committed core resolution exactly once. The core sequence is used
   * as the idempotency key, so a reload or a second finishJackpot() call cannot
   * double-count the payout.
   */
  function recordResolution(resolution) {
    if (!statsStore || !resolution) return;
    const snapshot = statsStore.snapshot();
    if (snapshot.lastRecordedJackpotSequence >= resolution.sequence) return;
    statsStore.recordJackpot({
      sequence: resolution.sequence,
      roundCount: roundsForPayout(resolution.payoutBalls),
      payoutBalls: resolution.payoutBalls,
      payoutAlreadyCredited: roundsForPayout(resolution.payoutBalls) > 0,
      origin: resolution.origin,
      rushEntered: resolution.rushEntered,
      stSpinsRemaining: resolution.stSpinsRemaining,
      at: resolution.at
    });
    renderSessionStats();
  }

  function recordRushSession(session) {
    if (!statsStore || !session) return;
    statsStore.recordRushEnd(session);
    renderSessionStats();
  }

  function updatePhaseUi() {
    if (!useGameCore || !gameCore) return;
    const phase = gameCore.phase();
    const rushState = gameCore.rushState();
    const pendingJackpot = gameCore.pendingJackpot();
    const rushDisplay = isRushRound();
    simulation?.setRushMode(rushDisplay);
    reels?.setAttribute("aria-label", "中央横一列に図柄を3つ表示");
    if (rushSummary) rushSummary.hidden = phase !== "rush";
    if (lcdStCounter) lcdStCounter.hidden = phase !== "rush";
    const chanceSummary = document.querySelector("#chance-summary");
    const chancePending = phase === "jackpot" && pendingJackpot?.origin === "normal" && !jackpotRoundSession;
    if (chanceSummary) chanceSummary.hidden = !chancePending;
    if (chancePending) setText("#chance-result", "抽選中");
    const rushReturnNote = document.querySelector("#rush-return-note");
    if (rushReturnNote) rushReturnNote.hidden = !isRushRound();
    setText("#rush-spins-remaining", rushState ? formatInteger(rushState.spinsRemaining) : "—");
    setText("#lcd-st-remaining", rushState ? formatInteger(rushState.spinsRemaining) : "—");

    const lcdMode = document.querySelector(".lcd-mode");
    if (lcdMode) {
      const label = phase === "rush"
        ? " RUSH"
        : chancePending
          ? " CHANCE"
          : phase === "jackpot"
            ? " BONUS"
            : " NORMAL";
      lcdMode.replaceChildren(document.createElement("i"), document.createTextNode(label));
    }

    if (phase === "rush") {
      switchLaunchMode("right");
      setLcdState("rush");
      if (gameCore.activeHoldCount() > 0) processPendingRushSpins();
    } else if (phase === "jackpot") {
      setLcdState("jackpot");
      if (chancePending && lcdHint) lcdHint.textContent = "ラッシュチャンス";
    } else {
      switchLaunchMode("left");
      if (pendingSpins === 0 && gameCore.activeHoldCount() > 0) {
        pendingSpins = gameCore.activeHoldCount();
        processPendingSpins();
      }
    }
    refreshActiveHolds();
  }

  function installCoreSubscriptions() {
    if (!useGameCore || !gameCore) return;
    gameCore.subscribe("jackpot:resolved", ({ resolution }) => {
      recordResolution(resolution);
      if (resolution.origin === "normal") {
        setGameMessage(
          resolution.rushEntered
            ? `RUSH CHANCE成功 +${formatInteger(resolution.payoutBalls)}玉`
            : `RUSH CHANCE失敗 +${formatInteger(resolution.payoutBalls)}玉`
        );
      }
      updatePhaseUi();
    });
    gameCore.subscribe("rush:entered", ({ spins }) => {
      switchLaunchMode("right");
      setGameMessage(`RUSH CHANCE成功 → RUSH突入 残り${formatInteger(spins)}回`);
      updatePhaseUi();
    });
    gameCore.subscribe("rush:ended", ({ session }) => {
      recordRushSession(session);
      switchLaunchMode("left");
      setGameMessage("RUSH終了");
      updatePhaseUi();
    });
    gameCore.subscribe("rush:spin", ({ result }) => {
      if (result.outcome === "miss" && !result.rushEnded) {
        setGameMessage(`RUSH 残り${formatInteger(result.spinsRemaining)}回`);
      }
    });
    gameCore.subscribe("game:phase", ({ to }) => {
      if (to === "rush") switchLaunchMode("right");
      else if (to === "normal") switchLaunchMode("left");
    });
  }

  function syncCoreState() {
    if (!useGameCore || !gameCore) return;
    if (statsStore) statsStore.bindSession(gameCore.seed());
    const resolution = gameCore.lastResolution();
    if (resolution) recordResolution(resolution);
    const rushSession = gameCore.lastRushSession?.();
    if (rushSession) recordRushSession(rushSession);
    if (gameCore.phase() === "jackpot") {
      const pending = gameCore.pendingJackpot();
      const resumeRounds = roundsForPayout(pending?.payoutBalls) > 0;
      const settle = async () => {
        const finished = gameCore.finishJackpot();
        if (finished) {
          setGameMessage(
            finished.rushEntered
              ? `RUSH CHANCE成功 → RUSH突入 残り${formatInteger(finished.stSpinsRemaining)}回`
              : `RUSH CHANCE失敗 +${formatInteger(finished.payoutBalls)}玉`
          );
        }
        updatePhaseUi();
        if (finished?.origin === "normal" && finished.rushEntered === false) {
          await showResultScreen(1, finished.payoutBalls);
        }
      };
      if (resumeRounds) {
        void (async () => {
          if (pending?.origin === "normal") await playFirstHitSequence(pending);
          else await playJackpotRounds(pending);
          await settle();
        })();
      } else void settle();
    }
    updatePhaseUi();
  }

  function handleRightEntry(detail) {
    if (!useGameCore || !gameCore) return;
    if (gameCore.phase() === "jackpot" && jackpotRoundSession) {
      handleJackpotRoundEntry(detail);
      return;
    }
    try {
      const result = gameCore.handleRushEntry({ ballId: detail.ballId });
      if (!result || result.duplicate) return;
      // 玉カウンタ入賞で1玉獲得。保留が満タンでも玉は戻る。
      statsStore?.recordReturn();
      renderSessionStats();
      if (result.full) {
        setGameMessage("RUSH保留満タン");
        updatePhaseUi();
        return;
      }
      if (result.accepted) {
        updatePhaseUi();
        processPendingRushSpins();
      }
    } catch (error) {
      setGameMessage("RUSH入賞処理に失敗しました");
      console.error(error);
    }
  }

  /**
   * RUSH中も通常時と同じく、たまった保留を1個ずつ消費する。
   * 保留1個の消費 = ST1回転。当たり時はSTが159回へ戻る。
   */
  async function processPendingRushSpins() {
    if (rushSpinInProgress || !useGameCore || !gameCore) return;
    rushSpinInProgress = true;
    try {
      while (gameCore.phase() === "rush" && gameCore.activeHoldCount() > 0) {
        const result = gameCore.consumeRushHold();
        if (!result) break;
        refreshActiveHolds();
        statsStore?.recordSpin("rush");
        renderSessionStats();
        showActiveHoldAtCenter(result.holdColor);
        await spinReels(result.outcome, 1.5, result.holdColor, true, result.payoutBalls);
        hideActiveHoldAtCenter();
        if (result.outcome === "jackpot") {
          await playJackpotRounds(gameCore.pendingJackpot());
          const resolution = gameCore.finishJackpot();
          if (resolution) recordResolution(resolution);
          updatePhaseUi();
        } else if (result.rushEnded) {
          setGameMessage("RUSH終了");
          updatePhaseUi();
          const session = gameCore.lastRushSession();
          if (session) await showResultScreen(session.jackpotCount, session.payoutBalls);
        } else {
          setGameMessage(`RUSH 残り${formatInteger(result.spinsRemaining)}回`);
          updatePhaseUi();
        }
      }
    } catch (error) {
      setGameMessage("RUSH抽選に失敗しました");
      console.error(error);
    } finally {
      // The running loop re-checks activeHoldCount after every animation, so
      // entries that arrive during a spin are picked up without re-entering.
      rushSpinInProgress = false;
    }
  }

  function randomDigit() {
    return 1 + Math.floor(Math.random() * 9);
  }

  function setColumnSymbols(column, digits) {
    column.querySelectorAll(".symbol-digit").forEach((image, index) => {
      const value = digits[index];
      const source = symbolImageSources.get(value);
      if (source) image.src = source;
      image.alt = String(value);
    });
  }

  function setColumnDigit(column, digit) {
    setColumnSymbols(column, [digit === 1 ? 9 : digit - 1, digit, digit === 9 ? 1 : digit + 1]);
  }

  function finalDigitsFor(result, isReach) {
    if (result === "jackpot") {
      const digit = randomDigit();
      return {
        digits: [digit, digit, digit],
        grid: [
          [randomDigit(), digit, randomDigit()],
          [randomDigit(), digit, randomDigit()],
          [randomDigit(), digit, randomDigit()]
        ],
        cells: [1, 1, 1],
        label: "中央横"
      };
    }
    const digits = [randomDigit(), randomDigit(), randomDigit()];
    if (isReach) {
      digits[2] = digits[0];
      if (digits[1] === digits[0]) digits[1] = (digits[1] % 9) + 1;
    } else if (digits[0] === digits[2]) {
      digits[2] = (digits[2] % 9) + 1;
    }
    return { digits, grid: null, cells: null, label: null };
  }

  function spinReels(result, speedMultiplier = 1, holdColor = "normal", isRushSpin = false, payoutBalls = 0) {
    return new Promise((resolve) => {
      if (!reels || reelColumns.length !== 3) {
        resolve();
        return;
      }

      const expectedHitRate = holdColor === "blue" ? (isRushSpin ? 0.18 : 0.08) : 0;
      const blueReachRate = 0.8;
      const blueReachOnMiss = (blueReachRate - expectedHitRate) / (1 - expectedHitRate);
      const ordinaryRushReachOnMiss = 0.035;
      const isReach = ["green", "red", "gold", "rainbow"].includes(holdColor)
        || (holdColor === "blue" && (result === "jackpot" || Math.random() < blueReachOnMiss))
        || (holdColor === "normal" && (result === "jackpot" || Math.random() < (isRushSpin ? ordinaryRushReachOnMiss : 1 / 9)));
      const showRushBonusDevelopment = isRushSpin && (
        (result === "jackpot" && payoutBalls >= 6000)
        || (result !== "jackpot" && Math.random() < 0.02)
      );
      const showReachDevelopment = !showRushBonusDevelopment
        && isReach
        && shouldShowReachDevelopment(result, isRushSpin, holdColor, blueReachOnMiss);
      const finalPattern = finalDigitsFor(result, isReach);
      const finalDigits = finalPattern.digits;
      const stopped = [false, false, false];
      const tickDuration = isRushSpin ? RUSH_REEL_TICK_MS : REEL_TICK_MS;
      const stopDurations = isRushSpin ? RUSH_REEL_STOP_DELAYS_MS : REEL_STOP_DELAYS_MS;
      const tickMs = Math.max(16, Math.round(tickDuration / speedMultiplier));
      const stopDelays = stopDurations.map((delay) => delay / speedMultiplier);
      if (isReach) {
        stopDelays[1] = Math.max(stopDelays[0], stopDelays[2]) + REACH_CENTER_ROLL_MS;
      }
      let elapsed = 0;
      let reachPresented = false;
      let finishStarted = false;
      let timer;

      reels.classList.remove("is-jackpot", "is-miss");
      reels.classList.add("is-spinning");
      const reelAnimationDuration = isRushSpin ? 120 : 650;
      reels.style.setProperty("--reel-spin-duration", `${reelAnimationDuration / speedMultiplier}ms`);
      reelColumns.forEach((column) => column.classList.add("is-spinning"));
      reels.setAttribute("aria-label", "図柄回転中");
      setLcdState("spinning");
      setGameMessage("抽選中…");

      const finishSpin = () => {
        if (finishStarted) return;
        finishStarted = true;
        if (result === "jackpot" && finalPattern.cells) {
          finalPattern.cells.forEach((cellIndex, columnIndex) => {
            reelColumns[columnIndex]?.children[cellIndex]?.classList.add("is-winning-symbol");
          });
        }
        reels.classList.remove("is-spinning");
        reels.classList.add(result === "jackpot" ? "is-jackpot" : "is-miss");
        reels.setAttribute("aria-label", result === "jackpot"
          ? `${finalDigits[0]}揃い、${finalPattern.label}`
          : `図柄 ${finalDigits.join("・")}`);
        setLcdState(result === "jackpot" ? "jackpot" : "miss");
        setGameMessage(result === "jackpot" ? "大当たり" : "抽選：はずれ");

        window.setTimeout(() => {
          reelColumns.forEach((column) => {
            column.classList.remove("is-spinning", "is-stopped", "is-reach-slow");
            column.querySelectorAll(".is-winning-symbol, .is-reach-symbol").forEach((symbol) => {
              symbol.classList.remove("is-winning-symbol", "is-reach-symbol");
            });
          });
          reels.style.removeProperty("--reel-spin-duration");
          resolve();
        }, (result === "jackpot" ? 1200 : 600) / speedMultiplier);
      };

      timer = window.setInterval(() => {
        elapsed += tickMs;
        reelColumns.forEach((column, index) => {
          if (!stopped[index]) setColumnDigit(column, randomDigit());
        });
        stopDelays.forEach((delay, index) => {
          if (stopped[index] || elapsed < delay) return;
          stopped[index] = true;
          const finalColumn = finalPattern.grid?.[index];
          if (finalColumn) setColumnSymbols(reelColumns[index], finalColumn);
          else setColumnDigit(reelColumns[index], finalDigits[index]);
          reelColumns[index].classList.remove("is-spinning");
          reelColumns[index].classList.add("is-stopped");
        });

        if (isReach && stopped[0] && stopped[2] && !reachPresented) {
          reachPresented = true;
          reelColumns[0].children[1]?.classList.add("is-reach-symbol");
          reelColumns[2].children[1]?.classList.add("is-reach-symbol");
          reelColumns[1].classList.add("is-reach-slow");
          setGameMessage(isRushSpin ? "RUSHリーチ！チャンス" : "リーチ！");
        }

        if (!stopped.every(Boolean)) return;
        window.clearInterval(timer);
        if (showRushBonusDevelopment) playRushBonusDevelopment(result, payoutBalls).then(finishSpin);
        else if (showReachDevelopment) playReachDevelopment(result).then(finishSpin);
        else finishSpin();
      }, tickMs);
    });
  }

  async function mirrorCoreEntry(ballId) {
    try {
      const csrfToken = document.querySelector("meta[name='csrf-token']")?.content;
      const response = await fetch("/pachinko/entry", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "X-CSRF-Token": csrfToken || ""
        },
        body: JSON.stringify({ ball_id: ballId })
      });
      if (!response.ok) throw new Error("Rails保留のミラーに失敗しました");
    } catch (error) {
      // The TypeScript core is authoritative; the Rails session is only a
      // display mirror during the staged migration.
      console.warn("Rails entry mirror failed", error);
    }
  }

  async function consumeRailsHoldWithoutDraw() {
    try {
      const csrfToken = document.querySelector("meta[name='csrf-token']")?.content;
      const response = await fetch("/pachinko/consume", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "X-CSRF-Token": csrfToken || ""
        },
        body: JSON.stringify({ draw: false })
      });
      if (!response.ok) throw new Error("Rails保留の同期に失敗しました");
    } catch (error) {
      console.warn("Rails consume mirror failed", error);
    }
  }

  async function consumeCoreHoldAndSpin() {
    const phaseBefore = gameCore.phase();
    const result = gameCore.consumeHold();
    refreshActiveHolds();
    if (!result.consumed || !result.hold) {
      pendingSpins = 0;
      return null;
    }
    pendingSpins = Math.max(0, pendingSpins - 1);
    recordConsumedSpin(phaseBefore, result.hold.draw.outcome);
    updatePhaseUi();
    await consumeRailsHoldWithoutDraw();
    showActiveHoldAtCenter(result.hold.color);
    await spinReels(result.hold.draw.outcome, 1.3, result.hold.color);
    hideActiveHoldAtCenter();
    if (result.hold.draw.outcome === "jackpot") {
      const pendingJackpot = gameCore.pendingJackpot();
      if (pendingJackpot?.origin === "normal") await playFirstHitSequence(pendingJackpot);
      else await playJackpotRounds(pendingJackpot);
      // The payout and RUSH entry decision were drawn at jackpot establishment.
      // Presentation completion only commits the stored result.
      const resolution = gameCore.finishJackpot();
      if (resolution) recordResolution(resolution);
      updatePhaseUi();
      if (resolution?.origin === "normal" && resolution.rushEntered === false) {
        await showResultScreen(1, resolution.payoutBalls);
      }
    }
    return result;
  }

  async function consumeHoldAndSpin() {
    if (useGameCore) return consumeCoreHoldAndSpin();
    const csrfToken = document.querySelector("meta[name='csrf-token']")?.content;
    const response = await fetch("/pachinko/consume", {
      method: "POST",
      headers: { "Accept": "application/json", "X-CSRF-Token": csrfToken || "" }
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "保留の消費に失敗しました");
    renderHoldCount(result.hold_count);
    if (!result.consumed) {
      pendingSpins = 0;
      return null;
    }
    pendingSpins = Math.max(0, pendingSpins - 1);
    recordConsumedSpin("normal", result.result);
    showActiveHoldAtCenter();
    await spinReels(result.result, 1.3);
    hideActiveHoldAtCenter();
    return result;
  }

  async function processPendingSpins() {
    if (spinInProgress) return;
    spinInProgress = true;
    try {
      while (pendingSpins > 0) {
        await consumeHoldAndSpin();
      }
    } catch (error) {
      pendingSpins = 0;
      setGameMessage("抽選処理に失敗しました");
      console.error(error);
    } finally {
      spinInProgress = false;
      if (pendingSpins > 0) processPendingSpins();
    }
  }

  function enqueueSpin() {
    pendingSpins += 1;
    processPendingSpins();
  }

  function renderPhysicsStats(stats) {
    const overall = stats.overall;
    document.querySelector("#physics-completed").textContent = overall.completed.toLocaleString("ja-JP");
    document.querySelector("#physics-pending").textContent = overall.pending.toLocaleString("ja-JP");
    document.querySelector("#physics-hits").textContent = overall.hits.toLocaleString("ja-JP");
    document.querySelector("#physics-rate").textContent = overall.measuredRatePercent === null
      ? "—"
      : `${overall.measuredRatePercent.toFixed(2)}%`;
    document.querySelector("#physics-rate-difference").textContent = overall.differencePercentagePoints === null
      ? "—"
      : `${overall.differencePercentagePoints > 0 ? "+" : ""}${overall.differencePercentagePoints.toFixed(2)}pt`;
    ["left", "right"].forEach((mode) => {
      const result = stats.byMode[mode] || { completed: 0, hits: 0, measuredRatePercent: null };
      document.querySelector(`#physics-${mode}-stats`).textContent = result.measuredRatePercent === null
        ? `${result.completed}件 / —`
        : `${result.hits}/${result.completed}件・${result.measuredRatePercent.toFixed(1)}%`;
    });
  }

  if (simulation) simulation.setStatsListener(renderPhysicsStats);

  if (simulation) {
    const autoConfig = window.PachinkoPhysicsConfig?.values?.autoLaunch || {
      intervalMs: 600,
      stopDelayMs: 600,
      holdLimit: 4,
      resumeHoldCount: 3,
      maxConcurrent: 20,
      angleJitterDegrees: 1.2
    };
    if (window.PachinkoPhysicsConfig?.values?.launcher?.defaultMode) {
      autoMode = window.PachinkoPhysicsConfig.values.launcher.defaultMode;
    }
    const stopDelaySeconds = Math.max(0, Number(autoConfig.stopDelayMs) || 600) / 1000;
    const stopButton = document.querySelector("[data-simulation-action='stop']");

    launchControl = window.PachinkoLaunchControl.createLaunchControl({
      holdLimit: autoConfig.holdLimit,
      resumeHoldCount: autoConfig.resumeHoldCount,
      stopDelayMs: autoConfig.stopDelayMs
    });

    function launchMessage() {
      if (!simulation.isRunning) return "一時停止中";
      const launch = launchControl.snapshot();
      if (launch.manualStopped) return "打ち出し停止中";
      if (launch.holdStopped) return "保留満タン・打ち出し停止";
      return "自動発射中";
    }

    function renderStopButton(state = launchControl.snapshot()) {
      if (!stopButton) return;
      const active = state.manualStopped || state.pending;
      stopButton.classList.toggle("is-active", active);
      stopButton.setAttribute("aria-pressed", String(active));
      if (stopButton.firstChild?.nodeType === 3) {
        stopButton.firstChild.nodeValue = state.manualStopped ? "▶ " : "■ ";
      }
      const label = stopButton.querySelector("span");
      if (label) {
        label.textContent = state.manualStopped
          ? "打ち出し再開"
          : state.pending
            ? "停止をキャンセル"
            : "打ち出し停止";
      }
    }

    launchControl.subscribe((state, reason) => {
      renderStopButton(state);
      if (!simulation.isRunning) return;
      if (reason === "stop-pending") setGameMessage(`${stopDelaySeconds.toFixed(1)}秒後まで発射継続`);
      else if (reason === "stopped") setGameMessage("打ち出し停止中");
      else if (reason === "resumed") setGameMessage(launchMessage());
      else if (reason === "hold-resumed") {
        setGameMessage(state.manualStopped ? "打ち出し停止中" : "保留3個以下・発射再開");
      }
      else if (reason === "hold-full") setGameMessage("保留満タン・打ち出し停止");
    });
    renderStopButton();

    function renderLaunchMode() {
      document.querySelectorAll("[data-launch-mode]").forEach((button) => {
        const active = button.dataset.launchMode === autoMode;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", String(active));
      });
    }

    autoModeChanged = renderLaunchMode;
    renderLaunchMode();
    const initialHoldCount = Number(document.querySelector("#lcd-holds")?.dataset.holdCount);
    if (Number.isFinite(initialHoldCount)) {
      if (useGameCore) {
        const coreHoldCount = gameCore.holdCount();
        if (coreHoldCount === 0 && initialHoldCount > 0) {
          // Holds restored from an older Rails session have no stored draw in
          // the core. Keep using the legacy path for this session so an
          // existing hold is neither lost nor drawn twice.
          useGameCore = false;
          renderHoldCount(initialHoldCount);
          pendingSpins = initialHoldCount;
          processPendingSpins();
        } else {
          renderHoldCount(coreHoldCount, gameCore.activeHoldCount());
          if (gameCore.activeHoldCount() > 0) {
            pendingSpins = gameCore.activeHoldCount();
            processPendingSpins();
          }
        }
      } else {
        renderHoldCount(initialHoldCount);
        if (initialHoldCount > 0) {
          pendingSpins = initialHoldCount;
          processPendingSpins();
        }
      }
    }

    function launchAutomatically() {
      if (!simulation.isRunning || simulation.isDestroyed) return;
      if (!launchControl.canLaunch()) return;
      if (simulation.ballCount >= autoConfig.maxConcurrent) return;
      if (!hasBallsForLaunch()) {
        if (!outOfBalls) {
          outOfBalls = true;
          setGameMessage("持ち玉なし・追加投資");
        }
        return;
      }
      outOfBalls = false;
      const base = window.PachinkoPhysicsConfig.velocityForMode(autoMode);
      const jitter = (Math.random() * 2 - 1) * autoConfig.angleJitterDegrees * Math.PI / 180;
      const cos = Math.cos(jitter);
      const sin = Math.sin(jitter);
      const ball = simulation.launchBall({
        kind: "game",
        mode: autoMode,
        rushGuide: isRushRound(),
        velocity: { x: base.x * cos - base.y * sin, y: base.x * sin + base.y * cos }
      });
      if (ball) recordLaunch();
    }

    setInterval(launchAutomatically, autoConfig.intervalMs);
    if (simulation.isRunning) setGameMessage(launchMessage());

    document.querySelectorAll("[data-launch-mode]").forEach((button) => {
      button.addEventListener("click", () => {
        if (useGameCore && (gameCore.phase() === "rush" || jackpotRoundSession) && button.dataset.launchMode !== "right") {
          setGameMessage("大当たり中は右打ちでアタッカーへ入賞させてください");
          return;
        }
        autoMode = button.dataset.launchMode;
        renderLaunchMode();
        if (!hasBallsForLaunch()) {
          outOfBalls = true;
          setGameMessage("持ち玉なし・追加投資");
          return;
        }
        const inRush = isRushRound();
        const ball = simulation.launchBall({
          kind: "game",
          mode: autoMode,
          rushGuide: inRush
        });
        if (!ball) setGameMessage("玉の上限に達しています");
        else {
          outOfBalls = false;
          recordLaunch();
          setGameMessage(autoMode === "left" ? "左打ちで発射" : "右打ちで発射");
        }
      });
    });

    stopButton?.addEventListener("click", () => {
      const state = launchControl.snapshot();
      if (state.manualStopped || state.pending) launchControl.resume();
      else launchControl.requestStop();
    });
    document.querySelector("[data-simulation-action='pause']")?.addEventListener("click", () => {
      if (simulation.isRunning) {
        simulation.stop();
        setGameMessage("一時停止中");
      } else {
        simulation.start();
        setGameMessage(launchMessage());
      }
    });
    document.querySelector("[data-simulation-action='invest']")?.addEventListener("click", () => {
      if (!statsStore) return;
      statsStore.addInvestment();
      outOfBalls = false;
      renderSessionStats();
      setGameMessage(`追加投資（累計 ${formatYen(statsStore.metrics().investedYen)}）`);
    });
    document.querySelector("[data-simulation-action='reset']")?.addEventListener("click", async () => {
      const csrfToken = document.querySelector("meta[name='csrf-token']")?.content;
      const response = await fetch("/pachinko/reset", { method: "POST", headers: { "X-CSRF-Token": csrfToken || "" } });
      gameCore?.clear();
      statsStore?.clear();
      if (response.ok) window.location.reload();
    });
  }

  renderSessionStats();
  installCoreSubscriptions();
  syncCoreState();

  document.querySelector("[data-debug-action='start-rush']")?.addEventListener("click", async () => {
    if (!useGameCore || !gameCore) {
      setGameMessage("ゲームコア有効時のみデバッグ開始できます");
      return;
    }
    try {
      const pending = gameCore.debugStartRushPending();
      if (!pending) {
        setGameMessage("デバッグ開始は通常状態でのみ実行できます");
        return;
      }
      updatePhaseUi();
      setGameMessage("デバッグ: 10R消化中");
      await playJackpotRounds(pending, "FIRST HIT 1R");
      await playJackpotRounds({ ...pending, payoutBalls: FIRST_HIT_SUCCESS_BONUS }, "RUSH CHALLENGE BONUS 10R");
      const resolution = gameCore.finishJackpot();
      if (resolution) recordResolution(resolution);
      updatePhaseUi();
      setGameMessage("デバッグ: 10R → RUSH開始");
    } catch (error) {
      setGameMessage("デバッグ開始に失敗しました");
      console.error(error);
    }
  });

  document.querySelector("[data-debug-action='start-judgment']")?.addEventListener("click", async () => {
    if (!useGameCore || !gameCore) {
      setGameMessage("ゲームコア有効時のみデバッグ開始できます");
      return;
    }
    try {
      const pending = gameCore.debugStartFirstHit();
      if (!pending) {
        setGameMessage("デバッグ開始は通常状態でのみ実行できます");
        return;
      }
      updatePhaseUi();
      setGameMessage("初当たり RUSH CHANCE判定中…");
      await playFirstHitSequence(pending);
      const resolution = gameCore.finishJackpot();
      if (resolution) recordResolution(resolution);
      updatePhaseUi();
      if (resolution?.origin === "normal" && resolution.rushEntered === false) {
        await showResultScreen(1, resolution.payoutBalls);
      }
      setGameMessage(resolution?.rushEntered
        ? "RUSH CHANCE成功 → RUSH突入"
        : "RUSH CHANCE失敗");
    } catch (error) {
      setGameMessage("初当たりジャッジの再生に失敗しました");
      console.error(error);
    }
  });

  document.addEventListener("pachinko:entry", async ({ detail }) => {
    if (useGameCore) {
      if (detail?.source === "right") {
        await handleRightEntry(detail);
        return;
      }
      try {
        const result = gameCore.handleEntry({ ballId: detail.ballId });
        renderHoldCount(result.holdCount, gameCore.activeHoldCount());
        if (result.accepted) {
          // Mirror the hold into the Rails session before a consume request can
          // arrive, keeping the legacy display counter in the same order.
          await mirrorCoreEntry(detail.ballId);
          enqueueSpin();
        } else if (result.full) {
          setGameMessage("保留満タン");
        }
      } catch (error) {
        setGameMessage("入賞処理に失敗しました");
        console.error(error);
      }
      return;
    }

    try {
      const csrfToken = document.querySelector("meta[name='csrf-token']")?.content;
      const response = await fetch("/pachinko/entry", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json", "X-CSRF-Token": csrfToken || "" },
        body: JSON.stringify({ ball_id: detail.ballId })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "入賞処理に失敗しました");
      renderHoldCount(result.hold_count);
      if (result.accepted) enqueueSpin();
      else if (result.full) setGameMessage("保留満タン");
    } catch (error) {
      setGameMessage("入賞処理に失敗しました");
      console.error(error);
    }
  });

  if (simulation && targetInput && applyTarget && targetStatus) {
    applyTarget.addEventListener("click", () => {
      if (targetInput.value.trim() === "") {
        simulation.stats.setTargetRate(null);
        targetStatus.textContent = "目標値は未設定";
      } else {
        const target = Number(targetInput.value);
        if (!Number.isFinite(target) || target < 0 || target > 100) {
          targetStatus.textContent = "0〜100の数値を入力してください";
          return;
        }
        simulation.stats.setTargetRate(target);
        targetStatus.textContent = `目標 ${target.toFixed(1)}% を設定しました`;
      }
      renderPhysicsStats(simulation.stats.snapshot());
    });
  }
});
