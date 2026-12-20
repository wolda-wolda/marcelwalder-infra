// Self-hosted UI Primitives, SVG Line Icons, Popover/Dialog/Validation helpers (strict CSP)

const SVG_NS = 'http://www.w3.org/2000/svg';

// Consistent 24x24 Lucide-style line icons (stroke-width 1.5, currentColor)
const ICON_DEFS = {
  play: [['polygon', { points: '6 4 20 12 6 20 6 4' }]],
  stop: [['rect', { x: '5', y: '5', width: '14', height: '14', rx: '2' }]],
  pause: [
    ['rect', { x: '6', y: '4', width: '4', height: '16', rx: '1' }],
    ['rect', { x: '14', y: '4', width: '4', height: '16', rx: '1' }]
  ],
  lock: [
    ['rect', { x: '4', y: '11', width: '16', height: '10', rx: '2' }],
    ['path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' }]
  ],
  unlock: [
    ['rect', { x: '4', y: '11', width: '16', height: '10', rx: '2' }],
    ['path', { d: 'M8 11V7a4 4 0 0 1 7.4-2' }]
  ],
  'rotate-ccw': [
    ['path', { d: 'M3 12a9 9 0 1 0 3-6.7L3 8' }],
    ['path', { d: 'M3 3v5h5' }]
  ],
  refresh: [
    ['path', { d: 'M21 12a9 9 0 1 1-2.6-6.4L21 8' }],
    ['path', { d: 'M21 3v5h-5' }]
  ],
  'chevron-left': [['path', { d: 'm15 18-6-6 6-6' }]],
  'chevron-right': [['path', { d: 'm9 18 6-6-6-6' }]],
  'chevron-up': [['path', { d: 'm18 15-6-6-6 6' }]],
  'chevron-down': [['path', { d: 'm6 9 6 6 6-6' }]],
  'arrow-left': [
    ['path', { d: 'M19 12H5' }],
    ['path', { d: 'm12 19-7-7 7-7' }]
  ],
  'arrow-right': [
    ['path', { d: 'M5 12h14' }],
    ['path', { d: 'm12 5 7 7-7 7' }]
  ],
  'arrow-up': [
    ['path', { d: 'M12 19V5' }],
    ['path', { d: 'm5 12 7-7 7 7' }]
  ],
  'arrow-down': [
    ['path', { d: 'M12 5v14' }],
    ['path', { d: 'm19 12-7 7-7-7' }]
  ],
  'external-link': [
    ['path', { d: 'M15 3h6v6' }],
    ['path', { d: 'M10 14 21 3' }],
    ['path', { d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }]
  ],
  pin: [
    ['path', { d: 'M12 17v5' }],
    ['path', { d: 'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z' }]
  ],
  check: [['path', { d: 'M20 6 9 17l-5-5' }]],
  'check-circle': [
    ['circle', { cx: '12', cy: '12', r: '9' }],
    ['path', { d: 'm9 12 2 2 4-4' }]
  ],
  clock: [
    ['circle', { cx: '12', cy: '12', r: '9' }],
    ['path', { d: 'M12 7v5l3 2' }]
  ],
  'alert-triangle': [
    ['path', { d: 'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z' }],
    ['path', { d: 'M12 9v4' }],
    ['path', { d: 'M12 17h.01' }]
  ],
  eye: [
    ['path', { d: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z' }],
    ['circle', { cx: '12', cy: '12', r: '3' }]
  ],
  'eye-off': [
    ['path', { d: 'M9.88 9.88a3 3 0 1 0 4.24 4.24' }],
    ['path', { d: 'M10.73 5.08A10.43 10.43 0 0 1 12 5c6.5 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68' }],
    ['path', { d: 'M6.61 6.61A13.53 13.53 0 0 0 2 12s3.5 7 10 7a9.74 9.74 0 0 0 5.39-1.61' }],
    ['path', { d: 'M2 2l20 20' }]
  ],
  x: [
    ['path', { d: 'M18 6 6 18' }],
    ['path', { d: 'm6 6 12 12' }]
  ],
  plus: [
    ['path', { d: 'M12 5v14' }],
    ['path', { d: 'M5 12h14' }]
  ],
  copy: [
    ['rect', { x: '9', y: '9', width: '12', height: '12', rx: '2' }],
    ['path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }]
  ],
  trash: [
    ['path', { d: 'M3 6h18' }],
    ['path', { d: 'M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2' }],
    ['path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' }],
    ['path', { d: 'M10 11v6' }],
    ['path', { d: 'M14 11v6' }]
  ],
  edit: [
    ['path', { d: 'M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z' }]
  ],
  download: [
    ['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }],
    ['path', { d: 'm7 10 5 5 5-5' }],
    ['path', { d: 'M12 15V3' }]
  ],
  upload: [
    ['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }],
    ['path', { d: 'm17 8-5-5-5 5' }],
    ['path', { d: 'M12 3v12' }]
  ],
  'qr-code': [
    ['rect', { x: '3', y: '3', width: '7', height: '7', rx: '1' }],
    ['rect', { x: '14', y: '3', width: '7', height: '7', rx: '1' }],
    ['rect', { x: '3', y: '14', width: '7', height: '7', rx: '1' }],
    ['path', { d: 'M14 14h3v3h-3z' }],
    ['path', { d: 'M20 14v3h-3' }],
    ['path', { d: 'M14 20h7' }]
  ],
  'volume-2': [
    ['polygon', { points: '11 5 6 9 2 9 2 15 6 15 11 19 11 5' }],
    ['path', { d: 'M15.54 8.46a5 5 0 0 1 0 7.07' }],
    ['path', { d: 'M19.07 4.93a10 10 0 0 1 0 14.14' }]
  ],
  'volume-x': [
    ['polygon', { points: '11 5 6 9 2 9 2 15 6 15 11 19 11 5' }],
    ['path', { d: 'm22 9-6 6' }],
    ['path', { d: 'm16 9 6 6' }]
  ],
  sun: [
    ['circle', { cx: '12', cy: '12', r: '4' }],
    ['path', { d: 'M12 2v2' }],
    ['path', { d: 'M12 20v2' }],
    ['path', { d: 'm4.93 4.93 1.41 1.41' }],
    ['path', { d: 'm17.66 17.66 1.41 1.41' }],
    ['path', { d: 'M2 12h2' }],
    ['path', { d: 'M20 12h2' }],
    ['path', { d: 'm6.34 17.66-1.41 1.41' }],
    ['path', { d: 'm19.07 4.93-1.41 1.41' }]
  ],
  moon: [
    ['path', { d: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z' }]
  ],
  maximize: [
    ['path', { d: 'M8 3H5a2 2 0 0 0-2 2v3' }],
    ['path', { d: 'M21 8V5a2 2 0 0 0-2-2h-3' }],
    ['path', { d: 'M3 16v3a2 2 0 0 0 2 2h3' }],
    ['path', { d: 'M16 21h3a2 2 0 0 0 2-2v-3' }]
  ],
  minimize: [
    ['path', { d: 'M8 3v3a2 2 0 0 1-2 2H3' }],
    ['path', { d: 'M21 8h-3a2 2 0 0 1-2-2V3' }],
    ['path', { d: 'M3 16h3a2 2 0 0 1 2 2v3' }],
    ['path', { d: 'M16 21v-3a2 2 0 0 1 2-2h3' }]
  ],
  trophy: [
    ['path', { d: 'M6 9H4.5a2.5 2.5 0 0 1 0-5H6' }],
    ['path', { d: 'M18 9h1.5a2.5 2.5 0 0 0 0-5H18' }],
    ['path', { d: 'M4 22h16' }],
    ['path', { d: 'M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22' }],
    ['path', { d: 'M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22' }],
    ['path', { d: 'M18 2H6v7a6 6 0 0 0 12 0V2Z' }]
  ],
  award: [
    ['circle', { cx: '12', cy: '8', r: '6' }],
    ['path', { d: 'M15.477 12.89 17 22l-5-3-5 3 1.523-9.11' }]
  ],
  users: [
    ['path', { d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' }],
    ['circle', { cx: '9', cy: '7', r: '4' }],
    ['path', { d: 'M22 21v-2a4 4 0 0 0-3-3.87' }],
    ['path', { d: 'M16 3.13a4 4 0 0 1 0 7.75' }]
  ],
  'message-square': [
    ['path', { d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' }]
  ],
  layers: [
    ['polygon', { points: '12 2 2 7 12 12 22 7 12 2' }],
    ['path', { d: 'm2 17 10 5 10-5' }],
    ['path', { d: 'm2 12 10 5 10-5' }]
  ],
  save: [
    ['path', { d: 'M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z' }],
    ['path', { d: 'M17 21v-8H7v8' }],
    ['path', { d: 'M7 3v5h8' }]
  ],
  radio: [
    ['circle', { cx: '12', cy: '12', r: '2' }],
    ['path', { d: 'M16.24 7.76a6 6 0 0 1 0 8.49' }],
    ['path', { d: 'M7.76 16.24a6 6 0 0 1 0-8.49' }],
    ['path', { d: 'M19.07 4.93a10 10 0 0 1 0 14.14' }],
    ['path', { d: 'M4.93 19.07a10 10 0 0 1 0-14.14' }]
  ]
};

export const ICON_NAMES = Object.keys(ICON_DEFS);

export function icon(name, size = 16, opts = {}) {
  const shapes = ICON_DEFS[name];
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', opts.className ? `ui-icon ${opts.className}` : 'ui-icon');
  if (opts.label) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', opts.label);
  } else {
    svg.setAttribute('aria-hidden', 'true');
  }
  if (shapes) {
    for (const [tag, attrs] of shapes) {
      const node = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) {
        node.setAttribute(k, String(v));
      }
      svg.append(node);
    }
  }
  return svg;
}

export function brandMark(size = 24) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 64 64');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', 'brand-mark');

  const rect = document.createElementNS(SVG_NS, 'rect');
  rect.setAttribute('width', '64');
  rect.setAttribute('height', '64');
  rect.setAttribute('rx', '14');
  rect.setAttribute('fill', '#3730A3');

  const ring = document.createElementNS(SVG_NS, 'circle');
  ring.setAttribute('cx', '30');
  ring.setAttribute('cy', '30');
  ring.setAttribute('r', '14');
  ring.setAttribute('fill', 'none');
  ring.setAttribute('stroke', '#FFFFFF');
  ring.setAttribute('stroke-width', '6');

  const tail = document.createElementNS(SVG_NS, 'path');
  tail.setAttribute('d', 'M40 40l10 10');
  tail.setAttribute('stroke', '#FFFFFF');
  tail.setAttribute('stroke-width', '6');
  tail.setAttribute('stroke-linecap', 'round');

  const cue = document.createElementNS(SVG_NS, 'circle');
  cue.setAttribute('cx', '48');
  cue.setAttribute('cy', '16');
  cue.setAttribute('r', '5');
  cue.setAttribute('fill', '#2DD4BF');

  svg.append(rect, ring, tail, cue);
  return svg;
}

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class' || k === 'className') node.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k === 'dataset' && typeof v === 'object') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'autofocus') node.autofocus = true;
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, String(v));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  return node;
}

export function formatRemaining(slideEndsAt, now = Date.now()) {
  if (!slideEndsAt) return null;
  return Math.max(0, Math.ceil((slideEndsAt - now) / 1000));
}

export function formatJoinCode(code) {
  const digits = String(code || '').replace(/\s+/g, '');
  if (digits.length === 6) return `${digits.slice(0, 3)} ${digits.slice(3)}`;
  return digits || '–';
}

let reactionLayerEl = null;
export function spawnFloatingReaction(emoji) {
  if (!emoji) return;
  if (!reactionLayerEl || !reactionLayerEl.isConnected) {
    reactionLayerEl = document.getElementById('reaction-layer')
      || el('div', { id: 'reaction-layer', class: 'reaction-layer', 'aria-hidden': 'true' });
    if (!reactionLayerEl.isConnected) document.body.append(reactionLayerEl);
  }
  if (reactionLayerEl.childElementCount >= 30) {
    reactionLayerEl.firstElementChild?.remove();
  }
  const left = 10 + Math.random() * 78;
  const node = el('span', {
    class: 'reaction-float',
    style: { left: `${left.toFixed(1)}%` }
  }, emoji);
  reactionLayerEl.append(node);
  setTimeout(() => node.remove(), 2200);
}

export const SLIDE_TYPE_LABELS = {
  poll: 'Umfrage',
  wordcloud: 'Wortwolke',
  quiz: 'Quizfrage',
  estimate: 'Schätzfrage',
  ranking: 'Prioritäten',
  scale: 'Skala-Bewertung',
  open: 'Offene Karten',
  qa: 'Q&A & Ideen'
};

export const TILE_COLORS = ['#3730A3', '#0F766E', '#B45309', '#BE123C', '#6D28D9', '#0369A1'];

// Persistent Toast Notifications (top-layer container via popover="manual")
let toastRegion = null;
let liveAnnouncer = null;
let toastCounter = 0;

function ensureToastRegion() {
  if (!toastRegion || !toastRegion.isConnected) {
    toastRegion = el('div', {
      class: 'toast-region',
      role: 'region',
      'aria-label': 'Benachrichtigungen',
      popover: 'manual'
    });
    document.body.append(toastRegion);
  }
  if (!liveAnnouncer || !liveAnnouncer.isConnected) {
    const context = el('p', { class: 'visually-hidden' }, 'Statusmeldungen');
    liveAnnouncer = el('div', {
      id: 'toast-live-announcer',
      class: 'visually-hidden',
      'aria-live': 'polite'
    });
    document.body.append(context, liveAnnouncer);
  }
}

export function showToast(message, variant = 'info', durationMs = 4500) {
  ensureToastRegion();
  if (document.querySelector('dialog[open]')) {
    return;
  }

  const toastId = `toast-${++toastCounter}`;
  const priorFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  let timer = null;
  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    clearTimeout(timer);
    const hadFocus = toast.contains(document.activeElement);
    toast.remove();
    if (toastRegion.childElementCount === 0) {
      try { toastRegion.hidePopover?.(); } catch {}
      toastRegion.classList.remove(':popover-open');
    }
    if (hadFocus) {
      const nextBtn = toastRegion.querySelector('.toast__close');
      if (nextBtn) nextBtn.focus();
      else if (priorFocus && priorFocus.isConnected) priorFocus.focus();
    }
  };

  const textSpan = el('span', {}, message);
  const closeBtn = el('button', {
    type: 'button',
    class: 'toast__close',
    'aria-label': 'Schließen',
    onClick: dismiss
  }, icon('x', 16));

  const toast = el('div', {
    id: toastId,
    class: `toast ${variant === 'error' ? 'toast--error' : variant === 'success' ? 'toast--success' : ''}`
  }, textSpan, closeBtn);

  toastRegion.append(toast);

  const scheduleHide = () => {
    clearTimeout(timer);
    if (durationMs <= 0) return;
    timer = setTimeout(() => {
      if (toast.contains(document.activeElement)) return;
      dismiss();
    }, durationMs);
  };

  toast.addEventListener('focusin', () => clearTimeout(timer));
  toast.addEventListener('focusout', () => {
    setTimeout(() => {
      if (!dismissed && !toast.contains(document.activeElement)) scheduleHide();
    }, 50);
  });

  try {
    if (!toastRegion.matches(':popover-open')) {
      toastRegion.showPopover?.();
    }
  } catch {
    toastRegion.classList.add(':popover-open');
  }

  if (typeof document.ariaNotify === 'function') {
    document.ariaNotify(message);
  } else {
    liveAnnouncer.textContent = '';
    setTimeout(() => { liveAnnouncer.textContent = message; }, 40);
  }

  scheduleHide();
}

// Native <dialog> Light-Dismiss Polyfill for Safari (<dialog closedby="any">)
export function attachClosedByFallback(dialog) {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  if (dialog.getAttribute('closedby') !== 'any') return;
  const outside = (e) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e); });
  dialog.addEventListener('pointerup', (e) => {
    if (pressedOutside && outside(e)) dialog.close();
  });
}

