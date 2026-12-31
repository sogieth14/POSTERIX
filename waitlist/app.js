/* Posterix waitlist page */

// ---------- signup (both forms), with a morphing button ----------
(() => {
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  // Inside the app (posterix.subarusmm.xyz/waitlist/) signups go to the app's /api/waitlist.
  // GitHub Pages has no server, so it posts to the live app. A standalone copy uses /api/subscribe.
  const SIGNUP_URL = /github\.io$/.test(location.hostname)
    ? "https://posterix.vercel.app/api/waitlist"
    : location.pathname.startsWith("/waitlist") ? "/api/waitlist" : "/api/subscribe";
  const params = new URLSearchParams(location.search);
  const ref = params.get("ref") || params.get("utm_source") || "";
  const forms = [...document.querySelectorAll("[data-signup]")];

  function markJoined(form, already) {
    const btn = form.querySelector(".go");
    const input = form.querySelector('input[type="email"]');
    const note = form.querySelector("[data-note]");
    btn.classList.remove("busy");
    btn.classList.add("ok");
    document.dispatchEvent(new CustomEvent("posterix:joined"));
    btn.disabled = true;
    btn.querySelector(".go-label").textContent = already ? "Already on the list ✓" : "You’re in ✓";
    input.readOnly = true;
    note.classList.remove("error");
    note.textContent = already
      ? "We’ll email you as soon as your spot opens. "
      : "You’re on the list. We’ll email you when early access opens. ";
    const share = document.createElement("button");
    share.type = "button";
    share.textContent = "Share Posterix with a friend";
    share.addEventListener("click", async () => {
      const url = location.origin + location.pathname + "?ref=friend";
      try {
        if (navigator.share) { await navigator.share({ title: "Posterix", text: "The workspace for social media managers and outreach. Join the waitlist:", url }); return; }
        await navigator.clipboard.writeText(url);
        share.textContent = "Link copied";
      } catch (_) { /* closed the share sheet */ }
    });
    note.appendChild(share);
    const dj = document.querySelector(".dock-join");
    if (dj) { dj.classList.add("ok"); dj.querySelector("span").textContent = "Joined"; }
  }

  forms.forEach((form) => {
    const input = form.querySelector('input[type="email"]');
    const btn = form.querySelector(".go");
    const note = form.querySelector("[data-note]");
    const original = note.textContent;
    const fail = (msg) => {
      note.textContent = msg; note.classList.add("error");
      input.setAttribute("aria-invalid", "true"); input.focus();
      btn.animate([{ transform: "translateX(0)" }, { transform: "translateX(-6px)" }, { transform: "translateX(6px)" }, { transform: "translateX(0)" }], { duration: 280 });
    };
    input.addEventListener("input", () => {
      if (note.classList.contains("error")) { note.textContent = original; note.classList.remove("error"); input.removeAttribute("aria-invalid"); }
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (btn.classList.contains("ok")) return;
      const email = input.value.trim();
      if (!EMAIL_RE.test(email)) return fail("Enter a full email address, like you@youragency.com.");
      btn.classList.add("busy"); btn.disabled = true;
      try {
        const res = await fetch(SIGNUP_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, company: form.querySelector(".hp").value, source: ref }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.error || "Signup didn’t go through. Try again in a moment.");
        forms.forEach((f) => { f.querySelector('input[type="email"]').value = email; markJoined(f, f === form ? data.already : true); });
      } catch (err) {
        btn.classList.remove("busy"); btn.disabled = false;
        fail(err.message);
      }
    });
  });
})();

// ---------- light / ash switch: circle grows from the button with a band of light on its edge ----------
(() => {
  const btn = document.querySelector("[data-theme-toggle]");
  if (!btn) return;
  const root = document.documentElement;
  const meta = document.querySelector('meta[name="theme-color"]');
  const current = () => (root.dataset.theme === "light" ? "light" : "ash");
  const label = () => btn.setAttribute("aria-label", "Switch to " + (current() === "light" ? "dark" : "light") + " mode");
  const apply = (t) => {
    root.dataset.theme = t;
    if (meta) meta.setAttribute("content", t === "light" ? "#e4e4dd" : "#1b1a19");
    try { localStorage.setItem("posterix-theme", t); } catch (_) {}
    label();
  };
  apply(current());
  btn.addEventListener("click", () => {
    const next = current() === "light" ? "ash" : "light";
    const r = btn.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return apply(next);
    if (!document.startViewTransition) {
      root.classList.add("theme-fading"); apply(next);
      setTimeout(() => root.classList.remove("theme-fading"), 460);
      return;
    }
    const vt = document.startViewTransition(() => apply(next));
    vt.ready.then(() => {
      const dur = 760, easing = "cubic-bezier(0.65, 0, 0.35, 1)";
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
        { duration: dur, easing, pseudoElement: "::view-transition-new(root)" }
      );
      const wash = document.createElement("div");
      wash.className = "theme-light-wash " + (next === "light" ? "to-light" : "to-dark");
      wash.style.setProperty("--tx", x + "px"); wash.style.setProperty("--ty", y + "px");
      document.body.appendChild(wash);
      const size = end * 2 * 1.32;
      wash.animate([{ width: "0px", height: "0px" }, { width: size + "px", height: size + "px" }], { duration: dur, easing, fill: "forwards" })
        .finished.then(() => wash.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: "forwards" }).finished)
        .then(() => wash.remove());
    });
  });
})();

