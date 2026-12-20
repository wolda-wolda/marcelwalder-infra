import {
  el,
  icon,
  formatRemaining,
  formatJoinCode,
  spawnFloatingReaction,
  SLIDE_TYPE_LABELS,
  TILE_COLORS,
  showToast,
  attachClosedByFallback,
  initFormValidation,
  bindLegalTrigger
} from './ui.js';

const REACTIONS = ['👏', '❤️', '🔥', '👍', '😂'];

const params = new URLSearchParams(window.location.search);
const quizSlug = params.get('q') || '';
const storageScope = quizSlug || 'live';

const LS_ID = `livequiz_player_id_${storageScope}`;
const LS_NAME = `livequiz_player_name_${storageScope}`;

const mainEl = document.getElementById('player-main');
const brandSepEl = document.getElementById('player-brand-sep');
const quizTitleEl = document.getElementById('player-quiz-title');
const scorebarEl = document.getElementById('player-scorebar');
const dockEl = document.getElementById('player-dock');
const reactionBarEl = document.getElementById('reaction-bar');
const qaBadgeEl = document.getElementById('qa-badge-count');
const qaDrawer = document.getElementById('qa-drawer');
const qaModalForm = document.getElementById('qa-modal-form');
const qaModalInput = document.getElementById('qa-modal-input');
const qaModalCounter = document.getElementById('qa-modal-counter');
const qaModalAnon = document.getElementById('qa-modal-anon');
const qaModalList = document.getElementById('qa-modal-list');

attachClosedByFallback(qaDrawer);
initFormValidation(qaDrawer);
bindLegalTrigger();

document.getElementById('open-qa-btn').addEventListener('click', () => qaDrawer.showModal());
document.getElementById('close-qa-btn').addEventListener('click', () => qaDrawer.close());
qaDrawer.addEventListener('close', () => { qaDrawer.returnValue = ''; });

function syncModalCounter() {
  if (qaModalCounter) {
    qaModalCounter.textContent = `${qaModalInput.value.length} / 280`;
  }
}
qaModalInput.addEventListener('input', syncModalCounter);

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
  socket.auth.playerId = getStoredPlayerId();
  lastRenderKey = '';
  lastHadAnswer = false;
}

socket.on('disconnect', () => {
  wasDisconnected = true;
  if (state?.myPlayer) {
    showToast('Verbindung unterbrochen, verbinde automatisch neu', 'info');
  }
});

socket.on('connect', () => {
  if (wasDisconnected) {
    wasDisconnected = false;
    if (state?.myPlayer) {
      showToast('Wieder verbunden, dein Spielstand ist gespeichert', 'success');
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
  showToast(reason || 'Deine Sitzung wurde zurückgesetzt', 'info');
});

socket.on('player:sessionEnded', ({ reason } = {}) => {
  resetLocalSession();
  if (state) {
    state.myPlayer = null;
    state.myAnswer = null;
    renderHeaderAndDock();
    renderMain();
  }
  showToast(reason || 'Die Sitzung wurde beendet', 'info');
});

qaModalForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!qaModalForm.reportValidity()) return;
  const text = qaModalInput.value.trim();
  socket.emit('qa:submit', { text, anonymous: qaModalAnon.checked }, (res) => {
    if (!res?.ok) {
      showToast(res?.error || 'Beitrag konnte nicht gesendet werden', 'error');
      return;
    }
    qaModalForm.reset();
    qaModalAnon.checked = true;
    syncModalCounter();
    showToast('Beitrag veröffentlicht', 'success');
  });
});

function isQaInteractive(s) {
  if (!s || s.quizLocked || !s.myPlayer) return false;
  if (s.mode === 'slide' && s.slide?.type === 'qa') {
    return s.slidePhase === 'open';
  }
  return Boolean(s.allowAnytimeQa);
}

function errorMessage(id, text) {
  return el('div', { id, class: 'error-msg' },
    icon('alert-triangle', 16),
    el('span', {}, text)
  );
}

function statusBanner(variant, iconName, text, extraClass = '') {
  const cls = `status-banner ${variant ? `status-banner--${variant}` : ''} ${extraClass}`.trim();
  return el('div', { class: cls, role: 'status' },
    icon(iconName, 16),
    el('span', {}, text)
  );
}