export function confirmDialog({
  title,
  body,
  confirmLabel = 'Bestätigen',
  cancelLabel = 'Abbrechen',
  danger = false
}) {
  return new Promise((resolve) => {
    const titleId = `dlg-title-${Math.random().toString(36).slice(2, 8)}`;
    const dialog = el('dialog', {
      closedby: 'any',
      'aria-labelledby': titleId
    },
      el('h1', { id: titleId }, title),
      el('p', {}, body),
      el('form', { method: 'dialog', class: 'dialog-actions' },
        el('button', { type: 'submit', value: 'cancel', class: 'btn', autofocus: true }, cancelLabel),
        el('button', {
          type: 'submit',
          value: 'confirm',
          class: `btn ${danger ? 'btn--danger' : 'btn--primary'}`
        }, confirmLabel)
      )
    );

    attachClosedByFallback(dialog);

    dialog.addEventListener('close', () => {
      const confirmed = dialog.returnValue === 'confirm';
      dialog.returnValue = '';
      dialog.remove();
      resolve(confirmed);
    });

    document.body.append(dialog);
    dialog.showModal();
  });
}

let promptCounter = 0;

export function promptDialog({
  title,
  body = '',
  label = 'Bezeichnung',
  hint = '2 bis 80 Zeichen',
  defaultValue = '',
  confirmLabel = 'Speichern',
  cancelLabel = 'Abbrechen',
  extraSelect = null
}) {
  return new Promise((resolve) => {
    promptCounter += 1;
    const uid = String(promptCounter);
    const titleId = `dlg-p-title-${uid}`;
    const inputId = `dlg-p-input-${uid}`;
    const hintId = `dlg-p-hint-${uid}`;
    const errId = `dlg-p-err-${uid}`;

    const input = el('input', {
      id: inputId,
      type: 'text',
      class: 'input',
      required: true,
      minlength: 2,
      maxlength: 80,
      value: defaultValue,
      autofocus: true,
      'aria-describedby': hintId,
      'data-error': errId
    });

    const selectEl = extraSelect
      ? el('select', { class: 'input' },
          ...extraSelect.options.map((o) => el('option', { value: o.value }, o.label))
        )
      : null;

    const form = el('form', { novalidate: true },
      el('div', { class: 'field' },
        el('label', { for: inputId }, label),
        el('span', { id: hintId, class: 'hint' }, hint),
        input,
        el('div', { id: errId, class: 'error-msg' },
          icon('alert-triangle', 16),
          el('span', {}, 'Mindestens 2 Zeichen eingeben')
        )
      ),
      selectEl
        ? el('div', { class: 'field' },
            el('label', {}, extraSelect.label),
            selectEl
          )
        : null,
      el('div', { class: 'dialog-actions' },
        el('button', {
          type: 'button',
          class: 'btn',
          onClick: () => dialog.close()
        }, cancelLabel),
        el('button', { type: 'submit', class: 'btn btn--primary' }, confirmLabel)
      )
    );

    const dialog = el('dialog', {
      closedby: 'any',
      'aria-labelledby': titleId
    },
      el('h1', { id: titleId }, title),
      body ? el('p', {}, body) : null,
      form
    );

    attachClosedByFallback(dialog);
    initFormValidation(form);

    let result = null;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      result = {
        value: input.value.trim(),
        extra: selectEl ? selectEl.value : null
      };
      dialog.close('confirm');
    });

    dialog.addEventListener('close', () => {
      dialog.returnValue = '';
      dialog.remove();
      resolve(result);
    });

    document.body.append(dialog);
    dialog.showModal();
  });
}

