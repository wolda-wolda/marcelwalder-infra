import {
  el,
  formatJoinCode,
  spawnFloatingReaction,
  SLIDE_TYPE_LABELS,
  showToast,
  confirmDialog,
  promptDialog,
  attachClosedByFallback,
  initFormValidation
} from './ui.js';

const SS_PIN = 'shasus_host_pin';
const rootEl = document.getElementById('host-root');
const importDialog = document.getElementById('import-dialog');
const importForm = document.getElementById('import-form');
const importInput = document.getElementById('import-json-input');

attachClosedByFallback(importDialog);
initFormValidation(importDialog);

document.getElementById('import-cancel-btn').addEventListener('click', () => importDialog.close());
importDialog.addEventListener('close', () => { importDialog.returnValue = ''; });

let hostPin = sessionStorage.getItem(SS_PIN) || '';
let socket = null;
let state = null;
let activeTab = 'live'; // 'live' | 'quizzes' | 'editor' | 'export'
let draftSlides = [];
let editorDirty = false;
let forceEditorSync = false;
let lastQuizId = null;

function getBeamerUrl(slug, joinCode) {
  if (!slug || !joinCode) return '/beamer';
  return `/beamer/${encodeURIComponent(slug)}/${encodeURIComponent(joinCode)}`;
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
    showToast(err?.message || 'PIN ungültig.', 'error');
    renderLogin();
  });

  socket.on('state:host', (nextState) => {
    const switchedQuiz = Boolean(lastQuizId && lastQuizId !== nextState.quizId);
    lastQuizId = nextState.quizId;
    state = nextState;
    const shouldSyncEditor = !editorDirty || switchedQuiz || forceEditorSync;
    if (shouldSyncEditor) {
      draftSlides = structuredClone(nextState.slides || []);
      editorDirty = false;
    }
    if (activeTab === 'editor' && !switchedQuiz && !forceEditorSync) {
      const playerPill = document.getElementById('host-player-pill');
      if (playerPill) {
        playerPill.textContent = `${nextState.playerCount} Teilnehmende (${nextState.connectedCount} aktiv)`;
      }
      return;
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
    'aria-describedby': 'host-pin-hint',
    'data-error': 'host-pin-error'
  });

  const form = el('form', { novalidate: true },
    el('div', { class: 'field' },
      el('label', { for: 'host-pin-input' }, 'Moderations-PIN'),
      el('span', { id: 'host-pin-hint', class: 'hint' }, 'Gesichert über /etc/marcelwalder/quiz.env (lokal Standard: 1955).'),
      pinInput,
      el('div', { id: 'host-pin-error', class: 'error-msg' },
        el('span', { role: 'img', 'aria-label': 'Fehler' }, '⚠'),
        ' Bitte gib die Moderations-PIN ein.'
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
      showToast('PIN stimmt nicht.', 'error');
      return;
    }
    hostPin = candidate;
    sessionStorage.setItem(SS_PIN, hostPin);
    connectHost(hostPin);
  });

  rootEl.replaceChildren(
    el('div', { class: 'login-wrap card' },
      el('div', { class: 'brand-badge', style: { marginBottom: '0.85rem' } },
        el('span', { class: 'brand-dot' }, 'sh.asus'),
        el('span', {}, 'Moderations-Cockpit')
      ),
      el('h1', { style: { margin: '0 0 0.4rem', fontSize: '1.35rem' } }, 'Anmelden'),
      el('p', { class: 'hint', style: { marginBottom: '1rem' } }, 'Steuere Beamer, mehrere Quizze, Folien und Q&A in Echtzeit.'),
      form
    )
  );
  initFormValidation(form);
}

function emitHost(event, payload = {}, okMsg = '') {
  socket.emit(event, { quizId: state?.quizId, ...payload }, (res) => {
    if (!res?.ok) showToast(res?.error || 'Aktion fehlgeschlagen.', 'error');
    else if (okMsg) showToast(okMsg, 'success');
  });
}

