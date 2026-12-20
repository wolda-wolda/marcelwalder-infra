import {
  el,
  icon,
  brandMark,
  formatJoinCode,
  spawnFloatingReaction,
  SLIDE_TYPE_LABELS,
  showToast,
  confirmDialog,
  promptDialog,
  attachClosedByFallback,
  initFormValidation,
  bindLegalTrigger
} from './ui.js';

const SS_PIN = 'livequiz_host_pin';
const rootEl = document.getElementById('host-root');
const importDialog = document.getElementById('import-dialog');
const importForm = document.getElementById('import-form');
const importInput = document.getElementById('import-json-input');

attachClosedByFallback(importDialog);
initFormValidation(importDialog);
bindLegalTrigger();

document.getElementById('import-cancel-btn').addEventListener('click', () => importDialog.close());
importDialog.addEventListener('close', () => { importDialog.returnValue = ''; });

let hostPin = sessionStorage.getItem(SS_PIN) || '';
let socket = null;
let state = null;
let activeTab = 'live'; // 'live' | 'quizzes' | 'editor' | 'export'
let draftSlides = [];
let editorDirty = false;
let forceEditorSync = false;
let isSavingSlides = false;
let editorNewSlideType = 'poll';
let lastQuizId = null;

function makeSlideId() {
  const rand = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().slice(0, 8)
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return `slide-${rand}`;
}

function getBeamerUrl(slug, joinCode) {
  if (!slug || !joinCode) return '/beamer';
  return `/beamer/${encodeURIComponent(slug)}/${encodeURIComponent(joinCode)}`;
}

function syncEditorDirtyUi() {
  const sticky = document.getElementById('editor-sticky-save');
  if (sticky) sticky.hidden = !editorDirty;
  const toolbarSave = document.getElementById('editor-toolbar-save');
  if (toolbarSave) {
    toolbarSave.replaceChildren(...[
      icon('save', 16),
      el('span', {}, 'Änderungen speichern'),
      editorDirty ? el('span', { class: 'editor-dirty-dot', 'aria-hidden': 'true' }) : null
    ].filter(Boolean));
  }
}

function connectHost(pin) {
  if (socket) socket.disconnect();
  socket = io({
    transports: ['websocket', 'polling'],
    auth: { role: 'host', pin }
  });

  socket.on('auth:error', (err) => {
    sessionStorage.removeItem(SS_PIN);
    hostPin = '';
    showToast(err?.message || 'PIN ungültig', 'error');
    renderLogin();
  });

  socket.on('state:host', (nextState) => {
    const switchedQuiz = Boolean(lastQuizId && lastQuizId !== nextState.quizId);
    lastQuizId = nextState.quizId;
    state = nextState;
    if (socket?.auth) socket.auth.quizId = nextState.quizId;

    // While the Editor tab is mounted for the same quiz, NEVER replace draftSlides
    // without re-rendering (doing so would detach every mounted input closure from draftSlides).
    if (activeTab === 'editor' && !switchedQuiz && !forceEditorSync) {
      const playerPill = document.getElementById('host-player-pill');
      if (playerPill) {
        playerPill.textContent = `${nextState.playerCount} Teilnehmende (${nextState.connectedCount} aktiv)`;
      }
      return;
    }

    const shouldSyncEditor = !editorDirty || switchedQuiz || forceEditorSync;
    if (shouldSyncEditor) {
      draftSlides = structuredClone(nextState.slides || []);
      editorDirty = false;
    }
    forceEditorSync = false;
    renderHostApp();
  });

  socket.on('quiz:reaction', ({ emoji }) => {
    if (!state?.reactionsEnabled || state.quizLocked || !emoji) return;
    spawnFloatingReaction(emoji);
  });
}

function renderLogin() {
  const pinInput = el('input', {
    id: 'host-pin-input',
    type: 'password',
    class: 'input',
    required: true,
    minlength: 2,
    placeholder: 'Moderations-PIN eingeben',
    'data-error': 'host-pin-error'
  });

  const form = el('form', { novalidate: true },
    el('div', { class: 'field' },
      el('label', { for: 'host-pin-input' }, 'Moderations-PIN'),
      pinInput,
      el('div', { id: 'host-pin-error', class: 'error-msg' },
        icon('alert-triangle', 16),
        el('span', {}, 'Moderations-PIN eingeben')
      )
    ),
    el('button', { type: 'submit', class: 'btn btn--primary btn--full' }, 'Cockpit öffnen')
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    const candidate = pinInput.value.trim();
    const res = await fetch('/api/host/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: candidate })
    });
    if (!res.ok) {
      showToast('PIN stimmt nicht', 'error');
      return;
    }
    hostPin = candidate;
    sessionStorage.setItem(SS_PIN, hostPin);
    connectHost(hostPin);
  });

  rootEl.replaceChildren(
    el('div', { class: 'login-wrap panel stage-enter' },
      el('div', { class: 'brand login-wrap__brand' },
        brandMark(28),
        el('span', { class: 'brand-wordmark' }, 'Live Quiz'),
        el('span', { class: 'brand-sep', 'aria-hidden': 'true' }),
        el('span', { class: 'brand-context' }, 'Host-Studio')
      ),
      el('h1', { class: 'login-wrap__title' }, 'Anmelden'),
      el('p', { class: 'login-wrap__desc' }, 'Steuere Beamer, mehrere Quizze, Folien und Q&A in Echtzeit'),
      form
    )
  );
  initFormValidation(form);
}

function emitHost(event, payload = {}, okMsg = '') {
  socket.emit(event, { quizId: state?.quizId, ...payload }, (res) => {
    if (!res?.ok) showToast(res?.error || 'Aktion fehlgeschlagen', 'error');
    else if (okMsg) showToast(okMsg, 'success');
  });
}

function getNextStep(s) {
  if (!s || !s.isLive) {
    return {
      label: 'Sitzung starten',
      mobileLabel: 'Starten',
      variant: 'btn--teal',
      iconName: 'play',
      iconPos: 'left',
      disabled: false,
      run: () => emitHost('host:startSession', {}, 'Sitzung gestartet, Lobby ist live')
    };
  }
  const slides = s.slides || [];
  const idx = s.currentSlideIndex || 0;
  const slide = slides[idx] || null;
  const isScored = Boolean(slide && (slide.type === 'quiz' || slide.type === 'estimate'));
  const hasNextSlide = idx < slides.length - 1;
  const autoLb = s.autoLeaderboard !== false;
  const needsReveal = Boolean(slide && s.slidePhase !== 'revealed' && (isScored || s.hideResults));

  if (s.mode === 'lobby') {
    if (!slides.length) {
      return { label: 'Keine Folien', mobileLabel: 'Keine Folien', variant: '', disabled: true };
    }
    return {
      label: 'Folie 1 starten',
      mobileLabel: 'Folie 1',
      variant: 'btn--teal',
      iconName: 'play',
      iconPos: 'left',
      disabled: false,
      run: () => emitHost('host:startQuiz', {}, 'Quiz ab Folie 1 gestartet')
    };
  }

  if (s.mode === 'slide') {
    if (needsReveal) {
      return {
        label: isScored ? 'Auflösen und Punkte' : 'Ergebnisse zeigen',
        mobileLabel: isScored ? 'Auflösen' : 'Zeigen',
        variant: 'btn--teal',
        iconName: 'check',
        iconPos: 'left',
        disabled: false,
        run: () => emitHost('host:setPhase', { phase: 'revealed' })
      };
    }
    if (isScored && autoLb && hasNextSlide) {
      return {
        label: 'Zwischenstand zeigen',
        mobileLabel: 'Zwischenstand',
        variant: 'btn--primary',
        iconName: 'trophy',
        iconPos: 'left',
        disabled: false,
        run: () => emitHost('host:setMode', { mode: 'leaderboard' })
      };
    }
    if (hasNextSlide) {
      return {
        label: `Folie ${idx + 2}`,
        mobileLabel: `Folie ${idx + 2}`,
        variant: 'btn--primary',
        iconName: 'chevron-right',
        iconPos: 'right',
        disabled: false,
        run: () => emitHost('host:goToSlide', { index: idx + 1 })
      };
    }
    return {
      label: 'Siegerehrung zeigen',
      mobileLabel: 'Siegerehrung',
      variant: 'btn--primary',
      iconName: 'trophy',
      iconPos: 'left',
      disabled: false,
      run: () => emitHost('host:setMode', { mode: 'podium' })
    };
  }

  if (s.mode === 'leaderboard') {
    if (hasNextSlide) {
      return {
        label: `Folie ${idx + 2}`,
        mobileLabel: `Folie ${idx + 2}`,
        variant: 'btn--primary',
        iconName: 'chevron-right',
        iconPos: 'right',
        disabled: false,
        run: () => emitHost('host:goToSlide', { index: idx + 1 })
      };
    }
    return {
      label: 'Siegerehrung zeigen',
      mobileLabel: 'Siegerehrung',
      variant: 'btn--primary',
      iconName: 'trophy',
      iconPos: 'left',
      disabled: false,
      run: () => emitHost('host:setMode', { mode: 'podium' })
    };
  }

  return { label: 'Ende erreicht', mobileLabel: 'Ende', variant: '', disabled: true };
}