// Form Validation After Interaction (:user-invalid + ARIA sync + fallback)
export function initFormValidation(root = document) {
  const linkError = (input, shown) => {
    const errorId = input.dataset.error;
    if (!errorId) return;
    const ids = (input.getAttribute('aria-describedby') || '')
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) input.setAttribute('aria-describedby', ids.join(' '));
    else input.removeAttribute('aria-describedby');
  };

  let announcer = document.getElementById('form-error-announcer');
  if (!announcer) {
    announcer = el('div', {
      id: 'form-error-announcer',
      'aria-live': 'polite',
      class: 'visually-hidden'
    });
    document.body.append(announcer);
  }

  let announceTimer;
  const announceError = (input) => {
    const errEl = document.getElementById(input.dataset.error || '');
    if (!errEl) return;
    const labelText = input.labels?.[0]?.textContent?.trim() || '';
    clearTimeout(announceTimer);
    announcer.textContent = '';
    announceTimer = setTimeout(() => {
      announcer.textContent = `${labelText ? `${labelText}: ` : ''}${errEl.textContent.trim()}`;
    }, 350);
  };

  const supportsUserInvalid = CSS.supports('selector(:user-invalid)');
  const dirtyState = new WeakMap();
  const flagged = new WeakSet();
  const announced = new WeakSet();

  const syncAria = (input, shouldAnnounce = false) => {
    if (!input.matches?.('input, select, textarea')) return;
    const invalid = supportsUserInvalid
      ? input.matches(':user-invalid')
      : input.classList.contains('user-invalid-fallback');
    if (invalid) {
      if (shouldAnnounce && !announced.has(input)) {
        announceError(input);
        announced.add(input);
      }
      input.setAttribute('aria-invalid', 'true');
      linkError(input, true);
      flagged.add(input);
    } else if (flagged.has(input) || input.getAttribute('aria-invalid') !== 'true') {
      input.setAttribute('aria-invalid', 'false');
      linkError(input, false);
      flagged.delete(input);
      announced.delete(input);
    }
  };

  root.querySelectorAll('input, select, textarea').forEach((node) => {
    if (!node.hasAttribute('aria-invalid')) node.setAttribute('aria-invalid', 'false');
    syncAria(node, false);
  });

  if (!supportsUserInvalid) {
    const updateFallback = (input) => {
      const isValid = input.validity.valid;
      input.classList.toggle('user-invalid-fallback', !isValid);
      input.classList.toggle('user-valid-fallback', isValid);
      syncAria(input, true);
    };

    root.addEventListener('blur', (e) => {
      const t = e.target;
      if (!t.checkValidity) return;
      const st = dirtyState.get(t) || { hasInteracted: false, hasBlurred: false };
      st.hasBlurred = true;
      dirtyState.set(t, st);
      if (st.hasInteracted) updateFallback(t);
    }, true);

    root.addEventListener('input', (e) => {
      const t = e.target;
      if (!t.checkValidity) return;
      const st = dirtyState.get(t) || { hasInteracted: false, hasBlurred: false };
      st.hasInteracted = true;
      dirtyState.set(t, st);
      if (st.hasBlurred) updateFallback(t);
    });

    root.addEventListener('invalid', (e) => {
      const t = e.target;
      if (!t.checkValidity) return;
      dirtyState.set(t, { hasInteracted: true, hasBlurred: true });
      announced.add(t);
      updateFallback(t);
    }, true);
  } else {
    root.addEventListener('blur', (e) => syncAria(e.target, true), true);
    root.addEventListener('input', (e) => {
      if (e.target.hasAttribute?.('aria-invalid')) syncAria(e.target, false);
    });
    root.addEventListener('change', (e) => syncAria(e.target, true), true);
    root.addEventListener('invalid', (e) => {
      announced.add(e.target);
      syncAria(e.target, false);
    }, true);
  }

  root.addEventListener('reset', (e) => {
    setTimeout(() => {
      for (const control of e.target.elements || []) {
        dirtyState.delete(control);
        control.classList.remove('user-invalid-fallback', 'user-valid-fallback');
        syncAria(control, false);
      }
    });
  }, true);
}

