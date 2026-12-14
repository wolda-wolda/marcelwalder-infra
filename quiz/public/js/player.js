import {
  el,
  formatRemaining,
  SLIDE_TYPE_LABELS,
  TILE_COLORS,
  showToast,
  attachClosedByFallback,
  initFormValidation
} from './ui.js';

const BRANCHES = [
  'Innsbruck',
  'Wien',
  'Graz',
  'Salzburg',
  'Bologna',
  'BBB',
  'Sonstige'
];

const LS_ID = 'shasus_player_id';
const LS_NAME = 'shasus_player_name';
const LS_BRANCH = 'shasus_player_branch';

const mainEl = document.getElementById('player-main');
const scorebarEl = document.getElementById('player-scorebar');
const dockEl = document.getElementById('player-dock');
const dockStatusEl = document.getElementById('dock-status');
const qaBadgeEl = document.getElementById('qa-badge-count');
const qaDrawer = document.getElementById('qa-drawer');
const qaModalForm = document.getElementById('qa-modal-form');
const qaModalInput = document.getElementById('qa-modal-input');
const qaModalAnon = document.getElementById('qa-modal-anon');
const qaModalList = document.getElementById('qa-modal-list');

attachClosedByFallback(qaDrawer);
initFormValidation(qaDrawer);

document.getElementById('open-qa-btn').addEventListener('click', () => {
  qaDrawer.showModal();
});
document.getElementById('close-qa-btn').addEventListener('click', () => {
  qaDrawer.close();
});
qaDrawer.addEventListener('close', () => {
  qaDrawer.returnValue = '';
});

let state = null;
let serverOffsetMs = 0;
let lastRenderKey = '';
let localRankingOrder = [];
let localEstimateValue = null;

