import {
  el,
  formatRemaining,
  formatJoinCode,
  spawnFloatingReaction,
  SLIDE_TYPE_LABELS,
  TILE_COLORS,
  showToast,
  attachClosedByFallback,
  initFormValidation
} from './ui.js';

const REACTIONS = ['👏', '❤️', '🔥', '👍', '😂'];

const params = new URLSearchParams(window.location.search);
const quizSlug = params.get('q') || '';
const storageScope = quizSlug || 'live';

const LS_ID = `livequiz_player_id_${storageScope}`;
const LS_NAME = `livequiz_player_name_${storageScope}`;

const mainEl = document.getElementById('player-main');
const quizTitleEl = document.getElementById('player-quiz-title');
const scorebarEl = document.getElementById('player-scorebar');
const dockEl = document.getElementById('player-dock');
const reactionBarEl = document.getElementById('reaction-bar');
const qaBadgeEl = document.getElementById('qa-badge-count');
const qaDrawer = document.getElementById('qa-drawer');
const qaModalForm = document.getElementById('qa-modal-form');
const qaModalInput = document.getElementById('qa-modal-input');
const qaModalAnon = document.getElementById('qa-modal-anon');
const qaModalList = document.getElementById('qa-modal-list');

attachClosedByFallback(qaDrawer);
initFormValidation(qaDrawer);

document.getElementById('open-qa-btn').addEventListener('click', () => qaDrawer.showModal());
document.getElementById('close-qa-btn').addEventListener('click', () => qaDrawer.close());
qaDrawer.addEventListener('close', () => { qaDrawer.returnValue = ''; });

let state = null;
let serverOffsetMs = 0;
let lastRenderKey = '';
let lastHadAnswer = false;
let localRankingOrder = [];
let localEstimateValue = null;
let localMultiChoices = [];
let localScaleRatings = [];
let totalSlideDurationMs = 0;
let wasDisconnected = false;