// Bilingual (DE/EN) Legal Notice & Privacy Policy Modal (strict CSP, zero cookies)
const LEGAL_CONTENT = {
  de: {
    title: 'Impressum & Datenschutz',
    closeLabel: 'Dialog schließen',
    closeBtn: 'Schließen',
    langSwitchLabel: 'Sprache wechseln',
    sections: [
      {
        heading: 'Betreiber & Offenlegung (§ 25 MedienG / Art. 13 DSGVO)',
        parts: [
          'Marcel Walder, Graz, Österreich. Kontakt: ',
          { href: 'mailto:info@marcelwalder.eu', text: 'info@marcelwalder.eu' },
          '. Private, nicht-kommerzielle Web-App für interaktive Live-Quizze, Umfragen und Q&A-Runden bei Veranstaltungen.'
        ]
      },
      {
        heading: 'Keine Cookies & kein Tracking',
        parts: [
          'Alle HTML-, CSS-, JavaScript-Dateien, Symbole und QR-Codes werden vollständig selbst auf diesem Server gehostet. Es werden keine Cookies, keine Analyse- oder Werbe-Tracker und keine externen CDNs geladen. Ein Cookie-Banner ist daher nicht erforderlich (§ 165 Abs. 3 TKG 2021 / Art. 5 Abs. 3 ePrivacy-Richtlinie).'
        ]
      },
      {
        heading: 'Technisch notwendiger Browser-Speicher',
        parts: [
          'Ausschließlich für die Funktion der App werden lokal im Browser gespeichert: ',
          { code: 'localStorage' },
          ' (',
          { code: 'livequiz_player_id_*' },
          ' und ',
          { code: 'livequiz_player_name_*' },
          ') zur Wiederherstellung deiner Teilnahme und Punktzahl bei Verbindungsabbruch oder Neuladen sowie ',
          { code: 'sessionStorage' },
          ' (',
          { code: 'livequiz_host_pin' },
          ') für die aktive Moderationssitzung im Host-Tab.'
        ]
      },
      {
        heading: 'Quiz-Teilnahmedaten',
        parts: [
          'Der frei gewählte Anzeigename (Pseudonyme sind ausdrücklich willkommen), abgegebene Antworten, Punktestände sowie Q&A-Beiträge (optional anonym) werden zur Durchführung der Live-Sitzung und für den Export durch die Moderation in einer lokalen SQLite-Datenbank auf diesem EU-Server gespeichert (Art. 6 Abs. 1 lit. b und f DSGVO). Die Daten werden gelöscht, sobald die Moderation die Sitzung oder das Quiz zurücksetzt bzw. löscht, oder auf Anfrage.'
        ]
      },
      {
        heading: 'Server-Zugriffsprotokolle',
        parts: [
          'Zur technischen Betriebssicherheit und Missbrauchsabwehr protokolliert der Webserver (Nginx) vorübergehend Standard-HTTP-Metadaten (IP-Adresse, Zeitstempel, aufgerufene Ressource, HTTP-Statuscode, Referrer und User-Agent) auf Grundlage berechtigter Interessen (Art. 6 Abs. 1 lit. f DSGVO). Zugriffsprotokolle rotieren täglich und werden nach 14 Tagen gelöscht.'
        ]
      },
      {
        heading: 'Anfragen & Betroffenenrechte',
        parts: [
          'E-Mails an ',
          { href: 'mailto:info@marcelwalder.eu', text: 'info@marcelwalder.eu' },
          ' werden ausschließlich zur Bearbeitung deiner Anfrage verarbeitet (Art. 6 Abs. 1 lit. b und f DSGVO). Nach der DSGVO (Art. 15–22, 77) stehen dir Rechte auf Auskunft, Berichtigung, Löschung, Einschränkung, Datenübertragbarkeit, Widerspruch sowie Beschwerde bei einer Aufsichtsbehörde zu (in Österreich: ',
          { href: 'https://www.dsb.gv.at/', text: 'Österreichische Datenschutzbehörde', external: true },
          '; im EU/EWR-Raum: jede nationale Datenschutzbehörde gemäß ',
          { href: 'https://www.edpb.europa.eu/about-edpb/our-members_en', text: 'European Data Protection Board (EDPB)', external: true },
          ').'
        ]
      }
    ]
  },
  en: {
    title: 'Legal Notice & Privacy Policy',
    closeLabel: 'Close dialog',
    closeBtn: 'Close',
    langSwitchLabel: 'Switch language',
    sections: [
      {
        heading: 'Site Operator & Disclosure (§ 25 MedienG / Art. 13 GDPR)',
        parts: [
          'Marcel Walder, Graz, Austria. Contact: ',
          { href: 'mailto:info@marcelwalder.eu', text: 'info@marcelwalder.eu' },
          '. Private, non-commercial web app for interactive live quizzes, polls, and Q&A sessions at events.'
        ]
      },
      {
        heading: 'No Cookies or Third-Party Tracking',
        parts: [
          'All HTML, stylesheets, scripts, icons, and QR codes are self-hosted on this server. No cookies, analytics, advertising trackers, or third-party CDN requests are used. Therefore, no cookie consent banner is required (§ 165(3) TKG 2021 / Art. 5(3) ePrivacy Directive).'
        ]
      },
      {
        heading: 'Strictly Necessary Browser Storage',
        parts: [
          'Only strictly necessary browser storage is used for the app to function: ',
          { code: 'localStorage' },
          ' (',
          { code: 'livequiz_player_id_*' },
          ' and ',
          { code: 'livequiz_player_name_*' },
          ') to preserve participant sessions and scores across reloads or reconnects, and ',
          { code: 'sessionStorage' },
          ' (',
          { code: 'livequiz_host_pin' },
          ') for the host PIN during the active tab session.'
        ]
      },
      {
        heading: 'Quiz Participation Data',
        parts: [
          'Chosen display names (pseudonyms are welcome), submitted answers, scores, and Q&A entries (optionally anonymous) are stored in a local SQLite database on this EU server to run the live session and provide host exports (Art. 6(1)(b)/(f) GDPR). Data is deleted when the host resets or deletes the session or quiz, or upon request.'
        ]
      },
      {
        heading: 'Server Access Logs',
        parts: [
          'To ensure technical reliability and security, the web server (Nginx) temporarily records standard HTTP request metadata (IP address, timestamp, requested resource, HTTP status code, referrer, and user-agent) on the basis of legitimate interest (Art. 6(1)(f) GDPR). Access logs rotate daily and are deleted after 14 days.'
        ]
      },
      {
        heading: 'Inquiries & Data Subject Rights',
        parts: [
          'Messages sent to ',
          { href: 'mailto:info@marcelwalder.eu', text: 'info@marcelwalder.eu' },
          ' are processed solely to handle your inquiry (Art. 6(1)(b)/(f) GDPR). Under GDPR (Art. 15–22, 77) you have rights of access, rectification, erasure, restriction, data portability, objection, and complaint to a supervisory authority (in Austria: ',
          { href: 'https://www.dsb.gv.at/', text: 'Österreichische Datenschutzbehörde', external: true },
          '; across the EU/EEA, any national data protection authority listed by the ',
          { href: 'https://www.edpb.europa.eu/about-edpb/our-members_en', text: 'European Data Protection Board (EDPB)', external: true },
          ').'
        ]
      }
    ]
  }
};