function renderHeaderAndDock() {
  if (!state) return;
  const title = state.myPlayer ? (state.quizTitle || '') : '';
  quizTitleEl.textContent = title;
  if (brandSepEl) brandSepEl.hidden = !title;
  scorebarEl.replaceChildren();

  if (!state.myPlayer) {
    dockEl.hidden = true;
    if (qaDrawer.open) qaDrawer.close();
    return;
  }

  scorebarEl.append(
    el('div', { class: 'meta-row meta-row--divided' },
      el('span', { class: 'meta-item player-scorebar__name' }, state.myPlayer.name),
      el('span', { class: 'meta-item player-scorebar__score tabular' }, `${state.myPlayer.score} Pkt`),
      state.myPlayer.rank
        ? el('span', { class: 'meta-item player-scorebar__rank tabular' }, `Platz ${state.myPlayer.rank}`)
        : null
    )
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
    codeInput.setCustomValidity(digits.length === 6 ? '' : 'Genau 6 Ziffern eingeben');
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

  const form = el('form', { novalidate: true, class: 'stack-md' },
    el('div', { class: 'field' },
      el('label', { for: 'join-code' }, 'Raum-Code'),
      el('span', { id: 'join-code-hint', class: 'hint' }, '6 Ziffern vom Beamer oder der Moderation'),
      codeInput,
      errorMessage('join-code-error', 'Genau 6 Ziffern eingeben')
    ),
    el('div', { class: 'field' },
      el('label', { for: 'join-name' }, 'Dein Name'),
      el('span', { id: 'join-name-hint', class: 'hint' }, '2 bis 28 Zeichen, sichtbar in der Rangliste'),
      nameInput,
      errorMessage('join-name-error', 'Mindestens 2 Zeichen eingeben')
    ),
    state.joinLocked
      ? statusBanner('warn', 'pause', 'Beitritt aktuell von der Moderation pausiert')
      : null,
    el('button', {
      type: 'submit',
      class: 'btn btn--primary btn--full',
      disabled: Boolean(state.joinLocked)
    }, 'Beitreten')
  );

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const rawCode = codeInput.value.replace(/\D+/g, '').slice(0, 6);
    codeInput.setCustomValidity(rawCode.length === 6 ? '' : 'Genau 6 Ziffern eingeben');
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
        showToast(res?.error || 'Anmeldung fehlgeschlagen', 'error');
        return;
      }
      showToast(`Beigetreten als ${res.player.name}`, 'success');
    });
  });

  mainEl.replaceChildren(
    el('section', { class: 'card player-stage player-stage--signal stage-enter' },
      el('h1', { class: 'slide-title slide-title--flush' }, 'Mit Raum-Code beitreten'),
      el('p', { class: 'slide-subtitle' }, 'Gib den 6-stelligen Code vom Beamer ein'),
      el('div', { class: 'slide-body' }, form)
    )
  );
  initFormValidation(form);
}

function renderStandbyView() {
  mainEl.replaceChildren(
    el('section', { class: 'card player-stage player-stage--signal stage-enter' },
      el('div', { class: 'standby-signal' },
        el('span', { class: 'live-dot is-online', 'aria-hidden': 'true' }),
        el('span', {}, 'Verbunden, aktualisiert automatisch')
      ),
      el('h1', { class: 'slide-title' }, 'Aktuell läuft kein Live-Quiz'),
      el('p', { class: 'slide-subtitle' },
        'Sobald die Moderation eine Sitzung startet, erscheint hier die Anmeldung mit dem 6-stelligen Raum-Code'
      )
    )
  );
}

