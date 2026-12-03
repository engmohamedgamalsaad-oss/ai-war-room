/* Opens the voice council as the only visible layout: a full-screen overlay (same-origin iframe) over the room,
   with the room behind it blurred and inert. The council page closes it with a postMessage, Esc or its X button. */
(function () {
  var btn = document.getElementById("cncl"), ov = null, prevFocus = null;
  if (!btn) return;
  function setInert(on) {
    Array.prototype.forEach.call(document.body.children, function (el) {
      if (el === ov || el.tagName === "SCRIPT") return;
      if (on) { el.setAttribute("inert", ""); el.style.filter = "blur(10px)"; } else { el.removeAttribute("inert"); el.style.filter = ""; }
    });
  }
  function close() {
    if (!ov) return;
    setInert(false); ov.remove(); ov = null;
    if (prevFocus && prevFocus.focus) try { prevFocus.focus(); } catch (e) {}
  }
  function open() {
    if (ov) return;
    prevFocus = document.activeElement;
    ov = document.createElement("div");
    ov.id = "cnov"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true"); ov.setAttribute("aria-label", "مجلس المساعدين");
    // the council page is glass now: keep the veil light in light mode so the blurred room still reads through it
    var dark = document.documentElement.getAttribute("data-theme") === "dark";
    ov.style.cssText = "position:fixed;inset:0;z-index:99999;background:" + (dark ? "rgba(8,12,24,.55)" : "rgba(20,38,74,.14)") + ";-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)";
    var f = document.createElement("iframe");
    f.src = "council.html?embed=1"; f.title = "مجلس المساعدين"; f.setAttribute("allow", "microphone");
    f.style.cssText = "position:absolute;inset:max(8px,env(safe-area-inset-top)) 8px max(8px,env(safe-area-inset-bottom)) 8px;width:calc(100% - 16px);height:calc(100% - 16px - env(safe-area-inset-top,0px));border:0;border-radius:18px;background:transparent;box-shadow:0 10px 40px rgba(0,0,0,.35)";
    ov.appendChild(f); document.body.appendChild(ov); setInert(true);
    f.addEventListener("load", function () { try { f.contentWindow.focus(); } catch (e) {} });
  }
  btn.addEventListener("click", open);
  window.addEventListener("message", function (e) { if (e.origin === location.origin && e.data && e.data.council === "close") close(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") close(); });
})();
