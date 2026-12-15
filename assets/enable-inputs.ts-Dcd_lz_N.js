(function () {
  // Only unblock clipboard & text selection events — never block mouse/keyboard events
  // (blocking mousedown/mouseup/keydown/keyup in capture phase breaks page clicks & shortcuts).
  const allowedEvents = ["contextmenu", "copy", "cut", "paste", "selectstart"];
  allowedEvents.forEach((eventName) => {
    window.addEventListener(
      eventName,
      function (e) {
        e.stopPropagation();
      },
      true
    );
  });

  // Only force text selection. Do NOT set `pointer-events: auto !important` on `*`,
  // because invisible overlays with `pointer-events: none` will intercept clicks & scrolling.
  const selectCss = `
    * {
      -webkit-user-select: text !important;
      -moz-user-select: text !important;
      -ms-user-select: text !important;
      user-select: text !important;
    }
  `;

  function injectStyle(target) {
    if (!target || target.querySelector("#force-select-styles")) return;
    const style = document.createElement("style");
    style.id = "force-select-styles";
    style.textContent = selectCss;
    target.appendChild(style);
  }

  injectStyle(document.head || document.documentElement);

  function walkShadowRoots(root) {
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, null);
    let node;
    while ((node = walker.nextNode())) {
      if ("shadowRoot" in node && node.shadowRoot) {
        injectStyle(node.shadowRoot);
        walkShadowRoots(node.shadowRoot);
      }
    }
  }

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const added of mutation.addedNodes) {
        if (added.nodeType === 1) {
          if ("shadowRoot" in added && added.shadowRoot) {
            injectStyle(added.shadowRoot);
            walkShadowRoots(added.shadowRoot);
          }
          walkShadowRoots(added);
        }
      }
    }
  });

  observer.observe(document.documentElement, { childList: true, subtree: true });
  walkShadowRoots(document.body || document.documentElement);
})();