function saveEditorSlides() {
  forceEditorSync = true;
  socket.emit('host:saveSlides', { quizId: state?.quizId, slides: draftSlides }, (res) => {
    if (!res?.ok) {
      forceEditorSync = false;
      showToast(res?.error || 'Folien konnten nicht gespeichert werden.', 'error');
      return;
    }
    editorDirty = false;
    const sticky = document.getElementById('editor-sticky-save');
    if (sticky) sticky.hidden = true;
    const toolbarSave = document.getElementById('editor-toolbar-save');
    if (toolbarSave) toolbarSave.textContent = 'Änderungen speichern';
    showToast('Alle Folien live gespeichert!', 'success');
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
    showToast('Folien-Deck importiert!', 'success');
  } catch (err) {
    showToast(err.message || 'Ungültiges JSON.', 'error');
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
    showToast(`${filename} heruntergeladen.`, 'success');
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
  const slideNav = el('div', { class: 'card' },
    el('h2', { style: { margin: '0 0 0.75rem', fontSize: '1.05rem' } }, `Folien-Ablauf (${state.slides.length})`),
    el('div', { class: 'slide-nav-list' },
      ...state.slides.map((s, idx) =>
        el('button', {
          type: 'button',
          class: `slide-nav-item ${state.mode === 'slide' && state.currentSlideIndex === idx ? 'is-active' : ''}`,
          onClick: () => emitHost('host:goToSlide', { index: idx })
        },
          el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem' } },
            el('span', { class: 'pill pill--petrol' }, `${idx + 1}. ${SLIDE_TYPE_LABELS[s.type] || s.type}`),
            el('span', { class: 'hint tabular', style: { margin: 0 } },
              `${countsMap[s.id] || 0} Antw.${revealedSet.has(s.id) ? ' · ✓' : ''}`
            )
          ),
          el('span', { style: { fontWeight: 600, fontSize: '0.92rem' } }, s.title)
        )
      )
    )
  );

  const stageControls = el('div', { class: 'card' },
    el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' } },
      el('h2', { style: { margin: 0, fontSize: '1.1rem' } }, 'Bühnen-Steuerung'),
      el('span', { class: 'hint', style: { margin: 0, display: 'inline-flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' } },
        el('kbd', { class: 'kbd' }, '←'),
        el('kbd', { class: 'kbd' }, '→'),
        ' Folie · ',
        el('kbd', { class: 'kbd' }, 'Leertaste'),
        ' Auflösen'
      )
    ),

    el('div', { class: 'control-group' },
      el('span', { class: 'control-group__label' }, '1. Sitzung & Beamer-Ansicht'),
      state.isLive
        ? el('div', { class: 'session-strip' },
            el('div', { class: 'segmented', role: 'group', 'aria-label': 'Beamer-Ansicht' },
              [
                { id: 'lobby', label: 'Lobby & Code' },
                { id: 'slide', label: 'Aktive Folie' },
                { id: 'leaderboard', label: 'Zwischenstand' },
                { id: 'podium', label: 'Siegerehrung' }
              ].map((m) =>
                el('button', {
                  type: 'button',
                  class: `segmented__btn ${state.mode === m.id ? 'is-active is-active--crimson' : ''}`,
                  'aria-pressed': String(state.mode === m.id),
                  onClick: () => emitHost('host:setMode', { mode: m.id })
                }, m.label)
              )
            ),
            el('div', { class: 'control-bar' },
              el('button', {
                type: 'button',
                class: `btn btn--sm ${state.mode === 'lobby' ? 'btn--petrol' : ''}`,
                onClick: () => emitHost('host:startQuiz', {}, 'Quiz ab Folie 1 gestartet!')
              }, '▶ Folie 1 starten'),
              el('button', {
                type: 'button',
                class: `btn btn--sm ${state.quizLocked ? 'btn--danger' : ''}`,
                onClick: () => emitHost('host:toggleOption', { option: 'quizLocked', value: !state.quizLocked }, state.quizLocked ? 'Quiz fortgesetzt.' : 'Quiz pausiert.')
              }, state.quizLocked ? '▶ Quiz fortsetzen' : '⏸ Quiz pausieren'),
              el('button', {
                type: 'button',
                class: 'btn btn--sm',
                onClick: async () => {
                  const ok = await confirmDialog({
                    title: 'Quiz neu starten?',
                    body: 'Alle Antworten und Punkte werden zurückgesetzt und das Quiz kehrt in die Lobby zurück – alle angemeldeten Teilnehmenden bleiben im Raum.',
                    confirmLabel: 'Neu starten',
                    danger: true
                  });
                  if (ok) emitHost('host:restartQuiz', { keepPlayers: true, clearQa: false }, 'Quiz neu gestartet (Teilnehmende behalten).');
                }
              }, '↺ Neu starten'),
              el('button', {
                type: 'button',
                class: 'btn btn--sm btn--danger',
                onClick: async () => {
                  const ok = await confirmDialog({
                    title: 'Sitzung beenden?',
                    body: 'Die Live-Teilnahme wird für alle geschlossen, der aktuelle Raum-Code verfällt und der Beamer wechselt zurück in den Standby. Ergebnisse und Q&A bleiben für den Export gespeichert.',
                    confirmLabel: 'Sitzung beenden',
                    danger: true
                  });
                  if (ok) emitHost('host:stopSession', {}, 'Sitzung beendet – Quiz wieder im Standby.');
                }
              }, '⏹ Sitzung beenden')
            )
          )
        : el('div', { class: 'session-strip' },
            el('p', { class: 'hint', style: { margin: 0 } },
              'Dieses Quiz ist im Standby – auf / und dem Beamer werden QR-Code, Raum-Code und Folien erst nach dem Start angezeigt.'
            ),
            el('div', { class: 'control-bar' },
              el('button', {
                type: 'button',
                class: 'btn btn--petrol',
                onClick: () => emitHost('host:startSession', {}, 'Sitzung gestartet – Lobby ist jetzt live!')
              }, '▶ Sitzung starten (Lobby öffnen)')
            )
          )
    ),

    slide
      ? el('div', { class: 'control-group' },
          el('span', { class: 'control-group__label' }, '2. Aktuelle Folie steuern'),
          el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' } },
            el('div', { style: { display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' } },
              el('span', { class: 'pill pill--crimson' },
                `Folie ${state.currentSlideIndex + 1}/${state.slides.length} · ${SLIDE_TYPE_LABELS[slide.type]}`
              ),
              el('span', { class: `pill ${state.slidePhase === 'open' ? 'pill--petrol' : (state.slidePhase === 'locked' ? 'pill--ochre' : '')}` },
                `Status: ${state.slidePhase === 'open' ? 'Offen' : (state.slidePhase === 'locked' ? 'Gesperrt' : 'Aufgelöst')}`
              ),
              state.quizLocked ? el('span', { class: 'pill pill--ochre' }, '⏸ Pausiert') : null
            ),
            el('span', { class: 'pill tabular' }, `${respCount} / ${activeCount} Antworten (${respPct}%)`)
          ),
          el('div', { class: 'progress-track' },
            el('div', { class: 'progress-fill', style: { width: `${respPct}%` } })
          ),
          el('h3', { style: { margin: '0.7rem 0 0.25rem' } }, slide.title),
          slide.type === 'quiz'
            ? el('p', { class: 'hint' }, `Richtige Antwort (nur Host): ${slide.options[slide.correctIndex]}`)
            : (slide.type === 'estimate'
                ? el('p', { class: 'hint' }, `Zielwert (nur Host): ${slide.correctValue} ${slide.unit}`)
                : null),
          el('div', { class: 'control-split' },
            el('div', { class: 'control-bar' },
              el('button', {
                type: 'button',
                class: 'btn btn--sm',
                disabled: state.currentSlideIndex <= 0,
                onClick: () => emitHost('host:goToSlide', { index: state.currentSlideIndex - 1 })
              }, '◀ Zurück'),
              el('button', {
                type: 'button',
                class: 'btn btn--sm',
                disabled: state.currentSlideIndex >= state.slides.length - 1,
                onClick: () => emitHost('host:goToSlide', { index: state.currentSlideIndex + 1 })
              }, 'Weiter ▶'),
              el('div', { class: 'segmented', role: 'group', 'aria-label': 'Folien-Status' },
                el('button', {
                  type: 'button',
                  class: `segmented__btn ${state.slidePhase === 'open' ? 'is-active' : ''}`,
                  'aria-pressed': String(state.slidePhase === 'open'),
                  onClick: () => emitHost('host:setPhase', { phase: 'open' })
                }, 'Offen'),
                el('button', {
                  type: 'button',
                  class: `segmented__btn ${state.slidePhase === 'locked' ? 'is-active is-active--ochre' : ''}`,
                  'aria-pressed': String(state.slidePhase === 'locked'),
                  onClick: () => emitHost('host:setPhase', { phase: 'locked' })
                }, 'Sperren'),
                el('button', {
                  type: 'button',
                  class: `segmented__btn ${state.slidePhase === 'revealed' ? 'is-active is-active--petrol' : ''}`,
                  'aria-pressed': String(state.slidePhase === 'revealed'),
                  onClick: () => emitHost('host:setPhase', { phase: 'revealed' })
                }, 'Auflösen & Punkte')
              ),
              (slide.type === 'quiz' || slide.type === 'estimate')
                ? el('button', {
                    type: 'button',
                    class: 'btn btn--sm',
                    onClick: () => emitHost('host:extendTimer', { seconds: 10 })
                  }, '+10 Sek.')
                : null
            ),
            el('button', {
              type: 'button',
              class: 'btn btn--sm',
              onClick: async () => {
                const ok = await confirmDialog({
                  title: 'Antworten dieser Folie löschen?',
                  body: `Alle bisherigen Stimmen zu „${slide.title}“ werden geleert und die Folie neu geöffnet.`,
                  confirmLabel: 'Folie zurücksetzen',
                  danger: true
                });
                if (ok) emitHost('host:resetCurrentSlide', {}, 'Folie zurückgesetzt.');
              }
            }, 'Folie zurücksetzen')
          )
        )
      : null,

    el('div', { class: 'control-group' },
      el('span', { class: 'control-group__label' }, '3. Beamer- & Raum-Optionen'),
      el('div', { class: 'option-grid' },
        [
          {
            key: 'showQrOverlay',
            title: 'QR-Code auf Beamer',
            desc: 'Zeigt QR & Code klein in der Ecke'
          },
          {
            key: 'hideResults',
            title: 'Ergebnisse verbergen',
            desc: 'Blendet Balken & Beiträge bis zur Auflösung aus'
          },
          {
            key: 'reactionsEnabled',
            title: 'Live-Reaktionen',
            desc: 'Erlaubt Emoji-Reaktionen auf allen Geräten'
          },
          {
            key: 'allowAnytimeQa',
            title: 'Q&A jederzeit offen',
            desc: 'Ideenwand auch außerhalb der Q&A-Folie nutzbar'
          },
          {
            key: 'joinLocked',
            title: 'Beitritt sperren',
            desc: 'Blockiert neue Anmeldungen (aktive bleiben drin)',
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

  const qaModeration = el('div', { class: 'card', style: { marginTop: '1rem' } },
    el('h2', { style: { margin: '0 0 0.75rem', fontSize: '1.1rem' } }, `Q&A & Ideenwand moderieren (${state.qaItems.length})`),
    state.qaItems.length
      ? el('div', { style: { display: 'flex', flexDirection: 'column', gap: '0.6rem' } },
          ...state.qaItems.map((q) =>
            el('div', { class: 'editor-card', style: { marginBottom: 0, opacity: q.hidden ? 0.55 : 1 } },
              el('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' } },
                el('strong', {}, `${q.author} · ▲ ${q.upvoteCount}`),
                el('div', { style: { display: 'flex', gap: '0.35rem', flexWrap: 'wrap' } },
                  el('button', {
                    type: 'button',
                    class: `btn btn--sm ${q.pinned ? 'btn--primary' : ''}`,
                    onClick: () => emitHost('host:moderateQa', { qaId: q.id, action: 'togglePin' })
                  }, q.pinned ? '📌 Angepinnt' : 'Anpinnen'),
                  el('button', {
                    type: 'button',
                    class: `btn btn--sm ${q.answered ? 'btn--petrol' : ''}`,
                    onClick: () => emitHost('host:moderateQa', { qaId: q.id, action: 'toggleAnswered' })
                  }, q.answered ? '✅ Erledigt' : 'Beantwortet'),
                  el('button', {
                    type: 'button',
                    class: 'btn btn--sm',
                    onClick: () => emitHost('host:moderateQa', { qaId: q.id, action: 'toggleHidden' })
                  }, q.hidden ? 'Einblenden' : 'Ausblenden'),
                  el('button', {
                    type: 'button',
                    class: 'btn btn--sm btn--danger',
                    onClick: async () => {
                      const ok = await confirmDialog({
                        title: 'Q&A-Beitrag löschen?',
                        body: 'Dieser Beitrag wird dauerhaft entfernt.',
                        confirmLabel: 'Löschen',
                        danger: true
                      });
                      if (ok) emitHost('host:moderateQa', { qaId: q.id, action: 'delete' }, 'Beitrag gelöscht.');
                    }
                  }, 'Löschen')
                )
              ),
              el('p', { style: { margin: '0.45rem 0 0' } }, q.text)
            )
          )
        )
      : el('p', { class: 'hint' }, 'Noch keine Fragen oder Vorschläge eingegangen.')
  );

  const rosterCard = el('div', { class: 'card', style: { marginTop: '1rem' } },
    el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.75rem' } },
      el('h2', { style: { margin: 0, fontSize: '1.1rem' } }, `Teilnehmende (${state.leaderboard.length})`),
      state.leaderboard.length
        ? el('button', {
            type: 'button',
            class: 'btn btn--sm btn--danger',
            onClick: async () => {
              const ok = await confirmDialog({
                title: 'Alle Teilnehmenden entfernen?',
                body: 'Alle angemeldeten Personen und ihre Antworten in diesem Quiz werden entfernt. Folien und Q&A bleiben erhalten.',
                confirmLabel: 'Alle entfernen',
                danger: true
              });
              if (ok) emitHost('host:clearAllPlayers', {}, 'Alle Teilnehmenden entfernt.');
            }
          }, 'Alle Teilnehmenden entfernen')
        : null
    ),
    state.leaderboard.length
      ? el('div', { style: { display: 'flex', flexDirection: 'column', gap: '0.45rem', maxHeight: '300px', overflowY: 'auto' } },
          ...state.leaderboard.map((p) =>
            el('div', { class: 'roster-row' },
              el('span', { class: 'roster-row__name' },
                el('span', { class: `live-dot ${p.connected ? 'is-online' : ''}`, title: p.connected ? 'Verbunden' : 'Getrennt' }),
                el('span', {}, `${p.rank}. ${p.name} · ${p.score} Pkt.`)
              ),
              el('button', {
                type: 'button',
                class: 'btn btn--sm',
                onClick: async () => {
                  const ok = await confirmDialog({
                    title: 'Teilnehmende Person entfernen?',
                    body: `„${p.name}“ und alle Antworten dieser Person in diesem Quiz werden entfernt.`,
                    confirmLabel: 'Entfernen',
                    danger: true
                  });
                  if (ok) emitHost('host:kickPlayer', { playerId: p.id }, `${p.name} entfernt.`);
                }
              }, 'Entfernen')
            )
          )
        )
      : el('p', { class: 'hint' }, 'Noch keine Personen beigetreten.')
  );

  return el('div', { class: 'host-grid' }, slideNav, el('div', {}, stageControls, qaModeration, rosterCard));
}

function buildQuizzesTab() {
  const quizzes = state.quizzes || [];
  const topBar = el('div', { class: 'card', style: { marginBottom: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' } },
    el('div', {},
      el('h2', { style: { margin: 0, fontSize: '1.15rem' } }, 'Mehrere Quizze & Räume verwalten'),
      el('p', { class: 'hint', style: { margin: '0.2rem 0 0' } },
        'Alle Quizze starten im Standby. Erst nach Klick auf „▶ Starten“ öffnet sich die Lobby über ihren 6-stelligen Code.'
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
          hint: 'z. B. Sommerfest-Pubquiz oder Vorstands-Workshop',
          defaultValue: '',
          confirmLabel: 'Quiz anlegen',
          extraSelect: {
            label: 'Vorlage',
            options: [
              { value: 'blank', label: 'Leeres Starter-Quiz (2 Folien)' },
              { value: 'sh-asus', label: 'sh.asus Vollversammlung (15 Folien)' }
            ]
          }
        });
        if (res) {
          emitHost('host:createQuiz', { title: res.value, template: res.extra || 'blank' }, 'Neues Quiz erstellt!');
        }
      }
    }, '+ Neues Quiz erstellen')
  );

  const cards = quizzes.map((q) => {
    const isSelected = q.id === state.quizId;
    const joinUrl = `${window.location.origin}/`;
    const beamerUrl = `${window.location.origin}${getBeamerUrl(q.slug, q.joinCode)}`;

    return el('article', {
      class: 'card',
      style: {
        borderColor: isSelected ? 'var(--crimson)' : 'var(--border)',
        display: 'flex',
        flexDirection: 'column',
        gap: '0.75rem',
        justifyContent: 'space-between'
      }
    },
      el('div', {},
        el('div', { style: { display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.4rem' } },
          q.isLive ? el('span', { class: 'pill pill--crimson' }, '● Gestartet') : el('span', { class: 'pill' }, 'Standby'),
          q.joinCode ? el('span', { class: 'pill pill--ochre tabular' }, `Code: ${formatJoinCode(q.joinCode)}`) : null,
          isSelected ? el('span', { class: 'pill pill--petrol' }, 'Im Cockpit gewählt') : null
        ),
        el('h3', { style: { margin: '0 0 0.25rem' } }, q.title),
        el('p', { class: 'hint', style: { margin: 0 } },
          `${q.slideCount} Folien · ${q.playerCount} Teilnehmende (${q.connectedCount} aktiv) · ${q.qaCount} Q&A`
        )
      ),
      el('div', { class: 'control-bar', style: { margin: 0 } },
        !isSelected
          ? el('button', {
              type: 'button',
              class: 'btn btn--sm btn--petrol',
              onClick: () => emitHost('host:selectQuiz', { quizId: q.id })
            }, 'Auswählen')
          : null,
        !q.isLive
          ? el('button', {
              type: 'button',
              class: 'btn btn--sm btn--primary',
              onClick: () => emitHost('host:startSession', { quizId: q.id }, `„${q.title}“ gestartet – Lobby ist live!`)
            }, '▶ Starten')
          : el('button', {
              type: 'button',
              class: 'btn btn--sm btn--danger',
              onClick: async () => {
                const ok = await confirmDialog({
                  title: 'Sitzung beenden?',
                  body: `„${q.title}“ wird beendet, der alte Code verfällt und der Beamer wechselt in den Standby.`,
                  confirmLabel: 'Beenden',
                  danger: true
                });
                if (ok) emitHost('host:stopSession', { quizId: q.id }, `„${q.title}“ beendet.`);
              }
            }, '⏹ Beenden'),
        el('button', {
          type: 'button',
          class: 'btn btn--sm',
          onClick: () => emitHost('host:duplicateQuiz', { quizId: q.id }, 'Quiz dupliziert!')
        }, 'Duplizieren'),
        el('button', {
          type: 'button',
          class: 'btn btn--sm',
          onClick: async () => {
            const res = await promptDialog({
              title: 'Quiz umbenennen',
              label: 'Neuer Titel',
              defaultValue: q.title,
              confirmLabel: 'Umbenennen'
            });
            if (res) emitHost('host:renameQuiz', { quizId: q.id, title: res.value }, 'Titel aktualisiert.');
          }
        }, 'Umbenennen'),
        el('button', {
          type: 'button',
          class: 'btn btn--sm',
          onClick: async () => {
            await navigator.clipboard?.writeText(joinUrl).catch(() => {});
            showToast(`Teilnahme-Link kopiert: ${joinUrl}`, 'info');
          }
        }, 'Link kopieren'),
        el('button', {
          type: 'button',
          class: 'btn btn--sm',
          onClick: async () => {
            if (q.joinCode) await navigator.clipboard?.writeText(q.joinCode).catch(() => {});
            showToast(`Raum-Code kopiert: ${formatJoinCode(q.joinCode)}`, 'info');
          }
        }, 'Code kopieren'),
        el('button', {
          type: 'button',
          class: 'btn btn--sm',
          onClick: () => emitHost('host:regenerateCode', { quizId: q.id }, 'Neuer Raum-Code generiert.')
        }, 'Code erneuern'),
        el('a', { href: beamerUrl, target: '_blank', class: 'btn btn--sm' }, 'Beamer ↗'),
        quizzes.length > 1
          ? el('button', {
              type: 'button',
              class: 'btn btn--sm btn--danger',
              onClick: async () => {
                const ok = await confirmDialog({
                  title: 'Quiz endgültig löschen?',
                  body: `Das Quiz „${q.title}“ inkl. aller Folien, Antworten und Q&A-Einträge wird dauerhaft gelöscht.`,
                  confirmLabel: 'Löschen',
                  danger: true
                });
                if (ok) emitHost('host:deleteQuiz', { quizId: q.id }, 'Quiz gelöscht.');
              }
            }, 'Löschen')
          : null
      )
    );
  });

  return el('div', {}, topBar, el('div', { class: 'quiz-card-grid' }, ...cards));
}

function createEmptySlide(type) {
  const id = `slide-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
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
    return { id, type: 'wordcloud', title: 'Neue Wortwolke', subtitle: '', maxEntriesPerPlayer: 3, placeholder: 'Dein Begriff …' };
  }
  if (type === 'ranking') {
    return { id, type: 'ranking', title: 'Neues Prioritäten-Ranking', subtitle: '', items: ['Punkt 1', 'Punkt 2', 'Punkt 3'], maxSelect: 3 };
  }
  if (type === 'scale') {
    return { id, type: 'scale', title: 'Neue Skala-Bewertung', subtitle: '', statements: ['Aussage 1', 'Aussage 2'], minLabel: '1 = Trifft gar nicht zu', maxLabel: '5 = Trifft voll zu', maxScale: 5 };
  }
  if (type === 'open') {
    return { id, type: 'open', title: 'Offene Karten-Abfrage', subtitle: '', placeholder: 'Deine Gedanken …', maxLength: 200 };
  }
  if (type === 'qa') {
    return { id, type: 'qa', title: 'Offenes Q&A & Ideenwand', subtitle: '', placeholder: 'Frage oder Vorschlag …' };
  }
  return { id, type: 'poll', title: 'Neue Umfrage', subtitle: '', allowMultiple: false, options: ['Option 1', 'Option 2', 'Option 3'] };
}

function buildEditorTab() {
  const newTypeSelect = el('select', { class: 'input', style: { width: 'auto' }, 'aria-label': 'Folientyp zum Hinzufügen' },
    ...Object.entries(SLIDE_TYPE_LABELS).map(([k, label]) => el('option', { value: k }, label))
  );

  const setNumIfValid = (rawVal, setter) => {
    if (rawVal === '') return;
    const n = Number(rawVal);
    if (Number.isFinite(n)) setter(n);
  };

  const toolbar = el('div', { class: 'card', style: { marginBottom: '1rem' } },
    el('div', { style: { display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center' } },
      el('div', { style: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' } },
        newTypeSelect,
        el('button', {
          type: 'button',
          class: 'btn btn--sm btn--petrol',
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
        }, '+ Folie hinzufügen')
      ),
      el('div', { style: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap' } },
        el('button', {
          type: 'button',
          class: 'btn btn--sm',
          onClick: () => downloadExport('/api/host/deck.json', `${state.quizSlug}-deck.json`)
        }, 'JSON exportieren'),
        el('button', {
          type: 'button',
          class: 'btn btn--sm',
          onClick: () => {
            importInput.value = JSON.stringify(draftSlides, null, 2);
            importDialog.showModal();
          }
        }, 'JSON importieren'),
        el('button', {
          type: 'button',
          class: 'btn btn--sm',
          onClick: async () => {
            const ok = await confirmDialog({
              title: 'Standard-sh.asus-Folien wiederherstellen?',
              body: 'Alle Folien dieses Quiz werden durch die 15 sh.asus-Standardfolien ersetzt.',
              confirmLabel: 'Wiederherstellen',
              danger: true
            });
            if (ok) {
              editorDirty = false;
              forceEditorSync = true;
              emitHost('host:resetDefaultSlides', {}, 'Standardfolien wiederhergestellt.');
            }
          }
        }, 'sh.asus-Standard laden'),
        el('button', {
          id: 'editor-toolbar-save',
          type: 'button',
          class: 'btn btn--sm btn--primary',
          onClick: saveEditorSlides
        }, editorDirty ? 'Änderungen speichern *' : 'Änderungen speichern')
      )
    )
  );

  const cards = draftSlides.map((slide, idx) => {
    const markDirty = () => {
      editorDirty = true;
      const sticky = document.getElementById('editor-sticky-save');
      if (sticky) sticky.hidden = false;
      const toolbarSave = document.getElementById('editor-toolbar-save');
      if (toolbarSave) toolbarSave.textContent = 'Änderungen speichern *';
    };

    const titleIn = el('input', {
      type: 'text',
      class: 'input',
      value: slide.title,
      onInput: (e) => { slide.title = e.target.value; markDirty(); }
    });
    const subIn = el('input', {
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
          ? 'Mindestens 2 Optionen nötig (aktuell unter Minimum).'
          : (len > maxOpts
              ? `Maximal ${maxOpts} Optionen werden gespeichert (aktuell ${len}).`
              : `${len} / ${maxOpts} Optionen aktiv.`);
        optHint.style.color = len < 2 || len > maxOpts ? 'var(--danger)' : '';
      };

      let rebuildCorrectSelect = () => {};

      const optArea = el('textarea', {
        class: 'input',
        rows: 4,
        onInput: (e) => {
          slide.options = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
          updateOptHint();
          rebuildCorrectSelect();
          markDirty();
        }
      }, (slide.options || []).join('\n'));
      updateOptHint();

      extraFields.push(el('div', { class: 'field' },
        el('label', {}, `Antwortoptionen (2–${maxOpts}, eine pro Zeile)`),
        optArea,
        optHint
      ));

      if (slide.type === 'poll') {
        extraFields.push(
          el('label', { style: { display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' } },
            el('input', {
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
          type: 'number',
          class: 'input',
          min: 5,
          max: 180,
          value: slide.durationSec || 25,
          onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.durationSec = n; }); markDirty(); }
        });
        const expIn = el('input', {
          type: 'text',
          class: 'input',
          value: slide.explanation || '',
          onInput: (e) => { slide.explanation = e.target.value; markDirty(); }
        });
        extraFields.push(
          el('div', { class: 'editor-two-col' },
            el('div', { class: 'field' }, el('label', {}, 'Richtige Antwort'), correctSelect),
            el('div', { class: 'field' }, el('label', {}, 'Zeitlimit (5–180 Sek.)'), durIn)
          ),
          el('div', { class: 'field' }, el('label', {}, 'Kurze Erklärung nach Auflösung'), expIn)
        );
      }
    } else if (slide.type === 'estimate') {
      const estWarn = el('span', { class: 'hint' });
      const checkEst = () => {
        if (!(slide.max > slide.min)) {
          estWarn.textContent = 'Hinweis: Maximum muss größer als Minimum sein.';
          estWarn.style.color = 'var(--danger)';
        } else if (slide.correctValue < slide.min || slide.correctValue > slide.max) {
          estWarn.textContent = 'Hinweis: Zielwert liegt außerhalb von Minimum–Maximum (wird beim Speichern begrenzt).';
          estWarn.style.color = 'var(--danger)';
        } else {
          estWarn.textContent = '';
          estWarn.style.color = '';
        }
      };
      checkEst();
      extraFields.push(
        el('div', { class: 'editor-two-col' },
          el('div', { class: 'field' }, el('label', {}, 'Minimum'),
            el('input', { type: 'number', class: 'input', value: slide.min, onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.min = n; }); checkEst(); markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', {}, 'Maximum'),
            el('input', { type: 'number', class: 'input', value: slide.max, onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.max = n; }); checkEst(); markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', {}, 'Schrittweite (Step)'),
            el('input', { type: 'number', class: 'input', min: 1, value: slide.step || 1, onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.step = n; }); markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', {}, 'Richtiger Zielwert'),
            el('input', { type: 'number', class: 'input', value: slide.correctValue, onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.correctValue = n; }); checkEst(); markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', {}, 'Einheit (z. B. Studierende, m)'),
            el('input', { type: 'text', class: 'input', value: slide.unit || '', onInput: (e) => { slide.unit = e.target.value; markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', {}, 'Zeitlimit (5–180 Sek.)'),
            el('input', { type: 'number', class: 'input', min: 5, max: 180, value: slide.durationSec || 25, onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.durationSec = n; }); markDirty(); } })
          )
        ),
        estWarn,
        el('div', { class: 'field' }, el('label', {}, 'Kurze Erklärung nach Auflösung'),
          el('input', { type: 'text', class: 'input', value: slide.explanation || '', onInput: (e) => { slide.explanation = e.target.value; markDirty(); } })
        )
      );
    } else if (slide.type === 'wordcloud') {
      extraFields.push(
        el('div', { class: 'editor-two-col' },
          el('div', { class: 'field' }, el('label', {}, 'Max. Begriffe pro Person (1–5)'),
            el('input', { type: 'number', class: 'input', min: 1, max: 5, value: slide.maxEntriesPerPlayer || 3, onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.maxEntriesPerPlayer = n; }); markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', {}, 'Eingabe-Platzhalter'),
            el('input', { type: 'text', class: 'input', value: slide.placeholder || '', onInput: (e) => { slide.placeholder = e.target.value; markDirty(); } })
          )
        )
      );
    } else if (slide.type === 'ranking') {
      const rankHint = el('span', { class: 'hint' });
      const maxSelectIn = el('input', {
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
        rankHint.textContent = len < 2 ? 'Mindestens 2 Auswahlpunkte nötig.' : `${len} / 10 Punkte aktiv.`;
        rankHint.style.color = len < 2 ? 'var(--danger)' : '';
      };
      updateRankHint();
      extraFields.push(
        el('div', { class: 'field' },
          el('label', {}, 'Auswahlpunkte (2–10, einer pro Zeile)'),
          el('textarea', {
            class: 'input',
            rows: 4,
            onInput: (e) => {
              slide.items = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
              updateRankHint();
              markDirty();
            }
          }, (slide.items || []).join('\n')),
          rankHint
        ),
        el('div', { class: 'field' }, el('label', {}, 'Max. auswählbare Prioritäten (1–5)'), maxSelectIn)
      );
    } else if (slide.type === 'scale') {
      const scaleHint = el('span', { class: 'hint' });
      const updateScaleHint = () => {
        const len = (slide.statements || []).length;
        scaleHint.textContent = len < 1 ? 'Mindestens 1 Aussage nötig.' : `${len} / 6 Aussagen aktiv.`;
        scaleHint.style.color = len < 1 ? 'var(--danger)' : '';
      };
      updateScaleHint();
      extraFields.push(
        el('div', { class: 'field' },
          el('label', {}, 'Aussagen für die Bewertung (1–6, eine pro Zeile)'),
          el('textarea', {
            class: 'input',
            rows: 4,
            onInput: (e) => {
              slide.statements = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
              updateScaleHint();
              markDirty();
            }
          }, (slide.statements || []).join('\n')),
          scaleHint
        ),
        el('div', { class: 'editor-two-col' },
          el('div', { class: 'field' }, el('label', {}, 'Skalen-Maximum (3–10)'),
            el('input', { type: 'number', class: 'input', min: 3, max: 10, value: slide.maxScale || 5, onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.maxScale = n; }); markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', {}, 'Beschriftung links (Minimum)'),
            el('input', { type: 'text', class: 'input', value: slide.minLabel || '', onInput: (e) => { slide.minLabel = e.target.value; markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', {}, 'Beschriftung rechts (Maximum)'),
            el('input', { type: 'text', class: 'input', value: slide.maxLabel || '', onInput: (e) => { slide.maxLabel = e.target.value; markDirty(); } })
          )
        )
      );
    } else if (slide.type === 'open') {
      extraFields.push(
        el('div', { class: 'editor-two-col' },
          el('div', { class: 'field' }, el('label', {}, 'Eingabe-Platzhalter'),
            el('input', { type: 'text', class: 'input', value: slide.placeholder || '', onInput: (e) => { slide.placeholder = e.target.value; markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', {}, 'Maximale Zeichenlänge (40–400)'),
            el('input', { type: 'number', class: 'input', min: 40, max: 400, value: slide.maxLength || 200, onInput: (e) => { setNumIfValid(e.target.value, (n) => { slide.maxLength = n; }); markDirty(); } })
          )
        )
      );
    } else if (slide.type === 'qa') {
      extraFields.push(
        el('div', { class: 'field' }, el('label', {}, 'Eingabe-Platzhalter'),
          el('input', { type: 'text', class: 'input', value: slide.placeholder || '', onInput: (e) => { slide.placeholder = e.target.value; markDirty(); } })
        )
      );
    }

    return el('div', { class: 'editor-card', dataset: { slideId: slide.id } },
      el('div', { class: 'editor-card__head' },
        el('span', { class: 'pill pill--petrol' }, `${idx + 1}. ${SLIDE_TYPE_LABELS[slide.type] || slide.type}`),
        el('div', { style: { display: 'flex', gap: '0.35rem', flexWrap: 'wrap' } },
          el('button', {
            type: 'button',
            class: 'btn btn--sm',
            onClick: () => {
              const copy = structuredClone(slide);
              copy.id = `slide-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
              draftSlides.splice(idx + 1, 0, copy);
              editorDirty = true;
              renderHostApp();
            }
          }, 'Duplizieren'),
          el('button', {
            type: 'button',
            class: 'btn btn--sm',
            disabled: idx === 0,
            onClick: () => {
              [draftSlides[idx - 1], draftSlides[idx]] = [draftSlides[idx], draftSlides[idx - 1]];
              editorDirty = true;
              renderHostApp();
            }
          }, '↑ Hoch'),
          el('button', {
            type: 'button',
            class: 'btn btn--sm',
            disabled: idx === draftSlides.length - 1,
            onClick: () => {
              [draftSlides[idx + 1], draftSlides[idx]] = [draftSlides[idx], draftSlides[idx + 1]];
              editorDirty = true;
              renderHostApp();
            }
          }, '↓ Runter'),
          el('button', {
            type: 'button',
            class: 'btn btn--sm btn--danger',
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
          }, 'Löschen')
        )
      ),
      el('div', { class: 'editor-two-col' },
        el('div', { class: 'field' }, el('label', {}, 'Frage / Überschrift'), titleIn),
        el('div', { class: 'field' }, el('label', {}, 'Erklärender Untertitel (optional)'), subIn)
      ),
      ...extraFields
    );
  });

  const stickySave = el('div', { id: 'editor-sticky-save', class: 'editor-sticky-save', hidden: !editorDirty },
    el('span', {}, 'Du hast ungespeicherte Folien-Änderungen.'),
    el('div', { style: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap' } },
      el('button', {
        type: 'button',
        class: 'btn btn--sm',
        style: { background: 'rgba(255,255,255,0.14)', color: '#fff', borderColor: 'rgba(255,255,255,0.28)' },
        onClick: () => {
          draftSlides = structuredClone(state?.slides || []);
          editorDirty = false;
          renderHostApp();
          showToast('Entwurfsänderungen verworfen.', 'info');
        }
      }, 'Verwerfen'),
      el('button', {
        type: 'button',
        class: 'btn btn--sm btn--primary',
        onClick: saveEditorSlides
      }, 'Jetzt speichern')
    )
  );

  return el('div', {}, toolbar, ...cards, stickySave);
}