function renderQaListInto(container) {
  if (!container || !state) return;
  const items = state.qaItems || [];
  if (!items.length) {
    container.replaceChildren(
      el('p', { class: 'hint' }, 'Noch keine Beiträge vorhanden')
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
        'aria-label': `Beitrag unterstützen, aktuell ${item.upvoteCount} Stimmen`,
        onClick: () => {
          socket.emit('qa:upvote', { qaId: item.id }, (res) => {
            if (!res?.ok) showToast(res?.error || 'Stimme konnte nicht gezählt werden', 'error');
          });
        }
      },
        icon('chevron-up', 16),
        el('span', { class: 'tabular' }, String(item.upvoteCount))
      );

      return el('article', {
        class: `qa-card ${item.pinned ? 'is-pinned' : ''} ${item.answered ? 'is-answered' : ''}`
      },
        el('div', { class: 'qa-card__body' },
          el('div', { class: 'qa-card__meta' },
            item.pinned
              ? el('span', { class: 'badge badge--warn' }, icon('pin', 16), 'Angepinnt')
              : null,
            item.answered
              ? el('span', { class: 'badge badge--teal' }, icon('check-circle', 16), 'Beantwortet')
              : null,
            el('span', { class: 'hint' }, item.author)
          ),
          el('p', { class: 'qa-card__text' }, item.text)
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
            style: { '--tile-color': color },
            'aria-pressed': String(picked),
            disabled: !isOpen,
            onClick: () => {
              if (picked) localMultiChoices = localMultiChoices.filter((i) => i !== idx);
              else localMultiChoices.push(idx);
              renderOpts();
            }
          },
            showPollPct
              ? el('span', {
                  class: 'answer-tile__bar',
                  style: { transform: `scaleX(${(pct / 100).toFixed(3)})`, background: color }
                })
              : null,
            el('span', {
              class: 'answer-tile__key',
              style: { background: color }
            }, picked ? icon('check', 16) : String.fromCharCode(65 + idx)),
            el('span', { class: 'answer-tile__text' }, opt),
            showPollPct
              ? el('span', { class: 'answer-tile__meta' },
                  el('span', { class: 'answer-tile__pct tabular' }, `${pct}%`)
                )
              : null
          );
        })
      );
    };
    renderOpts();

    return el('div', { class: 'stack-lg' },
      el('p', { class: 'hint' }, 'Mehrfachauswahl möglich'),
      grid,
      isOpen
        ? el('button', {
            type: 'button',
            class: 'btn btn--primary btn--full',
            onClick: () => {
              socket.emit('player:answer', { choiceIndices: localMultiChoices }, (res) => {
                if (!res?.ok) showToast(res?.error || 'Auswahl konnte nicht gespeichert werden', 'error');
                else showToast('Auswahl gespeichert', 'success');
              });
            }
          }, myAnswer ? 'Auswahl aktualisieren' : 'Auswahl senden')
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
        const isDimmed = isRevealed && slide.type === 'quiz' && !isCorrect && !isWrong;
        const count = aggregate?.counts?.[idx] ?? 0;
        const total = Math.max(1, aggregate?.responseCount || 0);
        const pct = Math.round((count / total) * 100);
        const color = TILE_COLORS[idx % TILE_COLORS.length];

        let cls = 'answer-tile';
        if (isCorrect) cls += ' is-correct';
        else if (isWrong) cls += ' is-wrong';
        else if (isSelected) cls += ' is-selected';
        else if (isDimmed) cls += ' is-dimmed';

        return el('button', {
          type: 'button',
          class: cls,
          style: { '--tile-color': color },
          'aria-pressed': String(isSelected),
          disabled: !canPick,
          onClick: () => {
            socket.emit('player:answer', { choiceIndex: idx }, (res) => {
              if (!res?.ok) showToast(res?.error || 'Antwort nicht akzeptiert', 'error');
              else showToast(slide.type === 'quiz' ? 'Antwort eingeloggt' : 'Stimme gezählt', 'success');
            });
          }
        },
          showBarPct
            ? el('span', {
                class: 'answer-tile__bar',
                style: { transform: `scaleX(${(pct / 100).toFixed(3)})`, background: color }
              })
            : null,
          el('span', {
            class: 'answer-tile__key',
            style: { background: color }
          }, String.fromCharCode(65 + idx)),
          el('span', { class: 'answer-tile__text' }, opt),
          (showBarPct || isCorrect || isWrong)
            ? el('span', { class: 'answer-tile__meta' },
                showBarPct ? el('span', { class: 'answer-tile__pct tabular' }, `${pct}%`) : null,
                isCorrect ? el('span', { class: 'answer-tile__state-icon' }, icon('check-circle', 16)) : null,
                isWrong ? el('span', { class: 'answer-tile__state-icon' }, icon('x', 16)) : null
              )
            : null
        );
      })
    );

    const extras = [];
    if (lockedByAnswer && isOpen) {
      extras.push(statusBanner('teal', 'check-circle', 'Antwort eingeloggt, gleich folgt die Auflösung'));
    }
    if (isRevealed && slide.type === 'quiz') {
      const won = selectedIdx !== null && selectedIdx === aggregate?.correctIndex;
      if (won) {
        extras.push(statusBanner('success', 'check-circle', 'Richtig beantwortet'));
      } else if (selectedIdx === null) {
        extras.push(statusBanner('warn', 'clock', 'Zeit abgelaufen'));
      } else {
        extras.push(statusBanner('danger', 'x', 'Nicht richtig beantwortet'));
      }
      if (aggregate?.explanation) {
        extras.push(el('div', { class: 'explain-box' }, aggregate.explanation));
      }
    }
    return el('div', { class: 'stack-lg' }, grid, ...extras);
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
      'aria-label': slide.title,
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
          if (!res?.ok) showToast(res?.error || 'Schätzung konnte nicht gespeichert werden', 'error');
          else showToast('Schätzung gespeichert', 'success');
        });
      }
    }, myAnswer ? 'Schätzung aktualisieren' : 'Schätzung senden');

    return el('div', { class: 'estimate-box' },
      el('div', { class: 'estimate-readout' }, valDisplay),
      el('div', { class: 'stack-sm' },
        range,
        el('div', { class: 'estimate-bounds tabular' },
          el('span', {}, slide.min.toLocaleString('de-AT')),
          el('span', {}, slide.max.toLocaleString('de-AT'))
        )
      ),
      isOpen ? submitBtn : null,
      isRevealed && aggregate?.correctValue !== null
        ? el('div', { class: 'stack-md' },
            el('div', { class: 'estimate-compare' },
              el('div', { class: 'estimate-compare__cell' },
                el('div', { class: 'estimate-compare__label' }, 'Dein Tipp'),
                el('div', { class: 'estimate-compare__val tabular' },
                  typeof myAnswer?.value === 'number'
                    ? `${myAnswer.value.toLocaleString('de-AT')} ${slide.unit || ''}`.trim()
                    : '–'
                )
              ),
              el('div', { class: 'estimate-compare__cell estimate-compare__cell--target' },
                el('div', { class: 'estimate-compare__label' }, 'Zielwert'),
                el('div', { class: 'estimate-compare__val tabular' },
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
      placeholder: slide.placeholder || 'Stichwort eingeben',
      disabled: !isOpen || remaining === 0,
      'aria-describedby': 'wc-hint',
      'data-error': 'wc-error'
    });
    const form = el('form', { novalidate: true },
      el('div', { class: 'field' },
        el('div', { class: 'field-head' },
          el('label', { for: 'wc-input' }, 'Begriff eingeben'),
          el('span', { class: 'char-counter tabular' }, `${myWords.length} / ${slide.maxEntriesPerPlayer}`)
        ),
        el('span', { id: 'wc-hint', class: 'hint' },
          remaining > 0
            ? `Noch ${remaining} von ${slide.maxEntriesPerPlayer} Begriffen möglich`
            : 'Alle Begriffe für diese Folie eingereicht'
        ),
        input,
        errorMessage('wc-error', 'Mindestens 2 Zeichen eingeben')
      ),
      el('button', {
        type: 'submit',
        class: 'btn btn--primary btn--full',
        disabled: !isOpen || remaining === 0
      }, 'Begriff senden')
    );

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      socket.emit('player:answer', { word: input.value.trim() }, (res) => {
        if (!res?.ok) showToast(res?.error || 'Begriff konnte nicht gesendet werden', 'error');
        else {
          form.reset();
          showToast('Begriff hinzugefügt', 'success');
        }
      });
    });

    initFormValidation(form);

    return el('div', { class: 'stack-lg' },
      form,
      myWords.length
        ? el('div', { class: 'stack-sm' },
            el('span', { class: 'hint' }, 'Deine Begriffe'),
            el('div', { class: 'chip-list' }, ...myWords.map((w) => el('span', { class: 'chip' }, w)))
          )
        : null
    );
  }

  if (slide.type === 'ranking') {
    if (!localRankingOrder.length && Array.isArray(myAnswer?.order)) {
      localRankingOrder = [...myAnswer.order];
    }

    const countBadge = el('span', { class: 'badge badge--teal tabular' }, `${localRankingOrder.length} / ${slide.maxSelect} gewählt`);
    const listWrap = el('div', { class: 'answer-grid' });
    const renderItems = () => {
      countBadge.textContent = `${localRankingOrder.length} / ${slide.maxSelect} gewählt`;
      listWrap.replaceChildren(
        ...slide.items.map((label, idx) => {
          const pos = localRankingOrder.indexOf(idx);
          const picked = pos >= 0;
          return el('button', {
            type: 'button',
            class: `rank-item ${picked ? 'is-picked' : ''}`,
            'aria-pressed': String(picked),
            disabled: !isOpen,
            onClick: () => {
              if (picked) {
                localRankingOrder = localRankingOrder.filter((i) => i !== idx);
              } else if (localRankingOrder.length < slide.maxSelect) {
                localRankingOrder.push(idx);
              } else {
                showToast(`Maximal ${slide.maxSelect} Prioritäten wählbar`, 'info');
                return;
              }
              renderItems();
            }
          },
            el('span', { class: 'answer-tile__text' }, label),
            el('span', { class: 'rank-badge tabular' }, picked ? String(pos + 1) : icon('plus', 16))
          );
        })
      );
    };
    renderItems();

    return el('div', { class: 'stack-lg' },
      el('div', { class: 'row-between' },
        el('p', { class: 'hint' }, `Tippe der Reihe nach auf bis zu ${slide.maxSelect} Punkte`),
        countBadge
      ),
      listWrap,
      isOpen
        ? el('button', {
            type: 'button',
            class: 'btn btn--primary btn--full',
            onClick: () => {
              if (!localRankingOrder.length) {
                showToast('Mindestens einen Punkt auswählen', 'error');
                return;
              }
              socket.emit('player:answer', { order: localRankingOrder }, (res) => {
                if (!res?.ok) showToast(res?.error || 'Prioritäten konnten nicht gespeichert werden', 'error');
                else showToast('Prioritäten gespeichert', 'success');
              });
            }
          }, myAnswer ? 'Prioritäten aktualisieren' : 'Prioritäten senden')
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

    return el('div', { class: 'stack-lg' },
      rowsWrap,
      isOpen
        ? el('button', {
            type: 'button',
            class: 'btn btn--primary btn--full',
            onClick: () => {
              socket.emit('player:answer', { ratings: localScaleRatings }, (res) => {
                if (!res?.ok) showToast(res?.error || 'Bewertung konnte nicht gespeichert werden', 'error');
                else showToast('Bewertung gespeichert', 'success');
              });
            }
          }, myAnswer ? 'Bewertung aktualisieren' : 'Bewertung senden')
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
      placeholder: slide.placeholder || 'Antwort eingeben',
      disabled: !isOpen,
      'aria-describedby': 'open-card-hint',
      'data-error': 'open-card-error'
    }, myAnswer?.text || '');
    const counterEl = el('span', { class: 'char-counter tabular' }, `${(myAnswer?.text || '').length} / ${maxLen}`);
    input.addEventListener('input', () => {
      counterEl.textContent = `${input.value.length} / ${maxLen}`;
    });

    const form = el('form', { novalidate: true },
      el('div', { class: 'field' },
        el('div', { class: 'field-head' },
          el('label', { for: 'open-card-input' }, 'Deine Rückmeldung'),
          counterEl
        ),
        el('span', { id: 'open-card-hint', class: 'hint' }, `2 bis ${maxLen} Zeichen, sichtbar auf dem Beamer`),
        input,
        errorMessage('open-card-error', 'Mindestens 2 Zeichen eingeben')
      ),
      el('button', {
        type: 'submit',
        class: 'btn btn--primary btn--full',
        disabled: !isOpen
      }, myAnswer ? 'Karte aktualisieren' : 'Karte senden')
    );

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      socket.emit('player:answer', { text: input.value.trim() }, (res) => {
        if (!res?.ok) showToast(res?.error || 'Karte konnte nicht gesendet werden', 'error');
        else showToast('Karte gesendet', 'success');
      });
    });

    initFormValidation(form);

    return el('div', { class: 'stack-lg' },
      form,
      myAnswer?.text
        ? el('div', { class: 'open-card' },
            el('span', { class: 'hint' }, 'Deine eingereichte Karte'),
            el('p', { class: 'open-card__text' }, myAnswer.text)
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
    placeholder: slide.placeholder || 'Frage oder Vorschlag eingeben',
    'aria-describedby': 'qa-inline-hint',
    'data-error': 'qa-inline-error'
  });
  const inlineCounter = el('span', { class: 'char-counter tabular' }, '0 / 280');
  inlineInput.addEventListener('input', () => {
    inlineCounter.textContent = `${inlineInput.value.length} / 280`;
  });
  const inlineAnon = el('input', { type: 'checkbox', checked: true, disabled: !isOpen });
  const inlineForm = el('form', { novalidate: true },
    el('div', { class: 'field' },
      el('div', { class: 'field-head' },
        el('label', { for: 'qa-inline-input' }, 'Frage oder Vorschlag'),
        inlineCounter
      ),
      el('span', { id: 'qa-inline-hint', class: 'hint' }, '3 bis 280 Zeichen, andere können abstimmen'),
      inlineInput,
      errorMessage('qa-inline-error', 'Mindestens 3 Zeichen eingeben')
    ),
    el('label', { class: 'check-row' },
      inlineAnon,
      el('span', {}, 'Anonym absenden')
    ),
    el('button', { type: 'submit', class: 'btn btn--primary btn--full', disabled: !isOpen }, 'Beitrag senden')
  );
  inlineForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!inlineForm.reportValidity()) return;
    socket.emit('qa:submit', { text: inlineInput.value.trim(), anonymous: inlineAnon.checked }, (res) => {
      if (!res?.ok) showToast(res?.error || 'Beitrag konnte nicht gesendet werden', 'error');
      else {
        inlineForm.reset();
        inlineAnon.checked = true;
        inlineCounter.textContent = '0 / 280';
        showToast('Beitrag veröffentlicht', 'success');
      }
    });
  });
  initFormValidation(inlineForm);

  const qaListEl = el('div', { id: 'inline-qa-list', class: 'qa-list' });
  renderQaListInto(qaListEl);

  return el('div', { class: 'stack-lg' },
    inlineForm,
    qaListEl
  );
}

