/**
 * Slider puzzle shown in the sign-up form (SIGNUP_MODE=puzzle on the server).
 *
 * The server draws the pictures and keeps the answer. This component only shows
 * them, reports where the visitor left the piece, and holds the one-use proof
 * the server returns. It never re-renders the form around it, so whatever the
 * visitor typed stays put when a puzzle fails, expires, or is refreshed.
 *
 * Three ways to solve it: drag the piece or the slider (mouse, pen, touch),
 * move the slider with the keyboard and press Enter, or switch to a spoken-
 * friendly question. The question is easier for software to answer than the
 * picture is; see docs/signup-puzzle.md.
 */
export const PUZZLE_INSTRUCTION = "Slide the piece into the matching space.";

const MAX_SAMPLES = 60;
const SAMPLE_GAP_MS = 25;

const template = `
  <div class="puzzle" data-state="loading" data-mode="slider">
    <p class="puzzle-instruction" id="puzzle-instruction">${PUZZLE_INSTRUCTION}</p>
    <div class="puzzle-slider-view">
      <div class="puzzle-stage">
        <canvas class="puzzle-canvas" width="300" height="160" aria-hidden="true"></canvas>
      </div>
      <input class="puzzle-slider" id="puzzle-slider" type="range" min="0" max="246" step="1" value="0"
        aria-labelledby="puzzle-instruction" aria-describedby="puzzle-help" />
      <p class="puzzle-help muted" id="puzzle-help">Drag the piece or the slider. With a keyboard, use the arrow keys, then press Enter to check.</p>
    </div>
    <div class="puzzle-question-view" hidden>
      <label class="puzzle-question-label" for="puzzle-answer"><span data-puzzle="question">Loading question…</span></label>
      <input class="puzzle-answer" id="puzzle-answer" type="text" inputmode="numeric" autocomplete="off" maxlength="5" />
    </div>
    <p class="puzzle-status" id="puzzle-status" role="status" aria-live="polite"></p>
    <div class="puzzle-actions">
      <button type="button" class="btn-secondary" data-puzzle="check">Check</button>
      <button type="button" class="btn-secondary" data-puzzle="refresh" aria-label="Refresh puzzle">Refresh</button>
      <button type="button" class="puzzle-link" data-puzzle="switch">Answer a question instead</button>
    </div>
  </div>`;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image"));
    image.src = src;
  });
}

/**
 * @param {HTMLElement} host
 * @param {{
 *   fetchChallenge: (kind: "slider" | "question") => Promise<{ ok: boolean, status: number, data: any }>,
 *   verifyAttempt: (body: object) => Promise<{ ok: boolean, status: number, data: any }>,
 *   onChange?: (proof: string | null) => void,
 * }} options
 */
