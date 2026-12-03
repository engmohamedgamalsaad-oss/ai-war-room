/* rem36: header as a pull-down drawer. Drag down from the top edge (or tap the small handle) to show it.
   The pin button keeps it fixed and visible; the pin state is remembered on this device. */
(function () {
  var hd = document.querySelector("header"), hr = hd && hd.querySelector(".hr"); if (!hd || !hr) return;
  var KEY = "room-hdr-pin", pinned = false, open = false, H = 100;
  try { pinned = localStorage.getItem(KEY) === "1"; } catch (e) {}
  var pin = document.createElement("button"); pin.className = "ib"; pin.id = "pinb"; pin.type = "button"; pin.textContent = "📌"; hr.appendChild(pin);
  var grip = document.createElement("button"); grip.id = "hgrip"; grip.type = "button"; grip.setAttribute("aria-label", "افتح الهيدر"); grip.innerHTML = '<img src="mg-44.png?v=rem80" width="22" height="22" alt=""><span class="gbar"></span><span class="gtxt">اسحب لتحت ⌄</span>'; document.body.appendChild(grip);
  function measure() { H = hd.offsetHeight || 100; document.documentElement.style.setProperty("--hdr-h", H + "px"); }
  function apply(y) { // y: px the header is pulled down (0..H), null = settled state
    var settled = y == null; if (settled) y = (pinned || open) ? H : 0;
    hd.style.transition = settled ? "transform .22s ease" : "none";
    hd.style.transform = "translateY(" + (y - H) + "px)";
    document.body.classList.toggle("hdr-pinned", pinned);
    document.body.classList.toggle("hdr-open", settled ? (pinned || open) : y > 4);
    pin.classList.toggle("on", pinned); pin.setAttribute("aria-pressed", pinned ? "true" : "false");
    pin.title = pinned ? "إلغاء التثبيت" : "تثبيت الهيدر"; grip.hidden = pinned || (settled && open);
  }
  var tm = null;
  function arm() { if (tm) clearTimeout(tm); tm = null; if (open && !pinned) tm = setTimeout(function () { tm = null; if (open && !pinned) setOpen(false); }, 12000); }
  function setOpen(v) { open = v; measure(); apply(null); arm(); }
  pin.addEventListener("click", function () { pinned = !pinned; try { localStorage.setItem(KEY, pinned ? "1" : "0"); } catch (e) {} if (pinned) open = false; measure(); apply(null); arm(); });
  grip.addEventListener("click", function () { setOpen(true); });
  var t = null; // touch state
  document.addEventListener("touchstart", function (e) {
    if (e.touches.length !== 1) { t = null; return; }
    var y = e.touches[0].clientY, inHd = hd.contains(e.target);
    if (!pinned && !open && y <= 56 && !inHd) t = { mode: "pull", y0: y, on: false };
    else if (!pinned && open && inHd) t = { mode: "push", y0: y, on: false };
    else if (!pinned && open && !inHd) { setOpen(false); t = null; }
    else t = null;
  }, { passive: true });
  document.addEventListener("touchmove", function (e) {
    if (!t) return; var dy = e.touches[0].clientY - t.y0;
    if (t.mode === "pull") { if (!t.on && dy > 8) { t.on = true; measure(); } if (t.on) { if (e.cancelable) e.preventDefault(); apply(Math.max(0, Math.min(H, dy))); } }
    else { if (!t.on && dy < -10) { t.on = true; } if (t.on) apply(Math.max(0, Math.min(H, H + dy))); }
  }, { passive: false });
  function end(e) {
    if (!t) return; var on = t.on, mode = t.mode; var dy = (e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientY : t.y0) - t.y0; t = null;
    if (!on) return;
    if (mode === "pull") open = dy > H * 0.35; else open = dy > -H * 0.3;
    apply(null); arm();
  }
  document.addEventListener("touchend", end, { passive: true }); document.addEventListener("touchcancel", end, { passive: true });
  ["touchstart", "touchmove", "pointerdown", "click", "keydown", "input"].forEach(function (ev) { hd.addEventListener(ev, function () { if (open && !pinned) arm(); }, { passive: true }); });
  var sy = window.scrollY;
  window.addEventListener("scroll", function () { if (!pinned && open && Math.abs(window.scrollY - sy) > 40) setOpen(false); sy = window.scrollY; }, { passive: true });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && open && !pinned) setOpen(false); });
  window.addEventListener("resize", function () { measure(); apply(null); });
  if (window.ResizeObserver) new ResizeObserver(function () { measure(); apply(null); }).observe(hd);
  measure(); apply(null);
})();
