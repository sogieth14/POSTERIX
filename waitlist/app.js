(() => {
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const params = new URLSearchParams(location.search);
  const ref = params.get("ref") || params.get("utm_source") || "";

  function showDone(form, already) {
    const box = document.createElement("div");
    box.className = "done";
    box.setAttribute("role", "status");
    box.innerHTML =
      '<span class="tick" aria-hidden="true">✓</span><div><b></b><p></p>' +
      '<button type="button">Share Posterix with a friend</button></div>';
    box.querySelector("b").textContent = already ? "You’re already on the list." : "You’re on the list.";
    box.querySelector("p").textContent = already
      ? "We’ll email you as soon as your spot opens."
      : "A welcome email is on its way. Check promotions or spam if it hasn’t arrived in a few minutes.";
    const share = box.querySelector("button");
    share.addEventListener("click", async () => {
      const url = location.origin + "/?ref=friend";
      const data = { title: "Posterix", text: "The workspace for social media managers and outreach. Join the waitlist:", url };
      try {
        if (navigator.share) { await navigator.share(data); return; }
        await navigator.clipboard.writeText(url);
        share.textContent = "Link copied";
      } catch (_) { /* person closed the share sheet */ }
    });
    form.replaceChildren(box);
  }

  document.querySelectorAll("[data-signup]").forEach((form) => {
    const input = form.querySelector('input[type="email"]');
    const button = form.querySelector('button[type="submit"]');
    const note = form.querySelector("[data-note]");
    const original = note.textContent;

    function fail(msg) {
      note.textContent = msg;
      note.classList.add("error");
      input.setAttribute("aria-invalid", "true");
      input.focus();
    }

    input.addEventListener("input", () => {
      if (note.classList.contains("error")) {
        note.textContent = original;
        note.classList.remove("error");
        input.removeAttribute("aria-invalid");
      }
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = input.value.trim();
      if (!EMAIL_RE.test(email)) return fail("Enter a full email address, like you@youragency.com.");

      button.disabled = true;
      button.textContent = "Joining…";
      try {
        const res = await fetch("/api/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, company: form.querySelector(".hp").value, source: ref }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.error || "Signup didn’t go through. Try again in a moment.");
        showDone(form, data.already);
        // Mark the other form as done too, so the page doesn't ask twice.
        document.querySelectorAll("[data-signup]").forEach((f) => { if (f !== form) showDone(f, true); });
      } catch (err) {
        button.disabled = false;
        button.textContent = "Join the waitlist";
        fail(err.message);
      }
    });
  });
})();

// ---- cinematic intro: skip button, repeat visits, pointer parallax ----
(() => {
  const body = document.body;
  const KEY = "posterix-intro-seen";
  let seen = false;
  try { seen = localStorage.getItem(KEY) === "1"; } catch (_) {}
  const skip = () => { body.classList.add("no-intro"); };
  if (seen || location.hash) skip();
  try { setTimeout(() => localStorage.setItem(KEY, "1"), 6500); } catch (_) {}
  const btn = document.querySelector("[data-skip]");
  if (btn) btn.addEventListener("click", () => { skip(); document.getElementById("email-hero").focus({ preventScroll: true }); });

  const space = document.querySelector(".space");
  const cine = document.querySelector(".cine");
  if (space && cine && matchMedia("(pointer: fine)").matches && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    cine.addEventListener("pointermove", (e) => {
      const r = cine.getBoundingClientRect();
      space.style.setProperty("--mx", ((e.clientX - r.left) / r.width - 0.5).toFixed(3));
      space.style.setProperty("--my", ((e.clientY - r.top) / r.height - 0.5).toFixed(3));
    });
    cine.addEventListener("pointerleave", () => { space.style.setProperty("--mx", 0); space.style.setProperty("--my", 0); });
  }
})();

// ---- two paths switch ----
(() => {
  const sw = document.querySelector(".switch");
  if (!sw) return;
  const tabs = [...sw.querySelectorAll('[role="tab"]')];
  const select = (tab) => {
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute("aria-selected", on);
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
    });
    sw.classList.toggle("out", tab === tabs[1]);
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => select(t));
    t.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") { const n = tabs[(i + 1) % 2]; select(n); n.focus(); }
    });
  });
})();

// ---- frost the nav after scrolling ----
(() => {
  const nav = document.querySelector(".nav");
  if (!nav) return;
  const on = () => nav.classList.toggle("scrolled", scrollY > 40);
  addEventListener("scroll", on, { passive: true });
  on();
})();

// ---- features film: right cut for the screen, plays only while on screen ----
(() => {
  const v = document.getElementById("film");
  if (!v) return;
  const tall = matchMedia("(orientation: portrait) and (max-width: 760px)").matches;
  v.poster = tall ? v.dataset.posterTall : v.dataset.posterWide;
  v.src = tall ? v.dataset.tall : v.dataset.wide;
  const btn = document.querySelector(".film-toggle");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let userPaused = reduce;
  const sync = () => { btn.textContent = v.paused ? "Play" : "Pause"; btn.setAttribute("aria-pressed", String(v.paused)); };
  v.addEventListener("play", sync); v.addEventListener("pause", sync); sync();
  btn.addEventListener("click", () => {
    if (v.paused) { userPaused = false; v.play().catch(() => {}); } else { userPaused = true; v.pause(); }
  });
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting && !userPaused) v.play().catch(() => {});
    else if (!e.isIntersecting) v.pause();
  }, { threshold: 0.35 }).observe(v);
})();
