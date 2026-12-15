// Self-hosted Popover/Dialog/Validation helpers (strict CSP, zero external requests)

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
  setTimeout(() => node.remove(), 2300);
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

export const TILE_COLORS = ['#4338CA', '#0F766E', '#D97706', '#BE123C', '#7C3AED', '#0369A1'];

// Persistent Toast Notifications (popover="manual")
let toastRegion = null;
let liveAnnouncer = null;
let toastCounter = 0;

function ensureToastRegion() {
  if (!toastRegion) {
    toastRegion = el('div', {
      class: 'toast-region',
      role: 'region',
      'aria-label': 'Benachrichtigungen'
    });
    document.body.append(toastRegion);
  }
  if (!liveAnnouncer) {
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

  const textSpan = el('span', {}, message);
  const closeBtn = el('button', {
    type: 'button',
    class: 'toast__close',
    popovertarget: toastId,
    popovertargetaction: 'hide',
    'aria-label': 'Schließen'
  }, '✕');

  const toast = el('div', {
    id: toastId,
    class: `toast ${variant === 'error' ? 'toast--error' : variant === 'success' ? 'toast--success' : ''}`,
    popover: 'manual'
  }, textSpan, closeBtn);

  toastRegion.append(toast);

  let timer = null;
  const scheduleHide = () => {
    clearTimeout(timer);
    if (durationMs <= 0) return;
    timer = setTimeout(() => {
      if (toast.contains(document.activeElement)) return;
      try { toast.hidePopover?.(); } catch {}
    }, durationMs);
  };

  toast.addEventListener('focusin', () => clearTimeout(timer));
  toast.addEventListener('focusout', () => {
    setTimeout(() => {
      if (!toast.contains(document.activeElement)) scheduleHide();
    }, 50);
  });

  toast.addEventListener('toggle', (e) => {
    if (e.newState === 'closed') {
      clearTimeout(timer);
      const hadFocus = toast.contains(document.activeElement);
      toast.remove();
      if (hadFocus) {
        const nextBtn = toastRegion.querySelector('.toast__close');
        if (nextBtn) nextBtn.focus();
        else if (priorFocus && priorFocus.isConnected) priorFocus.focus();
      }
    }
  });

  try {
    toast.showPopover?.();
  } catch {
    toast.classList.add(':popover-open');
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

export function promptDialog({
  title,
  body = '',
  label = 'Bezeichnung',
  hint = '2–80 Zeichen.',
  defaultValue = '',
  confirmLabel = 'Speichern',
  cancelLabel = 'Abbrechen',
  extraSelect = null
}) {
  return new Promise((resolve) => {
    const uid = Math.random().toString(36).slice(2, 8);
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
          el('span', { role: 'img', 'aria-label': 'Fehler' }, '⚠'),
          ' Bitte gib mindestens 2 Zeichen ein.'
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
