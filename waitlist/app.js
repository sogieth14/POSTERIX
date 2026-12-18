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