function buildExportAndSystemTab() {
  const m = state.systemMetrics || {};
  const memPct = m.memLimitMb ? Math.min(100, Math.round(((m.rssMb || 0) / m.memLimitMb) * 100)) : 0;

  const sysCard = el('div', { class: 'card' },
    el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.85rem' } },
      el('div', {},
        el('h2', { style: { margin: 0 } }, 'Server-Auslastung & Speicher (Live)'),
        el('p', { class: 'hint', style: { margin: '0.2rem 0 0' } }, 'Persistente SQLite-WAL-Datenbank im Docker-Volume (/app/data/quiz.db).')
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
      }, 'Werte aktualisieren')
    ),
    el('div', { class: 'metric-grid' },
      el('div', { class: 'metric-card' },
        el('div', { class: 'hint' }, 'CPU-Auslastung (Container)'),
        el('div', { class: 'metric-card__val tabular' }, `${m.cpuPercent ?? 0} %`)
      ),
      el('div', { class: 'metric-card' },
        el('div', { class: 'hint' }, 'Arbeitsspeicher (RSS / Limit)'),
        el('div', { class: 'metric-card__val tabular' }, `${m.rssMb ?? 0} / ${m.memLimitMb ?? 384} MiB`),
        el('div', { class: 'progress-track' }, el('div', { class: 'progress-fill', style: { width: `${memPct}%` } }))
      ),
      el('div', { class: 'metric-card' },
        el('div', { class: 'hint' }, 'Event-Loop Verzögerung (p95)'),
        el('div', { class: 'metric-card__val tabular' }, `${m.eventLoopP95Ms ?? 0} ms`)
      ),
      el('div', { class: 'metric-card' },
        el('div', { class: 'hint' }, 'Aktive WebSockets (Gesamt)'),
        el('div', { class: 'metric-card__val tabular' }, `${m.activeSockets?.total ?? 0}`),
        el('div', { class: 'hint', style: { marginTop: '0.2rem' } },
          `${m.activeSockets?.players ?? 0} Handy · ${m.activeSockets?.beamers ?? 0} Beamer · ${m.activeSockets?.hosts ?? 0} Host`
        )
      ),
      el('div', { class: 'metric-card' },
        el('div', { class: 'hint' }, 'SQLite WAL-Datenbankgröße'),
        el('div', { class: 'metric-card__val tabular' }, `${m.dbSizeKb ?? 0} KB`)
      )
    )
  );

  return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '1rem' } },
    sysCard,
    el('div', { class: 'card' },
      el('h2', { style: { margin: '0 0 0.5rem' } }, `Protokoll & Daten exportieren (${state.quizTitle})`),
      el('p', { class: 'hint', style: { marginBottom: '1rem' } },
        'Exportiere alle Ergebnisse, Ranglisten, Wortwolken, Skala-Schnitte, offene Karten, Prioritäten und Q&A-Vorschläge dieses Quiz.'
      ),
      el('div', { style: { display: 'flex', gap: '0.75rem', flexWrap: 'wrap' } },
        el('button', {
          type: 'button',
          class: 'btn btn--primary',
          onClick: () => downloadExport('/api/host/export.md', `${state.quizSlug}-auswertung.md`)
        }, 'Vorstandsprotokoll (.md) herunterladen'),
        el('button', {
          type: 'button',
          class: 'btn btn--petrol',
          onClick: () => downloadExport('/api/host/export.csv', `${state.quizSlug}-auswertung.csv`)
        }, 'Excel-Tabelle (.csv) herunterladen')
      )
    ),
    el('div', { class: 'card' },
      el('h2', { style: { margin: '0 0 0.5rem' } }, 'Dieses Quiz zurücksetzen'),
      el('p', { class: 'hint', style: { marginBottom: '1rem' } },
        'Nützlich nach einem Probelauf vor der Vollversammlung (betrifft nur das aktuell gewählte Quiz).'
      ),
      el('div', { style: { display: 'flex', gap: '0.75rem', flexWrap: 'wrap' } },
        el('button', {
          type: 'button',
          class: 'btn',
          onClick: async () => {
            const ok = await confirmDialog({
              title: 'Nur Antworten zurücksetzen?',
              body: 'Alle Abstimmungen und Punkte werden auf 0 gesetzt; Teilnehmende bleiben eingeloggt.',
              confirmLabel: 'Antworten leeren',
              danger: true
            });
            if (ok) emitHost('host:resetResponses', { includePlayers: false, includeQa: false }, 'Antworten geleert.');
          }
        }, 'Nur Antworten & Punkte zurücksetzen'),
        el('button', {
          type: 'button',
          class: 'btn btn--danger',
          onClick: async () => {
            const ok = await confirmDialog({
              title: 'Komplette Session zurücksetzen?',
              body: 'Alle Antworten, Teilnehmenden und Q&A-Beiträge dieses Quiz werden gelöscht. Das Folien-Deck bleibt erhalten.',
              confirmLabel: 'Alles leeren',
              danger: true
            });
            if (ok) emitHost('host:resetResponses', { includePlayers: true, includeQa: true }, 'Session komplett zurückgesetzt.');
          }
        }, 'Alles leeren (für Neustart)')
      )
    )
  );
}