function getPrevStep(s) {
  if (!s || !s.isLive || s.mode === 'lobby') {
    return { label: 'Zurück', title: 'Bereits in der Lobby', disabled: true };
  }
  const idx = s.currentSlideIndex || 0;
  if (s.mode === 'podium' || s.mode === 'leaderboard') {
    return {
      label: 'Zurück',
      title: `Zurück zu Folie ${idx + 1}`,
      disabled: false,
      run: () => emitHost('host:setMode', { mode: 'slide' })
    };
  }
  if (idx > 0) {
    return {
      label: 'Zurück',
      title: `Zurück zu Folie ${idx}`,
      disabled: false,
      run: () => emitHost('host:goToSlide', { index: idx - 1 })
    };
  }
  return {
    label: 'Zurück',
    title: 'Zurück zur Lobby',
    disabled: false,
    run: () => emitHost('host:setMode', { mode: 'lobby' })
  };
}

function getStageContextLabel(s) {
  if (!s || !s.isLive) return 'Standby';
  if (s.mode === 'lobby') return 'Lobby';
  if (s.mode === 'leaderboard') return 'Zwischenstand';
  if (s.mode === 'podium') return 'Siegerehrung';
  const total = (s.slides || []).length;
  return `Folie ${(s.currentSlideIndex || 0) + 1} / ${total}`;
}

function renderStepButton(step, { small = false, mobile = false } = {}) {
  const text = mobile ? (step.mobileLabel || step.label) : step.label;
  const cls = ['btn', small ? 'btn--sm' : '', step.variant || ''].filter(Boolean).join(' ');
  const glyph = step.iconName ? icon(step.iconName, 16) : null;
  return el('button', {
    type: 'button',
    class: cls,
    disabled: Boolean(step.disabled),
    title: step.title || text,
    onClick: () => step.run?.()
  }, step.iconPos === 'right' ? [text, glyph] : [glyph, text]);
}

function validateDraftSlides(slides) {
  if (!Array.isArray(slides) || !slides.length) {
    return { ok: false, slideId: null, message: 'Mindestens eine Folie muss vorhanden sein' };
  }
  for (let i = 0; i < slides.length; i += 1) {
    const s = slides[i];
    const num = i + 1;
    if (!String(s?.title || '').trim()) {
      return { ok: false, slideId: s?.id || null, message: `Folie ${num}: Frage / Überschrift darf nicht leer sein` };
    }
    if (s.type === 'poll' || s.type === 'quiz') {
      const maxOpts = s.type === 'quiz' ? 6 : 10;
      const opts = (s.options || []).map((o) => String(o).trim()).filter(Boolean);
      if (opts.length < 2) {
        return { ok: false, slideId: s.id, message: `Folie ${num}: Mindestens 2 Antwortoptionen eingeben` };
      }
      if (opts.length > maxOpts) {
        return { ok: false, slideId: s.id, message: `Folie ${num}: Maximal ${maxOpts} Antwortoptionen erlaubt (aktuell ${opts.length})` };
      }
    } else if (s.type === 'ranking') {
      const items = (s.items || []).map((it) => String(it).trim()).filter(Boolean);
      if (items.length < 2) {
        return { ok: false, slideId: s.id, message: `Folie ${num}: Mindestens 2 Auswahlpunkte eingeben` };
      }
      if (items.length > 10) {
        return { ok: false, slideId: s.id, message: `Folie ${num}: Maximal 10 Auswahlpunkte erlaubt (aktuell ${items.length})` };
      }
    } else if (s.type === 'scale') {
      const stmts = (s.statements || []).map((st) => String(st).trim()).filter(Boolean);
      if (stmts.length < 1) {
        return { ok: false, slideId: s.id, message: `Folie ${num}: Mindestens 1 Aussage eingeben` };
      }
      if (stmts.length > 6) {
        return { ok: false, slideId: s.id, message: `Folie ${num}: Maximal 6 Aussagen erlaubt (aktuell ${stmts.length})` };
      }
    } else if (s.type === 'estimate') {
      if (!(Number(s.max) > Number(s.min))) {
        return { ok: false, slideId: s.id, message: `Folie ${num}: Maximum muss größer als Minimum sein` };
      }
    }
  }
  return { ok: true };
}

