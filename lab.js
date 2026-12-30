/* Tune my robot.
   FW, Robot.step() and the constants below are ported from my ESP32 firmware (github.com/sefat101/LFR_ESP32).
   The browser supplies the floor, the motors and the clock. */
/* The control loop of my line follower, ported from the ESP32 firmware
   (github.com/sefat101/LFR_ESP32): sensor filter, adaptive threshold, weighted
   centroid, PID, turn slow-down, slew limit and lost-line search. */
const FW = { N: 12, ALPHA: .35, CONTRAST: 80, TH: .65, SUM: 120, BASE: 155, MAX: 230, MIN_MOVE: 55, SLOW: .45, SLEW: 10, LOST: 70, DT: .004 };

class Robot {
  constructor(size) { this.size = size; this.gains = { kp: .06, ki: 0, kd: .13, base: FW.BASE }; this.place(0, 0, 0); }
  place(x, y, th) {
    Object.assign(this, { x, y, th, vl: 0, vr: 0, outL: 0, outR: 0, integral: 0, lastErr: 0, err: 0, lost: 0, stopped: false, filt: new Float32Array(FW.N), seen: new Float32Array(FW.N) });
  }
  // Sensor i on the floor: a wide array whose ends sweep back, like the real board.
  sensor(i) {
    const u = (i - 5.5) / 5.5, S = this.size, f = S * (.56 - .17 * Math.max(0, Math.abs(u) - .45) / .55), r = u * S * .27;
    const c = Math.cos(this.th), s = Math.sin(this.th);
    return [this.x + c * f - s * r, this.y + s * f + c * r];
  }
  step(floor) {
    const g = this.gains, dt = FW.DT, li = this.seen;
    let mn = 1000, mx = 0;
    for (let i = 0; i < FW.N; i++) {
      const [sx, sy] = this.sensor(i);
      this.filt[i] = (1 - FW.ALPHA) * floor(sx, sy) * 1000 + FW.ALPHA * this.filt[i];
      li[i] = this.filt[i]; if (li[i] < mn) mn = li[i]; if (li[i] > mx) mx = li[i];
    }
    let ok = mx - mn >= FW.CONTRAST, pos = 5500;
    if (ok) {
      const thr = mn + FW.TH * (mx - mn); let w = 0, sum = 0;
      for (let i = 0; i < FW.N; i++) { const s = Math.max(0, li[i] - thr); w += s * i * 1000; sum += s; }
      if (sum < FW.SUM) ok = false; else pos = w / sum;
    }
    let l, r;
    if (!ok) {
      this.lost++;
      const seek = 120 + Math.min(this.lost * 3, 140), k = this.err >= 0 ? 1 : -1;
      l = 80 + k * seek; r = 80 - k * seek;
      if (this.lost > FW.LOST) { l = r = 0; this.stopped = true; }
    } else {
      this.lost = 0;
      const e = this.err = pos - 5500;
      this.integral = clampN(this.integral + e * dt, -9000, 9000);
      const corr = g.kp * e + g.ki * this.integral + g.kd * (e - this.lastErr) / dt;
      this.lastErr = e;
      const b = clampN(g.base * (1 - FW.SLOW * Math.min(Math.abs(e) / 5500, 1)), 90, Math.max(90, g.base));
      l = clampN(b + corr, -FW.MAX, FW.MAX); r = clampN(b - corr, -FW.MAX, FW.MAX);
    }
    this.outL += clampN(l - this.outL, -FW.SLEW, FW.SLEW); this.outR += clampN(r - this.outR, -FW.SLEW, FW.SLEW);
    const drive = (v) => { const a = Math.abs(v); return a < .5 ? 0 : Math.sign(v) * Math.max(a, FW.MIN_MOVE); };
    // N20 gear motors: a short lag, and the right one is a little weaker, as in real life.
    const top = this.size * 5.4 / 255, lag = dt / .045;
    this.vl += (drive(this.outL) * top - this.vl) * lag; this.vr += (drive(this.outR) * top * .95 - this.vr) * lag;
    const v = (this.vl + this.vr) / 2;
    this.th += (this.vl - this.vr) / (this.size * .8) * dt;
    this.x += Math.cos(this.th) * v * dt; this.y += Math.sin(this.th) * v * dt;
  }
}
const clampN = (v, a, b) => v < a ? a : v > b ? b : v;

