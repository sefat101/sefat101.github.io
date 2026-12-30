(() => {
  const root = document.documentElement;
  root.classList.add("js");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const svg = document.querySelector(".tape");
  const bot = document.querySelector(".bot");
  const NS = "http://www.w3.org/2000/svg";

  /* ---------- the track ---------- */
  let legs = [], total = 0;

  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { l: r.left + scrollX, r: r.right + scrollX, t: r.top + scrollY, b: r.bottom + scrollY };
  };

  function layTrack() {
    const w = root.clientWidth, h = document.body.scrollHeight;
    const tape = parseFloat(getComputedStyle(root).getPropertyValue("--tape-w"));
    const start = box(document.querySelector("[data-start] .screen"));
    const end = box(document.querySelector("[data-finish]"));
    const pts = [];

    if (matchMedia("(min-width: 1100px)").matches) {
      const column = box(document.querySelector(".hero"));
      const left = column.l / 2, right = (column.r + w) / 2;
      let side = right;
      pts.push([start.r - 2, start.t + (start.b - start.t) * .3], [right, start.t + (start.b - start.t) * .3]);
      for (const c of document.querySelectorAll(".cross")) {
        const b = box(c), y = (b.t + b.b) / 2;
        pts.push([side, y]);
        side = side === right ? left : right;
        pts.push([side, y]);
      }
      const y = (end.t + end.b) / 2;
      pts.push([side, y], [(end.l + end.r) / 2, y]);
    } else {
      const x = box(document.querySelector(".hero")).l / 2 - 1;
      const y = (end.t + end.b) / 2;
      pts.push([x, box(document.querySelector(".hero h1")).t + 10], [x, y]);
      if (end.l > x + 20) pts.push([(end.l + end.r) / 2, y]);
    }

    svg.setAttribute("width", w);
    svg.setAttribute("height", h);
    svg.replaceChildren();
    legs = []; total = 0;
    for (let i = 1; i < pts.length; i++) {
      const [x1, y1] = pts[i - 1], [x2, y2] = pts[i];
      const len = Math.hypot(x2 - x1, y2 - y1);
      if (len < 1) continue;
      const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
      legs.push({ x1, y1, ux, uy, len, from: total, angle: Math.atan2(uy, ux) * 180 / Math.PI - 90 });
      total += len;
      // Each strip runs a little past the corner, the way hand-laid tape does.
      const over = tape / 2 + (i * 5) % 8 + 2, first = i === 1 ? 0 : tape / 2, last = i === pts.length - 1 ? 0 : over;
      const line = document.createElementNS(NS, "line");
      line.setAttribute("x1", x1 - ux * first); line.setAttribute("y1", y1 - uy * first);
      line.setAttribute("x2", x2 + ux * last); line.setAttribute("y2", y2 + uy * last);
      line.setAttribute("stroke", "#000"); line.setAttribute("stroke-width", tape);
      svg.append(line);
    }
    const pad = document.createElementNS(NS, "rect");
    pad.setAttribute("x", end.l); pad.setAttribute("y", end.t);
    pad.setAttribute("width", end.r - end.l); pad.setAttribute("height", end.b - end.t);
    svg.append(pad);
    aim(); wake();
  }

  /* ---------- the robot ---------- */
  let at = 0, target = 0, turn = null, last = 0, frame = 0;

  // Furthest point of the track that the reader has scrolled to.
  function aim() {
    const max = root.scrollHeight - innerHeight;
    if (max > 0 && scrollY >= max - 4) { target = total; return; }
    const y = scrollY + innerHeight * .56;
    target = Math.min(50, total);
    for (const g of legs) {
      if (g.y1 > y) break;
      target = g.uy > .5 ? g.from + Math.min(g.len, y - g.y1) : g.from + g.len;
    }
    target = Math.max(target, Math.min(60, total));
  }

  function place() {
    const g = legs.find((k) => at <= k.from + k.len) || legs[legs.length - 1];
    if (!g) return 0;
    const d = at - g.from, size = bot.offsetWidth;
    if (turn === null) turn = g.angle;
    const x = g.x1 + g.ux * d - size / 2, y = g.y1 + g.uy * d - bot.offsetHeight / 2;
    const gap = ((g.angle - turn + 540) % 360) - 180;
    return { x, y, gap, angle: g.angle };
  }

  function draw(p) { bot.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) rotate(${turn.toFixed(1)}deg)`; }

  function step(now) {
    frame = 0;
    const dt = Math.min(.05, (now - last) / 1000 || .016); last = now;
    // After a long jump, start close by instead of driving the whole course.
    if (Math.abs(target - at) > 2600) { at = target - Math.sign(target - at) * 1500; turn = null; }
    const gap = target - at;
    const speed = Math.min(2600, Math.max(140, Math.abs(gap) * 3.2));
    at = Math.abs(gap) <= speed * dt ? target : at + Math.sign(gap) * speed * dt;
    const p = place(); if (!p) return;
    turn += p.gap * Math.min(1, dt * 13);
    if (Math.abs(p.gap) < .4) turn = p.angle;
    draw(p);
    if (at !== target || turn !== p.angle) wake();
  }

  function wake() {
    if (calm.matches) { at = target; const p = place(); if (p) { turn = p.angle; draw(p); } return; }
    if (!frame) { if (!last || performance.now() - last > 200) last = performance.now(); frame = requestAnimationFrame(step); }
  }

  addEventListener("scroll", () => { aim(); wake(); }, { passive: true });
  let queued = 0;
  new ResizeObserver(() => { cancelAnimationFrame(queued); queued = requestAnimationFrame(layTrack); }).observe(document.body);
  addEventListener("load", layTrack);
  if (document.fonts) document.fonts.ready.then(layTrack);
  layTrack();

  /* ---------- looping clips: play only while visible, with a pause button ---------- */
  const watch = new IntersectionObserver((list) => {
    for (const { target: v, isIntersecting } of list) {
      if (!isIntersecting) v.pause();
      else if (!v.dataset.held) v.play().catch(() => {});
    }
  }, { threshold: .35 });

  for (const v of document.querySelectorAll("video[data-auto]")) {
    const b = v.parentElement.querySelector(".toggle");
    const label = () => { b.textContent = v.paused ? "Play" : "Pause"; };
    if (calm.matches) v.dataset.held = "1";
    b.hidden = false;
    b.addEventListener("click", () => {
      if (v.paused) { delete v.dataset.held; v.play().catch(() => {}); } else { v.dataset.held = "1"; v.pause(); }
    });
    v.addEventListener("play", label); v.addEventListener("pause", label); label();
    watch.observe(v);
  }

  /* ---------- certificates ---------- */
  const viewer = document.querySelector(".viewer"), big = viewer.querySelector("img");
  for (const b of document.querySelectorAll("[data-full]")) {
    b.addEventListener("click", () => {
      big.src = b.dataset.full;
      big.alt = b.parentElement.querySelector("h3").textContent + ", certificate";
      viewer.showModal();
    });
  }
  viewer.addEventListener("click", (e) => { if (e.target === viewer) viewer.close(); });
})();