function getStoredPlayerId() {
  let id = localStorage.getItem(LS_ID);
  if (!id) {
    id = crypto.randomUUID ? crypto.randomUUID() : `p-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(LS_ID, id);
  }
  return id;
}

const socket = io({
  transports: ['websocket', 'polling'],
  auth: {
    role: 'player',
    playerId: getStoredPlayerId(),
    quizSlug
  }
});

function resetLocalSession() {
  localStorage.removeItem(LS_NAME);
  localStorage.removeItem(LS_ID);
  localStorage.removeItem(`livequiz_player_branch_${storageScope}`);
  localStorage.removeItem(`shasus_player_name_${storageScope}`);
  localStorage.removeItem(`shasus_player_id_${storageScope}`);
  localStorage.removeItem(`shasus_player_branch_${storageScope}`);
  socket.auth.playerId = getStoredPlayerId();
  lastRenderKey = '';
  lastHadAnswer = false;
}

socket.on('disconnect', () => {
  wasDisconnected = true;
  if (state?.myPlayer) {
    showToast('Verbindung unterbrochen – verbinde automatisch neu …', 'info');
  }
});

socket.on('connect', () => {
  if (wasDisconnected) {
    wasDisconnected = false;
    if (state?.myPlayer) {
      showToast('Wieder verbunden – dein Spielstand ist gespeichert.', 'success');
    }
  }
});

socket.on('state:player', (nextState) => {
  if (!nextState.myPlayer && localStorage.getItem(LS_NAME)) {
    resetLocalSession();
  }
  serverOffsetMs = nextState.serverTime - Date.now();
  if (nextState.slideStartedAt && nextState.slideEndsAt) {
    totalSlideDurationMs = Math.max(1000, nextState.slideEndsAt - nextState.slideStartedAt);
  } else {
    totalSlideDurationMs = 0;
  }
  state = nextState;
  renderHeaderAndDock();
  renderMain();
  renderQaListInto(qaModalList);
  const inlineQaList = document.getElementById('inline-qa-list');
  if (inlineQaList) renderQaListInto(inlineQaList);
});

socket.on('quiz:reaction', ({ emoji }) => {
  if (!state?.reactionsEnabled || state.quizLocked) return;
  spawnFloatingReaction(emoji);
});

socket.on('player:resetSession', ({ reason } = {}) => {
  resetLocalSession();
  if (state) {
    state.myPlayer = null;
    state.myAnswer = null;
    renderHeaderAndDock();
    renderMain();
  }
  showToast(reason || 'Deine Sitzung wurde zurückgesetzt.', 'info');
});

socket.on('player:sessionEnded', ({ reason } = {}) => {
  resetLocalSession();
  if (state) {
    state.myPlayer = null;
    state.myAnswer = null;
    renderHeaderAndDock();
    renderMain();
  }
  showToast(reason || 'Die Sitzung wurde beendet.', 'info');
});

qaModalForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!qaModalForm.reportValidity()) return;
  const text = qaModalInput.value.trim();
  socket.emit('qa:submit', { text, anonymous: qaModalAnon.checked }, (res) => {
    if (!res?.ok) {
      showToast(res?.error || 'Konnte Beitrag nicht senden.', 'error');
      return;
    }
    qaModalForm.reset();
    qaModalAnon.checked = true;
    showToast('Dein Beitrag ist live auf der Ideenwand!', 'success');
  });
});

function isQaInteractive(s) {
  if (!s || s.quizLocked || !s.myPlayer) return false;
  if (s.mode === 'slide' && s.slide?.type === 'qa') {
    return s.slidePhase === 'open';
  }
  return Boolean(s.allowAnytimeQa);
}

function renderHeaderAndDock() {
  if (!state) return;
  quizTitleEl.textContent = state.myPlayer ? (state.quizTitle || '') : '';
  scorebarEl.replaceChildren();

  if (!state.myPlayer) {
    dockEl.hidden = true;
    if (qaDrawer.open) qaDrawer.close();
    return;
  }

  scorebarEl.append(
    el('span', { class: 'pill' }, state.myPlayer.name),
    el('span', { class: 'pill pill--crimson tabular' }, `${state.myPlayer.score} Pkt.`),
    state.myPlayer.rank
      ? el('span', { class: 'pill pill--petrol tabular' }, `Platz ${state.myPlayer.rank}`)
      : null
  );

  const qaCount = state.qaItems?.length || 0;
  qaBadgeEl.textContent = String(qaCount);
  const qaAllowed = state.allowAnytimeQa || (state.mode === 'slide' && state.slide?.type === 'qa');
  const qaInteractive = isQaInteractive(state);
  const openBtn = document.getElementById('open-qa-btn');
  openBtn.hidden = !qaAllowed;
  if (!qaAllowed && qaDrawer.open) qaDrawer.close();

  const qaModalSubmit = qaModalForm.querySelector('button[type="submit"]');
  qaModalInput.disabled = !qaInteractive;
  qaModalAnon.disabled = !qaInteractive;
  if (qaModalSubmit) qaModalSubmit.disabled = !qaInteractive;

  reactionBarEl.replaceChildren();
  if (state.reactionsEnabled && !state.quizLocked) {
    for (const emoji of REACTIONS) {
      reactionBarEl.append(
        el('button', {
          type: 'button',
          class: 'reaction-btn',
          'aria-label': `Reaktion ${emoji}`,
          onClick: () => socket.emit('player:reaction', { emoji })
        }, emoji)
      );
    }
  }

  dockEl.hidden = !qaAllowed && (!state.reactionsEnabled || state.quizLocked);
}

function renderJoinForm() {
  const savedName = localStorage.getItem(LS_NAME) || '';

  const codeInput = el('input', {
    id: 'join-code',
    type: 'text',
    inputmode: 'numeric',
    autocomplete: 'one-time-code',
    class: 'input code-input',
    required: true,
    minlength: 6,
    maxlength: 7,
    placeholder: '000 000',
    'aria-describedby': 'join-code-hint',
    'data-error': 'join-code-error'
  });

  codeInput.addEventListener('input', () => {
    const digits = codeInput.value.replace(/\D+/g, '').slice(0, 6);
    codeInput.value = digits.length > 3 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits;
    codeInput.setCustomValidity(digits.length === 6 ? '' : 'Bitte gib genau 6 Ziffern ein.');
  });

  const nameInput = el('input', {
    id: 'join-name',
    type: 'text',
    class: 'input',
    required: true,
    minlength: 2,
    maxlength: 28,
    autocomplete: 'nickname',
    placeholder: 'z. B. Lena M.',
    value: savedName,
    'aria-describedby': 'join-name-hint',
    'data-error': 'join-name-error'
  });

  const form = el('form', { novalidate: true },
    el('div', { class: 'field' },
      el('label', { for: 'join-code' }, '6-stelliger Raum-Code'),
      el('span', { id: 'join-code-hint', class: 'hint' }, 'Den Code siehst du auf dem Beamer oder von der Moderation.'),
      codeInput,
      el('div', { id: 'join-code-error', class: 'error-msg' },
        el('span', { role: 'img', 'aria-label': 'Fehler' }, '⚠'),
        ' Bitte gib den 6-stelligen Raum-Code ein.'
      )
    ),
    el('div', { class: 'field' },
      el('label', { for: 'join-name' }, 'Dein Name oder Spitzname'),
      el('span', { id: 'join-name-hint', class: 'hint' }, '2–28 Zeichen, erscheint in der Quiz-Rangliste.'),
      nameInput,
      el('div', { id: 'join-name-error', class: 'error-msg' },
        el('span', { role: 'img', 'aria-label': 'Fehler' }, '⚠'),
        ' Bitte gib mindestens 2 Zeichen ein.'
      )
    ),
    state.joinLocked
      ? el('p', { class: 'pill pill--ochre', style: { marginBottom: '0.85rem' } },
          '⏸ Der Beitritt wurde von der Moderation kurzzeitig pausiert.'
        )
      : null,
    el('button', {
      type: 'submit',
      class: 'btn btn--primary btn--full',
      disabled: Boolean(state.joinLocked)
    }, 'Mit Raum-Code beitreten')
  );

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const rawCode = codeInput.value.replace(/\D+/g, '').slice(0, 6);
    codeInput.setCustomValidity(rawCode.length === 6 ? '' : 'Bitte gib genau 6 Ziffern ein.');
    if (!form.reportValidity()) return;
    const name = nameInput.value.trim();
    const pid = getStoredPlayerId();
    socket.auth.playerId = pid;
    localStorage.setItem(LS_NAME, name);
    socket.emit('player:join', {
      playerId: pid,
      name,
      joinCode: rawCode
    }, (res) => {
      if (!res?.ok) {
        localStorage.removeItem(LS_NAME);
        showToast(res?.error || 'Anmeldung fehlgeschlagen.', 'error');
        return;
      }
      showToast(`Willkommen, ${res.player.name}!`, 'success');
    });
  });

  mainEl.replaceChildren(
    el('section', { class: 'card stage-enter' },
      el('span', { class: 'pill pill--petrol' }, 'Live-Quiz & Feedback'),
      el('h1', { class: 'slide-title', style: { marginTop: '0.65rem' } }, 'Mit Raum-Code beitreten'),
      el('p', { class: 'slide-subtitle', style: { marginBottom: '1.15rem' } },
        'Gib den 6-stelligen Code vom Beamer ein und spiele direkt am Handy mit.'
      ),
      form
    )
  );
  initFormValidation(form);
}

function renderStandbyView() {
  mainEl.replaceChildren(
    el('section', { class: 'card lobby-card stage-enter' },
      el('span', { class: 'pill pill--petrol' }, 'Standby'),
      el('h1', { class: 'slide-title', style: { marginTop: '0.85rem' } }, 'Aktuell läuft kein Live-Quiz'),
      el('p', { class: 'slide-subtitle' },
        'Sobald die Moderation eine Sitzung startet, erscheint hier automatisch die Anmeldung mit dem 6-stelligen Raum-Code.'
      ),
      el('p', { class: 'hint', style: { marginTop: '1rem', display: 'inline-flex', alignItems: 'center', gap: '0.45rem' } },
        el('span', { class: 'live-dot is-online' }),
        'Verbunden – diese Seite aktualisiert sich automatisch.'
      )
    )
  );
}

function renderQaListInto(container) {
  if (!container || !state) return;
  const items = state.qaItems || [];
  if (!items.length) {
    container.replaceChildren(
      el('p', { class: 'hint' }, 'Noch keine Beiträge – mach gerne den Anfang!')
    );
    return;
  }

  const qaInteractive = isQaInteractive(state);
  container.replaceChildren(
    ...items.map((item) => {
      const voteBtn = el('button', {
        type: 'button',
        class: `qa-upvote ${item.hasUpvoted ? 'is-voted' : ''}`,
        disabled: !qaInteractive,
        'aria-pressed': String(item.hasUpvoted),
        onClick: () => {
          socket.emit('qa:upvote', { qaId: item.id }, (res) => {
            if (!res?.ok) showToast(res?.error || 'Upvote fehlgeschlagen.', 'error');
          });
        }
      },
        el('span', { 'aria-hidden': 'true' }, '▲'),
        el('span', { class: 'tabular' }, String(item.upvoteCount))
      );

      return el('article', {
        class: `qa-card ${item.pinned ? 'is-pinned' : ''} ${item.answered ? 'is-answered' : ''}`
      },
        el('div', { style: { flex: '1', minWidth: 0 } },
          el('div', { style: { display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.35rem' } },
            item.pinned ? el('span', { class: 'pill pill--ochre' }, '📌 Angepinnt') : null,
            item.answered ? el('span', { class: 'pill pill--petrol' }, '✅ Beantwortet') : null,
            el('span', { class: 'hint', style: { margin: 0 } }, item.author)
          ),
          el('p', { style: { margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, item.text)
        ),
        voteBtn
      );
    })
  );
}

function buildSlideInteraction(slide) {
  const { slidePhase, myAnswer, aggregate, quizLocked } = state;
  const isOpen = slidePhase === 'open' && !quizLocked;
  const isRevealed = slidePhase === 'revealed';

  if (slide.type === 'poll' && slide.allowMultiple) {
    if (!localMultiChoices.length && Array.isArray(myAnswer?.choiceIndices)) {
      localMultiChoices = [...myAnswer.choiceIndices];
    }
    const showPollPct = (isRevealed || !state.hideResults) && !aggregate?.hidden && aggregate?.responseCount > 0;
    const totalMulti = Math.max(1, aggregate?.responseCount || 0);
    const grid = el('div', { class: 'answer-grid' });
    const renderOpts = () => {
      grid.replaceChildren(
        ...slide.options.map((opt, idx) => {
          const picked = localMultiChoices.includes(idx);
          const count = aggregate?.counts?.[idx] ?? 0;
          const pct = Math.round((count / totalMulti) * 100);
          const color = TILE_COLORS[idx % TILE_COLORS.length];
          return el('button', {
            type: 'button',
            class: `answer-tile ${picked ? 'is-selected' : ''}`,
            disabled: !isOpen,
            onClick: () => {
              if (picked) localMultiChoices = localMultiChoices.filter((i) => i !== idx);
              else localMultiChoices.push(idx);
              renderOpts();
            }
          },
            showPollPct
              ? el('span', { class: 'answer-tile__bar', style: { width: `${pct}%`, background: color } })
              : null,
            el('span', {
              class: 'answer-tile__key',
              style: { background: color }
            }, picked ? '✓' : String.fromCharCode(65 + idx)),
            el('span', { style: { flex: 1 } }, opt),
            showPollPct
              ? el('span', { class: 'hint tabular', style: { margin: 0 } }, `${pct}%`)
              : null
          );
        })
      );
    };
    renderOpts();

    return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '0.85rem' } },
      el('p', { class: 'hint', style: { margin: 0 } }, 'Mehrfachauswahl möglich:'),
      grid,
      isOpen
        ? el('button', {
            type: 'button',
            class: 'btn btn--primary btn--full',
            onClick: () => {
              socket.emit('player:answer', { choiceIndices: localMultiChoices }, (res) => {
                if (!res?.ok) showToast(res?.error || 'Auswahl fehlgeschlagen.', 'error');
                else showToast('Stimmen gespeichert!', 'success');
              });
            }
          }, myAnswer ? 'Auswahl aktualisieren' : 'Stimmen absenden')
        : null
    );
  }

  if (slide.type === 'poll' || slide.type === 'quiz') {
    const selectedIdx = myAnswer?.choiceIndex ?? null;
    const lockedByAnswer = slide.type === 'quiz' && selectedIdx !== null;
    const canPick = isOpen && !lockedByAnswer;
    const showBarPct = (isRevealed || (slide.type === 'poll' && !state.hideResults)) && !aggregate?.hidden && aggregate?.responseCount > 0;
    const useTwoCol = slide.type === 'quiz' && slide.options.length <= 4 && slide.options.every((o) => o.length <= 28);

    const grid = el('div', { class: `answer-grid ${useTwoCol ? 'answer-grid--two-col' : ''}` },
      ...slide.options.map((opt, idx) => {
        const isSelected = selectedIdx === idx;
        const isCorrect = isRevealed && slide.type === 'quiz' && aggregate?.correctIndex === idx;
        const isWrong = isRevealed && slide.type === 'quiz' && isSelected && aggregate?.correctIndex !== idx;
        const count = aggregate?.counts?.[idx] ?? 0;
        const total = Math.max(1, aggregate?.responseCount || 0);
        const pct = Math.round((count / total) * 100);
        const color = TILE_COLORS[idx % TILE_COLORS.length];

        let cls = 'answer-tile';
        if (isCorrect) cls += ' is-correct';
        else if (isWrong) cls += ' is-wrong';
        else if (isSelected) cls += ' is-selected';

        return el('button', {
          type: 'button',
          class: cls,
          disabled: !canPick,
          onClick: () => {
            socket.emit('player:answer', { choiceIndex: idx }, (res) => {
              if (!res?.ok) showToast(res?.error || 'Antwort nicht akzeptiert.', 'error');
              else showToast(slide.type === 'quiz' ? 'Antwort eingeloggt!' : 'Stimme gezählt!', 'success');
            });
          }
        },
          showBarPct
            ? el('span', { class: 'answer-tile__bar', style: { width: `${pct}%`, background: color } })
            : null,
          el('span', {
            class: 'answer-tile__key',
            style: { background: color }
          }, String.fromCharCode(65 + idx)),
          el('span', { style: { flex: 1 } }, opt),
          showBarPct
            ? el('span', { class: 'hint tabular', style: { margin: 0 } }, `${pct}%`)
            : null
        );
      })
    );

    const extras = [];
    if (lockedByAnswer && isOpen) {
      extras.push(el('p', { class: 'pill pill--petrol' }, '✓ Deine Antwort ist eingeloggt – gleich wird aufgelöst!'));
    }
    if (isRevealed && slide.type === 'quiz') {
      const won = selectedIdx !== null && selectedIdx === aggregate?.correctIndex;
      extras.push(
        el('p', { class: `pill ${won ? 'pill--petrol' : 'pill--crimson'}` },
          won ? '🎉 Richtig beantwortet!' : (selectedIdx === null ? 'Zeit abgelaufen' : 'Knapp daneben – nächste Frage!')
        )
      );
      if (aggregate?.explanation) {
        extras.push(el('div', { class: 'explain-box' }, aggregate.explanation));
      }
    }
    return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '0.85rem' } }, grid, ...extras);
  }

  if (slide.type === 'estimate') {
    const startVal = myAnswer?.value ?? localEstimateValue ?? Math.round((slide.min + slide.max) / 2);
    localEstimateValue = startVal;
    const valDisplay = el('div', { class: 'estimate-value tabular' },
      `${startVal.toLocaleString('de-AT')} ${slide.unit || ''}`.trim()
    );
    const range = el('input', {
      type: 'range',
      class: 'estimate-range',
      min: slide.min,
      max: slide.max,
      step: slide.step,
      value: startVal,
      disabled: !isOpen
    });
    range.addEventListener('input', () => {
      localEstimateValue = Number(range.value);
      valDisplay.textContent = `${localEstimateValue.toLocaleString('de-AT')} ${slide.unit || ''}`.trim();
    });

    const submitBtn = el('button', {
      type: 'button',
      class: 'btn btn--primary btn--full',
      disabled: !isOpen,
      onClick: () => {
        socket.emit('player:answer', { value: localEstimateValue }, (res) => {
          if (!res?.ok) showToast(res?.error || 'Konnte Schätzung nicht speichern.', 'error');
          else showToast('Schätzung gespeichert!', 'success');
        });
      }
    }, myAnswer ? 'Schätzung aktualisieren' : 'Schätzung absenden');

    return el('div', { class: 'estimate-box' },
      valDisplay,
      range,
      el('div', { style: { display: 'flex', justifyContent: 'space-between' }, class: 'hint tabular' },
        el('span', {}, slide.min.toLocaleString('de-AT')),
        el('span', {}, slide.max.toLocaleString('de-AT'))
      ),
      isOpen ? submitBtn : null,
      isRevealed && aggregate?.correctValue !== null
        ? el('div', { style: { display: 'flex', flexDirection: 'column', gap: '0.65rem' } },
            el('div', { class: 'estimate-compare' },
              el('div', { class: 'estimate-compare__cell' },
                el('div', { class: 'hint', style: { margin: 0 } }, 'Dein Tipp'),
                el('div', { class: 'estimate-compare__val tabular' },
                  typeof myAnswer?.value === 'number'
                    ? `${myAnswer.value.toLocaleString('de-AT')} ${slide.unit || ''}`.trim()
                    : '–'
                )
              ),
              el('div', { class: 'estimate-compare__cell', style: { borderColor: 'var(--success)', background: 'var(--success-soft)' } },
                el('div', { class: 'hint', style: { margin: 0 } }, 'Zielwert'),
                el('div', { class: 'estimate-compare__val tabular', style: { color: 'var(--success)' } },
                  `${aggregate.correctValue.toLocaleString('de-AT')} ${slide.unit || ''}`.trim()
                )
              )
            ),
            aggregate.explanation
              ? el('div', { class: 'explain-box' }, aggregate.explanation)
              : null
          )
        : null
    );
  }

  if (slide.type === 'wordcloud') {
    const myWords = myAnswer?.words || [];
    const remaining = Math.max(0, slide.maxEntriesPerPlayer - myWords.length);
    const input = el('input', {
      id: 'wc-input',
      type: 'text',
      class: 'input',
      required: true,
      minlength: 2,
      maxlength: 32,
      placeholder: slide.placeholder || 'Dein Stichwort …',
      disabled: !isOpen || remaining === 0,
      'aria-describedby': 'wc-hint',
      'data-error': 'wc-error'
    });
    const form = el('form', { novalidate: true },
      el('div', { class: 'field' },
        el('label', { for: 'wc-input' }, 'Begriff einsenden'),
        el('span', { id: 'wc-hint', class: 'hint' },
          remaining > 0
            ? `Noch ${remaining} von ${slide.maxEntriesPerPlayer} Begriffen möglich.`
            : 'Du hast alle deine Begriffe für diese Folie eingereicht.'
        ),
        input,
        el('div', { id: 'wc-error', class: 'error-msg' },
          el('span', { role: 'img', 'aria-label': 'Fehler' }, '⚠'),
          ' Bitte gib mindestens 2 Zeichen ein.'
        )
      ),
      el('button', {
        type: 'submit',
        class: 'btn btn--primary btn--full',
        disabled: !isOpen || remaining === 0
      }, 'Wort absenden')
    );

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      socket.emit('player:answer', { word: input.value.trim() }, (res) => {
        if (!res?.ok) showToast(res?.error || 'Konnte Begriff nicht senden.', 'error');
        else {
          form.reset();
          showToast('Begriff hinzugefügt!', 'success');
        }
      });
    });

    initFormValidation(form);

    return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '0.85rem' } },
      form,
      myWords.length
        ? el('div', {},
            el('span', { class: 'hint', style: { marginBottom: '0.4rem' } }, 'Deine eingesendeten Begriffe:'),
            el('div', { class: 'chip-list' }, ...myWords.map((w) => el('span', { class: 'chip' }, w)))
          )
        : null
    );
  }

  if (slide.type === 'ranking') {
    if (!localRankingOrder.length && Array.isArray(myAnswer?.order)) {
      localRankingOrder = [...myAnswer.order];
    }

    const countPill = el('span', { class: 'pill pill--petrol tabular' }, `${localRankingOrder.length} / ${slide.maxSelect} gewählt`);
    const listWrap = el('div', { class: 'answer-grid' });
    const renderItems = () => {
      countPill.textContent = `${localRankingOrder.length} / ${slide.maxSelect} gewählt`;
      listWrap.replaceChildren(
        ...slide.items.map((label, idx) => {
          const pos = localRankingOrder.indexOf(idx);
          const picked = pos >= 0;
          return el('button', {
            type: 'button',
            class: `rank-item ${picked ? 'is-picked' : ''}`,
            disabled: !isOpen,
            onClick: () => {
              if (picked) {
                localRankingOrder = localRankingOrder.filter((i) => i !== idx);
              } else if (localRankingOrder.length < slide.maxSelect) {
                localRankingOrder.push(idx);
              } else {
                showToast(`Maximal ${slide.maxSelect} Prioritäten auswählbar.`, 'info');
                return;
              }
              renderItems();
            }
          },
            el('span', { style: { fontWeight: 600 } }, label),
            el('span', { class: 'rank-badge tabular' }, picked ? String(pos + 1) : '+')
          );
        })
      );
    };
    renderItems();

    return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '0.85rem' } },
      el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' } },
        el('p', { class: 'hint', style: { margin: 0 } }, `Tippe der Reihe nach auf bis zu ${slide.maxSelect} Punkte:`),
        countPill
      ),
      listWrap,
      isOpen
        ? el('button', {
            type: 'button',
            class: 'btn btn--primary btn--full',
            onClick: () => {
              if (!localRankingOrder.length) {
                showToast('Bitte wähle mindestens einen Punkt aus.', 'error');
                return;
              }
              socket.emit('player:answer', { order: localRankingOrder }, (res) => {
                if (!res?.ok) showToast(res?.error || 'Konnte Ranking nicht senden.', 'error');
                else showToast('Deine Prioritäten wurden gespeichert!', 'success');
              });
            }
          }, myAnswer ? 'Prioritäten aktualisieren' : 'Prioritäten absenden')
        : null
    );
  }

  if (slide.type === 'scale') {
    const maxScale = slide.maxScale || 5;
    if (localScaleRatings.length !== slide.statements.length) {
      localScaleRatings = Array.isArray(myAnswer?.ratings) && myAnswer.ratings.length === slide.statements.length
        ? [...myAnswer.ratings]
        : slide.statements.map(() => Math.ceil(maxScale / 2));
    }

    const rowsWrap = el('div', { class: 'scale-list' });
    const renderRows = () => {
      rowsWrap.replaceChildren(
        ...slide.statements.map((stmt, sIdx) => {
          const current = localScaleRatings[sIdx];
          return el('div', { class: 'scale-row' },
            el('span', { class: 'scale-row__label' }, stmt),
            el('div', { class: 'scale-buttons' },
              ...Array.from({ length: maxScale }, (_, nIdx) => {
                const val = nIdx + 1;
                return el('button', {
                  type: 'button',
                  class: `scale-btn tabular ${current === val ? 'is-active' : ''}`,
                  disabled: !isOpen,
                  'aria-pressed': String(current === val),
                  onClick: () => {
                    localScaleRatings[sIdx] = val;
                    renderRows();
                  }
                }, String(val));
              })
            ),
            el('div', { class: 'scale-anchors' },
              el('span', {}, slide.minLabel || '1'),
              el('span', {}, slide.maxLabel || String(maxScale))
            )
          );
        })
      );
    };
    renderRows();

    return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '0.85rem' } },
      rowsWrap,
      isOpen
        ? el('button', {
            type: 'button',
            class: 'btn btn--primary btn--full',
            onClick: () => {
              socket.emit('player:answer', { ratings: localScaleRatings }, (res) => {
                if (!res?.ok) showToast(res?.error || 'Bewertung fehlgeschlagen.', 'error');
                else showToast('Bewertung gespeichert!', 'success');
              });
            }
          }, myAnswer ? 'Bewertung aktualisieren' : 'Bewertung absenden')
        : null
    );
  }

  if (slide.type === 'open') {
    const maxLen = slide.maxLength || 200;
    const input = el('textarea', {
      id: 'open-card-input',
      class: 'input',
      required: true,
      minlength: 2,
      maxlength: maxLen,
      placeholder: slide.placeholder || 'Deine Antwort …',
      disabled: !isOpen,
      'aria-describedby': 'open-card-hint',
      'data-error': 'open-card-error'
    }, myAnswer?.text || '');
    const counterEl = el('div', { class: 'char-counter tabular' }, `${(myAnswer?.text || '').length} / ${maxLen}`);
    input.addEventListener('input', () => {
      counterEl.textContent = `${input.value.length} / ${maxLen}`;
    });

    const form = el('form', { novalidate: true },
      el('div', { class: 'field' },
        el('label', { for: 'open-card-input' }, 'Deine Rückmeldung'),
        el('span', { id: 'open-card-hint', class: 'hint' }, `2–${maxLen} Zeichen, erscheint live auf dem Beamer.`),
        input,
        counterEl,
        el('div', { id: 'open-card-error', class: 'error-msg' },
          el('span', { role: 'img', 'aria-label': 'Fehler' }, '⚠'),
          ' Bitte gib mindestens 2 Zeichen ein.'
        )
      ),
      el('button', {
        type: 'submit',
        class: 'btn btn--primary btn--full',
        disabled: !isOpen
      }, myAnswer ? 'Karte aktualisieren' : 'Karte absenden')
    );

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      socket.emit('player:answer', { text: input.value.trim() }, (res) => {
        if (!res?.ok) showToast(res?.error || 'Konnte Karte nicht senden.', 'error');
        else showToast('Deine Karte ist live!', 'success');
      });
    });

    initFormValidation(form);

    return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '0.85rem' } },
      form,
      myAnswer?.text
        ? el('div', { class: 'open-card' },
            el('span', { class: 'hint' }, 'Deine eingereichte Karte:'),
            el('p', { style: { margin: '0.25rem 0 0', fontWeight: 600 } }, myAnswer.text)
          )
        : null
    );
  }

  // Q&A slide inline
  const inlineInput = el('textarea', {
    id: 'qa-inline-input',
    class: 'input',
    required: true,
    minlength: 3,
    maxlength: 280,
    disabled: !isOpen,
    placeholder: slide.placeholder || 'Deine Frage oder Idee …',
    'aria-describedby': 'qa-inline-hint',
    'data-error': 'qa-inline-error'
  });
  const inlineCounter = el('div', { class: 'char-counter tabular' }, '0 / 280');
  inlineInput.addEventListener('input', () => {
    inlineCounter.textContent = `${inlineInput.value.length} / 280`;
  });
  const inlineAnon = el('input', { type: 'checkbox', checked: true, disabled: !isOpen });
  const inlineForm = el('form', { novalidate: true },
    el('div', { class: 'field' },
      el('label', { for: 'qa-inline-input' }, 'Frage oder Vorschlag einreichen'),
      el('span', { id: 'qa-inline-hint', class: 'hint' }, 'Mindestens 3 Zeichen. Andere können deinen Beitrag hochvoten.'),
      inlineInput,
      inlineCounter,
      el('div', { id: 'qa-inline-error', class: 'error-msg' },
        el('span', { role: 'img', 'aria-label': 'Fehler' }, '⚠'),
        ' Bitte gib mindestens 3 Zeichen ein.'
      )
    ),
    el('label', { style: { display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.85rem', fontSize: '0.92rem' } },
      inlineAnon,
      'Anonym absenden'
    ),
    el('button', { type: 'submit', class: 'btn btn--primary btn--full', disabled: !isOpen }, 'Auf Ideenwand posten')
  );
  inlineForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!inlineForm.reportValidity()) return;
    socket.emit('qa:submit', { text: inlineInput.value.trim(), anonymous: inlineAnon.checked }, (res) => {
      if (!res?.ok) showToast(res?.error || 'Fehler beim Senden.', 'error');
      else {
        inlineForm.reset();
        inlineAnon.checked = true;
        showToast('Beitrag gepostet!', 'success');
      }
    });
  });
  initFormValidation(inlineForm);

  const qaListEl = el('div', { id: 'inline-qa-list', class: 'qa-list' });
  renderQaListInto(qaListEl);

  return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '1rem' } },
    inlineForm,
    qaListEl
  );
}

function updateTimerUi() {
  const timerBadge = document.getElementById('player-timer-badge');
  const timerFill = document.getElementById('player-timer-fill');
  if (!state?.slideEndsAt || state.slidePhase !== 'open') return;
  const now = Date.now() + serverOffsetMs;
  const rem = formatRemaining(state.slideEndsAt, now);
  if (timerBadge) timerBadge.textContent = `${rem} s`;
  if (timerFill && totalSlideDurationMs > 0) {
    const pct = Math.max(0, Math.min(100, ((state.slideEndsAt - now) / totalSlideDurationMs) * 100));
    timerFill.style.width = `${pct.toFixed(1)}%`;
  }
}

function renderMain() {
  if (!state) {
    mainEl.replaceChildren(el('section', { class: 'card' }, el('p', {}, 'Verbinde mit dem Quiz …')));
    return;
  }

  if (!state.myPlayer) {
    lastHadAnswer = false;
    if (!state.hasActiveSession) {
      if (lastRenderKey !== 'standby') {
        lastRenderKey = 'standby';
        renderStandbyView();
      }
      return;
    }
    const joinKey = `join-ready|${Boolean(state.joinLocked)}`;
    if (lastRenderKey !== joinKey) {
      lastRenderKey = joinKey;
      renderJoinForm();
    }
    return;
  }

  const slideId = state.slide?.id || 'none';
  const myAnsKey = JSON.stringify(state.myAnswer || null);
  const pollCountsKey = (state.slide?.type === 'poll' && (!state.hideResults || state.slidePhase === 'revealed'))
    ? JSON.stringify(state.aggregate?.counts || null)
    : '';
  const renderKey = `${state.quizId}|${state.quizLocked}|${state.hideResults}|${state.mode}|${slideId}|${state.slidePhase}|${myAnsKey}|${pollCountsKey}|${state.mode === 'leaderboard' || state.mode === 'podium' ? JSON.stringify(state.topLeaderboard) : ''}`;

  updateTimerUi();

  if (renderKey === lastRenderKey) return;
  const slideChanged = !lastRenderKey.includes(`${state.quizId}|`) || !lastRenderKey.includes(`|${slideId}|`);
  const answerCleared = lastHadAnswer && !state.myAnswer;
  if (slideChanged || answerCleared) {
    localRankingOrder = [];
    localEstimateValue = null;
    localMultiChoices = [];
    localScaleRatings = [];
  }
  lastHadAnswer = Boolean(state.myAnswer);
  lastRenderKey = renderKey;

  if (state.mode === 'lobby') {
    mainEl.replaceChildren(
      el('section', { class: 'card lobby-card stage-enter' },
        el('div', { style: { display: 'flex', gap: '0.45rem', flexWrap: 'wrap', justifyContent: 'center' } },
          el('span', { class: 'pill pill--petrol' }, 'Warteraum'),
          state.joinCode ? el('span', { class: 'pill tabular' }, `Raum-Code: ${formatJoinCode(state.joinCode)}`) : null
        ),
        el('h1', { class: 'slide-title', style: { marginTop: '0.85rem' } }, `Hallo ${state.myPlayer.name}!`),
        el('p', { class: 'slide-subtitle' },
          state.quizLocked
            ? '🔒 Das Quiz ist aktuell von der Moderation pausiert.'
            : 'Du bist dabei. Gleich startet die Moderation auf dem Beamer.'
        ),
        el('p', { class: 'hint tabular', style: { marginTop: '1rem' } },
          `Aktuell im Raum: ${state.playerCount} Teilnehmende`
        )
      )
    );
    return;
  }

  if (state.mode === 'leaderboard' || state.mode === 'podium') {
    const title = state.mode === 'podium' ? 'Siegerehrung – Endstand' : 'Aktuelle Top 5';
    mainEl.replaceChildren(
      el('section', { class: 'card stage-enter' },
        el('span', { class: 'pill pill--crimson' }, title),
        el('h1', { class: 'slide-title', style: { marginTop: '0.65rem' } },
          `Dein Stand: ${state.myPlayer.score} Punkte (Platz ${state.myPlayer.rank || '–'})`
        ),
        el('div', { class: 'answer-grid', style: { marginTop: '1rem' } },
          ...(state.topLeaderboard || []).map((row) =>
            el('div', { class: 'qa-card' },
              el('strong', {}, `${row.rank}. ${row.name}`),
              el('span', { class: 'pill pill--crimson tabular' }, `${row.score} Pkt.`)
            )
          )
        )
      )
    );
    return;
  }

  const slide = state.slide;
  if (!slide) return;

  const rem = state.slideEndsAt ? formatRemaining(state.slideEndsAt, Date.now() + serverOffsetMs) : null;
  const phaseLabel = state.slidePhase === 'open'
    ? 'Offen'
    : (state.slidePhase === 'locked' ? 'Gesperrt' : 'Aufgelöst');

  mainEl.replaceChildren(
    el('section', { class: 'card stage-enter' },
      el('div', { class: 'slide-meta' },
        el('span', { class: 'pill pill--petrol' },
          `${SLIDE_TYPE_LABELS[slide.type] || slide.type} · ${state.currentSlideIndex + 1}/${state.totalSlides}`
        ),
        el('div', { style: { display: 'flex', gap: '0.4rem', alignItems: 'center' } },
          rem !== null && state.slidePhase === 'open'
            ? el('span', { id: 'player-timer-badge', class: 'pill pill--crimson tabular' }, `${rem} s`)
            : null,
          el('span', { class: 'pill' }, phaseLabel)
        )
      ),
      rem !== null && state.slidePhase === 'open'
        ? el('div', { class: 'timer-track' }, el('div', { id: 'player-timer-fill', class: 'timer-fill', style: { width: '100%' } }))
        : null,
      el('h1', { class: 'slide-title', style: { marginTop: '0.65rem' } }, slide.title),
      slide.subtitle ? el('p', { class: 'slide-subtitle' }, slide.subtitle) : null,
      state.quizLocked
        ? el('p', { class: 'pill pill--ochre', style: { marginTop: '0.75rem' } }, '🔒 Quiz ist aktuell von der Moderation pausiert.')
        : (state.slidePhase === 'locked'
            ? el('p', { class: 'pill pill--ochre', style: { marginTop: '0.75rem' } }, '⏳ Abstimmung gesperrt – gleich folgt die Auflösung!')
            : (state.slidePhase === 'revealed' && slide.type !== 'quiz' && slide.type !== 'estimate'
                ? el('p', { class: 'pill pill--petrol', style: { marginTop: '0.75rem' } }, '✅ Folie aufgelöst – Ergebnisse sind jetzt auf dem Beamer sichtbar.')
                : null)),
      el('div', { style: { marginTop: '1.1rem' } }, buildSlideInteraction(slide))
    )
  );
  updateTimerUi();
}

setInterval(updateTimerUi, 250);