function updateTimerUi() {
  const timerBadge = document.getElementById('player-timer-badge');
  const timerText = document.getElementById('player-timer-text');
  const timerFill = document.getElementById('player-timer-fill');
  if (!state?.slideEndsAt || state.slidePhase !== 'open') return;
  const now = Date.now() + serverOffsetMs;
  const rem = formatRemaining(state.slideEndsAt, now);
  const urgent = rem !== null && rem <= 5;
  if (timerText) timerText.textContent = `${rem} s`;
  else if (timerBadge) timerBadge.textContent = `${rem} s`;
  if (timerBadge) timerBadge.classList.toggle('is-urgent', urgent);
  if (timerFill && totalSlideDurationMs > 0) {
    const ratio = Math.max(0, Math.min(1, (state.slideEndsAt - now) / totalSlideDurationMs));
    timerFill.style.transform = `scaleX(${ratio.toFixed(4)})`;
    timerFill.classList.toggle('is-urgent', urgent);
  }
}

function renderMain() {
  if (!state) {
    mainEl.replaceChildren(
      el('section', { class: 'card player-stage' },
        el('div', { class: 'standby-signal' },
          el('span', { class: 'live-dot', 'aria-hidden': 'true' }),
          el('span', {}, 'Verbinde mit dem Quiz')
        )
      )
    );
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
  const lobbyKey = state.mode === 'lobby' ? `${state.joinCode || ''}` : '';
  const renderKey = `${state.quizId}|${state.quizLocked}|${state.hideResults}|${state.mode}|${lobbyKey}|${slideId}|${state.slidePhase}|${myAnsKey}|${pollCountsKey}|${state.mode === 'leaderboard' || state.mode === 'podium' ? JSON.stringify(state.topLeaderboard) : ''}`;

  updateTimerUi();
  const lobbyCountEl = document.getElementById('lobby-player-count');
  if (lobbyCountEl && state.mode === 'lobby') {
    lobbyCountEl.textContent = `${state.playerCount} Teilnehmende`;
  }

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
      el('section', { class: 'card player-stage player-stage--signal stage-enter' },
        el('div', { class: 'slide-meta' },
          el('span', { class: `badge ${state.quizLocked ? 'badge--warn' : 'badge--teal'}` },
            state.quizLocked ? icon('pause', 16) : icon('radio', 16),
            state.quizLocked ? 'Pausiert' : 'Warteraum'
          ),
          state.joinCode
            ? el('span', { class: 'code-badge' }, formatJoinCode(state.joinCode))
            : null
        ),
        el('h1', { class: 'slide-title' }, state.quizLocked ? 'Quiz aktuell pausiert' : 'Bereit für den Start'),
        el('p', { class: 'slide-subtitle' },
          state.quizLocked
            ? 'Die Moderation hat die Sitzung vorübergehend pausiert'
            : 'Du bist angemeldet, gleich startet die Moderation auf dem Beamer'
        ),
        el('div', { class: 'lobby-footer' },
          el('div', { class: 'meta-row meta-row--divided' },
            el('span', { class: 'meta-item' }, state.myPlayer.name),
            el('span', { class: 'meta-item tabular' },
              icon('users', 16),
              el('span', { id: 'lobby-player-count' }, `${state.playerCount} Teilnehmende`)
            )
          )
        )
      )
    );
    return;
  }

  if (state.mode === 'leaderboard' || state.mode === 'podium') {
    const isPodium = state.mode === 'podium';
    mainEl.replaceChildren(
      el('section', { class: 'card player-stage player-stage--signal stage-enter' },
        el('div', { class: 'slide-meta' },
          el('span', { class: 'badge badge--accent' },
            icon(isPodium ? 'trophy' : 'award', 16),
            isPodium ? 'Endstand' : 'Zwischenstand'
          )
        ),
        el('h1', { class: 'slide-title' }, isPodium ? 'Siegerehrung' : 'Top 5'),
        el('div', { class: 'standing-grid' },
          el('div', { class: 'standing-cell' },
            el('span', { class: 'standing-cell__label' }, 'Deine Punkte'),
            el('span', { class: 'standing-cell__val standing-cell__val--accent tabular' }, String(state.myPlayer.score))
          ),
          el('div', { class: 'standing-cell' },
            el('span', { class: 'standing-cell__label' }, 'Dein Platz'),
            el('span', { class: 'standing-cell__val tabular' }, state.myPlayer.rank ? `#${state.myPlayer.rank}` : '–')
          )
        ),
        el('div', { class: 'leaderboard-list' },
          ...(state.topLeaderboard || []).map((row) => {
            const isMe = row.id === state.myPlayer.id || (row.name === state.myPlayer.name && row.rank === state.myPlayer.rank);
            return el('div', { class: `leaderboard-row ${isMe ? 'is-me' : ''}` },
              el('span', { class: `leaderboard-row__rank tabular ${row.rank === 1 ? 'leaderboard-row__rank--first' : ''}` }, String(row.rank)),
              el('span', { class: 'leaderboard-row__name' }, row.name),
              el('span', { class: 'leaderboard-row__score tabular' }, `${row.score} Pkt`)
            );
          })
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
  const phaseClass = state.slidePhase === 'open'
    ? 'badge--teal'
    : (state.slidePhase === 'locked' ? 'badge--warn' : '');

  mainEl.replaceChildren(
    el('section', { class: 'card player-stage stage-enter' },
      el('div', { class: 'slide-meta' },
        el('div', { class: 'meta-row meta-row--divided' },
          el('span', { class: 'meta-item' }, SLIDE_TYPE_LABELS[slide.type] || slide.type),
          el('span', { class: 'meta-item tabular' }, `${state.currentSlideIndex + 1} / ${state.totalSlides}`)
        ),
        el('div', { class: 'slide-meta__right' },
          rem !== null && state.slidePhase === 'open'
            ? el('span', { id: 'player-timer-badge', class: 'timer-readout tabular' },
                icon('clock', 16),
                el('span', { id: 'player-timer-text' }, `${rem} s`)
              )
            : null,
          el('span', { class: `badge ${phaseClass}`.trim() }, phaseLabel)
        )
      ),
      rem !== null && state.slidePhase === 'open'
        ? el('div', { class: 'timer-track' }, el('div', { id: 'player-timer-fill', class: 'timer-fill' }))
        : null,
      el('h1', { class: 'slide-title' }, slide.title),
      slide.subtitle ? el('p', { class: 'slide-subtitle' }, slide.subtitle) : null,
      state.quizLocked
        ? statusBanner('warn', 'lock', 'Quiz von der Moderation pausiert', 'slide-status')
        : (state.slidePhase === 'locked'
            ? statusBanner('warn', 'clock', 'Abstimmung gesperrt, gleich folgt die Auflösung', 'slide-status')
            : (state.slidePhase === 'revealed' && slide.type !== 'quiz' && slide.type !== 'estimate'
                ? statusBanner('teal', 'check-circle', 'Folie aufgelöst, Ergebnisse auf dem Beamer', 'slide-status')
                : null)),
      el('div', { class: 'slide-body' }, buildSlideInteraction(slide))
    )
  );
  updateTimerUi();
}

setInterval(updateTimerUi, 250);
