const { contextBridge } = require("electron");

const now = () => performance.timeOrigin + performance.now();
const WORD = /w(\d{5})/g;
const SIDEBAR_ROW = '[data-testid="chat-row"]';
const TRANSCRIPT_ROW = "[data-row-key]";

const data = {
  start: now(),
  url: location.href,
  visibility: [{ state: document.visibilityState, at: now() }],
  firsts: {},
  words: [],
  reveals: [],
  frames: [],
  gate: null,
};

const FRAME_LOG_MS = 6000;

function lastWord() {
  const rows = document.querySelectorAll(TRANSCRIPT_ROW);
  let best = 0;

  for (let index = rows.length - 1; index >= Math.max(0, rows.length - 3); index -= 1) {
    for (const match of rows[index].textContent.matchAll(WORD)) {
      best = Math.max(best, Number(match[1]));
    }
  }

  return best;
}

function scroller() {
  let node = document.querySelector(TRANSCRIPT_ROW);

  while (node !== null && node !== document.body) {
    const overflow = getComputedStyle(node).overflowY;

    if ((overflow === "auto" || overflow === "scroll") && node.scrollHeight > node.clientHeight) {
      return node;
    }
    node = node.parentElement;
  }

  return null;
}

function view() {
  const viewport = scroller();

  return {
    at: now(),
    visibility: document.visibilityState,
    word: lastWord(),
    sidebarRows: document.querySelectorAll(SIDEBAR_ROW).length,
    transcriptRows: document.querySelectorAll(TRANSCRIPT_ROW).length,
    distanceFromEnd:
      viewport === null
        ? null
        : Math.round(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop),
    scrollTop: viewport === null ? null : Math.round(viewport.scrollTop),
  };
}

function fileTree() {
  return document.querySelector("file-tree-container")?.shadowRoot ?? null;
}

function parts() {
  return {
    sidebar: document.querySelector(SIDEBAR_ROW) !== null,
    transcript: document.querySelector(TRANSCRIPT_ROW) !== null,
    composer: document.querySelector('[contenteditable="true"]') !== null,
    files: fileTree()?.querySelector('[role="treeitem"]') != null,
  };
}

function painted(name) {
  requestAnimationFrame(() => {
    const frame = now();

    setTimeout(() => {
      data.firsts[name] = { ...data.firsts[name], frame, painted: now() };
    }, 0);
  });
}

function noteFirsts() {
  const found = parts();

  for (const [name, present] of Object.entries(found)) {
    if (present && data.firsts[name] === undefined) {
      data.firsts[name] = { inPage: now() };
      painted(name);
    }
  }
}

function noteWord() {
  const word = lastWord();
  const last = data.words.at(-1);

  if (word > 0 && (last === undefined || last.word !== word)) {
    data.words.push({ at: now(), word, visibility: document.visibilityState });
  }
}

function sampleFrames(label, count) {
  const sample = { label, asked: now(), frames: [] };

  data.reveals.push(sample);
  const next = (left) => {
    requestAnimationFrame(() => {
      const pre = view();

      setTimeout(() => {
        sample.frames.push({ pre, post: view() });
        if (left > 1) next(left - 1);
      }, 0);
    });
  };

  next(count);
}

function observe() {
  const options = { childList: true, subtree: true, characterData: true };
  let tree = null;
  const changed = () => {
    noteFirsts();
    noteWord();

    const shadow = fileTree();

    // WARNING: the code window's file tree draws in a shadow root, which the page's observer doesn't see into.
    if (shadow !== null && shadow !== tree) {
      tree = shadow;
      new MutationObserver(noteFirsts).observe(shadow, options);
    }
  };

  new MutationObserver(changed).observe(document.documentElement, options);
  changed();
}

document.addEventListener("visibilitychange", () => {
  data.visibility.push({ state: document.visibilityState, at: now() });
  if (document.visibilityState === "visible") sampleFrames("visible", 8);
});

if (document.documentElement === null) {
  document.addEventListener("readystatechange", observe, { once: true });
} else {
  observe();
}

function gateMark() {
  const mark = performance.getEntriesByName("nyte:reveal-gate")[0];

  return mark === undefined ? null : performance.timeOrigin + mark.startTime;
}

function logFrames() {
  requestAnimationFrame(() => {
    const at = now();

    if (at - data.start > FRAME_LOG_MS) return;
    data.frames.push({
      at,
      splash: document.documentElement?.getAttribute("data-splash") ?? null,
      ...parts(),
    });
    logFrames();
  });
}

logFrames();

contextBridge.exposeInMainWorld("__windowBench", {
  read: () => JSON.parse(JSON.stringify({ ...data, gate: gateMark(), now: now() })),
  view: () => view(),
  sampleFrames: (label, count) => sampleFrames(label, count),
  outline: (depth) => {
    const walk = (node, level) => {
      if (level > depth) return [];
      const attrs = [...node.attributes]
        .filter((attr) => attr.name !== "class" && attr.name !== "style")
        .map((attr) => `${attr.name}=${attr.value.slice(0, 40)}`)
        .join(" ");
      const text = node.children.length === 0 ? (node.textContent ?? "").slice(0, 40) : "";

      return [
        `${"  ".repeat(level)}<${node.tagName.toLowerCase()} ${attrs}> ${text}`,
        ...[...node.children].flatMap((child) => walk(child, level + 1)),
      ];
    };

    return walk(document.body, 0).join("\n");
  },
});