// ---------- ambient lamp follows the pointer ----------
(() => {
  if (!matchMedia("(pointer: fine)").matches) return;
  let raf = 0;
  addEventListener("pointermove", (e) => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      document.body.style.setProperty("--lx", e.clientX + "px");
      document.body.style.setProperty("--ly", e.clientY + "px");
    });
  }, { passive: true });
})();

// ---------- segmented controls with a gliding knob ----------
function placeKnob(seg) {
  const on = seg.querySelector('[aria-selected="true"]');
  const knob = seg.querySelector(".seg-knob");
  if (!on || !knob) return;
  knob.style.width = on.offsetWidth + "px";
  knob.style.transform = `translateX(${on.offsetLeft}px)`;
}
function selectIn(seg, btn) {
  seg.querySelectorAll('[role="tab"]').forEach((b) => { const on = b === btn; b.setAttribute("aria-selected", on); b.tabIndex = on ? 0 : -1; });
  placeKnob(seg);
}
addEventListener("resize", () => document.querySelectorAll(".seg").forEach(placeKnob));
document.fonts && document.fonts.ready.then(() => document.querySelectorAll(".seg").forEach(placeKnob));

// ---------- the live dashboard ----------
(() => {
  const app = document.querySelector(".app");
  if (!app) return;

  // toast with undo
  const toast = app.querySelector(".toast");
  const toastText = toast.querySelector("[data-toast-text]");
  let toastTimer = 0, undoFn = null;
  function showToast(text, undo) {
    toastText.textContent = text;
    undoFn = undo || null;
    toast.querySelector("[data-undo]").hidden = !undo;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 3600);
  }
  toast.querySelector("[data-undo]").addEventListener("click", () => {
    if (undoFn) undoFn();
    toastText.textContent = "Undone";
    toast.querySelector("[data-undo]").hidden = true;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 1400);
  });
  app.querySelectorAll("[data-toast]").forEach((b) => b.addEventListener("click", () => showToast(b.dataset.toast)));

  // outreach queue: Send -> Sent, with undo
  app.querySelectorAll(".send").forEach((b) => {
    const label = b.textContent;
    b.addEventListener("click", () => {
      if (b.classList.contains("done")) return;
      const li = b.closest("li");
      b.classList.add("done"); b.textContent = b.dataset.done + " ✓"; li.classList.add("done");
      const count = app.querySelector(".count");
      count.textContent = Math.max(0, +count.textContent - 1);
      showToast(b.dataset.sent, () => {
        b.classList.remove("done"); b.textContent = label; li.classList.remove("done");
        count.textContent = +count.textContent + 1;
      });
    });
  });

  // views
  const tabs = [...app.querySelectorAll(".app-tabs [role=tab]")];
  const order = tabs.map((t) => t.dataset.go);
  let currentView = "reports";
  function go(name) {
    currentView = name;
    tabs.forEach((t) => t.setAttribute("aria-selected", t.dataset.go === name));
    app.querySelectorAll(".view").forEach((v) => { v.hidden = v.dataset.v !== name; });
    if (name === "reports") app.querySelectorAll(".view[data-v=reports] .seg").forEach(placeKnob);
    const t = tabs.find((t) => t.dataset.go === name);
    if (t) tabBox.scrollTo({ left: t.offsetLeft - (tabBox.clientWidth - t.offsetWidth) / 2, behavior: "smooth" });
  }
  tabs.forEach((t) => t.addEventListener("click", () => go(t.dataset.go)));
  const tabBox = app.querySelector(".app-tabs");
  tabBox.scrollLeft = tabBox.scrollWidth;

  // swipe between views on touch
  let sx = 0, sy = 0;
  app.addEventListener("touchstart", (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  app.addEventListener("touchend", (e) => {
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx) * 0.7) return;
    if (e.target.closest(".seg, .app-tabs")) return;
    const i = order.indexOf(currentView) + (dx < 0 ? 1 : -1);
    if (i >= 0 && i < order.length) go(order[i]);
  }, { passive: true });

  // reports data (sample)
  const W = ["31 Aug", "7 Sep", "14 Sep", "21 Sep", "28 Sep", "5 Oct", "12 Oct", "19 Oct", "26 Oct", "2 Nov", "9 Nov", "16 Nov"];
  const M = {
    reach:     { label: "Total reach", title: "Reach", fmt: "k", delta: 38, per: 4, s: [96, 104, 101, 118, 126, 122, 139, 151, 147, 162, 171, 168], prev: [80, 84, 88, 86, 92, 95, 99, 102, 104, 108, 110, 113] },
    followers: { label: "New followers", title: "Followers gained", fmt: "n", delta: 24, per: 4, s: [820, 760, 910, 980, 1040, 990, 1120, 1210, 1180, 1302, 1390, 1344], prev: [700, 690, 720, 760, 740, 790, 820, 850, 880, 900, 910, 940] },
    clips:     { label: "Clip views", title: "Clip views", fmt: "k", delta: 61, per: 3, s: [120, 180, 160, 240, 310, 290, 380, 420, 470, 520, 610, 590], prev: [90, 110, 120, 140, 150, 170, 190, 200, 230, 260, 280, 300] },
    replies:   { label: "DM replies", title: "Replies to your outreach", fmt: "n", delta: 17, per: 1, s: [9, 12, 11, 14, 13, 16, 15, 18, 17, 19, 21, 20], prev: [8, 9, 10, 11, 10, 12, 13, 12, 14, 15, 15, 16] },
  };
  const fmt = (v, f) => f === "k" ? (v >= 1000 ? (v / 1000).toFixed(2) + "M" : Math.round(v) + "k") : Math.round(v).toLocaleString("en-GB");
  const svg = app.querySelector(".area svg");
  const pFill = svg.querySelector(".fill"), pLine = svg.querySelector(".line:not(.dash)"), pDash = svg.querySelector(".dash");
  const barsEl = app.querySelector("[data-bars]");
  const K = (k) => app.querySelector(`[data-k="${k}"]`);
  let metric = "reach", range = 12, shown = null, shownPrev = null, raf = 0;

  function smooth(pts) {
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], cx = (x0 + x1) / 2;
      d += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`;
    }
    return d;
  }
  function draw(vals, prev) {
    const max = Math.max(...vals, ...prev) * 1.12;
    const pts = vals.map((v, i) => [(i / (vals.length - 1)) * 600, 200 - (v / max) * 190]);
    const pp = prev.map((v, i) => [(i / (prev.length - 1)) * 600, 200 - (v / max) * 190]);
    const line = smooth(pts);
    pLine.setAttribute("d", line);
    pFill.setAttribute("d", line + " L600,200 L0,200 Z");
    pDash.setAttribute("d", smooth(pp));
  }
  function countTo(el, to, f) {
    const from = +(el.dataset.v || 0), t0 = performance.now(), d = 700;
    el.dataset.v = to;
    const step = (t) => {
      const p = Math.min(1, (t - t0) / d), e = 1 - Math.pow(1 - p, 3);
      el.textContent = fmt(from + (to - from) * e, f);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function render() {
    const m = M[metric];
    const vals = m.s.slice(-range), prev = m.prev.slice(-range), weeks = W.slice(-range);
    const total = vals.reduce((a, b) => a + b, 0);
    const best = Math.max(...vals);
    K("label").textContent = m.label;
    K("chartTitle").textContent = m.title;
    K("delta").textContent = "↑ " + (range === 6 ? Math.round(m.delta * 0.8) : m.delta) + "%";
    countTo(K("total"), total, m.fmt);
    countTo(K("best"), best, m.fmt);
    countTo(K("latest"), vals[vals.length - 1], m.fmt);
    countTo(K("per"), vals[vals.length - 1] / m.per, m.fmt);
    // morph the line from what's on screen to the new values
    const from = shown && shown.length === vals.length ? shown : vals.map(() => 0);
    const fromP = shownPrev && shownPrev.length === prev.length ? shownPrev : prev.map(() => 0);
    const t0 = performance.now();
    cancelAnimationFrame(raf);
    const step = (t) => {
      const p = Math.min(1, (t - t0) / 650), e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      shown = vals.map((v, i) => from[i] + (v - from[i]) * e);
      shownPrev = prev.map((v, i) => fromP[i] + (v - fromP[i]) * e);
      draw(shown, shownPrev);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    // bars
    const bmax = Math.max(...vals);
    if (barsEl.children.length !== vals.length) barsEl.innerHTML = vals.map(() => '<i style="--h:0%"></i>').join("");
    [...barsEl.children].forEach((b, i) => {
      b.dataset.v = weeks[i] + ": " + fmt(vals[i], m.fmt);
      b.title = b.dataset.v;
      requestAnimationFrame(() => b.style.setProperty("--h", Math.max(6, (vals[i] / bmax) * 100) + "%"));
    });
  }
  app.querySelectorAll("[data-metric]").forEach((b) => b.addEventListener("click", () => { selectIn(b.closest(".seg"), b); metric = b.dataset.metric; render(); }));
  app.querySelectorAll("[data-range]").forEach((b) => b.addEventListener("click", () => { selectIn(b.closest(".seg"), b); range = +b.dataset.range; render(); }));
  app.querySelectorAll(".seg").forEach(placeKnob);

  // start when the dashboard comes into view
  let started = false;
  new IntersectionObserver(([e], obs) => {
    if (!e.isIntersecting || started) return;
    started = true; obs.disconnect();
    setTimeout(render, 500);
    setTimeout(() => showToast("Report sent to Ota Foods", () => {}), 2600);
  }, { threshold: 0.25 }).observe(app);
})();

// ---------- nav pills and dock follow the section on screen ----------
(() => {
  const links = [...document.querySelectorAll(".pills a, .dock a:not(.dock-join)")];
  const ids = [...new Set(links.map((a) => a.getAttribute("href").slice(1)))];
  const secs = ids.map((id) => document.getElementById(id)).filter(Boolean);
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      links.forEach((a) => a.classList.toggle("on", a.getAttribute("href") === "#" + e.target.id));
    });
  }, { rootMargin: "-45% 0px -50% 0px" });
  secs.forEach((s) => io.observe(s));
})();

// ---------- the dive: swiping shrinks the hero, the elephant rises from its spot,
// fills the screen, then we go through its eye. Only transforms, one SVG viewBox and
// one clip-path change per frame; drawing eases toward the scroll position so uneven
// swipes (iPhone momentum) still move smoothly.
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
if (still) document.documentElement.classList.add("still");
const dive = (() => {
  const sec = document.querySelector(".dive");
  const stage = sec.querySelector(".stage");
  const card = sec.querySelector(".hero-card");
  const words = card.querySelector(".hero-words");
  const cue = card.querySelector(".cue");
  const slot = sec.querySelector(".mark-slot");
  const svg = sec.querySelector(".zoom");
  const portal = sec.querySelector(".portal");
  const bg = card.querySelector(".hero-bg");
  const EX = 62, EY = 30, ER = 4; // the eye, in mark units (mark is 100 x 100)
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const ease = (x) => x * x * (3 - 2 * x);
  const lerp = (a, b, t) => a + (b - a) * t;
  if (bg) bg.play().catch(() => {});
  if (still) return { slotRect: () => slot.getBoundingClientRect() };

  let W = 0, H = 0, home = { x: 0, y: 0, k: 1 }, kFill = 1, kEnd = 1;
  let target = 0, cur = 0, raf = 0, drawn = -1, span = 1, lastW = 0;
  function measure() {
    W = stage.clientWidth; H = stage.clientHeight; lastW = innerWidth;
    svg.setAttribute("width", W); svg.setAttribute("height", H);
    const t = card.style.transform; card.style.transform = "none";
    const r = slot.getBoundingClientRect(), s = stage.getBoundingClientRect();
    card.style.transform = t;
    const k = r.width / 100;
    home = { x: r.left - s.left + EX * k, y: r.top - s.top + EY * k, k };
    kFill = Math.max(W, H) * 1.05 / 80;               // the elephant fills the screen
    kEnd = (Math.hypot(W, H) / 2) * 1.04 / (ER * 0.9); // the eye fills the screen
    span = Math.max(1, sec.offsetHeight - stage.offsetHeight);
    drawn = -1; read(); cur = target; draw(cur);
  }
  // Progress comes from where the section sits on screen, so it works whichever
  // element scrolls the page (a plain browser tab, an app's in-app viewer, an embed).
  function read() { target = clamp(-sec.getBoundingClientRect().top / span); }
  function draw(p) {
    if (Math.abs(p - drawn) < 0.00003) return; drawn = p;
    // 1) the hero minimises into a card, its words fade first
    const a = ease(clamp(p / 0.3));
    card.style.transform = `translate3d(0, ${(-a * 2).toFixed(2)}%, 0) scale(${(1 - a * 0.2).toFixed(4)})`;
    card.style.borderRadius = `${(a * 36).toFixed(1)}px`;
    words.style.opacity = (1 - ease(clamp(p / 0.14))).toFixed(3);
    cue.style.opacity = (1 - clamp(p / 0.05)).toFixed(3);
    card.style.opacity = (1 - ease(clamp((p - 0.44) / 0.12))).toFixed(3);
    // 2) the elephant rises from its spot and grows until it fills the screen
    const m = ease(clamp((p - 0.04) / 0.4));
    const ex = lerp(home.x, W / 2, m), ey = lerp(home.y, H * 0.5, m);
    let k;
    if (p < 0.46) k = home.k * Math.pow(kFill / home.k, ease(clamp((p - 0.04) / 0.42)));
    // 3) then we go on, through the eye
    else k = kFill * Math.pow(kEnd / kFill, Math.pow(clamp((p - 0.46) / 0.38), 1.6));
    svg.setAttribute("viewBox", `${(EX - ex / k).toFixed(3)} ${(EY - ey / k).toFixed(3)} ${(W / k).toFixed(3)} ${(H / k).toFixed(3)}`);
    // 4) the eye opens onto what's next
    const open = clamp((p - 0.5) / 0.05);
    const r = ER * 0.9 * k * open;
    const full = r >= Math.hypot(W, H) / 2;
    portal.style.clipPath = full ? "none" : `circle(${r.toFixed(1)}px at ${ex.toFixed(1)}px ${ey.toFixed(1)}px)`;
    svg.style.visibility = full ? "hidden" : "visible";
    portal.style.setProperty("--cap", ease(clamp((p - 0.84) / 0.12)).toFixed(3));
    if (bg) { if (p > 0.45 && !bg.paused) bg.pause(); else if (p <= 0.45 && bg.paused) bg.play().catch(() => {}); }
  }
  // While the dive is near the screen, run every frame: read where it is, ease toward it.
  let near = true;
  function tick() {
    raf = 0;
    read();
    const d = target - cur;
    cur = Math.abs(d) < 0.0003 ? target : cur + d * 0.2;
    draw(cur);
    if (near || cur !== target) raf = requestAnimationFrame(tick);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(tick); };
  new IntersectionObserver(([e]) => { near = e.isIntersecting; if (near) kick(); }, { rootMargin: "50% 0px 50% 0px" }).observe(sec);
  addEventListener("scroll", kick, { passive: true, capture: true });
  // iPhone resizes the viewport as its address bar slides: only re-measure when the width changes
  addEventListener("resize", () => { if (innerWidth !== lastW) measure(); });
  if (document.fonts) document.fonts.ready.then(measure);
  measure();
  return { slotRect: () => slot.getBoundingClientRect(), measure };
})();

// ---------- opening: "Posterix" beams in, the elephant-P eats the screen, then lands in the hero ----------
(() => {
  const root = document.documentElement;
  if (!root.classList.contains("intro-on")) return;
  const intro = document.querySelector(".intro");
  const letters = [...intro.querySelectorAll(".intro-word span")];
  const word = intro.querySelector(".intro-word");
  const mark = intro.querySelector(".intro-mark");
  const anims = [];
  const run = (el, kf, opt) => { const a = el.animate(kf, { fill: "both", ...opt }); anims.push(a); return a; };
  let done = false;
  function finish() {
    if (done) return; done = true;
    anims.forEach((a) => a.cancel());
    try { sessionStorage.setItem("px-intro", "1"); } catch (e) {}
    intro.remove(); root.classList.remove("intro-on");
    dive.measure && dive.measure();
  }
  letters.forEach((l, i) => run(l, [
    { opacity: 0, filter: "blur(16px)", transform: "translateY(14px) scale(1.08)" },
    { opacity: 1, filter: "blur(0)", transform: "none" },
  ], { duration: 900, delay: 120 + i * 70, easing: "cubic-bezier(.2,.8,.2,1)" }));
  run(word, [{ opacity: 1, transform: "scale(1)", filter: "blur(0)" }, { opacity: 0, transform: "scale(0.9)", filter: "blur(10px)" }],
    { duration: 420, delay: 1650, easing: "ease-in" });
  run(mark, [{ opacity: 0, transform: "scale(0.5) rotate(-8deg)" }, { opacity: 1, transform: "scale(1) rotate(0)" }],
    { duration: 520, delay: 1800, easing: "cubic-bezier(.34,1.5,.5,1)" });
  // grow from inside the body until the screen is all magenta
  const big = (Math.hypot(innerWidth, innerHeight) / 2) / (180 * 0.2) * 1.15;
  run(mark, [{ transform: "scale(1)" }, { transform: `scale(${big})` }],
    { duration: 650, delay: 2380, easing: "cubic-bezier(.6,0,.9,.4)", composite: "replace" }).ready.then(() => { mark.style.transformOrigin = "50% 40%"; });
  mark.style.transformOrigin = "50% 40%";
  // then shrink back down into the hero's mark while the backdrop falls away
  setTimeout(() => {
    if (done) return;
    const r = dive.slotRect();
    const s = r.width / 180;
    const dx = r.left + r.width / 2 - innerWidth / 2, dy = r.top + r.height / 2 - innerHeight / 2;
    run(intro, [{ backgroundColor: "rgba(14,13,12,1)" }, { backgroundColor: "rgba(14,13,12,0)" }], { duration: 10, easing: "linear" });
    mark.style.transformOrigin = "50% 50%";
    const land = run(mark, [
      { transform: `scale(${big})` },
      { transform: `translate(${dx}px, ${dy}px) scale(${s})` },
    ], { duration: 900, easing: "cubic-bezier(.16,1,.3,1)", composite: "replace" });
    land.finished.then(finish, finish);
  }, 3060);
  intro.addEventListener("click", finish);
  addEventListener("keydown", finish, { once: true });
  setTimeout(finish, 6000);
})();

// ---------- what you get: outreach estimate ----------
(() => {
  const n = document.getElementById("calc-n");
  if (!n) return;
  const out = document.getElementById("calc-n-out");
  const rep = document.querySelector('[data-calc="replies"]');
  const cli = document.querySelector('[data-calc="clients"]');
  const upd = () => {
    const msgs = +n.value * 22, replies = Math.round(msgs * 0.08), clients = Math.round(replies * 0.1);
    out.textContent = n.value; rep.textContent = replies; cli.textContent = clients;
  };
  n.addEventListener("input", upd); upd();
})();


// ---------- launch film: tap to play with sound, inline on iPhone ----------
(() => {
  const box = document.querySelector(".launch-frame");
  if (!box) return;
  const v = box.querySelector("video");
  const play = box.querySelector(".launch-play");
  play.addEventListener("click", () => {
    box.classList.add("playing"); v.controls = true; v.muted = false;
    v.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
  });
  v.addEventListener("ended", () => { box.classList.remove("playing"); v.controls = false; v.currentTime = 0; });
  new IntersectionObserver(([e]) => { if (!e.isIntersecting && !v.paused) v.pause(); }, { threshold: 0.2 }).observe(box);
})();

// ---------- hero pills count up once ----------
(() => {
  const els = [...document.querySelectorAll(".pill [data-count]")];
  if (!els.length || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  els.forEach((el) => {
    const to = +el.dataset.count, pct = el.textContent.includes("%"), plus = el.textContent.startsWith("+");
    const t0 = performance.now() + 600, D = 1400;
    const step = (now) => {
      const t = Math.max(0, Math.min(1, (now - t0) / D)), v = Math.round(to * (1 - Math.pow(1 - t, 3)));
      el.textContent = (plus ? "+" : "") + v + (pct ? "%" : "");
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
})();

// Posty: waves when the "Meet Posty" section comes into view, and cheers when someone joins.
(() => {
  const meet = document.querySelector(".posty");
  if (meet) {
    if (!("IntersectionObserver" in window)) meet.classList.add("seen");
    else new IntersectionObserver((es, io) => {
      if (es.some((e) => e.isIntersecting)) { meet.classList.add("seen"); io.disconnect(); }
    }, { threshold: 0.3 }).observe(meet);
  }
  const posty = document.querySelector(".close-posty");
  if (posty) {
    new Image().src = posty.dataset.cheer;
    document.addEventListener("posterix:joined", () => {
      posty.src = posty.dataset.cheer; posty.alt = "Posty cheering"; posty.classList.add("cheer");
    });
  }
})();