export function mountPuzzleCaptcha(host, { fetchChallenge, verifyAttempt, onChange = () => {} }) {
  host.innerHTML = template;
  const root = host.querySelector(".puzzle");
  const canvas = root.querySelector(".puzzle-canvas");
  const context = canvas.getContext("2d");
  const slider = root.querySelector(".puzzle-slider");
  const status = root.querySelector(".puzzle-status");
  const sliderView = root.querySelector(".puzzle-slider-view");
  const questionView = root.querySelector(".puzzle-question-view");
  const questionText = root.querySelector('[data-puzzle="question"]');
  const answer = root.querySelector(".puzzle-answer");
  const checkButton = root.querySelector('[data-puzzle="check"]');
  const refreshButton = root.querySelector('[data-puzzle="refresh"]');
  const switchButton = root.querySelector('[data-puzzle="switch"]');
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");

  let mode = "slider";
  let state = "loading"; // loading | ready | checking | solved | expired | blocked
  let challenge = null;
  let images = null;
  let x = 0;
  let proof = null;
  let generation = 0; // bumps on every load so late answers from an older puzzle are ignored
  let expiryTimer = null;
  let drag = null;
  let sliderPointer = false;
  let trace = null;
  let destroyed = false;

  const size = () => ({
    width: challenge?.canvas?.width ?? 300,
    height: challenge?.canvas?.height ?? 160,
    pieceWidth: challenge?.piece?.width ?? 54,
    pieceHeight: challenge?.piece?.height ?? 54,
    pieceY: challenge?.piece?.y ?? 0,
  });

  function say(text, tone = "") {
    // Clearing first makes a repeated message get announced again.
    status.textContent = "";
    status.dataset.tone = tone;
    if (text) requestAnimationFrame(() => { if (!destroyed) status.textContent = text; });
  }

  function setState(next) {
    state = next;
    root.dataset.state = next;
    const busy = next === "loading" || next === "checking";
    root.setAttribute("aria-busy", busy ? "true" : "false");
    // Controls are never disabled while focused, which would drop keyboard focus.
    checkButton.setAttribute("aria-disabled", next === "ready" ? "false" : "true");
    slider.setAttribute("aria-disabled", next === "ready" ? "false" : "true");
    answer.readOnly = next !== "ready";
  }

  function setProof(next) {
    if (proof === next) return;
    proof = next;
    onChange(proof);
  }

  function draw() {
    const { width, height, pieceWidth, pieceHeight, pieceY } = size();
    // Backing store in device pixels; drawing in logical units.
    const ratio = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    if (canvas.width !== Math.round(width * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    if (!images) {
      context.fillStyle = "#e7e8f3";
      context.fillRect(0, 0, width, height);
      return;
    }
    context.drawImage(images.background, 0, 0, width, height);
    context.save();
    context.shadowColor = "rgba(15, 18, 40, 0.45)";
    context.shadowBlur = 6;
    context.shadowOffsetY = 1;
    context.drawImage(images.piece, x, pieceY, pieceWidth, pieceHeight);
    context.restore();
  }

  function moveTo(next) {
    const { width, pieceWidth } = size();
    x = Math.max(0, Math.min(width - pieceWidth, Math.round(next)));
    slider.value = String(x);
    slider.setAttribute("aria-valuetext", `${Math.round((x / (width - pieceWidth)) * 100)} percent across`);
    draw();
  }

  function clearTimers() {
    if (expiryTimer) clearTimeout(expiryTimer);
    expiryTimer = null;
  }

  function showMode() {
    root.dataset.mode = mode;
    sliderView.hidden = mode !== "slider";
    questionView.hidden = mode !== "question";
    switchButton.textContent = mode === "slider" ? "Answer a question instead" : "Use the picture puzzle instead";
    refreshButton.setAttribute("aria-label", mode === "slider" ? "Refresh puzzle" : "Refresh question");
  }

  async function load(announce = "", tone = "") {
    const mine = ++generation;
    clearTimers();
    setProof(null);
    drag = null;
    sliderPointer = false;
    trace = null;
    showMode();
    setState("loading");
    say(announce || (mode === "slider" ? "Loading puzzle…" : "Loading question…"), tone);

    let result;
    try {
      result = await fetchChallenge(mode);
    } catch {
      result = { ok: false, status: 0, data: { error: "Could not reach the server. Use Refresh to try again." } };
    }
    if (destroyed || mine !== generation) return;
    if (!result.ok) {
      challenge = null;
      images = null;
      draw();
      setState("blocked");
      say(result.data?.error ?? "The puzzle could not be loaded. Use Refresh to try again.", "error");
      return;
    }

    challenge = result.data;
    if (mode === "slider") {
      try {
        const [background, piece] = await Promise.all([
          loadImage(challenge.background), loadImage(challenge.pieceImage),
        ]);
        if (destroyed || mine !== generation) return;
        images = { background, piece };
      } catch {
        if (destroyed || mine !== generation) return;
        setState("blocked");
        say("The puzzle picture could not be shown. Use Refresh, or answer a question instead.", "error");
        return;
      }
      slider.max = String(challenge.canvas.width - challenge.piece.width);
      moveTo(0);
    } else {
      questionText.textContent = challenge.question;
      answer.value = "";
    }
    setState("ready");
    if (!announce) say("");

    const remaining = Date.parse(challenge.expiresAt) - Date.now();
    expiryTimer = setTimeout(() => {
      if (destroyed || mine !== generation || state !== "ready") return;
      setState("expired");
      say(`This ${mode === "slider" ? "puzzle" : "question"} expired. Use Refresh to get a new one.`, "error");
    }, Math.max(1000, remaining));
  }

  function snapTo(target, done) {
    if (reduceMotion?.matches || Math.abs(target - x) < 1) {
      moveTo(target);
      done();
      return;
    }
    const from = x;
    const started = performance.now();
    const step = (now) => {
      if (destroyed) return;
      const t = Math.min(1, (now - started) / 160);
      moveTo(from + (target - from) * t);
      if (t < 1) requestAnimationFrame(step);
      else done();
    };
    requestAnimationFrame(step);
  }

  function movementReport() {
    if (!trace) return { input: "keyboard", durationMs: 0, samples: [] };
    return {
      input: trace.input,
      durationMs: Math.max(0, Math.round(performance.now() - trace.startedAt)),
      samples: trace.samples,
    };
  }

  async function attempt() {
    if (state !== "ready" || !challenge) return;
    const mine = generation;
    const body = mode === "slider"
      ? { token: challenge.token, x, movement: movementReport() }
      : { token: challenge.token, answer: answer.value.trim() };
    if (mode === "question" && !/^-?\d+$/.test(body.answer)) {
      say("Type the answer as a number.", "error");
      answer.focus();
      return;
    }
    clearTimers();
    setState("checking");
    say("Checking…");

    let result;
    try {
      result = await verifyAttempt(body);
    } catch {
      result = { ok: false, status: 0, data: { error: "Could not reach the server. Here is a new puzzle." } };
    }
    if (destroyed || mine !== generation) return;

    if (result.ok && result.data?.proof) {
      const finish = () => {
        setState("solved");
        setProof(result.data.proof);
        say("Puzzle complete.", "success");
        const wait = Date.parse(result.data.proofExpiresAt) - Date.now();
        expiryTimer = setTimeout(() => {
          if (destroyed || mine !== generation) return;
          void load("The puzzle check ran out of time. Here is a new puzzle.", "error");
        }, Math.max(1000, wait));
      };
      if (mode === "slider" && Number.isFinite(result.data.x)) snapTo(result.data.x, finish);
      else finish();
      return;
    }

    const message = result.data?.error ?? "That did not work. Here is a new puzzle.";
    if (result.status === 429 || result.status === 503) {
      setState("blocked");
      say(message, "error");
      return;
    }
    // Every puzzle allows one attempt, so a miss always brings a fresh one.
    void load(message, "error");
  }

  function startTrace(input) {
    if (!trace) trace = { input, startedAt: performance.now(), samples: [], last: -Infinity };
    else trace.input = input;
  }

  function sample(event) {
    if (!trace || trace.samples.length >= MAX_SAMPLES) return;
    const t = performance.now() - trace.startedAt;
    if (t - trace.last < SAMPLE_GAP_MS) return;
    trace.last = t;
    trace.samples.push([Math.round(t), x, Math.round(event.clientY)]);
  }

  const pointerKind = (event) => (event.pointerType === "touch" ? "touch" : event.pointerType === "pen" ? "pen" : "pointer");

  /** Pointer position in the puzzle's own units, whatever size the canvas is shown at. */
  function toLogical(event) {
    const box = canvas.getBoundingClientRect();
    const { width, height } = size();
    return {
      x: (event.clientX - box.left) * (width / box.width),
      y: (event.clientY - box.top) * (height / box.height),
    };
  }

  // --- dragging the piece itself ---------------------------------------------
  canvas.addEventListener("pointerdown", (event) => {
    if (state !== "ready" || mode !== "slider" || (event.pointerType === "mouse" && event.button !== 0)) return;
    const point = toLogical(event);
    const { pieceWidth, pieceHeight, pieceY } = size();
    const pad = 10;
    const onPiece = point.x >= x - pad && point.x <= x + pieceWidth + pad
      && point.y >= pieceY - pad && point.y <= pieceY + pieceHeight + pad;
    if (!onPiece) return;
    drag = { id: event.pointerId, offset: point.x - x };
    canvas.setPointerCapture(event.pointerId);
    startTrace(pointerKind(event));
    event.preventDefault();
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.id || state !== "ready") return;
    moveTo(toLogical(event).x - drag.offset);
    sample(event);
  });
  canvas.addEventListener("pointerup", (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    drag = null;
    void attempt();
  });
  canvas.addEventListener("pointercancel", () => { drag = null; });

  // --- the slider under the picture -------------------------------------------
  slider.addEventListener("pointerdown", (event) => {
    if (state !== "ready") return;
    sliderPointer = true;
    startTrace(pointerKind(event));
  });
  slider.addEventListener("pointermove", (event) => { if (sliderPointer) sample(event); });
  slider.addEventListener("input", () => {
    if (state !== "ready") {
      slider.value = String(x); // not adjustable while checking or once solved
      return;
    }
    if (!trace) startTrace("keyboard");
    moveTo(Number(slider.value));
  });
  slider.addEventListener("change", () => {
    // A pointer letting go of the slider is the attempt. Keyboard steps are not:
    // each one fires "change" too, and a puzzle only allows one attempt.
    if (!sliderPointer) return;
    sliderPointer = false;
    void attempt();
  });
  slider.addEventListener("keydown", (event) => {
    sliderPointer = false;
    if (event.key === "Enter") {
      event.preventDefault(); // never submits the form
      void attempt();
      return;
    }
    if (state !== "ready") return;
    startTrace("keyboard");
    if (event.shiftKey && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
      event.preventDefault();
      moveTo(x + (event.key === "ArrowRight" ? 10 : -10));
    }
  });

  answer.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    void attempt();
  });

  checkButton.addEventListener("click", () => {
    if (state === "ready") void attempt();
    else if (state === "solved") say("Puzzle complete.", "success");
  });
  refreshButton.addEventListener("click", () => {
    void load(mode === "slider" ? "New puzzle loaded." : "New question loaded.");
  });
  switchButton.addEventListener("click", () => {
    mode = mode === "slider" ? "question" : "slider";
    void load().then(() => {
      if (destroyed) return;
      (mode === "question" ? answer : slider).focus({ preventScroll: true });
    });
  });

  const onResize = () => draw();
  window.addEventListener("resize", onResize);

  draw();
  void load();

  return {
    /** The one-use proof for the sign-up request, or null until the puzzle is solved. */
    getProof: () => proof,
    /** Throws the current puzzle away and loads another, saying why. */
    reset: (message = "") => load(message, message ? "error" : ""),
    focus: () => (mode === "question" ? answer : slider).focus({ preventScroll: true }),
    say,
    destroy() {
      destroyed = true;
      generation += 1;
      clearTimers();
      window.removeEventListener("resize", onResize);
    },
  };
}
