(() => {
  const root = document.documentElement;
  root.classList.add("js");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const wide = matchMedia("(min-width: 1000px)");
  const $ = (q) => document.querySelector(q);
  const svg = $(".tape"), bot = $(".bot"), light = $(".light"), ctx = light.getContext("2d");
  const NS = "http://www.w3.org/2000/svg";
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const css = (n) => parseFloat(getComputedStyle(root).getPropertyValue(n));
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { l: r.left + scrollX, r: r.right + scrollX, t: r.top + scrollY, b: r.bottom + scrollY };
  };

  /* ---------- drawing the course ----------
     A pen that walks along the line. Every few pixels it drops a point, so the
     same list is used to draw the tape and to drive the robot over it. */
  class Pen {
    constructor(x, y) { this.p = [{ x, y, s: 0, ink: 1 }]; this.ink = 1; }
    get end() { return this.p[this.p.length - 1]; }
    dot(x, y) {
      const e = this.end, d = Math.hypot(x - e.x, y - e.y);
      if (d > .01) this.p.push({ x, y, s: e.s + d, ink: this.ink });
    }
    line(x, y) {
      const e = this.end, n = Math.max(1, Math.ceil(Math.hypot(x - e.x, y - e.y) / 6)), x0 = e.x, y0 = e.y;
      for (let i = 1; i <= n; i++) this.dot(x0 + (x - x0) * i / n, y0 + (y - y0) * i / n);
    }
    curve(x1, y1, x2, y2, x3, y3) {
      const { x, y } = this.end, n = Math.max(6, Math.ceil((Math.hypot(x1 - x, y1 - y) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2)) / 6));
      for (let i = 1; i <= n; i++) {
        const t = i / n, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
        this.dot(a * x + b * x1 + c * x2 + d * x3, a * y + b * y1 + c * y2 + d * y3);
      }
    }
    bend(cx, cy, x, y) { // rounded corner at (cx, cy)
      const e = this.end, k = .5523;
      this.curve(e.x + (cx - e.x) * k, e.y + (cy - e.y) * k, x + (cx - x) * k, y + (cy - y) * k, x, y);
    }
    wave(x, f) { // from here to x, height given by f(0..1)
      const { x: a, y } = this.end, n = Math.ceil(Math.abs(x - a) / 3);
      for (let i = 1; i <= n; i++) this.dot(a + (x - a) * i / n, y + f(i / n));
    }
    loop(r, dir) {
      const { x, y } = this.end, n = Math.ceil(r * 1.4);
      for (let i = 1; i <= n; i++) { const t = i / n * Math.PI * 2; this.dot(x + r * Math.sin(t) * dir, y - r + r * Math.cos(t)); }
    }
  }

  // Which floor a point is on decides the colour of the line there.
  const floors = { dark: ["#fff", "#000"], light: ["#000", "#fff"], sun: ["#000", "#f7b90b"] };
  let bands = [];
  const bandAt = (y) => { let i = 0; while (i < bands.length - 1 && y >= bands[i].b) i++; return i; };
  const lineAt = (y) => floors[bands[bandAt(y)].kind];

  let ring = [], road = [], startAt = 0, knots = [], roadEnd = 0, ringEnd = 0, size = 98, tape = 13;

  const add = (name, at) => {
    const e = document.createElementNS(NS, name);
    for (const k in at) e.setAttribute(k, at[k]);
    svg.append(e);
  };
  function ink(points, closed) {
    let d = "", kind = 0, band = 0;
    const flush = () => { if (d && kind) add("path", { d, fill: "none", stroke: floors[bands[band].kind][kind === 2 ? 1 : 0], "stroke-width": tape, "stroke-linejoin": "miter" }); d = ""; };
    const list = closed ? [...points, points[1]] : points;
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i], ba = bandAt(a.y), bb = bandAt(b.y);
      if (!d || b.ink !== kind || ba !== band) { flush(); kind = b.ink; band = ba; d = `M${a.x.toFixed(1)} ${a.y.toFixed(1)}`; }
      if (bb !== ba) { // the line changes colour exactly where the floor does
        const y = bands[Math.min(ba, bb)].b, t = (y - a.y) / (b.y - a.y), x = a.x + (b.x - a.x) * t;
        d += `L${x.toFixed(1)} ${y}`; flush(); band = bb; d = `M${x.toFixed(1)} ${y}`;
      }
      d += `L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
    }
    flush();
  }

  // The hard parts of a competition course, one per crossing.
  const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  const parts = {
    wave: (p, b) => p.wave(b, (t) => 38 * Math.sin(t * Math.PI * 6) * ease(t * 5) * ease((1 - t) * 5)),
    loop: (p, b, dir) => { const y = p.end.y, a = p.end.x; p.line((a + b) / 2, y); p.loop(54, dir); p.line(b, y); },
    zigzag: (p, b, dir) => {
      const y = p.end.y, a = p.end.x, len = Math.abs(b - a), n = 8, w = len * .6 / n;
      let x = a + dir * len * .2; p.line(x, y);
      for (let i = 0; i < n; i++) { p.line(x + dir * w / 2, y + (i % 2 ? 40 : -40)); x += dir * w; p.line(x, y); }
      p.line(b, y);
    },
    swap: (p, b, dir) => {
      const y = p.end.y, a = p.end.x, x1 = a + (b - a) * .24, x2 = a + (b - a) * .76;
      add("rect", { x: Math.min(x1, x2), y: y - 56, width: Math.abs(x2 - x1), height: 112, fill: lineAt(y)[0] });
      p.line(x1, y); p.ink = 2; p.wave(x2, (t) => 24 * Math.sin(t * Math.PI * 4) * ease(t * 4) * ease((1 - t) * 4)); p.ink = 1; p.line(b, y);
    },
    steps: (p, b, dir) => {
      const y = p.end.y, a = p.end.x, len = Math.abs(b - a), n = 7, w = len * .64 / n;
      let x = a + dir * len * .18; p.line(x, y);
      for (let i = 0; i < n; i++) { const h = i % 2 ? 0 : -34; p.line(x, y + (i % 2 ? 34 : h)); x += dir * w; p.line(x, y + (i % 2 ? 34 : h)); }
      p.line(x, y); p.line(b, y);
    },
    chirp: (p, b) => p.wave(b, (t) => 34 * Math.sin(Math.PI * 2 * (1.2 * t + 3.8 * t * t)) * ease(t * 4) * ease((1 - t) * 7))
  };
  const order = ["wave", "swap", "zigzag", "loop", "steps", "chirp"];

  function layTrack() {
    const w = root.clientWidth, h = document.body.scrollHeight, big = wide.matches;
    const ratio = roadEnd ? pos / roadEnd : 0, lapRatio = ringEnd ? lap / ringEnd : 0;
    tape = css("--tape-w"); size = bot.offsetWidth;
    svg.replaceChildren();
    svg.setAttribute("width", w); svg.setAttribute("height", h);
    bands = [...document.querySelectorAll("[data-ground]")].map((el) => ({ ...box(el), kind: el.dataset.ground }));

    const end = box($("[data-finish]")), fy = (end.t + end.b) / 2; let fx = (end.l + end.r) / 2;
    const column = box($("[data-column]")), left = column.l / 2, right = (column.r + w) / 2, crosses = [...document.querySelectorAll(".cross")].map(box);
    let side = big ? right : left;

    // The opening stretch. Wide screens: under the introduction, up the free space beside it, round
    // the top and down into the line that crosses the page. Phones: two switchbacks.
    const f = box($("[data-orbit]")), y0 = (f.t + f.b) / 2;
    let pen;
    if (big) {
      const words = [...document.querySelectorAll(".stage h1, .stage dd, .stage .who, .stage .links")].map((el) => { const g = document.createRange(); g.selectNodeContents(el); return box(g); });
      const wide0 = Math.max(...words.map((q) => q.r)), R = clamp((side - wide0 - size * .85) / 2, size * .42, size * .8), up = side - 2 * R;
      const top = Math.max(box($(".top")).b - scrollY + size * .75, ...words.filter((q) => q.r > up - size * .56).map((q) => q.b + size * .6)) + R;
      pen = new Pen(f.l, y0);
      const span = (top < y0 - 80 ? up : side) - f.l, along = (k) => f.l + span * k;
      pen.line(along(.26), y0); pen.wave(along(.76), (t) => size * .18 * Math.sin(t * Math.PI * 4) * ease(t * 4) * ease((1 - t) * 4));
      if (top < y0 - 80) {
        const c = Math.min(60, (y0 - top) / 2); pen.line(up - c, y0); pen.bend(up, y0, up, y0 - c); pen.line(up, top);
        for (let i = 1; i <= 30; i++) { const t = Math.PI * i / 30; pen.dot(up + R - R * Math.cos(t), top - R * Math.sin(t)); }
        pen.line(side, y0 - size * .1);
      } else { pen.line(side - 60, y0); pen.bend(side, y0, side, y0 + 40); pen.line(side, y0 + 40 + size * .38); }
    } else {
      const h = (f.b - f.t) / 2, r = h / 2, a = f.r - size * .2, b = f.l + r;
      pen = new Pen(a, f.t); pen.line(b, f.t);
      for (let i = 1; i <= 18; i++) { const t = Math.PI * i / 18; pen.dot(b - r * Math.sin(t), f.t + r - r * Math.cos(t)); }
      pen.line(a - r, f.t + h);
      for (let i = 1; i <= 18; i++) { const t = Math.PI * i / 18; pen.dot(a - r + r * Math.sin(t), f.t + h + r - r * Math.cos(t)); }
      pen.line(side + r, f.b); pen.bend(side, f.b, side, f.b + r); pen.line(side, f.b + r + size * .3);
    }
    ring = pen.p; ringEnd = pen.end.s; startAt = size * .95;
    const from = svg.childNodes.length;
    ink(ring);
    ringTape = svg.childNodes[from];

    // From there down the page
    const ey = pen.end.y;
    pen = new Pen(side, ey - 1); knots = [[ey, 0]]; // overlaps by a pixel, so no seam shows

    if (big) {
      const r = 72;
      crosses.forEach((b, i) => {
        const kind = order[i % order.length], other = side === right ? left : right, dir = Math.sign(other - side);
        const y = b.t + (b.b - b.t) * (kind === "loop" ? .74 : .5);
        pen.line(side, y - r); knots.push([Math.min(b.t, y - r), pen.end.s - Math.max(0, y - r - b.t)]);
        pen.bend(side, y, side + dir * r, y);
        parts[kind](pen, other - dir * r, dir);
        pen.bend(other, y, other, y + r);
        side = other;
        const over = Math.max(0, b.b - y - r); pen.line(side, y + r + over);
        knots.push([y + r + over, pen.end.s]);
      });
      const dir = Math.sign(fx - side); fx += dir * size * .39;
      pen.line(side, fy - r); knots.push([fy - r, pen.end.s]);
      pen.bend(side, fy, side + dir * r, fy); pen.line(fx, fy);
    } else {
      // Phones: a rail down the left edge that swings out wherever there is room.
      crosses.forEach((b, i) => {
        const y = (b.t + b.b) / 2, k = i % 4;
        pen.line(side, b.t); knots.push([b.t, pen.end.s]);
        if (k === 1) { for (let n = 0; n < 3; n++) { pen.line(side, pen.end.y + 14); pen.ink = 0; pen.line(side, pen.end.y + 14); pen.ink = 1; } }
        else if (k === 3) { const t = (b.b - b.t) / 4; pen.line(side + 74, b.t + t); pen.line(side, b.t + 2 * t); pen.line(side + 74, b.t + 3 * t); pen.line(side, b.b); }
        else {
          const out = k ? 170 : 120;
          pen.curve(side, y - 20, side + out * .2, y - 44, side + out * .7, y - 30);
          pen.curve(side + out * 1.25, y - 14, side + out * 1.25, y + 14, side + out * .7, y + 30);
          pen.curve(side + out * .2, y + 44, side, y + 20, side, b.b);
        }
        pen.line(side, b.b); knots.push([b.b, pen.end.s]);
      });
      fx += size * .39; pen.line(side, fy - 24); knots.push([fy - 24, pen.end.s]);
      pen.bend(side, fy, side + 24, fy); pen.line(fx, fy);
    }
    knots.push([fy, pen.end.s]);
    road = pen.p; roadEnd = pen.end.s;
    const first = svg.childNodes.length;
    ink(road);
    roadTape = svg.childNodes[first];
    add("rect", { x: end.l, y: end.t, width: end.r - end.l, height: end.b - end.t, fill: "#000" });

    const px = Math.round(size * 7), dpr = Math.min(2, devicePixelRatio || 1);
    light.width = light.height = px * dpr; light.style.width = light.style.height = px + "px";
    pos = ratio * roadEnd; lap = lapRatio * ringEnd; trail = [];
    if (intro) lay(intro.t); else if (onRing) lap = ringEnd;
    aim(); wake();
  }

  /* ---------- the start ----------
     Lamps on, a swing to each side to calibrate the sensors, then off after the line.
     Scrolling ends it at any moment. */
  const LAMP = [.2, .8], SWING = [.75, 1.75], RUN = [1.8, 4.9];
  let ringTape = null, roadTape = null, intro = { t: 0 }, lamp = 0;
  const part = (t, [a, b]) => clamp((t - a) / (b - a), 0, 1);
  function show(path, k) {
    if (!path) return;
    if (k >= 1) { path.removeAttribute("stroke-dasharray"); path.removeAttribute("stroke-dashoffset"); return; }
    const l = path.getTotalLength();
    path.setAttribute("stroke-dasharray", `${l} ${l}`); path.setAttribute("stroke-dashoffset", l * (1 - k));
  }
  function lay(t) {
    const stub = size * 1.75 / ringEnd, u = part(t, [RUN[0] - .25, RUN[0] + 1.6]), e = part(t, [RUN[0] + 1.5, RUN[0] + 2.1]);
    show(ringTape, stub + (1.001 - stub) * (1 - (1 - u) ** 2)); show(roadTape, ease(e) || .0001);
  }
  function endIntro() { intro = null; lamp = 1; bot.style.filter = ""; show(ringTape, 1); show(roadTape, 1); }
  // Even speed with a soft start and a soft stop
  const glide = (u) => { const a = .22, b = .38, top = 1 / (1 - (a + b) / 2); return u < a ? top * u * u / (2 * a) : u > 1 - b ? 1 - top * (1 - u) ** 2 / (2 * b) : top * (u - a / 2); };
  function startRun(dt) {
    const t = intro.t += dt, u = part(t, RUN), before = lap;
    lamp = ease(part(t, LAMP));
    bot.style.filter = lamp < 1 ? `brightness(${(.42 + .58 * lamp).toFixed(3)})` : "";
    lay(t);
    lap = startAt + (ringEnd - startAt) * glide(u); v = u > 0 && u < 1 ? (lap - before) / dt : 0;
    const k = part(t, SWING);
    if (t > RUN[1] + .1) endIntro();
    return .5 * Math.sin(k * Math.PI * 2) * ease(k * 6) * ease((1 - k) * 3);
  }

  /* ---------- driving ---------- */
  let onRing = true, lap = 0, pos = 0, goal = 0, v = 0, way = 1;
  let th = null, om = 0, trail = [], last = 0, frame = 0, party = 0, done = false, poked = -1e4, yaw = 0, seat = [0, 0];

  function at(list, s) {
    let a = 0, b = list.length - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (list[m].s <= s) a = m; else b = m; }
    const p = list[a], q = list[b], t = clamp((s - p.s) / (q.s - p.s || 1), 0, 1);
    return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, a: Math.atan2(q.y - p.y, q.x - p.x) };
  }
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

  // Turn the scroll position into a place on the course.
  function aim() {
    if (!knots.length) return;
    const vh = innerHeight, max = root.scrollHeight - vh, first = knots[0][0], lastY = knots[knots.length - 1][0];
    const f0 = Math.min(.56, first / vh);
    let y = scrollY + vh * (f0 + (.56 - f0) * clamp(scrollY / (vh * .6), 0, 1));
    const rest = max - scrollY;
    if (rest < vh * .5) y += (1 - rest / (vh * .5)) * Math.max(0, lastY + 10 - (max + vh * .56));
    if (scrollY < 8 || y <= first) { goal = 0; return; }
    // A crossing is long but takes little height. Averaging over part of the screen spreads it over
    // more scrolling, so the robot crosses at an even, moderate speed.
    const spread = Math.max(0, Math.min(vh * .22, y - first, lastY - y));
    goal = 0;
    for (let n = -6; n <= 6; n++) goal += placeAt(y + spread * n / 6) / 13;
  }
  function placeAt(y) {
    let i = 1;
    while (i < knots.length - 1 && knots[i][0] < y) i++;
    const [y1, s1] = knots[i - 1], [y2, s2] = knots[i];
    return clamp(s1 + (s2 - s1) * clamp((y - y1) / (y2 - y1 || 1), 0, 1), 0, roadEnd);
  }

  // Heading over a stretch of line instead of at one point, so tight bends turn into one soft movement.
  function heading(list, s) {
    const reach = size * .55, end = list[list.length - 1].s, fit = (q) => clamp(q, 0, end);
    const p = at(list, fit(s - reach)), q = at(list, fit(s + reach));
    return Math.hypot(q.x - p.x, q.y - p.y) > size * .12 ? Math.atan2(q.y - p.y, q.x - p.x) : at(list, s).a;
  }

  function move(dt, now) {
    let swing = 0;
    if (intro && goal > 1) endIntro();
    if (intro) swing = startRun(dt);
    else if (onRing) {
      const to = ringEnd - lap;
      if (goal > 1 || to > .5) { // finish the opening stretch, then follow the reader
        if (goal > 1 && (to < 1 || goal > innerHeight)) { onRing = false; pos = 0; }
        else { v += clamp(Math.min(1500, to * 4 + 160) - v, -4200 * dt, 3400 * dt); lap = Math.min(ringEnd, lap + v * dt); }
      } else v = 0;
      way = 1;
    } else {
      let gap = goal - pos;
      if (Math.abs(gap) > 3000) { pos = goal - Math.sign(gap) * 900; gap = goal - pos; th = null; v = 0; }
      // A soft spring between the reader and the robot: it speeds up and slows down gently and never overshoots.
      const pull = 7.5, n = Math.ceil(dt / .006);
      for (let i = 0; i < n; i++) { v += ((goal - pos) * pull * pull - v * 2 * pull) * dt / n; v = clamp(v, -3600, 3600); pos += v * dt / n; }
      pos = clamp(pos, 0, roadEnd);
      if (Math.abs(goal - pos) < .6 && Math.abs(v) < 12) { pos = goal; v = 0; }
      if (goal === 0 && pos <= 1.5) { onRing = true; lap = ringEnd; v = 0; way = 1; }
    }
    if (!onRing) { if (v > 60) way = 1; else if (v < -60) way = -1; }

    const p = onRing ? at(ring, lap) : at(road, pos), rush = Math.min(1, Math.abs(v) / 260);
    p.a = heading(onRing ? ring : road, (onRing ? lap : pos) + v * .06); // looks slightly ahead, turns slowly
    let face = p.a + (way < 0 ? Math.PI : 0) + swing;
    if (party > now) face += .16 * Math.sin((party - now) / 95) * Math.min(1, (party - now) / 600);
    if (th === null) { th = face; om = 0; }
    // The body turns with the sensors: a damped spring without overshoot. It loosens only when the
    // reader sets poor gains in the simulator.
    const rough = window.robotMood ? window.robotMood.rough : 0;
    const k = 110 * (1 + Math.abs(v) / 800), n = Math.ceil(dt / .006);
    for (let i = 0; i < n; i++) { om += (wrap(face - th) * k - om * (2 - 1.6 * rough) * Math.sqrt(k)) * dt / n; th += om * dt / n; }

    const mood = window.robotMood || { rough: 0 }, sway = mood.rough * size * .24 * Math.sin((onRing ? lap : pos) / (19 + mood.rough * 34)) * rush, nose = size * .39;
    const fx = p.x - Math.sin(p.a) * sway, fy = p.y + Math.cos(p.a) * sway;
    const bx = fx - Math.cos(th) * nose, by = fy - Math.sin(th) * nose;
    const turned = clamp((now - poked) / 900, 0, 1);
    yaw = th + (turned < 1 ? Math.PI * 2 * ease(turned) : 0);
    bot.style.transform = `translate(${(bx - size / 2).toFixed(1)}px, ${(by - size * .458).toFixed(1)}px) rotate(${(yaw - Math.PI / 2).toFixed(4)}rad)`;
    seat = [bx, by]; shine(bx, by, fx, fy, now, Math.abs(v));

    const parked = !onRing && pos >= roadEnd - 1;
    if (parked && !done) { done = true; party = calm.matches ? 0 : now + 1000; root.classList.add("finished"); }
    if (!parked && pos < roadEnd - 400) done = false;

    return Math.abs(v) > .5 || Math.abs(wrap(face - th)) > .004 || Math.abs(om) > .02 || trail.length > 0 || party > now || now - poked < 950 || !!intro || Math.abs(goal - (onRing ? 0 : pos)) > .6;
  }

  // The headlight beam, worked out once: bright in the middle, fading to the sides and with distance.
  const beam = document.createElement("canvas"); beam.width = beam.height = 320;
  { const g = beam.getContext("2d"), px = g.createImageData(320, 320);
    for (let y = 0; y < 320; y++) for (let x = 0; x < 320; x++) {
      const dx = x + .5, dy = y - 159.5, d = Math.hypot(dx, dy) / 320, a = Math.atan2(dy, dx) / .27, i = (y * 320 + x) * 4;
      px.data[i] = 255; px.data[i + 1] = 246; px.data[i + 2] = 222; px.data[i + 3] = d < 1 ? 215 * (1 - d) ** 1.7 * Math.exp(-a * a) : 0;
    }
    g.putImageData(px, 0, 0); }

  const turnedAway = (now) => now - poked < 900;

  // White sensor light on the floor, and red and yellow streaks from the two wheels.
  function shine(bx, by, fx, fy, now, speed) {
    const dpr = light.width / parseFloat(light.style.width), half = parseFloat(light.style.width) / 2;
    const ox = Math.round(bx - half), oy = Math.round(by - half);
    light.style.transform = `translate(${ox}px, ${oy}px)`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, half * 2, half * 2);

    if (turnedAway(now)) { fx = bx + Math.cos(yaw) * size * .39; fy = by + Math.sin(yaw) * size * .39; }
    if (!calm.matches) {
      const c = Math.cos(yaw), s = Math.sin(yaw), back = size * .245, out = size * .42;
      if (intro && speed > 90) trail.push({ t: now, r: [bx - c * back - s * out, by - s * back + c * out], y: [bx - c * back + s * out, by - s * back - c * out] });
      trail = trail.filter((k) => now - k.t < 420);
      let run = 0;
      for (let i = trail.length - 1; i > 0; i--) {
        run += Math.hypot(trail[i].r[0] - trail[i - 1].r[0], trail[i].r[1] - trail[i - 1].r[1]);
        if (run > size * 2.1) { trail = trail.slice(i); break; }
      }
      if (trail.length > 2) for (const [key, colour] of [["r", "216,48,60"], ["y", "240,184,20"]]) {
        const pts = trail.map((k) => k[key]), n = pts.length - 1, one = [], two = [];
        pts.forEach((q, i) => { // a ribbon that narrows to a point
          const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n, i + 1)], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, w = size * .07 * i / n;
          const nx = -(b[1] - a[1]) / d * w, ny = (b[0] - a[0]) / d * w;
          one.push([q[0] + nx - ox, q[1] + ny - oy]); two.unshift([q[0] - nx - ox, q[1] - ny - oy]);
        });
        const g = ctx.createLinearGradient(pts[0][0] - ox, pts[0][1] - oy, pts[n][0] - ox, pts[n][1] - oy);
        g.addColorStop(0, `rgba(${colour},0)`); g.addColorStop(1, `rgba(${colour},.9)`);
        ctx.fillStyle = g; ctx.beginPath(); [...one, ...two].forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.closePath(); ctx.fill();
      }
    }
    const floor = bands.length ? bands[bandAt(by)] : { kind: "light" }, night = floor.kind === "dark", gx = fx - ox + Math.cos(yaw) * size * .06, gy = fy - oy + Math.sin(yaw) * size * .06;
    const flash = Math.max(0, 1 - (now - poked) / 900);
    if (night) { // on the black floor the lamps throw a soft beam, and it stops where the black floor does
      const len = size * (2.8 + flash * .6);
      ctx.save(); ctx.beginPath(); ctx.rect(0, floor.t - oy, half * 2, floor.b - floor.t); ctx.clip();
      ctx.translate(gx - Math.cos(yaw) * size * .2, gy - Math.sin(yaw) * size * .2); ctx.rotate(yaw); ctx.globalAlpha = lamp; ctx.drawImage(beam, 0, -len / 2, len, len);
      ctx.restore();
    }
    const r = size * (night ? .6 : .7) * (1 + flash * .7), g = ctx.createRadialGradient(gx, gy, size * .06, gx, gy, r), tint = night ? "255,250,232" : "255,222,110";
    g.addColorStop(0, `rgba(${tint},.96)`); g.addColorStop(.45, `rgba(${tint},.5)`); g.addColorStop(1, `rgba(${tint},0)`);
    ctx.globalAlpha = lamp; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(gx, gy, r, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
  }

  function tick(now) {
    frame = 0;
    const dt = clamp((now - last) / 1000, .001, .04); last = now;
    // The start waits until the page is ready and the robot is on the screen.
    const wait = intro && goal <= 1 && (!ready || ring[0].y + size * .3 > scrollY + innerHeight);
    if (move(wait ? .0001 : dt, now) && !wait) wake();
  }
  function wake() {
    if (!road.length) return;
    if (calm.matches) { // no motion: put the robot where the reader is
      if (intro) endIntro();
      onRing = goal <= 1; pos = goal; if (onRing) lap = ringEnd; v = 0; th = null; way = 1; trail = []; move(.001, performance.now()); return;
    }
    if (!frame) { if (performance.now() - last > 100) last = performance.now() - 16; frame = requestAnimationFrame(tick); }
  }

  addEventListener("scroll", () => { aim(); wake(); }, { passive: true });
  let queued = 0;
  new ResizeObserver(() => { cancelAnimationFrame(queued); queued = requestAnimationFrame(layTrack); }).observe(document.body);
  let ready = false;
  const go = () => { ready = true; wake(); };
  addEventListener("load", () => { layTrack(); setTimeout(go, 150); });
  setTimeout(go, 2500);
  if (document.fonts) document.fonts.ready.then(layTrack);
  layTrack();

  // Click or tap the robot: it turns once.
  const near = (e) => Math.hypot(e.pageX - seat[0], e.pageY - seat[1]) < size * .55;
  const free = (e) => !e.target.closest("a,button,input,label,canvas,video");
  let press = null;
  addEventListener("pointerdown", (e) => { press = near(e) && free(e) ? [e.clientX, e.clientY] : null; }, { passive: true });
  addEventListener("pointerup", (e) => {
    if (press && Math.hypot(e.clientX - press[0], e.clientY - press[1]) < 9 && !calm.matches && !intro) {
      poked = performance.now(); wake();
    }
    press = null;
  }, { passive: true });
  addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") document.body.style.cursor = near(e) && free(e) ? "pointer" : ""; }, { passive: true });

  /* ---------- the bar at the top shows where you are ---------- */
  const nav = $(".top nav"), here = new IntersectionObserver((list) => {
    for (const { target, isIntersecting } of list) {
      const a = nav.querySelector(`a[href="#${target.id}"]`); if (!a) continue;
      if (!isIntersecting) { a.removeAttribute("aria-current"); continue; }
      a.setAttribute("aria-current", "true"); nav.scrollTo({ left: a.offsetLeft - nav.clientWidth / 2 + a.offsetWidth / 2, behavior: calm.matches ? "auto" : "smooth" });
    }
  }, { rootMargin: "-45% 0px -54% 0px" });
  document.querySelectorAll("main > section[id]").forEach((el) => here.observe(el));

  /* ---------- colour arrives with the robot ---------- */
  const grid = $(".squares"), bits = document.createDocumentFragment();
  for (let i = 0; i < 279; i++) { const b = document.createElement("i"); if (i < 202) { b.className = "hit"; b.style.transitionDelay = i * 4 + "ms"; } bits.append(b); }
  grid.append(bits);
  const reach = new IntersectionObserver((list) => {
    for (const e of list) e.target.classList.toggle(e.target === grid ? "on" : "lit", e.isIntersecting || e.boundingClientRect.top < 0);
  }, { rootMargin: "0px 0px -34% 0px" });
  document.querySelectorAll(".bay, .film, .product, .emoji, .squares").forEach((el) => reach.observe(el));

  /* ---------- looping clips: play only while visible, with a pause button ---------- */
  const watch = new IntersectionObserver((list) => {
    for (const { target: c, isIntersecting } of list) {
      if (!isIntersecting) c.pause();
      else if (!c.dataset.held) c.play().catch(() => {});
    }
  }, { threshold: .35 });

  for (const c of document.querySelectorAll("video[data-auto]")) {
    const b = c.parentElement.querySelector(".toggle");
    const label = () => { b.textContent = c.paused ? "Play" : "Pause"; };
    if (calm.matches) c.dataset.held = "1";
    b.hidden = false;
    b.addEventListener("click", () => {
      if (c.paused) { delete c.dataset.held; c.play().catch(() => {}); } else { c.dataset.held = "1"; c.pause(); }
    });
    c.addEventListener("play", label); c.addEventListener("pause", label); label();
    watch.observe(c);
  }

  /* ---------- larger view of certificates, robots and the card video ---------- */
  const viewer = $(".viewer"), large = $(".large"), what = $(".what");
  for (const b of document.querySelectorAll("[data-full]")) {
    b.addEventListener("click", () => {
      const title = b.dataset.label || b.parentElement.querySelector("h3").textContent;
      large.replaceChildren(...b.dataset.full.split(" ").map((url) => {
        const e = document.createElement(url.endsWith(".mp4") ? "video" : "img");
        if (e.tagName === "VIDEO") { e.controls = e.autoplay = e.playsInline = true; e.poster = url.replace(".mp4", ".webp"); e.setAttribute("aria-label", title); } else e.alt = title;
        e.src = url; return e;
      }));
      what.textContent = title; viewer.classList.toggle("built", b.classList.contains("bay")); viewer.showModal();
    });
  }
  viewer.addEventListener("close", () => large.replaceChildren());
  viewer.addEventListener("click", (e) => { if (e.target === viewer) viewer.close(); });
})();
