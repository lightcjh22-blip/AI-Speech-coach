/**
 * Opening sequence: waveform → five-axis radar → 말을 결과로 joins into 말결.
 * Step times live in OPENING_TIMING so they can be matched to the trailer audio.
 */
(() => {
  const OPENING_TIMING = {
    brightenMs: 400,
    waveMs: 1800,
    wavePeakMs: 1600,
    gatherMs: 1000,
    radarMs: 1000,
    liftMs: 400,
    joinMs: 1000,
    snapMs: 150,
    sloganMs: 750,
    fadeMs: 400,
    audioHandoffMs: 4700,
    reducedHoldMs: 1000,
    logoFontWaitMs: 1500,
    kvDissolveAtMs: 3800,
    kvDissolveMs: 400,
    labelFadeMs: 150,
    kvOpacityHidden: 0,
    kvOpacityWave: 0.12,
    kvOpacityPeak: 0.35,
    kvOpacityFull: 1,
    stageLiftScale: 0.55,
    stageLiftY: -78,
  };

  /* Key visual geometry in the 1024 image. Outer vertices measured on the file. */
  const KV = {
    cx: 512,
    cy: 399,
    r: 138,
    size: 1024,
    innerScale: 0.6,
    vertices: [
      [512, 259],
      [647, 355],
      [591, 507],
      [435, 505],
      [376, 355],
    ],
  };

  /* Syllable left edges in em, tuned for the display serif and its fallback so glyphs do not overlap. */
  const OPENING_GLYPHS = {
    start: { 말: 0, 을: 1.08, 결: 2.36, 과: 3.44, 로: 4.52 },
    end: { 말: 0.58, 결Gap: 0.18, snapGap: 0.04 },
    phraseCenter: 2.75,
    approach: 0.58,
    gapRemain: 0.18,
    snapGap: 0.04,
  };

  const SESSION_KEY = "speechOpeningSeen";
  const AXIS_ORDER = ["rate", "clarity", "strength", "fluency", "impression"];
  const AXIS_LABELS = {
    rate: "속도",
    clarity: "발음·명료도",
    strength: "성량·강약",
    fluency: "유창성",
    impression: "목표 발화와 운율 비교",
  };
  const TARGET = [0.8, 0.65, 0.9, 0.7, 0.85];
  const BAR_COUNT = 24;
  const AXIS_BARS = [2, 7, 11, 16, 21];
  const GLYPH_START = OPENING_GLYPHS.start;
  const PHRASE_CENTER = OPENING_GLYPHS.phraseCenter;

  const opening = document.getElementById("opening");
  if (!opening) return;

  const startBtn = document.getElementById("opening-start");
  const skipBtn = document.getElementById("opening-skip");
  const audio = document.getElementById("opening-audio");
  const snapAudio = document.getElementById("opening-snap");
  const svg = document.getElementById("opening-svg");
  const word = document.getElementById("opening-word");
  const slogan = document.getElementById("opening-slogan");
  const onboarding = document.getElementById("onboarding");
  const chat = document.getElementById("chat");

  const params = new URLSearchParams(window.location.search);
  const forceOpening = params.get("opening") === "1";
  let seen = false;
  try {
    seen = sessionStorage.getItem(SESSION_KEY) === "1";
  } catch {
    seen = false;
  }
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function applyTimingVars() {
    const map = {
      "--opening-brighten": OPENING_TIMING.brightenMs,
      "--opening-wave": OPENING_TIMING.waveMs,
      "--opening-gather": OPENING_TIMING.gatherMs,
      "--opening-radar": OPENING_TIMING.radarMs,
      "--opening-lift": OPENING_TIMING.liftMs,
      "--opening-join": OPENING_TIMING.joinMs,
      "--opening-snap": OPENING_TIMING.snapMs,
      "--opening-slogan": OPENING_TIMING.sloganMs,
      "--opening-fade": OPENING_TIMING.fadeMs,
    };
    Object.keys(map).forEach((key) => {
      opening.style.setProperty(key, map[key] + "ms");
    });
  }

  function marks() {
    const brightenEnd = OPENING_TIMING.brightenMs;
    const waveEnd = brightenEnd + OPENING_TIMING.waveMs;
    const gatherEnd = waveEnd + OPENING_TIMING.gatherMs;
    const radarEnd = gatherEnd + OPENING_TIMING.radarMs;
    const liftEnd = radarEnd + OPENING_TIMING.liftMs;
    const joinEnd = liftEnd + OPENING_TIMING.joinMs;
    const snapEnd = joinEnd + OPENING_TIMING.snapMs;
    const sloganEnd = snapEnd + OPENING_TIMING.sloganMs;
    const fadeEnd = sloganEnd + OPENING_TIMING.fadeMs;
    return { brightenEnd, waveEnd, gatherEnd, radarEnd, liftEnd, joinEnd, snapEnd, sloganEnd, fadeEnd };
  }

  function setInert(on) {
    [onboarding, chat].forEach((el) => {
      if (!el) return;
      if (on) {
        el.setAttribute("inert", "");
        el.setAttribute("aria-hidden", "true");
      } else {
        el.removeAttribute("inert");
        el.removeAttribute("aria-hidden");
      }
    });
    document.body.classList.toggle("is-opening", on);
  }

  function focusOnboarding() {
    if (window.SpeechOnboarding && typeof window.SpeechOnboarding.focusCurrentStep === "function") {
      window.SpeechOnboarding.focusCurrentStep();
      return;
    }
    const first =
      onboarding &&
      onboarding.querySelector(
        'input:not([type="hidden"]):not([disabled]), textarea, button, select'
      );
    if (first && typeof first.focus === "function") first.focus();
  }

  function stopAudio() {
    [audio, snapAudio].forEach((el) => {
      if (!el) return;
      try {
        el.pause();
      } catch {
        /* ignore */
      }
    });
  }

  function finishOpening() {
    if (opening.dataset.done === "1") return;
    opening.dataset.done = "1";
    try {
      sessionStorage.setItem(SESSION_KEY, "1");
    } catch {
      /* private mode */
    }
    stopAudio();
    opening.classList.add("is-leaving");
    window.setTimeout(() => {
      opening.hidden = true;
      opening.setAttribute("aria-hidden", "true");
      setInert(false);
      focusOnboarding();
    }, reduceMotion ? 0 : OPENING_TIMING.fadeMs);
  }

  function dismissImmediately() {
    opening.hidden = true;
    opening.setAttribute("aria-hidden", "true");
    setInert(false);
  }

  if (!forceOpening && seen) {
    dismissImmediately();
    return;
  }

  applyTimingVars();
  setInert(true);
  opening.hidden = false;
  opening.classList.add("is-armed");

  const keyImg = document.getElementById("opening-key-visual");
  const scene = document.getElementById("opening-scene");
  let keyReady = false;

  function markKeyReady() {
    if (!keyImg || keyImg.naturalWidth < 1) return;
    keyReady = true;
    opening.classList.add("has-key-visual");
  }

  function markKeyMissing() {
    keyReady = false;
    opening.classList.remove("has-key-visual");
    if (keyImg) {
      keyImg.hidden = true;
      keyImg.style.opacity = "0";
    }
  }

  if (keyImg) {
    keyImg.addEventListener("error", markKeyMissing);
    const prepareKey = () => {
      if (!keyImg.naturalWidth) {
        markKeyMissing();
        return;
      }
      if (typeof keyImg.decode === "function") {
        keyImg.decode().then(markKeyReady).catch(() => {
          if (keyImg.naturalWidth > 0) markKeyReady();
          else markKeyMissing();
        });
      } else {
        markKeyReady();
      }
    };
    if (keyImg.complete) prepareKey();
    else keyImg.addEventListener("load", prepareKey, { once: true });
  }

  if (snapAudio) {
    snapAudio.addEventListener("error", () => {
      snapAudio.dataset.missing = "1";
    });
  }

  const cx = KV.cx;
  const cy = KV.cy;
  const radius = KV.r;
  const bars = [];
  let shape = null;
  let outline = null;

  function axisPoint(i, value, r) {
    const ang = -Math.PI / 2 + (i * 2 * Math.PI) / AXIS_ORDER.length;
    return [cx + r * value * Math.cos(ang), cy + r * value * Math.sin(ang)];
  }

  function polygonPoints(scale, values) {
    return AXIS_ORDER.map((_, i) => axisPoint(i, values ? values[i] * scale : scale, radius).join(",")).join(" ");
  }

  function prepStroke(el) {
    let len = 240;
    try {
      if (typeof el.getTotalLength === "function") len = el.getTotalLength();
    } catch {
      len = 240;
    }
    el.style.strokeDasharray = String(len);
    el.style.strokeDashoffset = String(len);
    el.dataset.len = String(len);
  }

  function buildSvg() {
    if (!svg) return;
    const ns = "http://www.w3.org/2000/svg";
    svg.setAttribute("viewBox", "0 0 1024 1024");
    svg.innerHTML = "";

    for (let i = 0; i < BAR_COUNT; i++) {
      const rect = document.createElementNS(ns, "rect");
      const axisIndex = AXIS_BARS.indexOf(i);
      rect.setAttribute("class", "opening__bar" + (axisIndex >= 0 ? " is-axis" : " is-spare"));
      rect.setAttribute("width", "14");
      rect.setAttribute("height", "100");
      rect.setAttribute("rx", "6");
      rect.dataset.index = String(i);
      svg.appendChild(rect);
      bars.push(rect);
    }

    [0.38, 0.68, 1].forEach((scale, idx) => {
      const poly = document.createElementNS(ns, "polygon");
      poly.setAttribute("class", idx === 2 ? "opening__grid opening__outline" : "opening__grid");
      poly.setAttribute("points", polygonPoints(scale));
      svg.appendChild(poly);
      if (idx === 2) outline = poly;
    });

    AXIS_ORDER.forEach((_, i) => {
      const [x, y] = axisPoint(i, 1, radius);
      const line = document.createElementNS(ns, "line");
      line.setAttribute("class", "opening__spoke");
      line.setAttribute("x1", String(cx));
      line.setAttribute("y1", String(cy));
      line.setAttribute("x2", String(x));
      line.setAttribute("y2", String(y));
      const len = Math.hypot(x - cx, y - cy);
      line.style.strokeDasharray = String(len);
      line.style.strokeDashoffset = String(len);
      line.dataset.len = String(len);
      svg.appendChild(line);
    });

    shape = document.createElementNS(ns, "polygon");
    shape.setAttribute("class", "opening__shape");
    shape.setAttribute("id", "opening-shape");
    shape.setAttribute(
      "points",
      AXIS_ORDER.map((_, i) => axisPoint(i, TARGET[i], radius).join(",")).join(" ")
    );
    svg.appendChild(shape);

    AXIS_ORDER.forEach((id, i) => {
      const [x, y] = axisPoint(i, TARGET[i], radius);
      const dot = document.createElementNS(ns, "circle");
      dot.setAttribute("class", "opening__dot");
      dot.setAttribute("cx", String(x));
      dot.setAttribute("cy", String(y));
      dot.setAttribute("r", "9");
      dot.dataset.axis = String(i);
      svg.appendChild(dot);

      const [lx, ly] = axisPoint(i, 1.28, radius);
      const label = document.createElementNS(ns, "text");
      label.setAttribute("class", "opening__label");
      label.setAttribute("x", String(lx));
      label.setAttribute("y", String(ly));
      label.setAttribute("text-anchor", i === 0 ? "middle" : lx < cx - 4 ? "end" : lx > cx + 4 ? "start" : "middle");
      const text = AXIS_LABELS[id];
      if (text.length > 6) {
        const mid = Math.ceil(text.length / 2);
        const splitAt = text.indexOf("·") > 0 ? text.indexOf("·") + 1 : text.indexOf(" ") > 0 ? text.indexOf(" ") : mid;
        const t1 = document.createElementNS(ns, "tspan");
        t1.setAttribute("x", String(lx));
        t1.setAttribute("dy", "0");
        t1.textContent = text.slice(0, splitAt).trim();
        const t2 = document.createElementNS(ns, "tspan");
        t2.setAttribute("x", String(lx));
        t2.setAttribute("dy", "32");
        t2.textContent = text.slice(splitAt).trim();
        label.appendChild(t1);
        label.appendChild(t2);
      } else {
        label.textContent = text;
      }
      svg.appendChild(label);
    });

    svg.querySelectorAll(".opening__grid").forEach(prepStroke);
  }

  function waveLevel(t) {
    const peak = OPENING_TIMING.wavePeakMs;
    const start = OPENING_TIMING.brightenMs;
    const end = start + OPENING_TIMING.waveMs;
    if (t <= peak) {
      const p = Math.max(0, Math.min(1, (t - start) / Math.max(1, peak - start)));
      return 0.16 + 0.84 * p;
    }
    const p = Math.max(0, Math.min(1, (t - peak) / Math.max(1, end - peak)));
    return 1 - 0.52 * p;
  }

  function placeBars(mode, progress, level) {
    bars.forEach((bar, i) => {
      const spread = 96 + (i * 832) / (BAR_COUNT - 1);
      const wobble = 0.45 + 0.55 * Math.abs(Math.sin(i * 0.7 + level * 8));
      const h = 22 + 118 * level * wobble;
      let x = spread;
      let y = cy + 86;
      let rot = 0;
      let scaleY = h / 100;

      if (mode === "gather" || mode === "radar") {
        const t = mode === "radar" ? 1 : progress;
        const axisIndex = AXIS_BARS.indexOf(i);
        const angle = -Math.PI / 2 + (i * 2 * Math.PI) / BAR_COUNT;
        let tx = cx + Math.cos(angle) * 128;
        let ty = cy + Math.sin(angle) * 128;
        if (axisIndex >= 0) {
          const dest = KV.vertices[axisIndex] || axisPoint(axisIndex, 1, radius);
          tx = dest[0];
          ty = dest[1];
        }
        x = spread + (tx - spread) * t;
        y = 168 + (ty - 168) * t;
        rot = angle * (180 / Math.PI) * t;
        scaleY = scaleY + (0.35 - scaleY) * t;
        if (axisIndex < 0) bar.style.opacity = String(0.95 * (1 - t));
        else bar.style.opacity = String(0.95 * (1 - t * 0.15));
      }

      bar.dataset.level = String(level);
      bar.setAttribute(
        "transform",
        "translate(" + x + " " + y + ") rotate(" + rot + ") scale(1 " + scaleY + ") translate(-7 -50)"
      );
    });
  }

  function drawRadar(progress) {
    const p = Math.max(0, Math.min(1, progress));
    svg.querySelectorAll(".opening__spoke").forEach((line) => {
      const len = Number(line.dataset.len || 0);
      line.style.strokeDashoffset = String(len * (1 - p));
      line.style.opacity = String(p);
    });
    svg.querySelectorAll(".opening__grid").forEach((poly) => {
      const len = Number(poly.dataset.len || 0);
      poly.style.strokeDashoffset = String(len * (1 - p));
      poly.style.opacity = String(Math.min(1, p * 1.2));
    });
    if (shape) {
      const bloom = Math.max(0.001, p);
      shape.style.opacity = String(p);
      shape.style.transform = "scale(" + bloom + ")";
    }
    const late = Math.max(0, Math.min(1, (p - 0.45) / 0.55));
    svg.querySelectorAll(".opening__dot, .opening__label").forEach((el) => {
      el.style.opacity = String(late);
    });
  }

  function easeOutCubic(t) {
    const x = Math.max(0, Math.min(1, t));
    return 1 - Math.pow(1 - x, 3);
  }

  function easeInCubic(t) {
    const x = Math.max(0, Math.min(1, t));
    return x * x * x;
  }

  function glyphWidthEm(el) {
    const fontSize = parseFloat(window.getComputedStyle(word).fontSize) || 32;
    const w = el.getBoundingClientRect().width;
    return w > 0 ? w / fontSize : 1;
  }

  function placeGlyph(el, leftEm, extra) {
    const shift = leftEm - PHRASE_CENTER;
    const scaleX = extra && extra.scaleX != null ? extra.scaleX : 1;
    const opacity = extra && extra.opacity != null ? extra.opacity : 1;
    el.style.opacity = String(opacity);
    el.style.transform = "translateX(" + shift + "em) scaleX(" + scaleX + ")";
  }

  function renderWord(t, m) {
    if (!word) return;
    const glyphs = {
      말: word.querySelector('[data-glyph="말"]'),
      을: word.querySelector('[data-glyph="을"]'),
      결: word.querySelector('[data-glyph="결"]'),
      과: word.querySelector('[data-glyph="과"]'),
      로: word.querySelector('[data-glyph="로"]'),
    };
    if (!glyphs.말 || !glyphs.결) return;

    const appear = t < m.radarEnd ? 0 : Math.max(0, Math.min(1, (t - m.radarEnd) / OPENING_TIMING.liftMs));
    word.style.opacity = String(appear);
    word.style.transform = "scale(1)";
    word.classList.toggle("is-glow", t >= m.joinEnd && t < m.joinEnd + 220);

    const malW = glyphWidthEm(glyphs.말);
    const gapRemain = OPENING_GLYPHS.end.결Gap;
    const malApproach = OPENING_GLYPHS.end.말;
    const gyeolApproach = malApproach + malW + gapRemain;
    const gyeolSnap = malApproach + malW + OPENING_GLYPHS.end.snapGap;

    let malLeft = GLYPH_START.말;
    let gyeolLeft = GLYPH_START.결;
    let eulScale = 1;
    let eulOpacity = 1;
    let tailOpacity = 1;
    let center = PHRASE_CENTER;

    if (t >= m.liftEnd && t < m.joinEnd) {
      const p = easeOutCubic((t - m.liftEnd) / OPENING_TIMING.joinMs);
      malLeft = GLYPH_START.말 + (malApproach - GLYPH_START.말) * p;
      gyeolLeft = GLYPH_START.결 + (gyeolApproach - GLYPH_START.결) * p;
      eulScale = 1 - p;
      eulOpacity = 1 - p;
      tailOpacity = 1 - p;
      center = PHRASE_CENTER + ((malApproach + gyeolApproach + malW) / 2 - PHRASE_CENTER) * p;
    } else if (t >= m.joinEnd && t < m.snapEnd) {
      const p = easeInCubic((t - m.joinEnd) / OPENING_TIMING.snapMs);
      malLeft = malApproach;
      gyeolLeft = gyeolApproach + (gyeolSnap - gyeolApproach) * p;
      eulScale = 0;
      eulOpacity = 0;
      tailOpacity = 0;
      const pairCenter = (malApproach + gyeolLeft + malW) / 2;
      center = pairCenter;
      const snapT = (t - m.joinEnd) / OPENING_TIMING.snapMs;
      const bump = snapT < 0.5 ? snapT / 0.5 : 1 - (snapT - 0.5) / 0.5;
      word.style.transform = "scale(" + (1 + 0.06 * bump) + ")";
    } else if (t >= m.snapEnd) {
      malLeft = malApproach;
      gyeolLeft = gyeolSnap;
      eulScale = 0;
      eulOpacity = 0;
      tailOpacity = 0;
      center = (malApproach + gyeolSnap + malW) / 2;
      word.style.transform = "scale(1)";
    }

    function shifted(left) {
      return left - center + PHRASE_CENTER;
    }

    placeGlyph(glyphs.말, shifted(malLeft), { opacity: 1 });
    placeGlyph(glyphs.결, shifted(gyeolLeft), { opacity: 1 });
    if (glyphs.을) placeGlyph(glyphs.을, shifted(GLYPH_START.을), { scaleX: Math.max(0.001, eulScale), opacity: eulOpacity });
    if (glyphs.과) placeGlyph(glyphs.과, shifted(GLYPH_START.과), { opacity: tailOpacity });
    if (glyphs.로) placeGlyph(glyphs.로, shifted(GLYPH_START.로), { opacity: tailOpacity });
    word.dataset.glyphStart = JSON.stringify(GLYPH_START);

    if (slogan) {
      const sloganP = t < m.snapEnd ? 0 : Math.max(0, Math.min(1, (t - m.snapEnd) / 400));
      slogan.style.opacity = String(sloganP);
    }
  }

  function liftRadar(progress) {
    if (!scene) return;
    const p = Math.max(0, Math.min(1, progress));
    const scale = 1 + (OPENING_TIMING.stageLiftScale - 1) * p;
    scene.style.transform = "translateY(" + (OPENING_TIMING.stageLiftY * p) + "px) scale(" + scale + ")";
  }

  function setKeyOpacity(value) {
    if (!keyImg || !keyReady) return;
    keyImg.style.opacity = String(value);
  }

  function keyOpacityAt(t, m) {
    if (!keyReady) return OPENING_TIMING.kvOpacityHidden;
    if (t < m.brightenEnd) return OPENING_TIMING.kvOpacityHidden;
    if (t < OPENING_TIMING.wavePeakMs) {
      const p = Math.max(0, Math.min(1, (t - m.brightenEnd) / Math.max(1, OPENING_TIMING.wavePeakMs - m.brightenEnd)));
      return OPENING_TIMING.kvOpacityWave + (OPENING_TIMING.kvOpacityPeak - OPENING_TIMING.kvOpacityWave) * p;
    }
    if (t < m.waveEnd) {
      const p = Math.max(0, Math.min(1, (t - OPENING_TIMING.wavePeakMs) / Math.max(1, m.waveEnd - OPENING_TIMING.wavePeakMs)));
      return OPENING_TIMING.kvOpacityPeak + (OPENING_TIMING.kvOpacityWave - OPENING_TIMING.kvOpacityPeak) * p;
    }
    if (t < m.radarEnd - OPENING_TIMING.radarMs) return OPENING_TIMING.kvOpacityWave;
    if (t < m.radarEnd) {
      const p = Math.max(0, Math.min(1, (t - (m.radarEnd - OPENING_TIMING.radarMs)) / OPENING_TIMING.radarMs));
      return OPENING_TIMING.kvOpacityWave + (OPENING_TIMING.kvOpacityFull - OPENING_TIMING.kvOpacityWave) * p;
    }
    return OPENING_TIMING.kvOpacityFull;
  }

  function dissolveProgress(t) {
    if (!keyReady) return 0;
    return Math.max(0, Math.min(1, (t - OPENING_TIMING.kvDissolveAtMs) / OPENING_TIMING.kvDissolveMs));
  }

  function applyDissolve(t, labelFade) {
    const d = dissolveProgress(t);
    const lineOpacity = keyReady ? 1 - d : 1;
    svg.querySelectorAll(".opening__spoke, .opening__grid, .opening__shape").forEach((el) => {
      el.style.opacity = String(lineOpacity * Number(el.dataset.baseOpacity || el.style.opacity || 1));
    });
    if (d > 0) {
      svg.querySelectorAll(".opening__dot").forEach((dot) => {
        const i = Number(dot.dataset.axis || 0);
        const from = axisPoint(i, TARGET[i], radius);
        const to = axisPoint(i, KV.innerScale, radius);
        const x = from[0] + (to[0] - from[0]) * d;
        const y = from[1] + (to[1] - from[1]) * d;
        dot.setAttribute("cx", String(x));
        dot.setAttribute("cy", String(y));
        if (keyReady) dot.style.opacity = String(1 - d);
      });
    }
    if (labelFade != null) {
      svg.querySelectorAll(".opening__label").forEach((el) => {
        el.style.opacity = String(labelFade);
      });
    } else if (keyReady && d > 0) {
      svg.querySelectorAll(".opening__label").forEach((el) => {
        el.style.opacity = "1";
      });
    }
    opening.dataset.kvOpacity = keyImg ? String(keyImg.style.opacity || "0") : "0";
    opening.dataset.dissolve = String(d);
  }

  buildSvg();
  placeBars("idle", 0, 0.16);
  bars.forEach((bar) => {
    bar.style.opacity = "0";
  });
  if (word) word.style.opacity = "0";
  if (slogan) slogan.style.opacity = "0";

  let raf = 0;
  let startedAt = 0;
  let useAudioClock = false;
  let finished = false;
  let handedOff = false;
  let handoffAudioMs = 0;
  let handoffPerf = 0;
  let snapPlayed = false;
  let lastHeights = [];

  function clockMs() {
    if (useAudioClock && audio && !handedOff) {
      const ended = audio.ended || audio.paused || (Number.isFinite(audio.duration) && audio.currentTime >= audio.duration - 0.04);
      const pastHandoff = audio.currentTime * 1000 >= OPENING_TIMING.audioHandoffMs && ended;
      if (!ended && Number.isFinite(audio.currentTime)) {
        return audio.currentTime * 1000;
      }
      handedOff = true;
      handoffAudioMs = Number.isFinite(audio.currentTime) ? audio.currentTime * 1000 : OPENING_TIMING.audioHandoffMs;
      handoffPerf = performance.now();
      void pastHandoff;
    }
    if (handedOff) return handoffAudioMs + (performance.now() - handoffPerf);
    return performance.now() - startedAt;
  }

  function setPhase(name) {
    opening.classList.remove(
      "is-armed",
      "is-wave",
      "is-gather",
      "is-radar",
      "is-lift",
      "is-join",
      "is-snap",
      "is-slogan",
      "is-hold"
    );
    opening.classList.add("is-live", name);
  }

  function playSnap() {
    if (snapPlayed || !snapAudio || snapAudio.dataset.missing === "1") return;
    snapPlayed = true;
    try {
      snapAudio.currentTime = 0;
      const playResult = snapAudio.play();
      if (playResult && typeof playResult.catch === "function") playResult.catch(() => {});
    } catch {
      /* optional sound stays silent */
    }
  }

  function frame() {
    if (finished || opening.dataset.done === "1") return;
    const t = clockMs();
    const m = marks();

    if (t < m.brightenEnd) {
      setPhase("is-armed");
      bars.forEach((bar) => {
        bar.style.opacity = "0";
      });
      setKeyOpacity(OPENING_TIMING.kvOpacityHidden);
    } else if (t < m.waveEnd) {
      setPhase("is-wave");
      const level = waveLevel(t);
      bars.forEach((bar) => {
        bar.style.opacity = "0.95";
      });
      placeBars("wave", 0, level);
      lastHeights = bars.map((bar) => Number(bar.dataset.level || 0));
      opening.dataset.waveLevel = String(level);
      setKeyOpacity(keyOpacityAt(t, m));
    } else if (t < m.gatherEnd) {
      setPhase("is-gather");
      const p = (t - m.waveEnd) / OPENING_TIMING.gatherMs;
      placeBars("gather", p, 0.48);
      setKeyOpacity(keyOpacityAt(t, m));
    } else if (t < m.radarEnd) {
      setPhase("is-radar");
      placeBars("radar", 1, 0.48);
      bars.forEach((bar) => {
        if (!bar.classList.contains("is-axis")) bar.style.opacity = "0";
      });
      drawRadar(Math.min(1, (t - m.gatherEnd) / OPENING_TIMING.radarMs));
      applyDissolve(t);
      liftRadar(0);
      setKeyOpacity(keyOpacityAt(t, m));
    } else if (t < m.liftEnd) {
      setPhase("is-lift");
      placeBars("radar", 1, 0.48);
      drawRadar(1);
      const sinceLift = t - m.radarEnd;
      const labelFade = sinceLift < OPENING_TIMING.labelFadeMs ? 1 - sinceLift / OPENING_TIMING.labelFadeMs : 0;
      applyDissolve(t, labelFade);
      const liftP = sinceLift < OPENING_TIMING.labelFadeMs ? 0 : (sinceLift - OPENING_TIMING.labelFadeMs) / Math.max(1, OPENING_TIMING.liftMs - OPENING_TIMING.labelFadeMs);
      liftRadar(liftP);
      setKeyOpacity(keyOpacityAt(t, m));
      renderWord(t, m);
    } else if (t < m.joinEnd) {
      setPhase("is-join");
      drawRadar(1);
      applyDissolve(t, 0);
      liftRadar(1);
      setKeyOpacity(keyOpacityAt(t, m));
      renderWord(t, m);
    } else if (t < m.snapEnd) {
      setPhase("is-snap");
      drawRadar(1);
      applyDissolve(t, 0);
      liftRadar(1);
      setKeyOpacity(keyOpacityAt(t, m));
      renderWord(t, m);
      playSnap();
    } else if (t < m.sloganEnd) {
      setPhase("is-slogan");
      drawRadar(1);
      applyDissolve(t, 0);
      liftRadar(1);
      setKeyOpacity(keyOpacityAt(t, m));
      renderWord(t, m);
    } else if (t < m.fadeEnd) {
      setPhase("is-slogan");
      drawRadar(1);
      applyDissolve(t, 0);
      liftRadar(1);
      setKeyOpacity(keyOpacityAt(t, m));
      renderWord(m.sloganEnd, m);
      const fadeP = (t - m.sloganEnd) / OPENING_TIMING.fadeMs;
      opening.style.opacity = String(1 - fadeP);
    }

    if (t >= m.fadeEnd) {
      finished = true;
      finishOpening();
      return;
    }
    raf = requestAnimationFrame(frame);
  }

  function showFinalWord() {
    if (!word) return;
    const m = marks();
    word.style.opacity = "1";
    renderWord(m.sloganEnd, m);
    if (slogan) slogan.style.opacity = "1";
  }

  function showStaticThenLeave() {
    opening.classList.add("is-static", "is-slogan");
    opening.classList.remove("is-armed");
    placeBars("radar", 1, 0.48);
    drawRadar(1);
    const m = marks();
    applyDissolve(m.radarEnd, 0);
    if (!keyReady) {
      svg.querySelectorAll(".opening__spoke, .opening__grid, .opening__shape, .opening__dot, .opening__label").forEach((el) => {
        el.style.opacity = "1";
      });
    }
    liftRadar(1);
    setKeyOpacity(keyReady ? OPENING_TIMING.kvOpacityFull : OPENING_TIMING.kvOpacityHidden);
    bars.forEach((bar) => {
      bar.style.opacity = "0";
    });
    showFinalWord();
    if (startBtn) startBtn.hidden = true;
    window.setTimeout(() => finishOpening(), OPENING_TIMING.reducedHoldMs);
  }

  function preloadLogoFont() {
    if (!document.fonts || typeof document.fonts.load !== "function") {
      return Promise.resolve();
    }
    return document.fonts.load('400 1em "SM순명조"', "말을결과로").catch(() => {});
  }

  function waitForLogoFont() {
    const loading = preloadLogoFont();
    const limit = new Promise((resolve) => {
      window.setTimeout(resolve, OPENING_TIMING.logoFontWaitMs);
    });
    return Promise.race([loading, limit]).catch(() => {});
  }

  const logoFontReady = preloadLogoFont();

  async function begin() {
    if (opening.dataset.started === "1") return;
    opening.dataset.started = "1";
    if (startBtn) startBtn.hidden = true;
    if (reduceMotion) {
      if (audio) {
        try {
          const playResult = audio.play();
          if (playResult && typeof playResult.catch === "function") playResult.catch(() => {});
        } catch {
          /* missing audio stays silent */
        }
      }
      await waitForLogoFont();
      void logoFontReady;
      showStaticThenLeave();
      return;
    }

    let playing = false;
    let playPromise = null;
    if (audio) {
      try {
        audio.currentTime = 0;
      } catch {
        /* ignore */
      }
      try {
        playPromise = audio.play();
      } catch {
        playPromise = null;
        playing = false;
      }
    }

    await waitForLogoFont();
    void logoFontReady;

    if (audio && playPromise) {
      try {
        if (playPromise && typeof playPromise.then === "function") {
          await playPromise;
        }
        playing = !audio.error;
        if (playing) {
          try {
            audio.currentTime = 0;
          } catch {
            /* ignore */
          }
        }
      } catch {
        playing = false;
      }
    }
    useAudioClock = playing;
    startedAt = performance.now();
    raf = requestAnimationFrame(frame);
  }

  if (startBtn) {
    startBtn.addEventListener("click", () => {
      begin();
    });
    startBtn.focus();
  }

  if (skipBtn) {
    skipBtn.addEventListener("click", () => {
      finished = true;
      if (raf) cancelAnimationFrame(raf);
      finishOpening();
    });
  }

  opening.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    const focusable = [skipBtn, startBtn].filter((el) => el && !el.hidden && el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  window.SpeechOpeningTiming = OPENING_TIMING;
  window.SpeechOpeningGlyphs = OPENING_GLYPHS;
  window.SpeechOpeningKV = KV;
  void lastHeights;
  void outline;
})();