// Points of each course, in a world where the robot is 92 units wide. "round" gives corners a small radius.
const TRACKS = {
  wide: { w: 1120, h: 540, race: { p: [[120,290],[150,120],[320,85],[450,195],[560,290],[680,200],[790,85],[960,95],[1015,250],[900,340],[965,455],[780,470],[640,400],[480,460],[300,468],[170,420]] },
    hard: { round: 40, p: [[110,110],[400,110],[400,270],[570,270],[570,110],[1000,110],[1000,280],[820,280],[820,440],[600,440],[480,380],[330,440],[110,440]] } },
  tall: { w: 720, h: 760, race: { p: [[110,380],[120,180],[260,95],[380,190],[500,110],[620,190],[600,350],[480,400],[570,520],[600,650],[420,680],[330,570],[230,680],[110,590]] },
    hard: { round: 40, p: [[110,110],[330,110],[330,270],[490,270],[490,110],[620,110],[620,430],[430,430],[430,560],[610,560],[610,670],[110,670],[110,520],[250,450],[110,370]] } }
};
function course(t) {
  const P = t.p, n = P.length, o = [];
  if (!t.round) {
    for (let i = 0; i < n; i++) { const a = P[(i + n - 1) % n], b = P[i], c = P[(i + 1) % n], d = P[(i + 2) % n];
      for (let k = 0; k < 40; k++) { const u = k / 40, u2 = u * u, u3 = u2 * u; o.push([0, 1].map((j) => .5 * (2 * b[j] + (c[j] - a[j]) * u + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * u2 + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * u3))); } }
  } else for (let i = 0; i < n; i++) {
    const a = P[(i + n - 1) % n], b = P[i], c = P[(i + 1) % n], la = Math.hypot(a[0] - b[0], a[1] - b[1]), lc = Math.hypot(c[0] - b[0], c[1] - b[1]), r = Math.min(t.round, la / 2.2, lc / 2.2);
    const s = [b[0] + (a[0] - b[0]) / la * r, b[1] + (a[1] - b[1]) / la * r], e = [b[0] + (c[0] - b[0]) / lc * r, b[1] + (c[1] - b[1]) / lc * r];
    for (let k = 0; k <= 12; k++) { const u = k / 12, v = 1 - u; o.push([v * v * s[0] + 2 * u * v * b[0] + u * u * e[0], v * v * s[1] + 2 * u * v * b[1] + u * u * e[1]]); }
  }
  const out = []; for (let i = 0; i < o.length; i++) { const a = o[i], b = o[(i + 1) % o.length], m = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5)); for (let k = 0; k < m; k++) out.push([a[0] + (b[0] - a[0]) * k / m, a[1] + (b[1] - a[1]) * k / m]); }
  return out;
}

