(function () {
  const LOG_PREFIX = "[NetAcad-Helper]";
  const TOGGLE_MESSAGE = "NETACAD_TOGGLE_SOLVE";

  let curriculumData = [];
  const fetchedUrls = new Set();
  let isEnabled = false;
  let lastSolvedKey = null;
  let pollTimer = null;

  function log(msg, data) {
    const style = "background: #1e293b; color: #38bdf8; font-weight: bold; padding: 2px 6px; border-radius: 3px;";
    if (data !== undefined) {
      console.log(`%c${LOG_PREFIX} ${msg}`, style, data);
    } else {
      console.log(`%c${LOG_PREFIX} ${msg}`, style);
    }
  }

  // --- Curriculum Data Fetching & Parsing ---

  function fetchCurriculumData(url) {
    if (fetchedUrls.has(url)) return;
    fetchedUrls.add(url);

    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json) => {
        const parsed = parseComponents(json);
        if (parsed.length > 0) {
          curriculumData = parsed;
          log(`Loaded ${parsed.length} question components.`);
          if (isEnabled) applySolver(true);
        }
      })
      .catch(() => {});
  }

  function hasCurriculumData() {
    return curriculumData.length > 0;
  }

  function parseComponents(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((item) => item._items)
      .map((item) => ({
        _id: item._id,
        _items: item._items.map(mapItem),
        body: stripHtml(item.body || ""),
      }));
  }

  function mapItem(item) {
    return {
      text: item.text || undefined,
      question: item.question || undefined,
      answer: item.answer || undefined,
      _options: item._options?.map((opt) => ({
        text: opt.text || "",
        _isCorrect: !!opt._isCorrect,
      })),
      _shouldBeSelected: item._shouldBeSelected ?? undefined,
      _isCorrect: item._isCorrect ?? undefined,
      preText: item.preText || undefined,
      postText: item.postText || undefined,
    };
  }

  function stripHtml(html) {
    return new DOMParser().parseFromString(html, "text/html").body.textContent?.trim() || "";
  }

  function detectQuestionType(component) {
    const first = component._items[0];
    if (!first) return "basic";
    if (first._options && first.text) {
      return first._options.length > 0 && first._options[0].text ? "dropdownSelect" : "basic";
    }
    if (first.question && first.answer) return "match";
    return "basic";
  }

  // --- Deep DOM & Shadow DOM Helpers ---

  function querySelectorDeep(root, selector) {
    const direct = root.querySelector(selector);
    if (direct) return direct;
    for (const el of Array.from(root.querySelectorAll("*"))) {
      if (el.shadowRoot) {
        const found = querySelectorDeep(el.shadowRoot, selector);
        if (found) return found;
      }
    }
    return null;
  }

  function querySelectorAllDeep(root, selector) {
    const results = [...Array.from(root.querySelectorAll(selector))];
    for (const el of Array.from(root.querySelectorAll("*"))) {
      if (el.shadowRoot) {
        results.push(...querySelectorAllDeep(el.shadowRoot, selector));
      }
    }
    return results;
  }

  function findByTextDeep(root, targetText) {
    for (const el of Array.from(root.querySelectorAll("*"))) {
      if ((el.textContent?.trim() || "") === targetText) return el;
      if (el.shadowRoot) {
        const found = findByTextDeep(el.shadowRoot, targetText);
        if (found) return found;
      }
    }
    return null;
  }

  function findComponentElement(component, doc) {
    const byId = querySelectorDeep(doc, `.${CSS.escape(component._id)}`);
    if (byId) return byId;
    if (component.body) return findByTextDeep(doc, component.body);
    return null;
  }

  function getVisibilityScore(el) {
    if (!el) return 0;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return 0;
    }
    const rect = el.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const vw = window.innerWidth || document.documentElement.clientWidth;
    if (rect.right < 0 || rect.left > vw || rect.bottom < 0 || rect.top > vh) return 0;

    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return 10000 - Math.hypot(cx - vw / 2, cy - vh / 2);
  }

  function findBestVisibleComponent(doc) {
    const candidates = [];
    for (const component of curriculumData) {
      const element = findComponentElement(component, doc);
      if (!element) continue;
      const score = getVisibilityScore(element);
      if (score > 0) candidates.push({ component, element, score });
    }
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0];
  }

  // --- Question Solvers ---

  function nextFrame() {
    return new Promise((resolve) => requestAnimationFrame(resolve));
  }

  async function applyMcqClicks(pairs, component) {
    pairs.forEach(({ input, label }) => {
      if (input && input.checked === true && label) {
        label.click();
      }
    });
    await nextFrame();
    pairs.forEach(({ input, label }, idx) => {
      const item = component._items[idx];
      const shouldSelect = item._shouldBeSelected ?? item._isCorrect ?? item._options?.[0]?._isCorrect ?? false;
      if (shouldSelect && label && (!input || input.checked !== true)) {
        label.click();
      }
    });
  }

  function solveMcq(component, el) {
    const pairs = [];
    for (let i = 0; i < component._items.length; i++) {
      const input = querySelectorDeep(el, `#${CSS.escape(component._id)}-${i}-input`);
      const label = querySelectorDeep(el, `#${CSS.escape(component._id)}-${i}-label`);
      pairs.push({ input, label });
    }
    if (pairs.length > 0) {
      applyMcqClicks(pairs, component);
    }
  }

  function solveMatch(component, el) {
    for (let i = 0; i < component._items.length; i++) {
      const targets = querySelectorAllDeep(el, `[data-id="${i}"]`);
      if (targets.length >= 2) {
        targets[0].click();
        targets[1].click();
      }
    }
  }

  function solveDropdown(component, el) {
    component._items.forEach((item, idx) => {
      const view = querySelectorDeep(el, `matching-dropdown-view[index="${idx}"]`);
      if (!view || !view.shadowRoot) return;
      const correctOpt = item._options?.find((opt) => opt._isCorrect);
      if (!correctOpt) return;

      const options = view.shadowRoot.querySelectorAll('.dropdown__item, [role="option"]');
      for (const optEl of Array.from(options)) {
        if (optEl.textContent?.trim() === correctOpt.text.trim()) {
          optEl.click();
          break;
        }
      }
    });
  }

  function solveComponent(component, element) {
    const qType = detectQuestionType(component);
    switch (qType) {
      case "dropdownSelect":
        solveDropdown(component, element);
        break;
      case "match":
        solveMatch(component, element);
        break;
      default:
        solveMcq(component, element);
        break;
    }
  }

  // --- Iframe Access & Question-Change Watcher ---

  function getContentIframeDoc() {
    const iframe =
      document.querySelector('iframe[title="Course content"]') ||
      document.querySelector('iframe[src*="/content/"]');
    if (!iframe || !(iframe instanceof HTMLIFrameElement)) return null;
    try {
      return iframe.contentDocument || iframe.contentWindow?.document || null;
    } catch {
      return null;
    }
  }

  function startWatcher() {
    if (pollTimer) return;
    // Check periodically while ON so Shadow DOM / CSS carousel transitions never get missed
    pollTimer = setInterval(() => {
      if (isEnabled) applySolver(false);
    }, 350);
  }

  function stopWatcher() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function applySolver(force = false) {
    if (window.top !== window.self) return;

    const iframeDoc = getContentIframeDoc();
    if (!iframeDoc || !hasCurriculumData()) return;

    const match = findBestVisibleComponent(iframeDoc);
    if (!match) return;

    const key = match.component._id;
    if (!force && key === lastSolvedKey) return;

    lastSolvedKey = key;
    solveComponent(match.component, match.element);
    log("Auto-solved component:", key);
  }

  function disableSolver() {
    if (window.top !== window.self) return;
    stopWatcher();
    lastSolvedKey = null;
    log("Solver disabled.");
  }

  function toggleSolver() {
    isEnabled = !isEnabled;
    if (isEnabled) {
      startWatcher();
      applySolver(true);
    } else {
      disableSolver();
    }
  }

  // --- Listeners: Background URL, Keyboard Shortcut (Alt+Shift+W), Cross-Frame ---

  chrome.runtime.onMessage.addListener((msg) => {
    if (window.top === window.self && msg?.type === "CURRICULUM_DATA_URL" && typeof msg.url === "string") {
      fetchCurriculumData(msg.url);
      log("Curriculum URL received:", msg.url.substring(0, 60));
    }
  });

  window.addEventListener(
    "keydown",
    (e) => {
      const isW = e.code === "KeyW" || (e.key && e.key.toLowerCase() === "w");
      if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && isW) {
        e.preventDefault();
        if (window.top === window.self) {
          toggleSolver();
        } else {
          window.top.postMessage({ type: TOGGLE_MESSAGE }, "*");
        }
      }
    },
    true
  );

  if (window.top === window.self) {
    window.addEventListener("message", (e) => {
      if (e.data && e.data.type === TOGGLE_MESSAGE) {
        toggleSolver();
      }
    });
  }
})();