function getStoredPlayerId() {
  let id = localStorage.getItem(LS_ID);
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID() : `p-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    localStorage.setItem(LS_ID, id);
  }
  return id;
}

const socket = io({
  auth: {
    role: 'player',
    playerId: getStoredPlayerId()
  }
});

socket.on('connect', () => {
  const savedName = localStorage.getItem(LS_NAME);
  const savedBranch = localStorage.getItem(LS_BRANCH) || 'Sonstige';
  if (savedName) {
    socket.emit('player:join', {
      playerId: getStoredPlayerId(),
      name: savedName,
      branch: savedBranch
    });
  }
});

socket.on('state:player', (nextState) => {
  serverOffsetMs = nextState.serverTime - Date.now();
  state = nextState;
  renderHeaderAndDock();
  renderMain();
  renderQaListInto(qaModalList);
  const inlineQaList = document.getElementById('inline-qa-list');
  if (inlineQaList) renderQaListInto(inlineQaList);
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

function renderHeaderAndDock() {
  scorebarEl.replaceChildren();
  if (!state?.myPlayer) {
    dockEl.hidden = true;
    return;
  }

  scorebarEl.append(
    el('span', { class: 'pill' }, `${state.myPlayer.name} (${state.myPlayer.branch})`),
    el('span', { class: 'pill pill--crimson tabular' }, `${state.myPlayer.score} Pkt.`),
    state.myPlayer.rank
      ? el('span', { class: 'pill pill--petrol tabular' }, `Platz ${state.myPlayer.rank}`)
      : null
  );

  const qaCount = state.qaItems?.length || 0;
  qaBadgeEl.textContent = String(qaCount);
  const qaAllowed = state.allowAnytimeQa || (state.mode === 'slide' && state.slide?.type === 'qa');
  dockEl.hidden = !qaAllowed;
  dockStatusEl.textContent = `${state.playerCount} Teilnehmende live`;
}

function renderJoinForm() {
  const savedName = localStorage.getItem(LS_NAME) || '';
  const savedBranch = localStorage.getItem(LS_BRANCH) || 'Innsbruck';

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

  const branchSelect = el('select', {
    id: 'join-branch',
    class: 'input',
    required: true
  }, ...BRANCHES.map((b) => el('option', { value: b, selected: b === savedBranch }, b)));

  const form = el('form', { novalidate: true },
    el('div', { class: 'field' },
      el('label', { for: 'join-name' }, 'Dein Name oder Spitzname'),
      el('span', { id: 'join-name-hint', class: 'hint' }, '2–28 Zeichen, erscheint in der Quiz-Rangliste.'),
      nameInput,
      el('div', { id: 'join-name-error', class: 'error-msg' },
        el('span', { role: 'img', 'aria-label': 'Fehler' }, '⚠'),
        ' Bitte gib mindestens 2 Zeichen ein.'
      )
    ),
    el('div', { class: 'field' },
      el('label', { for: 'join-branch' }, 'Deine Außenstelle / Uni-Stadt'),
      branchSelect
    ),
    el('button', { type: 'submit', class: 'btn btn--primary btn--full' }, 'Jetzt mitspielen')
  );

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    const name = nameInput.value.trim();
    const branch = branchSelect.value;
    localStorage.setItem(LS_NAME, name);
    localStorage.setItem(LS_BRANCH, branch);
    socket.emit('player:join', {
      playerId: getStoredPlayerId(),
      name,
      branch
    }, (res) => {
      if (!res?.ok) {
        showToast(res?.error || 'Anmeldung fehlgeschlagen.', 'error');
        return;
      }
      showToast(`Willkommen, ${res.player.name}!`, 'success');
    });
  });

  mainEl.replaceChildren(
    el('section', { class: 'card' },
      el('h1', { class: 'slide-title' }, 'Willkommen beim sh.asus Vollversammlungs-Quiz!'),
      el('p', { class: 'slide-subtitle', style: { marginBottom: '1.15rem' } },
        'Teste dein Vereinswissen, stimme live ab und teile deine Ideen mit dem neuen Vorstand.'
      ),
      form
    )
  );
  initFormValidation(form);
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

  container.replaceChildren(
    ...items.map((item) => {
      const voteBtn = el('button', {
        type: 'button',
        class: `qa-upvote ${item.hasUpvoted ? 'is-voted' : ''}`,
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
            el('span', { class: 'hint', style: { margin: 0 } },
              `${item.author}${item.branch ? ` · ${item.branch}` : ''}`
            )
          ),
          el('p', { style: { margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, item.text)
        ),
        voteBtn
      );
    })
  );
}

function buildSlideInteraction(slide) {
  const { slidePhase, myAnswer, aggregate } = state;
  const isOpen = slidePhase === 'open';
  const isRevealed = slidePhase === 'revealed';

  if (slide.type === 'poll' || slide.type === 'quiz') {
    const selectedIdx = myAnswer?.choiceIndex ?? null;
    const lockedByAnswer = slide.type === 'quiz' && selectedIdx !== null;
    const canPick = isOpen && !lockedByAnswer;

    const grid = el('div', { class: 'answer-grid' },
      ...slide.options.map((opt, idx) => {
        const isSelected = selectedIdx === idx;
        const isCorrect = isRevealed && slide.type === 'quiz' && aggregate?.correctIndex === idx;
        const isWrong = isRevealed && slide.type === 'quiz' && isSelected && aggregate?.correctIndex !== idx;
        const count = aggregate?.counts?.[idx] ?? 0;
        const total = Math.max(1, aggregate?.responseCount || 0);
        const pct = Math.round((count / total) * 100);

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
          el('span', {
            class: 'answer-tile__key',
            style: { background: TILE_COLORS[idx % TILE_COLORS.length] }
          }, String.fromCharCode(65 + idx)),
          el('span', { style: { flex: 1 } }, opt),
          (isRevealed || slide.type === 'poll') && aggregate?.responseCount > 0
            ? el('span', { class: 'hint tabular', style: { margin: 0 } }, `${pct}%`)
            : null
        );
      })
    );

    const extras = [];
    if (lockedByAnswer && isOpen) {
      extras.push(el('p', { class: 'pill pill--petrol' }, '✓ Deine Antwort ist eingeloggt – gleich wird aufgelöst!'));
    }
    if (isRevealed && slide.type === 'quiz' && aggregate?.explanation) {
      extras.push(el('div', { class: 'explain-box' }, aggregate.explanation));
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

    const box = el('div', { class: 'estimate-box' },
      valDisplay,
      range,
      el('div', { style: { display: 'flex', justifyContent: 'space-between' }, class: 'hint tabular' },
        el('span', {}, slide.min.toLocaleString('de-AT')),
        el('span', {}, slide.max.toLocaleString('de-AT'))
      ),
      isOpen ? submitBtn : null,
      isRevealed && aggregate?.correctValue !== null
        ? el('div', { class: 'explain-box' },
            el('strong', {}, `Richtiger Wert: ${aggregate.correctValue.toLocaleString('de-AT')} ${slide.unit || ''}`),
            aggregate.explanation ? el('p', { style: { margin: '0.35rem 0 0' } }, aggregate.explanation) : null
          )
        : null
    );
    return box;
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

    const listWrap = el('div', { class: 'answer-grid' });
    const renderItems = () => {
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
      el('p', { class: 'hint', style: { margin: 0 } }, `Tippe der Reihe nach auf bis zu ${slide.maxSelect} Punkte:`),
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

  // Q&A slide inline
  const inlineInput = el('textarea', {
    id: 'qa-inline-input',
    class: 'input',
    required: true,
    minlength: 3,
    maxlength: 280,
    placeholder: slide.placeholder || 'Deine Frage oder Idee …',
    'aria-describedby': 'qa-inline-hint',
    'data-error': 'qa-inline-error'
  });
  const inlineAnon = el('input', { type: 'checkbox', checked: true });
  const inlineForm = el('form', { novalidate: true },
    el('div', { class: 'field' },
      el('label', { for: 'qa-inline-input' }, 'Frage oder Vorschlag einreichen'),
      el('span', { id: 'qa-inline-hint', class: 'hint' }, 'Mindestens 3 Zeichen. Andere können deinen Beitrag hochvoten.'),
      inlineInput,
      el('div', { id: 'qa-inline-error', class: 'error-msg' },
        el('span', { role: 'img', 'aria-label': 'Fehler' }, '⚠'),
        ' Bitte gib mindestens 3 Zeichen ein.'
      )
    ),
    el('label', { style: { display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.85rem', fontSize: '0.92rem' } },
      inlineAnon,
      'Anonym absenden'
    ),
    el('button', { type: 'submit', class: 'btn btn--primary btn--full' }, 'Auf Ideenwand posten')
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

function renderMain() {
  if (!state) {
    mainEl.replaceChildren(el('section', { class: 'card' }, el('p', {}, 'Verbinde mit dem sh.asus-Quiz …')));
    return;
  }

  if (!state.myPlayer) {
    if (lastRenderKey !== 'join') {
      lastRenderKey = 'join';
      renderJoinForm();
    }
    return;
  }

  const slideId = state.slide?.id || 'none';
  const myAnsKey = JSON.stringify(state.myAnswer || null);
  const renderKey = `${state.mode}|${slideId}|${state.slidePhase}|${myAnsKey}|${state.mode === 'leaderboard' || state.mode === 'podium' ? JSON.stringify(state.topLeaderboard) : ''}`;

  // Update timer badge in-place if we don't need a full DOM rebuild
  const timerBadge = document.getElementById('player-timer-badge');
  if (timerBadge && state.slideEndsAt && state.slidePhase === 'open') {
    const rem = formatRemaining(state.slideEndsAt, Date.now() + serverOffsetMs);
    timerBadge.textContent = `${rem} s`;
  }

  if (renderKey === lastRenderKey) {
    return;
  }
  if (!lastRenderKey.includes(slideId)) {
    localRankingOrder = [];
    localEstimateValue = null;
  }
  lastRenderKey = renderKey;

  if (state.mode === 'lobby') {
    mainEl.replaceChildren(
      el('section', { class: 'card' },
        el('span', { class: 'pill pill--petrol' }, 'Warteraum'),
        el('h1', { class: 'slide-title', style: { marginTop: '0.65rem' } }, `Hallo ${state.myPlayer.name}!`),
        el('p', { class: 'slide-subtitle' },
          'Du bist dabei. Gleich startet die Moderation das erste Warm-up auf dem Beamer.'
        ),
        el('p', { class: 'hint', style: { marginTop: '1rem' } },
          `Aktuell im Raum: ${state.playerCount} Teilnehmende.`
        )
      )
    );
    return;
  }

  if (state.mode === 'leaderboard' || state.mode === 'podium') {
    const title = state.mode === 'podium' ? 'Siegerehrung – Endstand' : 'Aktuelle Top 5';
    mainEl.replaceChildren(
      el('section', { class: 'card' },
        el('span', { class: 'pill pill--crimson' }, title),
        el('h1', { class: 'slide-title', style: { marginTop: '0.65rem' } },
          `Dein Stand: ${state.myPlayer.score} Punkte (Platz ${state.myPlayer.rank || '–'})`
        ),
        el('div', { class: 'answer-grid', style: { marginTop: '1rem' } },
          ...(state.topLeaderboard || []).map((row) =>
            el('div', { class: 'qa-card' },
              el('strong', {}, `${row.rank}. ${row.name} (${row.branch})`),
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
    el('section', { class: 'card' },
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
      el('h1', { class: 'slide-title', style: { marginTop: '0.65rem' } }, slide.title),
      slide.subtitle ? el('p', { class: 'slide-subtitle' }, slide.subtitle) : null,
      el('div', { style: { marginTop: '1.1rem' } }, buildSlideInteraction(slide))
    )
  );
}

setInterval(() => {
  const timerBadge = document.getElementById('player-timer-badge');
  if (timerBadge && state?.slideEndsAt && state.slidePhase === 'open') {
    const rem = formatRemaining(state.slideEndsAt, Date.now() + serverOffsetMs);
    timerBadge.textContent = `${rem} s`;
  }
}, 250);