/* ---------- the bench: canvas, sliders, lap timer ---------- */
(() => {
  const $ = (q) => document.querySelector(q);
  const floor = $(".floor"), trace = $(".trace"), verdict = $(".verdict"), pen = floor.getContext("2d"), ink = trace.getContext("2d");
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const S = 92, LINE = 13, MINE = { kp: .06, ki: 0, kd: .13, base: 155 };
  const bot = new Robot(S), pic = new Image(); pic.src = "assets/track-robot.webp";
  const css = getComputedStyle(document.documentElement), YELLOW = css.getPropertyValue("--yellow").trim(), RED = css.getPropertyValue("--red").trim();
  let shape = "", world = TRACKS.wide, kind = "race", path = [], closed = true, dark = null, drawn = null, scale = 1;
  let running = false, visible = false, paused = calm, holding = false, stroke = null, acc = 0, then = 0;
  let idx = 0, gone = 0, clock = 0, fallen = 0, hold = 0, mine = 0, tick = 0;
  let log = [], trail = [], stats = [];
  const best = {};

  const at = (i) => path[((i % path.length) + path.length) % path.length];
  const heading = (i) => { const a = at(i), b = at(i + 4); return Math.atan2(b[1] - a[1], b[0] - a[0]); };
  const see = (x, y) => { x = Math.round(x); y = Math.round(y); return !dark || x < 0 || y < 0 || x >= world.w || y >= world.h ? 0 : dark[y * world.w + x]; };

  function trackPath() {
    const p = new Path2D(); path.forEach(([x, y], i) => i ? p.lineTo(x, y) : p.moveTo(x, y)); if (closed) p.closePath(); return p;
  }
  let shapePath = null;
  function layFloor() {
    const c = document.createElement("canvas"); c.width = world.w; c.height = world.h;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    shapePath = path.length ? trackPath() : null;
    if (shapePath) { g.lineWidth = LINE; g.lineJoin = g.lineCap = "round"; g.stroke(shapePath); }
    const d = g.getImageData(0, 0, c.width, c.height).data; dark = new Float32Array(world.w * world.h);
    for (let i = 0; i < dark.length; i++) dark[i] = 1 - d[i * 4] / 255;
  }
  function putOn(i) {
    if (!path.length) return;
    idx = ((i % path.length) + path.length) % path.length; if (!closed) idx = Math.min(idx, Math.max(0, path.length - 12));
    const th = heading(idx), [x, y] = at(idx); bot.place(x - Math.cos(th) * S * .5, y - Math.sin(th) * S * .5, th);
    gone = clock = fallen = 0; trail = [];
  }
  // How far along the course the robot is, so laps can be timed.
  function follow(r, from) {
    const nx = r.x + Math.cos(r.th) * S * .5, ny = r.y + Math.sin(r.th) * S * .5; let b = 1e9, k = from;
    for (let q = -12; q < 40; q++) { const p = at(from + q), d = (p[0] - nx) ** 2 + (p[1] - ny) ** 2; if (d < b) { b = d; k = from + q; } }
    return k;
  }
  function myLap() { // my own gains, driven off-screen on the same floor
    const r = new Robot(S), th = heading(30), [x, y] = at(30); r.place(x - Math.cos(th) * S * .5, y - Math.sin(th) * S * .5, th); Object.assign(r.gains, MINE);
    let i = 30, start = 0;
    for (let k = 0; k < 12000; k++) { r.step(see); i = follow(r, i); if (!start && i - 30 >= path.length) start = k; else if (start && i - 30 >= 2 * path.length) return (k - start) * FW.DT; }
    return 0;
  }

  const key = () => kind + shape;
  const secs = (v) => v.toFixed(2) + " s";
  function choose(k) {
    kind = k; document.querySelectorAll("[data-track]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.track === k)));
    floor.classList.toggle("drawing", k === "draw");
    if (k === "draw") { path = drawn ? drawn.path : []; closed = drawn ? drawn.closed : false; mine = 0; }
    else { path = course(world[k]); closed = true; }
    layFloor(); if (k !== "draw") mine = myLap();
    putOn(k === "draw" ? 0 : 30); stats = []; log = [];
    $('[data-lap="mine"]').textContent = mine ? secs(mine) : "not timed"; $('[data-lap="best"]').textContent = best[key()] ? secs(best[key()]) : "none yet";
    if (k === "draw" && !drawn) say("Draw a line on the floor and let go. The robot will try to follow it."); else say("");
    paint();
  }

  function say(t, bad) { if (verdict.textContent !== t) verdict.textContent = t; verdict.classList.toggle("bad", !!bad); }
  function judge() {
    if (holding || stroke || !path.length || hold > 0) return;
    const g = bot.gains, n = stats.length || 1; let sq = 0, lost = 0, flips = 0, sign = 0;
    for (const e of stats) { if (e === null) { lost++; continue; } sq += e * e; if (Math.abs(e) > 900 && Math.sign(e) !== sign) { if (sign) flips++; sign = Math.sign(e); } }
    const rms = Math.sqrt(sq / Math.max(1, n - lost)), rate = n > 80 ? flips / (n * FW.DT * 3) : 0, off = lost > 6 || fallen > 0;
    window.robotMood = { rough: Math.min(1, Math.max(0, (rms - 1600) / 1600) + (rate > 2.2 ? .3 : 0) + (off ? .5 : 0)) };
    if (!off && n < 60) return;
    if (off) {
      if (g.kp < .03) say("Kp is too weak. It reacts late and runs wide.", 1);
      else if (g.kp > .065 && g.kd < .03) say("Kp is too strong without enough Kd. It swings straight past the line.", 1);
      else if (g.base > 180) say("Too fast for these gains. There is no time to react.", 1);
      else if (g.ki > .5) say("Too much Ki. The stored error keeps pushing it off.", 1);
      else say("It lost the line and is searching for it.", 1);
    } else if (g.kp < .03) say("Kp is low. It follows, but late and wide.");
    else if (rate > 2.2) say("Holding on, but swinging from side to side. Try more Kd.");
    else if (rms > 1750) say("Following, but running wide in the corners. Try more Kp or less speed.");
    else if (g.base > 180) say("Fast, and still holding the line.");
    else say("Locked on. Smooth and centred.");
  }

  function drive(dt) {
    acc = Math.min(acc + dt, .06);
    while (acc >= FW.DT) {
      acc -= FW.DT; tick++;
      if (fallen > 0) { fallen -= FW.DT; if (fallen <= 0) putOn(closed ? idx : 0); continue; }
      bot.step(see); clock += FW.DT; if (hold > 0) hold -= FW.DT;
      if (tick % 3 === 0) {
        stats.push(bot.lost > 3 ? null : bot.err); if (stats.length > 200) stats.shift();
        log.push(bot.lost > 3 ? null : bot.err); if (log.length > 500) log.shift();
        const c = Math.cos(bot.th), s = Math.sin(bot.th), b = S * .06, o = S * .43;
        trail.push([bot.x - c * b + s * o, bot.y - s * b - c * o, bot.x - c * b - s * o, bot.y - s * b + c * o]); if (trail.length > 70) trail.shift();
      }
      if (closed || kind !== "draw") {
        const k = follow(bot, idx); gone += k - idx; idx = ((k % path.length) + path.length) % path.length;
        if (gone >= path.length) {
          const t = clock; gone -= path.length; clock = 0;
          if (!best[key()] || t < best[key()]) { best[key()] = t; $('[data-lap="best"]').textContent = secs(t); }
          if (mine) { hold = 3.2; say(t < mine - .03 ? `Lap in ${secs(t)}. You beat my tuning by ${secs(mine - t)}.` : `Lap in ${secs(t)}. My tuning takes ${secs(mine)}.`); }
        }
      }
      const out = bot.x < -S * .4 || bot.y < -S * .4 || bot.x > world.w + S * .4 || bot.y > world.h + S * .4;
      if (bot.stopped || out) { fallen = 1.3; hold = 0; judge(); }
    }
  }

  function ribbon(a, b, colour) {
    if (trail.length < 3) return;
    const n = trail.length - 1, one = [], two = [];
    trail.forEach((p, i) => { const q = trail[Math.max(0, i - 1)], r = trail[Math.min(n, i + 1)], d = Math.hypot(r[a] - q[a], r[b] - q[b]) || 1, w = S * .07 * i / n; one.push([p[a] - (r[b] - q[b]) / d * w, p[b] + (r[a] - q[a]) / d * w]); two.unshift([p[a] + (r[b] - q[b]) / d * w, p[b] - (r[a] - q[a]) / d * w]); });
    pen.fillStyle = colour; pen.beginPath(); [...one, ...two].forEach((p, i) => i ? pen.lineTo(p[0], p[1]) : pen.moveTo(p[0], p[1])); pen.fill();
  }
  function paint() {
    pen.setTransform(scale, 0, 0, scale, 0, 0); pen.fillStyle = "#fff"; pen.fillRect(0, 0, world.w, world.h);
    pen.lineJoin = pen.lineCap = "round"; pen.strokeStyle = "#000"; pen.lineWidth = LINE;
    if (stroke) { pen.beginPath(); stroke.forEach(([x, y], i) => i ? pen.lineTo(x, y) : pen.moveTo(x, y)); pen.stroke(); }
    else if (shapePath) pen.stroke(shapePath);
    if (path.length && !stroke) {
      ribbon(2, 3, RED); ribbon(0, 1, YELLOW);
      const c = Math.cos(bot.th), s = Math.sin(bot.th), lx = bot.x + c * S * .52, ly = bot.y + s * S * .52, g = pen.createRadialGradient(lx, ly, 4, lx, ly, S * .62);
      g.addColorStop(0, "rgba(255,226,120,.95)"); g.addColorStop(.5, "rgba(255,226,120,.45)"); g.addColorStop(1, "rgba(255,226,120,0)");
      pen.fillStyle = g; pen.beginPath(); pen.arc(lx, ly, S * .62, 0, 7); pen.fill();
      pen.save(); pen.translate(bot.x + c * S * .17, bot.y + s * S * .17); pen.rotate(bot.th - Math.PI / 2); if (holding) pen.scale(1.14, 1.14);
      if (pic.complete && pic.naturalWidth) pen.drawImage(pic, -S / 2, -S / 2, S, S * .99); pen.restore();
      for (let i = 0; i < FW.N; i++) { const [x, y] = bot.sensor(i), on = bot.seen[i] > 500; pen.fillStyle = on ? YELLOW : "#fff"; pen.strokeStyle = "#000"; pen.lineWidth = 1.4; pen.beginPath(); pen.arc(x + c * 4, y + s * 4, on ? 4.6 : 2.6, 0, 7); pen.fill(); pen.stroke(); }
    }
    const w = trace.width, h = trace.height; ink.fillStyle = "#000"; ink.fillRect(0, 0, w, h);
    ink.fillStyle = "#4a4e51"; ink.fillRect(0, h / 2 - 1, w, 2);
    ink.lineWidth = h / 42; ink.lineJoin = "round"; ink.strokeStyle = YELLOW; ink.beginPath(); let up = true;
    log.forEach((e, i) => { const x = i / 499 * w; if (e === null) { up = true; return; } const y = h / 2 - e / 5500 * h * .44; if (up) ink.moveTo(x, y); else ink.lineTo(x, y); up = false; }); ink.stroke();
    ink.fillStyle = RED; log.forEach((e, i) => { if (e === null) ink.fillRect(i / 499 * w, h - h / 14, w / 480, h / 14); });
    $('[data-lap="now"]').textContent = kind === "draw" && !closed ? "open line" : clock.toFixed(1) + " s";
  }
  let spoke = 0;
  function loop(now) {
    if (!running) return;
    const dt = Math.min(.05, (now - then) / 1000); then = now;
    if (!holding && !stroke && path.length) { drive(dt); if (now - spoke > 350) { spoke = now; judge(); } }
    paint(); requestAnimationFrame(loop);
  }
  function power() { const want = visible && !paused; if (want && !running) { running = true; then = performance.now(); requestAnimationFrame(loop); } else if (!want) running = false; }

  function fit() {
    const w = floor.parentElement.clientWidth, s = w >= 680 ? "wide" : "tall", d = Math.min(2, devicePixelRatio || 1);
    if (!w) return;
    const change = s !== shape; shape = s; world = TRACKS[s];
    floor.width = Math.round(w * d); floor.height = Math.round(w * world.h / world.w * d); scale = floor.width / world.w;
    trace.width = Math.round(trace.clientWidth * d); trace.height = Math.round(trace.clientHeight * d);
    if (change) { drawn = null; choose(kind); } else paint();
  }

  /* sliders */
  const places = { kp: 3, ki: 2, kd: 3, base: 0 };
  function set(name, v) {
    bot.gains[name] = +v; const box = $(`[data-gain="${name}"]`), r = box.querySelector("input"); r.value = v;
    box.querySelector("output").textContent = (+v).toFixed(places[name]); r.style.setProperty("--fill", ((v - r.min) / (r.max - r.min) * 100).toFixed(1) + "%");
  }
  for (const n of Object.keys(MINE)) { set(n, MINE[n]); $(`[data-gain="${n}"] input`).addEventListener("input", (e) => { set(n, e.target.value); hold = 0; stats = stats.slice(-40); if (paused) judge(); }); }

  /* buttons */
  document.querySelectorAll("[data-track]").forEach((b) => b.addEventListener("click", () => { if (b.dataset.track === "draw") drawn = null; choose(b.dataset.track); }));
  const pause = $('[data-act="pause"]'); pause.textContent = paused ? "Start" : "Pause";
  pause.addEventListener("click", () => { paused = !paused; pause.textContent = paused ? "Start" : "Pause"; power(); });
  $('[data-act="reset"]').addEventListener("click", () => { for (const n in MINE) set(n, MINE[n]); putOn(idx); stats = []; hold = 0; });
  $('[data-act="nudge"]').addEventListener("click", () => {
    const k = tick % 2 ? 1 : -1; bot.th += k * .55; bot.x -= Math.sin(bot.th) * 12 * k; bot.y += Math.cos(bot.th) * 12 * k; hold = 0; stats = []; if (paused) paint();
  });

  /* picking the robot up, and drawing a course */
  const spot = (e) => { const r = floor.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * world.w, (e.clientY - r.top) / r.height * world.h]; };
  const onBot = ([x, y]) => path.length && Math.hypot(x - bot.x - Math.cos(bot.th) * S * .17, y - bot.y - Math.sin(bot.th) * S * .17) < S * .62;
  floor.addEventListener("touchstart", (e) => { if (kind === "draw" || onBot(spot(e.touches[0]))) e.preventDefault(); }, { passive: false });
  floor.addEventListener("pointerdown", (e) => {
    const p = spot(e);
    if (onBot(p)) { holding = true; trail = []; floor.classList.add("holding"); }
    else if (kind === "draw") { stroke = [p]; say(""); }
    else return;
    floor.setPointerCapture(e.pointerId); if (!running) paint();
  });
  floor.addEventListener("pointermove", (e) => {
    const p = spot(e);
    if (holding) { bot.x = p[0]; bot.y = p[1]; if (!running) paint(); }
    else if (stroke) { const q = stroke[stroke.length - 1]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 7) stroke.push(p); if (!running) paint(); }
  });
  function drop() {
    if (holding) {
      holding = false; floor.classList.remove("holding"); let b = 1e9, k = 0; const x = bot.x, y = bot.y;
      path.forEach(([px, py], i) => { const d = (px - x) ** 2 + (py - y) ** 2; if (d < b) { b = d; k = i; } });
      const th = heading(k); bot.place(x - Math.cos(th) * S * .3, y - Math.sin(th) * S * .3, th); idx = k; gone = clock = 0; stats = []; hold = 0;
    } else if (stroke) {
      let p = stroke; stroke = null; let len = 0; for (let i = 1; i < p.length; i++) len += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
      if (len < 260) { say("Draw a longer line, so the robot has room to drive."); if (!running) paint(); return; }
      closed = len > 700 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 110;
      for (let n = 0; n < 3; n++) { // round off the shake of the hand
        const q = closed ? [] : [p[0]], m = closed ? p.length : p.length - 1;
        for (let i = 0; i < m; i++) { const a = p[i], b = p[(i + 1) % p.length]; q.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]); }
        if (!closed) q.push(p[p.length - 1]); p = q.filter((v, i) => !i || Math.hypot(v[0] - q[i - 1][0], v[1] - q[i - 1][1]) > .5);
      }
      const o = [p[0]]; for (const v of p) { const l = o[o.length - 1], d = Math.hypot(v[0] - l[0], v[1] - l[1]); if (d >= 5) o.push(v); }
      path = o; drawn = { path, closed }; layFloor(); if (closed) mine = 0; delete best[key()]; $('[data-lap="best"]').textContent = "none yet"; putOn(0); stats = []; log = [];
    }
    if (!running) paint();
  }
  floor.addEventListener("pointerup", drop); floor.addEventListener("pointercancel", drop);

  pic.onload = () => { if (!running) paint(); };
  new ResizeObserver(fit).observe(floor.parentElement); fit();
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; power(); }, { rootMargin: "80px" }).observe(floor);
})();