function renderHostApp() {
  if (!state) return;
  const beamerHref = getBeamerUrl(state.quizSlug, state.joinCode);
  const playerHref = '/';

  const header = el('header', { class: 'host-header' },
    el('div', { style: { display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' } },
      el('div', { class: 'brand-badge' },
        el('span', { class: 'brand-dot' }, 'sh.asus'),
        el('span', {}, 'Quiz-Studio & Steuerung')
      ),
      el('span', { id: 'host-player-pill', class: 'pill pill--petrol tabular' }, `${state.playerCount} Teilnehmende (${state.connectedCount} aktiv)`)
    ),
    el('div', { style: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap' } },
      el('a', { href: beamerHref, target: '_blank', class: 'btn btn--sm' }, 'Beamer öffnen ↗'),
      el('a', { href: playerHref, target: '_blank', class: 'btn btn--sm' }, 'Teilnehmer-Ansicht ↗')
    )
  );

  const quizSelect = el('select', {
    class: 'input',
    style: { width: 'auto', minHeight: '38px' },
    'aria-label': 'Aktives Quiz auswählen',
    onChange: (e) => emitHost('host:selectQuiz', { quizId: e.target.value })
  },
    ...(state.quizzes || []).map((q) =>
      el('option', { value: q.id, selected: q.id === state.quizId },
        `${q.title}${q.isLive ? ' (Live)' : ' (Standby)'}`
      )
    )
  );

  const switcher = el('div', { class: 'quiz-switcher' },
    el('div', { style: { display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' } },
      el('strong', { style: { fontSize: '0.92rem' } }, 'Aktives Quiz:'),
      quizSelect,
      state.isLive
        ? el('span', { class: 'pill pill--crimson' }, '● Gestartet')
        : el('span', { class: 'pill' }, 'Standby (nicht gestartet)'),
      state.joinCode
        ? el('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' } },
            el('span', { class: 'pill tabular' }, `Code: ${formatJoinCode(state.joinCode)}`),
            el('button', {
              type: 'button',
              class: 'btn btn--sm',
              onClick: async () => {
                try {
                  await navigator.clipboard.writeText(state.joinCode);
                  showToast(`Raum-Code ${formatJoinCode(state.joinCode)} kopiert!`, 'success');
                } catch {
                  showToast(`Raum-Code: ${formatJoinCode(state.joinCode)}`, 'info');
                }
              }
            }, 'Code kopieren'),
            el('button', {
              type: 'button',
              class: 'btn btn--sm',
              onClick: async () => {
                const fullBeamer = `${window.location.origin}${beamerHref}`;
                try {
                  await navigator.clipboard.writeText(fullBeamer);
                  showToast('Geschützter Beamer-Link kopiert!', 'success');
                } catch {
                  showToast(fullBeamer, 'info');
                }
              }
            }, 'Beamer-Link kopieren')
          )
        : null
    ),
    !state.isLive
      ? el('button', {
          type: 'button',
          class: 'btn btn--sm btn--petrol',
          onClick: () => emitHost('host:startSession', {}, 'Sitzung gestartet – Lobby ist jetzt live!')
        }, '▶ Sitzung starten')
      : el('button', {
          type: 'button',
          class: 'btn btn--sm btn--danger',
          onClick: async () => {
            const ok = await confirmDialog({
              title: 'Sitzung beenden?',
              body: 'Die Live-Teilnahme wird für alle geschlossen, der alte Code verfällt und der Beamer wechselt in den Standby.',
              confirmLabel: 'Beenden',
              danger: true
            });
            if (ok) emitHost('host:stopSession', {}, 'Sitzung beendet.');
          }
        }, '⏹ Beenden')
  );

  const tabs = el('div', { class: 'host-tabs', role: 'tablist' },
    [
      { id: 'live', label: 'Steuerung' },
      { id: 'quizzes', label: `Quizze (${(state.quizzes || []).length})` },
      { id: 'editor', label: 'Folien-Editor' },
      { id: 'export', label: 'Auswertung & System' }
    ].map((t) =>
      el('button', {
        type: 'button',
        role: 'tab',
        'aria-selected': String(activeTab === t.id),
        class: `host-tab ${activeTab === t.id ? 'is-active' : ''}`,
        onClick: () => { activeTab = t.id; renderHostApp(); }
      }, t.label)
    )
  );

  let body;
  if (activeTab === 'live') body = buildLiveTab();
  else if (activeTab === 'quizzes') body = buildQuizzesTab();
  else if (activeTab === 'editor') body = buildEditorTab();
  else body = buildExportAndSystemTab();

  const mobileRemote = activeTab === 'live'
    ? (state.isLive
        ? el('div', { class: 'host-mobile-remote' },
            el('button', {
              type: 'button',
              class: 'btn btn--sm',
              disabled: state.currentSlideIndex <= 0,
              onClick: () => emitHost('host:goToSlide', { index: state.currentSlideIndex - 1 })
            }, '◀ Zurück'),
            el('button', {
              type: 'button',
              class: 'btn btn--sm btn--petrol',
              onClick: () => emitHost('host:setPhase', { phase: 'revealed' })
            }, 'Auflösen'),
            el('button', {
              type: 'button',
              class: 'btn btn--sm btn--primary',
              disabled: state.currentSlideIndex >= state.slides.length - 1,
              onClick: () => emitHost('host:goToSlide', { index: state.currentSlideIndex + 1 })
            }, 'Weiter ▶'),
            el('button', {
              type: 'button',
              class: 'btn btn--sm',
              onClick: () => emitHost('host:toggleOption', { option: 'showQrOverlay' })
            }, state.showQrOverlay ? 'QR Aus' : 'QR An')
          )
        : el('div', { class: 'host-mobile-remote', style: { gridTemplateColumns: '1fr' } },
            el('button', {
              type: 'button',
              class: 'btn btn--sm btn--petrol btn--full',
              onClick: () => emitHost('host:startSession', {}, 'Sitzung gestartet – Lobby ist jetzt live!')
            }, '▶ Sitzung starten (Lobby öffnen)')
          ))
    : null;

  rootEl.replaceChildren(...[header, switcher, tabs, body, mobileRemote].filter(Boolean));
}

document.addEventListener('keydown', (e) => {
  if (!state || !state.isLive || activeTab !== 'live') return;
  const tag = document.activeElement?.tagName?.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || document.querySelector('dialog[open]')) return;
  if (e.key === 'ArrowRight' && state.currentSlideIndex < state.slides.length - 1) {
    e.preventDefault();
    emitHost('host:goToSlide', { index: state.currentSlideIndex + 1 });
  } else if (e.key === 'ArrowLeft' && state.currentSlideIndex > 0) {
    e.preventDefault();
    emitHost('host:goToSlide', { index: state.currentSlideIndex - 1 });
  } else if (e.key === ' ') {
    e.preventDefault();
    emitHost('host:setPhase', { phase: state.slidePhase === 'revealed' ? 'open' : 'revealed' });
  }
});

if (hostPin) {
  connectHost(hostPin);
} else {
  renderLogin();
}