function renderLegalPart(part) {
  if (typeof part === 'string') return part;
  if (part.code) return el('code', {}, part.code);
  if (part.href) {
    const attrs = { href: part.href };
    if (part.external) {
      attrs.target = '_blank';
      attrs.rel = 'noopener noreferrer';
    }
    return el('a', attrs, part.text);
  }
  return '';
}

export function openLegalDialog(defaultLang = 'de') {
  const existing = document.getElementById('legal-dialog');
  if (existing) {
    if (!existing.open) existing.showModal();
    return;
  }

  let currentLang = defaultLang === 'en' ? 'en' : 'de';
  const titleId = 'legal-dialog-title';
  const titleEl = el('h1', { id: titleId });
  const closeIconBtn = el('button', {
    type: 'button',
    class: 'btn btn--ghost btn--icon',
    onClick: () => dialog.close()
  }, icon('x', 16));
  const closeFooterBtn = el('button', {
    type: 'button',
    class: 'btn',
    onClick: () => dialog.close()
  });

  const btnDe = el('button', {
    type: 'button',
    class: 'segmented__btn',
    onClick: () => setLang('de')
  }, 'Deutsch');
  const btnEn = el('button', {
    type: 'button',
    class: 'segmented__btn',
    onClick: () => setLang('en')
  }, 'English');
  const langToggle = el('div', { class: 'segmented', role: 'group' }, btnDe, btnEn);
  const copyEl = el('div', { class: 'legal-copy' });

  const dialog = el('dialog', {
    id: 'legal-dialog',
    class: 'legal-dialog',
    closedby: 'any',
    'aria-labelledby': titleId
  },
    el('div', { class: 'dialog-header' }, titleEl, closeIconBtn),
    el('div', { class: 'legal-dialog__toolbar' }, langToggle),
    copyEl,
    el('div', { class: 'dialog-actions' }, closeFooterBtn)
  );

  function setLang(lang) {
    currentLang = lang === 'en' ? 'en' : 'de';
    const data = LEGAL_CONTENT[currentLang];
    titleEl.textContent = data.title;
    closeIconBtn.setAttribute('aria-label', data.closeLabel);
    closeFooterBtn.textContent = data.closeBtn;
    langToggle.setAttribute('aria-label', data.langSwitchLabel);
    btnDe.classList.toggle('is-active', currentLang === 'de');
    btnDe.setAttribute('aria-pressed', String(currentLang === 'de'));
    btnEn.classList.toggle('is-active', currentLang === 'en');
    btnEn.setAttribute('aria-pressed', String(currentLang === 'en'));
    copyEl.setAttribute('lang', currentLang);
    copyEl.replaceChildren(
      ...data.sections.map((sec) =>
        el('section', { class: 'legal-section' },
          el('h2', {}, sec.heading),
          el('p', {}, ...sec.parts.map(renderLegalPart))
        )
      )
    );
  }

  attachClosedByFallback(dialog);
  dialog.addEventListener('close', () => {
    dialog.returnValue = '';
    dialog.remove();
  });

  setLang(currentLang);
  document.body.append(dialog);
  dialog.showModal();
}

export function bindLegalTrigger(buttonId = 'open-legal-btn') {
  const btn = document.getElementById(buttonId);
  if (!btn) return;
  btn.addEventListener('click', () => openLegalDialog('de'));
}