function saveEditorSlides() {
  if (isSavingSlides) return;
  const check = validateDraftSlides(draftSlides);
  if (!check.ok) {
    showToast(check.message, 'error');
    if (check.slideId) {
      const card = document.querySelector(`.editor-card[data-slide-id="${CSS.escape(check.slideId)}"]`);
      card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    return;
  }
  isSavingSlides = true;
  const payloadSlides = structuredClone(draftSlides);
  socket.emit('host:saveSlides', { quizId: state?.quizId, slides: payloadSlides }, (res) => {
    isSavingSlides = false;
    if (!res?.ok) {
      showToast(res?.error || 'Folien konnten nicht gespeichert werden', 'error');
      return;
    }
    const scrollY = window.scrollY;
    draftSlides = structuredClone(res.slides || state?.slides || payloadSlides);
    editorDirty = false;
    forceEditorSync = false;
    renderHostApp();
    window.scrollTo(0, scrollY);
    showToast('Folien gespeichert', 'success');
  });
}

importForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!importForm.reportValidity()) return;
  try {
    const parsed = JSON.parse(importInput.value);
    const res = await fetch(`/api/host/deck?quizId=${encodeURIComponent(state.quizId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-host-pin': hostPin },
      body: JSON.stringify({ slides: parsed })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Import fehlgeschlagen');
    editorDirty = false;
    forceEditorSync = true;
    if (Array.isArray(data?.slides)) {
      draftSlides = structuredClone(data.slides);
    }
    importDialog.close();
    renderHostApp();
    showToast('Folien-Deck importiert', 'success');
  } catch (err) {
    showToast(err.message || 'Ungültiges JSON', 'error');
  }
});

async function downloadExport(endpoint, filename) {
  try {
    const sep = endpoint.includes('?') ? '&' : '?';
    const res = await fetch(`${endpoint}${sep}quizId=${encodeURIComponent(state.quizId)}`, {
      headers: { 'x-host-pin': hostPin }
    });
    if (!res.ok) throw new Error('Download fehlgeschlagen');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`${filename} heruntergeladen`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function buildLiveTab() {
  const slide = state.currentSlide;
  const agg = state.currentAggregate || {};
  const countsMap = state.responseCountsBySlide || {};
  const respCount = agg.responseCount || 0;
  const activeCount = Math.max(state.connectedCount || 0, state.playerCount || 0);
  const respPct = activeCount > 0 ? Math.min(100, Math.round((respCount / activeCount) * 100)) : 0;

  const revealedSet = new Set(state.revealedSlideIds || []);
  const slideNav = el('aside', { class: 'panel slide-deck-panel', 'aria-label': 'Folien-Ablauf' },
    el('div', { class: 'panel-head panel-head--tight' },
      el('h2', { class: 'panel-title' }, 'Folien-Ablauf'),
      el('span', { class: 'panel-count' }, `${state.slides.length} Folien`)
    ),
    el('div', { class: 'slide-nav-list' },
      ...state.slides.map((s, idx) => {
        const isCurrent = state.mode === 'slide' && state.currentSlideIndex === idx;
        const isRevealed = revealedSet.has(s.id);
        return el('button', {
          type: 'button',
          class: `slide-nav-item ${isCurrent ? 'is-active' : ''}`,
          'aria-current': isCurrent ? 'step' : null,
          onClick: () => emitHost('host:goToSlide', { index: idx })
        },
          el('div', { class: 'slide-nav-item__top' },
            el('span', { class: 'slide-nav-item__meta' },
              el('span', { class: 'slide-nav-item__index' }, String(idx + 1).padStart(2, '0')),
              el('span', {}, SLIDE_TYPE_LABELS[s.type] || s.type)
            ),
            el('span', { class: 'slide-nav-item__stats' },
              el('span', {}, `${countsMap[s.id] || 0}`),
              isRevealed ? icon('check', 14, { className: 'slide-nav-item__check', label: 'Aufgelöst' }) : null
            )
          ),
          el('span', { class: 'slide-nav-item__title' }, s.title)
        );
      })
    )
  );

  const stageControls = el('section', { class: 'panel' },
    el('div', { class: 'panel-head panel-head--tight' },
      el('h2', { class: 'panel-title' }, 'Bühnen-Steuerung'),
      el('div', { class: 'meta-row meta-row--divided shortcut-bar', 'aria-label': 'Tastenkürzel' },
        el('span', { class: 'meta-item shortcut-item' },
          el('kbd', { class: 'kbd', 'aria-label': 'Pfeiltaste links' }, icon('arrow-left', 12)),
          el('kbd', { class: 'kbd', 'aria-label': 'Pfeiltaste rechts' }, icon('arrow-right', 12)),
          el('span', {}, 'Regie-Schritt')
        ),
        el('span', { class: 'meta-item shortcut-item' },
          el('kbd', { class: 'kbd' }, 'Leertaste'),
          el('span', {}, 'Auflösen')
        )
      )
    ),

    el('div', { class: 'control-group' },
      el('span', { class: 'control-group__label' }, 'Sitzung und Beamer-Ansicht'),
      state.isLive
        ? el('div', { class: 'session-strip' },
            (() => {
              const prevStep = getPrevStep(state);
              const nextStep = getNextStep(state);
              return el('div', { class: 'stepper-bar', role: 'group', 'aria-label': 'Regie-Stepper' },
                el('div', { class: 'stepper-bar__actions' },
                  el('button', {
                    type: 'button',
                    class: 'btn btn--sm',
                    disabled: Boolean(prevStep.disabled),
                    title: prevStep.title,
                    onClick: () => prevStep.run?.()
                  }, icon('chevron-left', 16), prevStep.label),
                  renderStepButton(nextStep)
                ),
                el('span', { class: 'stepper-bar__meta' }, getStageContextLabel(state))
              );
            })(),
            el('div', { class: 'segmented', role: 'group', 'aria-label': 'Beamer-Ansicht' },
              [
                { id: 'lobby', label: 'Lobby und Code' },
                { id: 'slide', label: 'Aktive Folie' },
                { id: 'leaderboard', label: 'Zwischenstand' },
                { id: 'podium', label: 'Siegerehrung' }
              ].map((m) =>
                el('button', {
                  type: 'button',
                  class: `segmented__btn ${state.mode === m.id ? 'is-active is-active--accent' : ''}`,
                  'aria-pressed': String(state.mode === m.id),
                  onClick: () => emitHost('host:setMode', { mode: m.id })
                }, m.label)
              )
            ),
            el('div', { class: 'control-bar' },
              el('button', {
                type: 'button',
                class: `btn btn--sm ${state.quizLocked ? 'btn--danger' : ''}`,
                onClick: () => emitHost('host:toggleOption', { option: 'quizLocked', value: !state.quizLocked }, state.quizLocked ? 'Quiz fortgesetzt' : 'Quiz pausiert')
              }, icon(state.quizLocked ? 'play' : 'pause', 16), state.quizLocked ? 'Quiz fortsetzen' : 'Quiz pausieren'),
              el('button', {
                type: 'button',
                class: 'btn btn--sm',
                onClick: async () => {
                  const ok = await confirmDialog({
                    title: 'Quiz neu starten?',
                    body: 'Alle Antworten und Punkte werden zurückgesetzt und das Quiz kehrt in die Lobby zurück. Alle angemeldeten Teilnehmenden bleiben im Raum.',
                    confirmLabel: 'Neu starten',
                    danger: true
                  });
                  if (ok) emitHost('host:restartQuiz', { keepPlayers: true, clearQa: false }, 'Quiz neu gestartet');
                }
              }, icon('rotate-ccw', 16), 'Neu starten'),
              el('button', {
                type: 'button',
                class: 'btn btn--sm btn--danger-subtle',
                onClick: async () => {
                  const ok = await confirmDialog({
                    title: 'Sitzung beenden?',
                    body: 'Die Live-Teilnahme wird für alle geschlossen, der aktuelle Raum-Code verfällt und der Beamer wechselt zurück in den Standby. Ergebnisse und Q&A bleiben für den Export gespeichert.',
                    confirmLabel: 'Sitzung beenden',
                    danger: true
                  });
                  if (ok) emitHost('host:stopSession', {}, 'Sitzung beendet');
                }
              }, icon('stop', 16), 'Sitzung beenden')
            )
          )
        : el('div', { class: 'session-strip' },
            el('div', { class: 'status-banner' },
              icon('radio', 16),
              el('span', {}, 'Dieses Quiz ist im Standby. Raum-Code, QR-Code und Folien erscheinen erst nach dem Start.')
            ),
            el('div', { class: 'control-bar' },
              el('button', {
                type: 'button',
                class: 'btn btn--teal',
                onClick: () => emitHost('host:startSession', {}, 'Sitzung gestartet, Lobby ist live')
              }, icon('play', 16), 'Sitzung starten')
            )
          )
    ),

    slide
      ? el('div', { class: 'control-group' },
          el('span', { class: 'control-group__label' }, 'Aktuelle Folie'),
          el('div', { class: 'stage-status-row' },
            el('div', { class: 'stage-status-badges' },
              el('div', { class: 'meta-row meta-row--divided' },
                el('span', { class: 'meta-item mono' }, `Folie ${state.currentSlideIndex + 1} / ${state.slides.length}`),
                el('span', { class: 'meta-item' }, SLIDE_TYPE_LABELS[slide.type] || slide.type)
              ),
              el('span', { class: `badge ${state.slidePhase === 'open' ? 'badge--teal' : (state.slidePhase === 'locked' ? 'badge--warn' : 'badge--accent')}` },
                state.slidePhase === 'open' ? 'Offen' : (state.slidePhase === 'locked' ? 'Gesperrt' : 'Aufgelöst')
              ),
              state.quizLocked
                ? el('span', { class: 'badge badge--warn' }, icon('pause', 14), 'Pausiert')
                : null
            ),
            el('span', { class: 'stage-response-count' }, `${respCount} / ${activeCount} Antworten (${respPct} %)`)
          ),
          el('div', { class: 'progress-track' },
            el('div', { class: 'progress-fill', style: { width: `${respPct}%` } })
          ),
          el('h3', { class: 'stage-slide-title' }, slide.title),
          slide.type === 'quiz'
            ? el('div', { class: 'host-answer-note' },
                icon('eye', 16),
                el('span', {}, 'Richtige Antwort (nur Host): '),
                el('strong', {}, slide.options[slide.correctIndex] || '–')
              )
            : (slide.type === 'estimate'
                ? el('div', { class: 'host-answer-note' },
                    icon('eye', 16),
                    el('span', {}, 'Zielwert (nur Host): '),
                    el('strong', { class: 'mono' }, `${slide.correctValue}${slide.unit ? ` ${slide.unit}` : ''}`)
                  )
                : null),
          el('div', { class: 'control-split' },
            el('div', { class: 'control-bar' },
              el('div', { class: 'segmented', role: 'group', 'aria-label': 'Folien-Status' },
                el('button', {
                  type: 'button',
                  class: `segmented__btn ${state.slidePhase === 'open' ? 'is-active' : ''}`,
                  'aria-pressed': String(state.slidePhase === 'open'),
                  onClick: () => emitHost('host:setPhase', { phase: 'open' })
                }, 'Offen'),
                el('button', {
                  type: 'button',
                  class: `segmented__btn ${state.slidePhase === 'locked' ? 'is-active is-active--warn' : ''}`,
                  'aria-pressed': String(state.slidePhase === 'locked'),
                  onClick: () => emitHost('host:setPhase', { phase: 'locked' })
                }, icon('lock', 16), 'Sperren'),
                el('button', {
                  type: 'button',
                  class: `segmented__btn ${state.slidePhase === 'revealed' ? 'is-active is-active--teal' : ''}`,
                  'aria-pressed': String(state.slidePhase === 'revealed'),
                  onClick: () => emitHost('host:setPhase', { phase: 'revealed' })
                }, icon('check', 16), 'Auflösen')
              ),
              (slide.type === 'quiz' || slide.type === 'estimate')
                ? el('button', {
                    type: 'button',
                    class: 'btn btn--sm',
                    onClick: () => emitHost('host:extendTimer', { seconds: 10 })
                  }, icon('clock', 16), '+10 Sek.')
                : null
            ),
            el('button', {
              type: 'button',
              class: 'btn btn--sm btn--ghost',
              onClick: async () => {
                const ok = await confirmDialog({
                  title: 'Antworten dieser Folie löschen?',
                  body: `Alle bisherigen Stimmen zu „${slide.title}“ werden geleert und die Folie neu geöffnet.`,
                  confirmLabel: 'Folie zurücksetzen',
                  danger: true
                });
                if (ok) emitHost('host:resetCurrentSlide', {}, 'Folie zurückgesetzt');
              }
            }, icon('rotate-ccw', 16), 'Folie zurücksetzen')
          )
        )
      : null,

    el('div', { class: 'control-group' },
      el('span', { class: 'control-group__label' }, 'Beamer- und Raum-Optionen'),
      el('div', { class: 'option-grid' },
        [
          {
            key: 'showQrOverlay',
            title: 'QR-Code auf Beamer',
            desc: 'Zeigt QR und Raum-Code in der Ecke'
          },
          {
            key: 'hideResults',
            title: 'Ergebnisse verbergen',
            desc: 'Blendet Balken und Beiträge bis zur Auflösung aus'
          },
          {
            key: 'autoLeaderboard',
            title: 'Zwischenstand nach Punkten',
            desc: 'Zeigt im Weiter-Flow nach Quiz- und Schätzfragen den Zwischenstand'
          },
          {
            key: 'reactionsEnabled',
            title: 'Live-Reaktionen',
            desc: 'Erlaubt Reaktionen auf allen Geräten'
          },
          {
            key: 'allowAnytimeQa',
            title: 'Q&A jederzeit offen',
            desc: 'Ideenwand auch außerhalb der Q&A-Folie nutzbar'
          },
          {
            key: 'joinLocked',
            title: 'Beitritt sperren',
            desc: 'Blockiert neue Anmeldungen, aktive bleiben drin',
            warn: true
          }
        ].map((opt) =>
          el('label', { class: 'option-row' },
            el('span', { class: 'option-row__text' },
              el('span', { class: 'option-row__title' }, opt.title),
              el('span', { class: 'option-row__desc' }, opt.desc)
            ),
            el('input', {
              type: 'checkbox',
              role: 'switch',
              class: `toggle-switch ${opt.warn ? 'toggle-switch--warn' : ''}`,
              checked: Boolean(state[opt.key]),
              onChange: (e) => emitHost('host:toggleOption', { option: opt.key, value: e.target.checked })
            })
          )
        )
      )
    )
  );

  const qaModeration = el('section', { class: 'panel' },
    el('div', { class: 'panel-head panel-head--tight' },
      el('h2', { class: 'panel-title' }, 'Q&A und Ideenwand moderieren'),
      el('span', { class: 'panel-count' }, `${state.qaItems.length} Einträge`)
    ),
    state.qaItems.length
      ? el('div', { class: 'qa-mod-list' },
          ...state.qaItems.map((q) =>
            el('div', { class: `qa-mod-item ${q.hidden ? 'is-hidden' : ''}` },
              el('div', { class: 'qa-mod-item__head' },
                el('div', { class: 'meta-row meta-row--divided' },
                  el('span', { class: 'meta-item qa-mod-item__author' }, q.author),
                  el('span', { class: 'meta-item mono' }, icon('chevron-up', 14), `${q.upvoteCount}`),
                  q.hidden ? el('span', { class: 'badge' }, 'Ausgeblendet') : null
                ),
                el('div', { class: 'control-bar' },
                  el('button', {
                    type: 'button',
                    class: `btn btn--sm ${q.pinned ? 'btn--primary' : ''}`,
                    onClick: () => emitHost('host:moderateQa', { qaId: q.id, action: 'togglePin' })
                  }, icon('pin', 16), q.pinned ? 'Angepinnt' : 'Anpinnen'),
                  el('button', {
                    type: 'button',
                    class: `btn btn--sm ${q.answered ? 'btn--teal' : ''}`,
                    onClick: () => emitHost('host:moderateQa', { qaId: q.id, action: 'toggleAnswered' })
                  }, icon('check', 16), q.answered ? 'Erledigt' : 'Beantwortet'),
                  el('button', {
                    type: 'button',
                    class: 'btn btn--sm',
                    onClick: () => emitHost('host:moderateQa', { qaId: q.id, action: 'toggleHidden' })
                  }, icon(q.hidden ? 'eye' : 'eye-off', 16), q.hidden ? 'Einblenden' : 'Ausblenden'),
                  el('button', {
                    type: 'button',
                    class: 'btn btn--sm btn--danger-subtle',
                    onClick: async () => {
                      const ok = await confirmDialog({
                        title: 'Q&A-Beitrag löschen?',
                        body: 'Dieser Beitrag wird dauerhaft entfernt.',
                        confirmLabel: 'Löschen',
                        danger: true
                      });
                      if (ok) emitHost('host:moderateQa', { qaId: q.id, action: 'delete' }, 'Beitrag gelöscht');
                    }
                  }, icon('trash', 16), 'Löschen')
                )
              ),
              el('p', { class: 'qa-mod-item__text' }, q.text)
            )
          )
        )
      : el('p', { class: 'hint' }, 'Noch keine Fragen oder Vorschläge eingegangen')
  );

  const rosterCard = el('section', { class: 'panel' },
    el('div', { class: 'panel-head panel-head--tight' },
      el('div', { class: 'meta-row' },
        el('h2', { class: 'panel-title' }, 'Teilnehmende'),
        el('span', { class: 'panel-count' }, `${state.leaderboard.length}`)
      ),
      state.leaderboard.length
        ? el('button', {
            type: 'button',
            class: 'btn btn--sm btn--danger-subtle',
            onClick: async () => {
              const ok = await confirmDialog({
                title: 'Alle Teilnehmenden entfernen?',
                body: 'Alle angemeldeten Personen und ihre Antworten in diesem Quiz werden entfernt. Folien und Q&A bleiben erhalten.',
                confirmLabel: 'Alle entfernen',
                danger: true
              });
              if (ok) emitHost('host:clearAllPlayers', {}, 'Alle Teilnehmenden entfernt');
            }
          }, icon('trash', 16), 'Alle entfernen')
        : null
    ),
    state.leaderboard.length
      ? el('div', { class: 'roster-list' },
          ...state.leaderboard.map((p) =>
            el('div', { class: 'roster-row' },
              el('span', { class: 'roster-row__left' },
                el('span', { class: `live-dot ${p.connected ? 'is-online' : ''}`, title: p.connected ? 'Verbunden' : 'Getrennt' }),
                el('span', { class: 'roster-row__rank' }, `${p.rank}`),
                el('span', { class: 'roster-row__name' }, p.name)
              ),
              el('span', { class: 'roster-row__right' },
                el('span', { class: 'roster-row__score' }, `${p.score} Pkt.`),
                el('button', {
                  type: 'button',
                  class: 'btn btn--sm btn--ghost',
                  onClick: async () => {
                    const ok = await confirmDialog({
                      title: 'Teilnehmende Person entfernen?',
                      body: `„${p.name}“ und alle Antworten dieser Person in diesem Quiz werden entfernt.`,
                      confirmLabel: 'Entfernen',
                      danger: true
                    });
                    if (ok) emitHost('host:kickPlayer', { playerId: p.id }, `${p.name} entfernt`);
                  }
                }, 'Entfernen')
              )
            )
          )
        )
      : el('p', { class: 'hint' }, 'Noch keine Personen beigetreten')
  );

  return el('div', { class: 'host-grid' }, slideNav, el('div', { class: 'host-main-col' }, stageControls, qaModeration, rosterCard));
}

function buildQuizzesTab() {
  const quizzes = state.quizzes || [];
  const topBar = el('div', { class: 'panel quizzes-topbar' },
    el('div', {},
      el('h2', { class: 'panel-title' }, 'Quizze und Räume verwalten'),
      el('p', { class: 'panel-subtitle' },
        'Alle Quizze starten im Standby. Erst nach dem Start öffnet sich die Lobby über den 6-stelligen Code.'
      )
    ),
    el('button', {
      type: 'button',
      class: 'btn btn--primary',
      onClick: async () => {
        const res = await promptDialog({
          title: 'Neues Quiz erstellen',
          body: 'Wähle einen Titel und eine Startvorlage.',
          label: 'Quiz-Titel',
          hint: 'z. B. Sommerfest-Pubquiz, Team-Workshop oder Vortrag',
          defaultValue: '',
          confirmLabel: 'Quiz anlegen',
          extraSelect: {
            label: 'Vorlage',
            options: [
              { value: 'blank', label: 'Leeres Starter-Quiz (2 Folien)' },
              { value: 'demo', label: 'Demo-Vorlage (alle 8 Fragetypen)' }
            ]
          }
        });
        if (res) {
          emitHost('host:createQuiz', { title: res.value, template: res.extra || 'blank' }, 'Neues Quiz erstellt');
        }
      }
    }, icon('plus', 16), 'Neues Quiz erstellen')
  );

  const cards = quizzes.map((q) => {
    const isSelected = q.id === state.quizId;
    const joinUrl = `${window.location.origin}/`;
    const beamerUrl = `${window.location.origin}${getBeamerUrl(q.slug, q.joinCode)}`;

    return el('article', {
      class: `panel quiz-card ${isSelected ? 'is-selected' : ''}`
    },
      el('div', {},
        el('div', { class: 'quiz-card__status' },
          q.isLive
            ? el('span', { class: 'badge badge--teal' }, el('span', { class: 'live-dot is-live' }), 'Live')
            : el('span', { class: 'badge' }, 'Standby'),
          q.joinCode ? el('span', { class: 'code-badge' }, formatJoinCode(q.joinCode)) : null,
          isSelected ? el('span', { class: 'badge badge--accent' }, 'Im Cockpit gewählt') : null
        ),
        el('h3', { class: 'quiz-card__title' }, q.title),
        el('div', { class: 'meta-row meta-row--divided' },
          el('span', { class: 'meta-item tabular' }, `${q.slideCount} Folien`),
          el('span', { class: 'meta-item tabular' }, `${q.playerCount} Teilnehmende (${q.connectedCount} aktiv)`),
          el('span', { class: 'meta-item tabular' }, `${q.qaCount} Q&A`)
        )
      ),
      el('div', { class: 'quiz-card__actions' },
        el('div', { class: 'control-bar' },
          !isSelected
            ? el('button', {
                type: 'button',
                class: 'btn btn--sm btn--primary',
                onClick: () => emitHost('host:selectQuiz', { quizId: q.id })
              }, 'Auswählen')
            : null,
          !q.isLive
            ? el('button', {
                type: 'button',
                class: 'btn btn--sm btn--teal',
                onClick: () => emitHost('host:startSession', { quizId: q.id }, `„${q.title}“ gestartet`)
              }, icon('play', 16), 'Starten')
            : el('button', {
                type: 'button',
                class: 'btn btn--sm btn--danger-subtle',
                onClick: async () => {
                  const ok = await confirmDialog({
                    title: 'Sitzung beenden?',
                    body: `„${q.title}“ wird beendet, der alte Code verfällt und der Beamer wechselt in den Standby.`,
                    confirmLabel: 'Beenden',
                    danger: true
                  });
                  if (ok) emitHost('host:stopSession', { quizId: q.id }, `„${q.title}“ beendet`);
                }
              }, icon('stop', 16), 'Beenden'),
          el('a', { href: beamerUrl, target: '_blank', rel: 'noopener', class: 'btn btn--sm' }, 'Beamer', icon('external-link', 16))
        ),
        el('div', { class: 'control-bar' },
          el('button', {
            type: 'button',
            class: 'btn btn--sm btn--ghost',
            onClick: async () => {
              await navigator.clipboard?.writeText(joinUrl).catch(() => {});
              showToast(`Teilnahme-Link kopiert: ${joinUrl}`, 'info');
            }
          }, icon('copy', 16), 'Link'),
          el('button', {
            type: 'button',
            class: 'btn btn--sm btn--ghost',
            onClick: async () => {
              if (q.joinCode) await navigator.clipboard?.writeText(q.joinCode).catch(() => {});
              showToast(`Raum-Code kopiert: ${formatJoinCode(q.joinCode)}`, 'info');
            }
          }, icon('copy', 16), 'Code'),
          el('button', {
            type: 'button',
            class: 'btn btn--sm btn--ghost',
            onClick: () => emitHost('host:regenerateCode', { quizId: q.id }, 'Neuer Raum-Code generiert')
          }, icon('refresh', 16), 'Code erneuern'),
          el('button', {
            type: 'button',
            class: 'btn btn--sm btn--ghost',
            onClick: async () => {
              const res = await promptDialog({
                title: 'Quiz umbenennen',
                label: 'Neuer Titel',
                defaultValue: q.title,
                confirmLabel: 'Umbenennen'
              });
              if (res) emitHost('host:renameQuiz', { quizId: q.id, title: res.value }, 'Titel aktualisiert');
            }
          }, icon('edit', 16), 'Umbenennen'),
          el('button', {
            type: 'button',
            class: 'btn btn--sm btn--ghost',
            onClick: () => emitHost('host:duplicateQuiz', { quizId: q.id }, 'Quiz dupliziert')
          }, icon('layers', 16), 'Duplizieren'),
          quizzes.length > 1
            ? el('button', {
                type: 'button',
                class: 'btn btn--sm btn--danger-subtle',
                onClick: async () => {
                  const ok = await confirmDialog({
                    title: 'Quiz endgültig löschen?',
                    body: `Das Quiz „${q.title}“ inkl. aller Folien, Antworten und Q&A-Einträge wird dauerhaft gelöscht.`,
                    confirmLabel: 'Löschen',
                    danger: true
                  });
                  if (ok) emitHost('host:deleteQuiz', { quizId: q.id }, 'Quiz gelöscht');
                }
              }, icon('trash', 16), 'Löschen')
            : null
        )
      )
    );
  });

  return el('div', {}, topBar, el('div', { class: 'quiz-card-grid' }, ...cards));
}

function createEmptySlide(type) {
  const id = makeSlideId();
  if (type === 'quiz') {
    return {
      id,
      type: 'quiz',
      title: 'Neue Quizfrage',
      subtitle: '',
      options: ['Antwort A', 'Antwort B', 'Antwort C', 'Antwort D'],
      correctIndex: 0,
      durationSec: 25,
      explanation: ''
    };
  }
  if (type === 'estimate') {
    return { id, type: 'estimate', title: 'Neue Schätzfrage', subtitle: '', min: 0, max: 1000, step: 10, correctValue: 500, unit: '', durationSec: 25, explanation: '' };
  }
  if (type === 'wordcloud') {
    return { id, type: 'wordcloud', title: 'Neue Wortwolke', subtitle: '', maxEntriesPerPlayer: 3, placeholder: 'Dein Begriff' };
  }
  if (type === 'ranking') {
    return { id, type: 'ranking', title: 'Neues Prioritäten-Ranking', subtitle: '', items: ['Punkt 1', 'Punkt 2', 'Punkt 3'], maxSelect: 3 };
  }
  if (type === 'scale') {
    return { id, type: 'scale', title: 'Neue Skala-Bewertung', subtitle: '', statements: ['Aussage 1', 'Aussage 2'], minLabel: '1 = Trifft gar nicht zu', maxLabel: '5 = Trifft voll zu', maxScale: 5 };
  }
  if (type === 'open') {
    return { id, type: 'open', title: 'Offene Karten-Abfrage', subtitle: '', placeholder: 'Deine Gedanken', maxLength: 200 };
  }
  if (type === 'qa') {
    return { id, type: 'qa', title: 'Offenes Q&A und Ideenwand', subtitle: '', placeholder: 'Frage oder Vorschlag' };
  }
  return { id, type: 'poll', title: 'Neue Umfrage', subtitle: '', allowMultiple: false, options: ['Option 1', 'Option 2', 'Option 3'] };
}

function buildEditorTab() {
  const newTypeSelect = el('select', {
    class: 'input editor-type-select',
    'aria-label': 'Folientyp zum Hinzufügen',
    onChange: (e) => { editorNewSlideType = e.target.value; }
  },
    ...Object.entries(SLIDE_TYPE_LABELS).map(([k, label]) =>
      el('option', { value: k, selected: k === editorNewSlideType }, label)
    )
  );
  newTypeSelect.value = editorNewSlideType;

  const setNumIfValid = (rawVal, setter) => {
    if (rawVal === '') return;
    const n = Number(rawVal);
    if (Number.isFinite(n)) setter(n);
  };

  const toolbar = el('div', { class: 'panel editor-toolbar' },
    el('div', { class: 'control-bar' },
      newTypeSelect,
      el('button', {
        type: 'button',
        class: 'btn btn--sm btn--teal',
        onClick: () => {
          const added = createEmptySlide(newTypeSelect.value);
          draftSlides.push(added);
          editorDirty = true;
          renderHostApp();
          const card = document.querySelector(`.editor-card[data-slide-id="${CSS.escape(added.id)}"]`);
          if (card) {
            card.scrollIntoView({ behavior: 'smooth', block: 'center' });
            card.querySelector('input[type="text"]')?.focus();
          }
        }
      }, icon('plus', 16), 'Folie hinzufügen')
    ),
    el('div', { class: 'control-bar' },
      el('button', {
        type: 'button',
        class: 'btn btn--sm',
        onClick: () => downloadExport('/api/host/deck.json', `${state.quizSlug}-deck.json`)
      }, icon('download', 16), 'JSON exportieren'),
      el('button', {
        type: 'button',
        class: 'btn btn--sm',
        onClick: () => {
          importInput.value = JSON.stringify(draftSlides, null, 2);
          importDialog.showModal();
        }
      }, icon('upload', 16), 'JSON importieren'),
      el('button', {
        type: 'button',
        class: 'btn btn--sm',
        onClick: async () => {
          const ok = await confirmDialog({
            title: 'Demo-Folien laden?',
            body: 'Alle Folien dieses Quiz werden durch die 8 allgemeinen Demo-Folien mit allen Fragetypen ersetzt.',
            confirmLabel: 'Vorlage laden',
            danger: true
          });
          if (ok) {
            editorDirty = false;
            forceEditorSync = true;
            emitHost('host:resetDefaultSlides', {}, 'Demo-Vorlage geladen');
          }
        }
      }, icon('rotate-ccw', 16), 'Demo-Vorlage'),
      el('button', {
        id: 'editor-toolbar-save',
        type: 'button',
        class: 'btn btn--sm btn--primary',
        onClick: saveEditorSlides
      },
        icon('save', 16),
        el('span', {}, 'Änderungen speichern'),
        editorDirty ? el('span', { class: 'editor-dirty-dot', 'aria-hidden': 'true' }) : null
      )
    )
  );

  const cards = draftSlides.map((slide, idx) => {
    const fid = (name) => `ed-${idx}-${name}`;
    const markDirty = () => {
      editorDirty = true;
      syncEditorDirtyUi();
    };

    const titleIn = el('input', {
      id: fid('title'),
      type: 'text',
      class: 'input',
      value: slide.title,
      onInput: (e) => { slide.title = e.target.value; markDirty(); }
    });
    const subIn = el('input', {
      id: fid('subtitle'),
      type: 'text',
      class: 'input',
      value: slide.subtitle || '',
      onInput: (e) => { slide.subtitle = e.target.value; markDirty(); }
    });

    const extraFields = [];
    if (slide.type === 'poll' || slide.type === 'quiz') {
      const maxOpts = slide.type === 'quiz' ? 6 : 10;
      const optHint = el('span', { class: 'hint' });
      const updateOptHint = () => {
        const len = (slide.options || []).length;
        optHint.textContent = len < 2
          ? 'Mindestens 2 Optionen nötig (aktuell unter Minimum)'
          : (len > maxOpts
              ? `Maximal ${maxOpts} Optionen werden gespeichert (aktuell ${len})`
              : `${len} / ${maxOpts} Optionen aktiv`);
        optHint.style.color = len < 2 || len > maxOpts ? 'var(--danger-ink)' : '';
      };

      let rebuildCorrectSelect = () => {};

      const optArea = el('textarea', {
        id: fid('options'),
        class: 'input',
        rows: 4,
        onInput: (e) => {
          slide.options = e.target.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
          updateOptHint();
          rebuildCorrectSelect();
          markDirty();
        }
      });
      optArea.value = (slide.options || []).join('\n');
      updateOptHint();

      extraFields.push(el('div', { class: 'field' },
        el('label', { for: fid('options') }, `Antwortoptionen (2 bis ${maxOpts}, eine pro Zeile)`),
        optArea,
        optHint
      ));

      if (slide.type === 'poll') {
        extraFields.push(
          el('label', { class: 'editor-checkbox-row', for: fid('allow-multiple') },
            el('input', {
              id: fid('allow-multiple'),
              type: 'checkbox',
              checked: Boolean(slide.allowMultiple),
              onChange: (e) => { slide.allowMultiple = e.target.checked; markDirty(); }
            }),
            'Mehrfachauswahl erlauben'
          )
        );
      }

      if (slide.type === 'quiz') {
        const correctSelect = el('select', {
          id: fid('correct'),
          class: 'input',
          onChange: (e) => {
            slide.correctIndex = Number(e.target.value) || 0;
            markDirty();
          }
        });

        rebuildCorrectSelect = () => {
          const opts = (slide.options || []).slice(0, 6);
          if (!opts.length) {
            slide.correctIndex = 0;
            correctSelect.replaceChildren(el('option', { value: 0 }, 'Mindestens 2 Optionen eingeben'));
            correctSelect.disabled = true;
            return;
          }
          correctSelect.disabled = false;
          const clamped = Math.max(0, Math.min(Number(slide.correctIndex) || 0, opts.length - 1));
          slide.correctIndex = clamped;
          correctSelect.replaceChildren(
            ...opts.map((o, i) => el('option', { value: i, selected: i === clamped }, `${i + 1}. ${o}`))
          );
          correctSelect.value = String(clamped);
        };
        rebuildCorrectSelect();

        const durIn = el('input', {
          id: fid('duration'),
          type: 'number',
          class: 'input',
          min: 5,
          max: 180,
          value: slide.durationSec || 25,
          onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.durationSec = n; }); markDirty(); }
        });
        const expIn = el('input', {
          id: fid('explanation'),
          type: 'text',
          class: 'input',
          value: slide.explanation || '',
          onInput: (e) => { slide.explanation = e.target.value; markDirty(); }
        });
        extraFields.push(
          el('div', { class: 'editor-two-col' },
            el('div', { class: 'field' }, el('label', { for: fid('correct') }, 'Richtige Antwort'), correctSelect),
            el('div', { class: 'field' }, el('label', { for: fid('duration') }, 'Zeitlimit (5 bis 180 Sek.)'), durIn)
          ),
          el('div', { class: 'field' }, el('label', { for: fid('explanation') }, 'Kurze Erklärung nach Auflösung'), expIn)
        );
      }
    } else if (slide.type === 'estimate') {
      const estWarn = el('span', { class: 'hint' });
      const checkEst = () => {
        if (!(slide.max > slide.min)) {
          estWarn.textContent = 'Maximum muss größer als Minimum sein';
          estWarn.style.color = 'var(--danger-ink)';
        } else if (slide.correctValue < slide.min || slide.correctValue > slide.max) {
          estWarn.textContent = 'Zielwert liegt außerhalb von Minimum und Maximum (wird beim Speichern begrenzt)';
          estWarn.style.color = 'var(--danger-ink)';
        } else {
          estWarn.textContent = '';
          estWarn.style.color = '';
        }
      };
      checkEst();
      extraFields.push(
        el('div', { class: 'editor-two-col' },
          el('div', { class: 'field' }, el('label', { for: fid('min') }, 'Minimum'),
            el('input', { id: fid('min'), type: 'number', class: 'input', value: slide.min, onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.min = n; }); checkEst(); markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', { for: fid('max') }, 'Maximum'),
            el('input', { id: fid('max'), type: 'number', class: 'input', value: slide.max, onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.max = n; }); checkEst(); markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', { for: fid('step') }, 'Schrittweite'),
            el('input', { id: fid('step'), type: 'number', class: 'input', min: 1, value: slide.step || 1, onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.step = n; }); markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', { for: fid('correct-value') }, 'Richtiger Zielwert'),
            el('input', { id: fid('correct-value'), type: 'number', class: 'input', value: slide.correctValue, onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.correctValue = n; }); checkEst(); markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', { for: fid('unit') }, 'Einheit (z. B. Personen, m)'),
            el('input', { id: fid('unit'), type: 'text', class: 'input', value: slide.unit || '', onInput: (e) => { slide.unit = e.target.value; markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', { for: fid('duration') }, 'Zeitlimit (5 bis 180 Sek.)'),
            el('input', { id: fid('duration'), type: 'number', class: 'input', min: 5, max: 180, value: slide.durationSec || 25, onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.durationSec = n; }); markDirty(); } })
          )
        ),
        estWarn,
        el('div', { class: 'field' }, el('label', { for: fid('explanation') }, 'Kurze Erklärung nach Auflösung'),
          el('input', { id: fid('explanation'), type: 'text', class: 'input', value: slide.explanation || '', onInput: (e) => { slide.explanation = e.target.value; markDirty(); } })
        )
      );
    } else if (slide.type === 'wordcloud') {
      extraFields.push(
        el('div', { class: 'editor-two-col' },
          el('div', { class: 'field' }, el('label', { for: fid('max-entries') }, 'Max. Begriffe pro Person (1 bis 5)'),
            el('input', { id: fid('max-entries'), type: 'number', class: 'input', min: 1, max: 5, value: slide.maxEntriesPerPlayer || 3, onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.maxEntriesPerPlayer = n; }); markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', { for: fid('placeholder') }, 'Eingabe-Platzhalter'),
            el('input', { id: fid('placeholder'), type: 'text', class: 'input', value: slide.placeholder || '', onInput: (e) => { slide.placeholder = e.target.value; markDirty(); } })
          )
        )
      );
    } else if (slide.type === 'ranking') {
      const rankHint = el('span', { class: 'hint' });
      const maxSelectIn = el('input', {
        id: fid('max-select'),
        type: 'number',
        class: 'input',
        min: 1,
        max: Math.max(1, Math.min(5, (slide.items || []).length || 3)),
        value: slide.maxSelect || 3,
        onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.maxSelect = n; }); markDirty(); }
      });
      const updateRankHint = () => {
        const len = (slide.items || []).length;
        const cap = Math.max(1, Math.min(5, len || 1));
        maxSelectIn.max = String(cap);
        if ((slide.maxSelect || 1) > cap) {
          slide.maxSelect = cap;
          maxSelectIn.value = String(cap);
        }
        rankHint.textContent = len < 2 ? 'Mindestens 2 Auswahlpunkte nötig' : `${len} / 10 Punkte aktiv`;
        rankHint.style.color = len < 2 ? 'var(--danger-ink)' : '';
      };
      updateRankHint();
      const itemsArea = el('textarea', {
        id: fid('items'),
        class: 'input',
        rows: 4,
        onInput: (e) => {
          slide.items = e.target.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
          updateRankHint();
          markDirty();
        }
      });
      itemsArea.value = (slide.items || []).join('\n');
      extraFields.push(
        el('div', { class: 'field' },
          el('label', { for: fid('items') }, 'Auswahlpunkte (2 bis 10, einer pro Zeile)'),
          itemsArea,
          rankHint
        ),
        el('div', { class: 'field' }, el('label', { for: fid('max-select') }, 'Max. auswählbare Prioritäten (1 bis 5)'), maxSelectIn)
      );
    } else if (slide.type === 'scale') {
      const scaleHint = el('span', { class: 'hint' });
      const updateScaleHint = () => {
        const len = (slide.statements || []).length;
        scaleHint.textContent = len < 1 ? 'Mindestens 1 Aussage nötig' : `${len} / 6 Aussagen aktiv`;
        scaleHint.style.color = len < 1 ? 'var(--danger-ink)' : '';
      };
      updateScaleHint();
      const stmtsArea = el('textarea', {
        id: fid('statements'),
        class: 'input',
        rows: 4,
        onInput: (e) => {
          slide.statements = e.target.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
          updateScaleHint();
          markDirty();
        }
      });
      stmtsArea.value = (slide.statements || []).join('\n');
      extraFields.push(
        el('div', { class: 'field' },
          el('label', { for: fid('statements') }, 'Aussagen für die Bewertung (1 bis 6, eine pro Zeile)'),
          stmtsArea,
          scaleHint
        ),
        el('div', { class: 'editor-two-col' },
          el('div', { class: 'field' }, el('label', { for: fid('max-scale') }, 'Skalen-Maximum (3 bis 10)'),
            el('input', { id: fid('max-scale'), type: 'number', class: 'input', min: 3, max: 10, value: slide.maxScale || 5, onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.maxScale = n; }); markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', { for: fid('min-label') }, 'Beschriftung links (Minimum)'),
            el('input', { id: fid('min-label'), type: 'text', class: 'input', value: slide.minLabel || '', onInput: (e) => { slide.minLabel = e.target.value; markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', { for: fid('max-label') }, 'Beschriftung rechts (Maximum)'),
            el('input', { id: fid('max-label'), type: 'text', class: 'input', value: slide.maxLabel || '', onInput: (e) => { slide.maxLabel = e.target.value; markDirty(); } })
          )
        )
      );
    } else if (slide.type === 'open') {
      extraFields.push(
        el('div', { class: 'editor-two-col' },
          el('div', { class: 'field' }, el('label', { for: fid('placeholder') }, 'Eingabe-Platzhalter'),
            el('input', { id: fid('placeholder'), type: 'text', class: 'input', value: slide.placeholder || '', onInput: (e) => { slide.placeholder = e.target.value; markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', { for: fid('max-length') }, 'Maximale Zeichenlänge (40 bis 400)'),
            el('input', { id: fid('max-length'), type: 'number', class: 'input', min: 40, max: 400, value: slide.maxLength || 200, onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.maxLength = n; }); markDirty(); } })
          )
        )
      );
    } else if (slide.type === 'qa') {
      extraFields.push(
        el('div', { class: 'field' }, el('label', { for: fid('placeholder') }, 'Eingabe-Platzhalter'),
          el('input', { id: fid('placeholder'), type: 'text', class: 'input', value: slide.placeholder || '', onInput: (e) => { slide.placeholder = e.target.value; markDirty(); } })
        )
      );
    }

    return el('div', { class: 'editor-card', dataset: { slideId: slide.id } },
      el('div', { class: 'editor-card__head' },
        el('div', { class: 'meta-row meta-row--divided' },
          el('span', { class: 'meta-item mono' }, `Folie ${String(idx + 1).padStart(2, '0')}`),
          el('span', { class: 'badge badge--teal' }, SLIDE_TYPE_LABELS[slide.type] || slide.type)
        ),
        el('div', { class: 'control-bar' },
          el('button', {
            type: 'button',
            class: 'btn btn--sm btn--ghost',
            onClick: () => {
              const copy = structuredClone(slide);
              copy.id = makeSlideId();
              draftSlides.splice(idx + 1, 0, copy);
              editorDirty = true;
              renderHostApp();
            }
          }, icon('copy', 16), 'Duplizieren'),
          el('button', {
            type: 'button',
            class: 'btn btn--sm btn--ghost',
            disabled: idx === 0,
            onClick: () => {
              [draftSlides[idx - 1], draftSlides[idx]] = [draftSlides[idx], draftSlides[idx - 1]];
              editorDirty = true;
              renderHostApp();
            }
          }, icon('arrow-up', 16), 'Hoch'),
          el('button', {
            type: 'button',
            class: 'btn btn--sm btn--ghost',
            disabled: idx === draftSlides.length - 1,
            onClick: () => {
              [draftSlides[idx + 1], draftSlides[idx]] = [draftSlides[idx], draftSlides[idx + 1]];
              editorDirty = true;
              renderHostApp();
            }
          }, icon('arrow-down', 16), 'Runter'),
          el('button', {
            type: 'button',
            class: 'btn btn--sm btn--danger-subtle',
            disabled: draftSlides.length <= 1,
            onClick: async () => {
              const ok = await confirmDialog({
                title: 'Folie löschen?',
                body: `Möchtest du Folie ${idx + 1} („${slide.title}“) wirklich löschen?`,
                confirmLabel: 'Folie löschen',
                danger: true
              });
              if (ok) {
                draftSlides.splice(idx, 1);
                editorDirty = true;
                renderHostApp();
              }
            }
          }, icon('trash', 16), 'Löschen')
        )
      ),
      el('div', { class: 'editor-two-col' },
        el('div', { class: 'field' }, el('label', { for: fid('title') }, 'Frage / Überschrift'), titleIn),
        el('div', { class: 'field' }, el('label', { for: fid('subtitle') }, 'Erklärender Untertitel (optional)'), subIn)
      ),
      ...extraFields
    );
  });

  const stickySave = el('div', { id: 'editor-sticky-save', class: 'editor-sticky-save', hidden: !editorDirty },
    el('span', {}, 'Ungespeicherte Änderungen an den Folien'),
    el('div', { class: 'control-bar' },
      el('button', {
        type: 'button',
        class: 'btn btn--sm editor-sticky-save__discard',
        onClick: () => {
          draftSlides = structuredClone(state?.slides || []);
          editorDirty = false;
          renderHostApp();
          showToast('Entwurfsänderungen verworfen', 'info');
        }
      }, 'Verwerfen'),
      el('button', {
        type: 'button',
        class: 'btn btn--sm btn--teal',
        onClick: saveEditorSlides
      }, icon('save', 16), 'Jetzt speichern')
    )
  );

  return el('div', {}, toolbar, ...cards, stickySave);
}

function buildExportAndSystemTab() {
  const m = state.systemMetrics || {};
  const memPct = m.memLimitMb ? Math.min(100, Math.round(((m.rssMb || 0) / m.memLimitMb) * 100)) : 0;

  const sysCard = el('section', { class: 'panel' },
    el('div', { class: 'panel-head' },
      el('div', {},
        el('h2', { class: 'panel-title' }, 'Server-Auslastung und Speicher'),
        el('p', { class: 'panel-subtitle' }, 'Laufende Systemwerte und persistenter Speicher')
      ),
      el('button', {
        type: 'button',
        class: 'btn btn--sm',
        onClick: async () => {
          const res = await fetch('/api/host/metrics', { headers: { 'x-host-pin': hostPin } });
          if (res.ok) {
            state.systemMetrics = await res.json();
            renderHostApp();
          }
        }
      }, icon('refresh', 16), 'Werte aktualisieren')
    ),
    el('div', { class: 'metric-grid' },
      el('div', { class: 'metric-card' },
        el('div', { class: 'metric-card__label' }, 'CPU-Auslastung'),
        el('div', { class: 'metric-card__val' }, `${m.cpuPercent ?? 0} %`)
      ),
      el('div', { class: 'metric-card' },
        el('div', { class: 'metric-card__label' }, 'Arbeitsspeicher (RSS / Limit)'),
        el('div', { class: 'metric-card__val' }, `${m.rssMb ?? 0} / ${m.memLimitMb ?? 384} MiB`),
        el('div', { class: 'progress-track' }, el('div', { class: 'progress-fill', style: { width: `${memPct}%` } }))
      ),
      el('div', { class: 'metric-card' },
        el('div', { class: 'metric-card__label' }, 'Event-Loop Verzögerung (p95)'),
        el('div', { class: 'metric-card__val' }, `${m.eventLoopP95Ms ?? 0} ms`)
      ),
      el('div', { class: 'metric-card' },
        el('div', { class: 'metric-card__label' }, 'Aktive WebSockets'),
        el('div', { class: 'metric-card__val' }, `${m.activeSockets?.total ?? 0}`),
        el('div', { class: 'meta-row meta-row--divided metric-card__sub' },
          el('span', { class: 'meta-item tabular' }, `${m.activeSockets?.players ?? 0} Mobil`),
          el('span', { class: 'meta-item tabular' }, `${m.activeSockets?.beamers ?? 0} Beamer`),
          el('span', { class: 'meta-item tabular' }, `${m.activeSockets?.hosts ?? 0} Host`)
        )
      ),
      el('div', { class: 'metric-card' },
        el('div', { class: 'metric-card__label' }, 'Datenbankgröße'),
        el('div', { class: 'metric-card__val' }, `${m.dbSizeKb ?? 0} KB`)
      ),
      el('div', { class: 'metric-card' },
        el('div', { class: 'metric-card__label' }, 'App-Version'),
        el('div', { class: 'metric-card__val' }, `v${m.appVersion || '–'}`),
        el('div', { class: 'meta-row meta-row--divided metric-card__sub' },
          ...[
            el('span', { class: 'meta-item tabular' }, m.appCommit && m.appCommit !== 'dev' ? m.appCommit : 'lokal'),
            m.appBuildDate ? el('span', { class: 'meta-item tabular' }, m.appBuildDate) : null,
            m.nodeVersion ? el('span', { class: 'meta-item tabular' }, `Node ${m.nodeVersion}`) : null
          ].filter(Boolean)
        )
      )
    )
  );

  return el('div', { class: 'export-stack' },
    sysCard,
    el('section', { class: 'panel' },
      el('div', { class: 'panel-head panel-head--tight' },
        el('div', {},
          el('h2', { class: 'panel-title' }, `Auswertung und Export (${state.quizTitle})`),
          el('p', { class: 'panel-subtitle' },
            'Exportiere alle Ergebnisse, Ranglisten, Wortwolken, Skala-Schnitte, offene Karten, Prioritäten und Q&A-Beiträge dieses Quiz.'
          )
        )
      ),
      el('div', { class: 'control-bar' },
        el('button', {
          type: 'button',
          class: 'btn btn--primary',
          onClick: () => downloadExport('/api/host/export.md', `${state.quizSlug}-auswertung.md`)
        }, icon('download', 16), 'Auswertung (.md) laden'),
        el('button', {
          type: 'button',
          class: 'btn btn--teal',
          onClick: () => downloadExport('/api/host/export.csv', `${state.quizSlug}-auswertung.csv`)
        }, icon('download', 16), 'Tabelle (.csv) laden')
      )
    ),
    el('section', { class: 'panel' },
      el('div', { class: 'panel-head panel-head--tight' },
        el('div', {},
          el('h2', { class: 'panel-title' }, 'Dieses Quiz zurücksetzen'),
          el('p', { class: 'panel-subtitle' },
            'Geeignet nach einem Probelauf vor dem Event. Betrifft nur das aktuell gewählte Quiz.'
          )
        )
      ),
      el('div', { class: 'control-bar' },
        el('button', {
          type: 'button',
          class: 'btn',
          onClick: async () => {
            const ok = await confirmDialog({
              title: 'Nur Antworten zurücksetzen?',
              body: 'Alle Abstimmungen und Punkte werden auf 0 gesetzt. Teilnehmende bleiben angemeldet.',
              confirmLabel: 'Antworten leeren',
              danger: true
            });
            if (ok) emitHost('host:resetResponses', { includePlayers: false, includeQa: false }, 'Antworten geleert');
          }
        }, icon('rotate-ccw', 16), 'Antworten und Punkte leeren'),
        el('button', {
          type: 'button',
          class: 'btn btn--danger-subtle',
          onClick: async () => {
            const ok = await confirmDialog({
              title: 'Komplette Session zurücksetzen?',
              body: 'Alle Antworten, Teilnehmenden und Q&A-Beiträge dieses Quiz werden gelöscht. Das Folien-Deck bleibt erhalten.',
              confirmLabel: 'Alles leeren',
              danger: true
            });
            if (ok) emitHost('host:resetResponses', { includePlayers: true, includeQa: true }, 'Session zurückgesetzt');
          }
        }, icon('trash', 16), 'Alles leeren')
      )
    )
  );
}

function renderHostApp() {
  if (!state) return;
  const beamerHref = getBeamerUrl(state.quizSlug, state.joinCode);
  const playerHref = '/';

  const vInfo = state.systemMetrics || {};
  const versionBadge = vInfo.appVersion
    ? el('span', {
        class: 'badge tabular',
        title: [
          `Version v${vInfo.appVersion}`,
          vInfo.appCommit ? `Commit ${vInfo.appCommit}` : null,
          vInfo.appBuildDate ? `Stand ${vInfo.appBuildDate}` : null
        ].filter(Boolean).join(' · ')
      }, `v${vInfo.appVersion}`)
    : null;

  const header = el('header', { class: 'host-header' },
    el('div', { class: 'host-header__left' },
      el('div', { class: 'brand' },
        ...[
          brandMark(24),
          el('span', { class: 'brand-wordmark' }, 'Live Quiz'),
          el('span', { class: 'brand-sep', 'aria-hidden': 'true' }),
          el('span', { class: 'brand-context' }, 'Host-Studio'),
          versionBadge
        ].filter(Boolean)
      ),
      el('span', { class: 'host-player-readout tabular' },
        icon('users', 16),
        el('span', { id: 'host-player-pill' }, `${state.playerCount} Teilnehmende (${state.connectedCount} aktiv)`)
      )
    ),
    el('div', { class: 'host-header__actions' },
      el('a', { href: beamerHref, target: '_blank', rel: 'noopener', class: 'btn btn--sm' }, 'Beamer öffnen', icon('external-link', 16)),
      el('a', { href: playerHref, target: '_blank', rel: 'noopener', class: 'btn btn--sm btn--ghost' }, 'Teilnehmer-Ansicht', icon('external-link', 16))
    )
  );

  const quizSelect = el('select', {
    class: 'input host-quiz-select',
    'aria-label': 'Aktives Quiz auswählen',
    onChange: async (e) => {
      const targetId = e.target.value;
      if (editorDirty) {
        const ok = await confirmDialog({
          title: 'Ungespeicherte Folien-Änderungen verwerfen?',
          body: 'Du hast ungespeicherte Änderungen im Folien-Editor. Beim Wechsel zu einem anderen Quiz gehen diese verloren.',
          confirmLabel: 'Änderungen verwerfen',
          danger: true
        });
        if (!ok) {
          e.target.value = state.quizId;
          return;
        }
        editorDirty = false;
      }
      emitHost('host:selectQuiz', { quizId: targetId });
    }
  },
    ...(state.quizzes || []).map((q) =>
      el('option', { value: q.id, selected: q.id === state.quizId },
        `${q.title}${q.isLive ? ' (Live)' : ' (Standby)'}`
      )
    )
  );

  const switcher = el('div', { class: 'quiz-switcher' },
    el('div', { class: 'quiz-switcher__main' },
      el('span', { class: 'quiz-switcher__label' }, 'Aktives Quiz'),
      quizSelect,
      state.isLive
        ? el('span', { class: 'badge badge--teal' }, el('span', { class: 'live-dot is-live' }), 'Live')
        : el('span', { class: 'badge' }, 'Standby'),
      state.joinCode
        ? el('div', { class: 'quiz-switcher__code-group' },
            el('span', { class: 'code-badge' }, formatJoinCode(state.joinCode)),
            el('button', {
              type: 'button',
              class: 'btn btn--sm btn--ghost',
              onClick: async () => {
                try {
                  await navigator.clipboard.writeText(state.joinCode);
                  showToast(`Raum-Code ${formatJoinCode(state.joinCode)} kopiert`, 'success');
                } catch {
                  showToast(`Raum-Code: ${formatJoinCode(state.joinCode)}`, 'info');
                }
              }
            }, icon('copy', 16), 'Code kopieren'),
            el('button', {
              type: 'button',
              class: 'btn btn--sm btn--ghost',
              onClick: async () => {
                const fullBeamer = `${window.location.origin}${beamerHref}`;
                try {
                  await navigator.clipboard.writeText(fullBeamer);
                  showToast('Beamer-Link kopiert', 'success');
                } catch {
                  showToast(fullBeamer, 'info');
                }
              }
            }, icon('copy', 16), 'Beamer-Link')
          )
        : null
    ),
    !state.isLive
      ? el('button', {
          type: 'button',
          class: 'btn btn--sm btn--teal',
          onClick: () => emitHost('host:startSession', {}, 'Sitzung gestartet, Lobby ist live')
        }, icon('play', 16), 'Sitzung starten')
      : el('button', {
          type: 'button',
          class: 'btn btn--sm btn--danger-subtle',
          onClick: async () => {
            const ok = await confirmDialog({
              title: 'Sitzung beenden?',
              body: 'Die Live-Teilnahme wird für alle geschlossen, der alte Code verfällt und der Beamer wechselt in den Standby.',
              confirmLabel: 'Beenden',
              danger: true
            });
            if (ok) emitHost('host:stopSession', {}, 'Sitzung beendet');
          }
        }, icon('stop', 16), 'Sitzung beenden')
  );

  const tabs = el('div', { class: 'host-tabs', role: 'tablist' },
    [
      { id: 'live', label: 'Steuerung', count: null },
      { id: 'quizzes', label: 'Quizze', count: (state.quizzes || []).length },
      { id: 'editor', label: 'Folien-Editor', count: state.slides.length },
      { id: 'export', label: 'Auswertung & System', count: null }
    ].map((t) =>
      el('button', {
        type: 'button',
        role: 'tab',
        'aria-selected': String(activeTab === t.id),
        class: `host-tab ${activeTab === t.id ? 'is-active' : ''}`,
        onClick: () => {
          activeTab = t.id;
          if (activeTab === 'editor' && !editorDirty && state) {
            draftSlides = structuredClone(state.slides || []);
          }
          renderHostApp();
        }
      },
        el('span', {}, t.label),
        t.count !== null ? el('span', { class: 'host-tab__count' }, String(t.count)) : null
      )
    )
  );

  let body;
  if (activeTab === 'live') body = buildLiveTab();
  else if (activeTab === 'quizzes') body = buildQuizzesTab();
  else if (activeTab === 'editor') body = buildEditorTab();
  else body = buildExportAndSystemTab();

  const mobileRemote = activeTab === 'live'
    ? (state.isLive
        ? (() => {
            const prevStep = getPrevStep(state);
            const nextStep = getNextStep(state);
            return el('div', { class: 'host-mobile-remote' },
              el('button', {
                type: 'button',
                class: 'btn btn--sm',
                disabled: Boolean(prevStep.disabled),
                title: prevStep.title,
                onClick: () => prevStep.run?.()
              }, icon('chevron-left', 16), prevStep.label),
              renderStepButton(nextStep, { small: true, mobile: true }),
              el('button', {
                type: 'button',
                class: `btn btn--sm ${state.showQrOverlay ? 'btn--teal' : ''}`,
                onClick: () => emitHost('host:toggleOption', { option: 'showQrOverlay' })
              }, icon('qr-code', 16), state.showQrOverlay ? 'QR Aus' : 'QR An')
            );
          })()
        : el('div', { class: 'host-mobile-remote host-mobile-remote--single' },
            el('button', {
              type: 'button',
              class: 'btn btn--sm btn--teal btn--full',
              onClick: () => emitHost('host:startSession', {}, 'Sitzung gestartet, Lobby ist live')
            }, icon('play', 16), 'Sitzung starten')
          ))
    : null;

  rootEl.replaceChildren(...[header, switcher, tabs, body, mobileRemote].filter(Boolean));
}

document.addEventListener('keydown', (e) => {
  if (!state || !state.isLive || activeTab !== 'live') return;
  const tag = document.activeElement?.tagName?.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || document.querySelector('dialog[open]')) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') {
    const step = getNextStep(state);
    if (!step.disabled) {
      e.preventDefault();
      step.run?.();
    }
  } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
    const step = getPrevStep(state);
    if (!step.disabled) {
      e.preventDefault();
      step.run?.();
    }
  } else if (e.key === ' ' && state.mode === 'slide') {
    e.preventDefault();
    emitHost('host:setPhase', { phase: state.slidePhase === 'revealed' ? 'open' : 'revealed' });
  }
});

if (hostPin) {
  connectHost(hostPin);
} else {
  renderLogin();
}
