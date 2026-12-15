import { el, formatRemaining, formatJoinCode, spawnFloatingReaction, SLIDE_TYPE_LABELS, TILE_COLORS } from './ui.js';
import { stageSound } from './sound.js';

const pathMatch = window.location.pathname.match(/^\/beamer\/([^/]+)\/(\d{6})\/?$/);
const params = new URLSearchParams(window.location.search);
const quizSlug = pathMatch ? decodeURIComponent(pathMatch[1]) : (params.get('q') || '');
const initialCode = pathMatch ? pathMatch[2] : String(params.get('code') || '').replace(/\s+/g, '');

const stageEl = document.getElementById('beamer-stage');
const titleEl = document.getElementById('beamer-quiz-title');
const playerPill = document.getElementById('beamer-player-pill');
const urlPill = document.getElementById('beamer-url-pill');
const qrCorner = document.getElementById('qr-corner');
const soundBtn = document.getElementById('sound-toggle');
const themeBtn = document.getElementById('theme-toggle');
const fullscreenBtn = document.getElementById('fullscreen-btn');

let state = null;
let serverOffsetMs = 0;
let qrData = { url: window.location.origin, svgNode: null };
let prevPhaseKey = '';
let lastTickSec = null;

soundBtn.addEventListener('click', () => {
  const on = stageSound.toggle();
  soundBtn.textContent = on ? 'Ton: An' : 'Ton: Aus';
});

themeBtn.addEventListener('click', () => {
  const dark = document.body.classList.toggle('is-dark');
  themeBtn.textContent = dark ? 'Bühne: Dunkel' : 'Bühne: Hell';
});

fullscreenBtn.addEventListener('click', () => {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
});

async function loadQr() {
  try {
    const res = await fetch('/api/qr');
    const data = await res.json();
    qrData.url = data.url;
    const parsed = new DOMParser().parseFromString(data.svg, 'image/svg+xml').documentElement;
    if (parsed && parsed.nodeName.toLowerCase() === 'svg') {
      qrData.svgNode = document.importNode(parsed, true);
    }
    if (state?.isLive && !state?.standby) {
      renderTopbar();
      renderCornerQr();
      if (state.mode === 'lobby') renderStage();
    }
  } catch {
    qrData.url = window.location.origin;
  }
}
loadQr();

const socket = io({
  transports: ['websocket', 'polling'],
  auth: { role: 'beamer', quizSlug, code: initialCode }
});

function renderLockedBeamer(errorMsg = '') {
  titleEl.textContent = 'Beamer-Ansicht';
  playerPill.hidden = true;
  urlPill.hidden = true;
  qrCorner.hidden = true;
  document.body.classList.remove('has-qr-corner');

  const codeIn = el('input', {
    id: 'beamer-unlock-code',
    type: 'text',
    inputmode: 'numeric',
    autocomplete: 'one-time-code',
    class: 'input code-input',
    required: true,
    minlength: 6,
    maxlength: 7,
    placeholder: '000 000'
  });
  codeIn.addEventListener('input', () => {
    const digits = codeIn.value.replace(/\D+/g, '').slice(0, 6);
    codeIn.value = digits.length > 3 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits;
  });

  const statusErr = el('p', {
    class: 'hint',
    style: { color: 'var(--danger)', fontWeight: 600, minHeight: '1.2em', marginTop: '0.5rem' }
  }, errorMsg || '');

  const form = el('form', {
    style: { display: 'flex', flexDirection: 'column', gap: '0.75rem', marginTop: '1.25rem' },
    onSubmit: (e) => {
      e.preventDefault();
      const raw = codeIn.value.replace(/\D+/g, '').slice(0, 6);
      if (raw.length !== 6) {
        statusErr.textContent = 'Bitte gib den 6-stelligen Raum-Code ein.';
        return;
      }
      socket.emit('beamer:auth', { code: raw }, (res) => {
        if (!res?.ok) {
          statusErr.textContent = res?.error || 'Ungültiger Raum-Code.';
          return;
        }
        window.history.replaceState(null, '', `/beamer/${encodeURIComponent(res.slug)}/${encodeURIComponent(res.code)}`);
      });
    }
  },
    codeIn,
    el('button', { type: 'submit', class: 'btn btn--primary btn--full' }, 'Beamer freischalten'),
    statusErr
  );

  stageEl.replaceChildren(
    el('section', { class: 'standby-card stage-enter' },
      el('span', { class: 'pill pill--crimson' }, 'Geschützte Bühne'),
      el('h1', { class: 'slide-title', style: { marginTop: '0.8rem', fontSize: '1.85rem' } }, 'Beamer mit Raum-Code verbinden'),
      el('p', { class: 'stage-subtitle', style: { fontSize: '1rem' } },
        'Öffne den Beamer direkt über den Host-Link oder gib den 6-stelligen Raum-Code aus dem Moderations-Cockpit ein.'
      ),
      form
    )
  );
}

socket.on('beamer:locked', ({ error } = {}) => {
  state = null;
  prevPhaseKey = '';
  renderLockedBeamer(error);
});

socket.on('state:beamer', (nextState) => {
  serverOffsetMs = nextState.serverTime - Date.now();
  state = nextState;

  if (nextState.standby || !nextState.isLive) {
    prevPhaseKey = '';
    titleEl.textContent = 'Beamer-Standby';
    playerPill.hidden = true;
    urlPill.hidden = true;
    qrCorner.hidden = true;
    document.body.classList.remove('has-qr-corner');
    stageEl.replaceChildren(
      el('section', { class: 'standby-card stage-enter' },
        el('span', { class: 'pill pill--petrol' }, 'Standby'),
        el('h1', { class: 'stage-title', style: { marginTop: '0.8rem', fontSize: '2rem' } }, 'Sitzung noch nicht gestartet'),
        el('p', { class: 'stage-subtitle', style: { fontSize: '1.08rem' } },
          'Sobald die Moderation das Quiz im Cockpit startet, erscheinen hier automatisch QR-Code und Raum-Code.'
        )
      )
    );
    return;
  }

  playerPill.hidden = false;
  urlPill.hidden = false;
  if (nextState.quizSlug && nextState.joinCode) {
    const targetPath = `/beamer/${encodeURIComponent(nextState.quizSlug)}/${encodeURIComponent(nextState.joinCode)}`;
    if (window.location.pathname !== targetPath) {
      window.history.replaceState(null, '', targetPath);
    }
  }

  const nextPhaseKey = `${nextState.quizId}:${nextState.mode}:${nextState.slide?.id}:${nextState.slidePhase}`;
  if (prevPhaseKey && nextPhaseKey !== prevPhaseKey) {
    if (nextState.mode === 'podium') stageSound.podium();
    else if (nextState.slidePhase === 'revealed') stageSound.reveal();
  }
  prevPhaseKey = nextPhaseKey;
  renderTopbar();
  renderCornerQr();
  renderStage();
});

socket.on('quiz:reaction', ({ emoji }) => {
  if (!state?.reactionsEnabled || state.quizLocked || !emoji) return;
  spawnFloatingReaction(emoji);
});

function renderTopbar() {
  if (!state) return;
  titleEl.textContent = state.quizTitle || 'sh.asus Quiz';
  playerPill.textContent = `${state.playerCount} Teilnehmende (${state.connectedCount} aktiv)`;
  if (state.joinCode) {
    urlPill.textContent = `${qrData.url.replace(/^https?:\/\//, '')} · Code: ${formatJoinCode(state.joinCode)}`;
  }
}

function renderCornerQr() {
  if (!state || !state.showQrOverlay || state.mode === 'lobby' || !qrData.svgNode) {
    qrCorner.hidden = true;
    document.body.classList.remove('has-qr-corner');
    return;
  }
  qrCorner.replaceChildren(
    qrData.svgNode.cloneNode(true),
    el('div', { class: 'qr-corner__url' }, qrData.url.replace(/^https?:\/\//, '')),
    state.joinCode ? el('div', { class: 'qr-corner__url', style: { color: '#141414', fontSize: '0.82rem' } }, `Code: ${formatJoinCode(state.joinCode)}`) : null
  );
  qrCorner.hidden = false;
  document.body.classList.add('has-qr-corner');
}

function renderLobby() {
  const qrWrap = el('div', { class: 'qr-svg-wrap' });
  if (qrData.svgNode) {
    qrWrap.append(qrData.svgNode.cloneNode(true));
  } else {
    qrWrap.append(el('p', {}, 'QR-Code wird geladen …'));
  }

  const chips = (state.playersList || []).map((p) =>
    el('span', { class: 'roster-chip' }, p.name)
  );

  return el('section', { class: 'lobby-grid stage-enter' },
    el('div', { class: 'qr-card' },
      el('p', { style: { margin: '0 0 0.75rem', fontWeight: 700, fontSize: '1.1rem' } }, 'Handy zücken & mitspielen'),
      qrWrap,
      el('div', { class: 'qr-url' }, qrData.url),
      state.joinCode
        ? el('div', { class: 'qr-code-banner' },
            el('div', { class: 'qr-code-banner__label' }, 'Raum-Code zum Beitreten'),
            el('div', { class: 'qr-code-banner__digits tabular' }, formatJoinCode(state.joinCode))
          )
        : null
    ),
    el('div', {},
      el('span', { class: 'pill pill--crimson' }, 'Lobby geöffnet'),
      el('h1', { class: 'stage-title' }, state.quizTitle || 'sh.asus Quiz & Feedback'),
      el('p', { class: 'stage-subtitle' },
        'Scanne den QR-Code oder öffne den Link im Browser. Keine App nötig!'
      ),
      el('div', { class: 'lobby-steps' },
        el('div', { class: 'lobby-step' }, el('span', { class: 'lobby-step__num' }, '1'), el('span', {}, 'QR scannen oder URL öffnen')),
        el('div', { class: 'lobby-step' }, el('span', { class: 'lobby-step__num' }, '2'), el('span', {}, '6-stelligen Code eingeben')),
        el('div', { class: 'lobby-step' }, el('span', { class: 'lobby-step__num' }, '3'), el('span', {}, 'Name wählen & mitspielen'))
      ),
      el('div', { class: 'roster-chips' },
        chips.length ? chips : el('span', { class: 'hint' }, 'Warte auf die ersten Teilnehmenden …')
      )
    )
  );
}

function renderSlideStage(slide) {
  const agg = state.aggregate || {};
  const isRevealed = state.slidePhase === 'revealed';
  const rem = state.slideEndsAt ? formatRemaining(state.slideEndsAt, Date.now() + serverOffsetMs) : null;

  const head = el('div', { class: 'stage-head' },
    el('div', {},
      el('span', { class: 'pill pill--petrol' },
        `${SLIDE_TYPE_LABELS[slide.type] || slide.type} · Folie ${state.currentSlideIndex + 1} von ${state.totalSlides} · ${agg.responseCount || 0} Antworten`
      ),
      el('h1', { class: 'stage-title' }, slide.title),
      slide.subtitle ? el('p', { class: 'stage-subtitle' }, slide.subtitle) : null
    ),
    rem !== null && state.slidePhase === 'open'
      ? el('div', { class: 'stage-timer' },
          el('div', { id: 'beamer-timer-num', class: 'stage-timer__num tabular' }, String(rem)),
          el('div', { class: 'hint', style: { margin: 0 } }, 'Sekunden')
        )
      : el('span', { class: `pill ${state.quizLocked ? 'pill--ochre' : 'pill--crimson'}` },
          state.quizLocked
            ? '🔒 Quiz pausiert'
            : (state.slidePhase === 'open' ? 'Abstimmung läuft' : (state.slidePhase === 'locked' ? 'Gesperrt' : 'Aufgelöst'))
        )
  );

  const resultsHidden = Boolean((state.hideResults || agg.hidden) && !isRevealed);
  if (resultsHidden && slide.type !== 'poll' && slide.type !== 'quiz') {
    const submittedCount = slide.type === 'qa'
      ? (state.qaItems?.length ?? agg.responseCount ?? 0)
      : (agg.responseCount || 0);
    return el('section', { style: { display: 'flex', flexDirection: 'column', gap: '1.4rem' } },
      head,
      el('div', { class: 'card', style: { padding: '3rem 2rem', textAlign: 'center' } },
        el('p', { class: 'stage-title', style: { fontSize: '2rem', margin: 0 } }, '🙈 Ergebnisse bis zur Auflösung verborgen'),
        el('p', { class: 'stage-subtitle' }, `Stimmt jetzt auf eurem Handy ab! Bisher eingegangen: ${submittedCount}`)
      )
    );
  }

  let body;

  if (slide.type === 'poll' || slide.type === 'quiz') {
    const showBars = !resultsHidden && (slide.type === 'poll' || isRevealed);
    const total = Math.max(1, agg.responseCount || 0);
    body = el('div', { class: 'bar-list' },
      resultsHidden
        ? el('div', { class: 'pill pill--ochre', style: { alignSelf: 'flex-start' } },
            `🙈 Ergebnisse bis zur Auflösung verborgen · Bisher eingegangen: ${agg.responseCount || 0}`
          )
        : null,
      ...slide.options.map((opt, idx) => {
        const count = agg.counts?.[idx] ?? 0;
        const pct = Math.round((count / total) * 100);
        const isCorrect = isRevealed && slide.type === 'quiz' && agg.correctIndex === idx;
        const isDim = isRevealed && slide.type === 'quiz' && agg.correctIndex !== idx;
        const color = TILE_COLORS[idx % TILE_COLORS.length];

        return el('div', {
          class: `bar-row ${isCorrect ? 'is-correct' : ''} ${isDim ? 'is-dim' : ''}`
        },
          el('div', {
            class: 'bar-row__fill',
            style: {
              width: showBars ? `${pct}%` : '0%',
              background: color,
              borderRight: showBars && pct > 0 ? `4px solid ${color}` : 'none'
            }
          }),
          el('div', { class: 'bar-row__content' },
            el('span', { class: 'bar-row__label' },
              el('span', { class: 'bar-row__key', style: { background: color } }, String.fromCharCode(65 + idx)),
              el('span', {}, `${opt}${isCorrect ? ' ✅' : ''}`)
            ),
            showBars
              ? el('span', { class: 'tabular' }, `${count} (${pct}%)`)
              : null
          )
        );
      }),
      isRevealed && agg.explanation
        ? el('div', { class: 'explain-box', style: { fontSize: '1.15rem' } }, agg.explanation)
        : null
    );
  } else if (slide.type === 'wordcloud') {
    const words = agg.words || [];
    const maxCount = Math.max(1, ...words.map((w) => w.count));
    body = el('div', { class: 'cloud-stage' },
      words.length
        ? words.map((w, idx) => {
            const size = 1.15 + (w.count / maxCount) * 2.4;
            return el('span', {
              class: 'cloud-word',
              style: {
                fontSize: `${size.toFixed(2)}rem`,
                color: TILE_COLORS[idx % TILE_COLORS.length]
              }
            }, `${w.text}${w.count > 1 ? ` (${w.count})` : ''}`);
          })
        : el('p', { class: 'stage-subtitle' }, 'Warte auf die ersten Begriffe vom Publikum …')
    );
  } else if (slide.type === 'estimate') {
    const span = Math.max(1, slide.max - slide.min);
    const avgPct = agg.avg !== null && agg.avg !== undefined
      ? Math.max(0, Math.min(100, ((agg.avg - slide.min) / span) * 100))
      : null;
    const targetPct = isRevealed && agg.correctValue !== null
      ? Math.max(0, Math.min(100, ((agg.correctValue - slide.min) / span) * 100))
      : null;

    body = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '1rem' } },
      el('div', { class: 'estimate-stage-stats' },
        el('div', { class: 'stat-tile' },
          el('div', { class: 'hint' }, 'Eingereichte Schätzungen'),
          el('div', { class: 'stat-tile__val tabular' }, String(agg.responseCount || 0))
        ),
        el('div', { class: 'stat-tile' },
          el('div', { class: 'hint' }, 'Durchschnitt'),
          el('div', { class: 'stat-tile__val tabular' },
            agg.avg !== null && agg.avg !== undefined ? `${agg.avg.toLocaleString('de-AT')} ${slide.unit || ''}` : '–'
          )
        ),
        el('div', { class: 'stat-tile' },
          el('div', { class: 'hint' }, 'Median'),
          el('div', { class: 'stat-tile__val tabular', style: { color: 'var(--petrol)' } },
            agg.median !== null && agg.median !== undefined ? `${agg.median.toLocaleString('de-AT')} ${slide.unit || ''}` : '–'
          )
        ),
        isRevealed && agg.correctValue !== null
          ? el('div', { class: 'stat-tile', style: { borderColor: 'var(--success)' } },
              el('div', { class: 'hint' }, 'Richtiger Zielwert'),
              el('div', { class: 'stat-tile__val tabular', style: { color: 'var(--success)' } },
                `${agg.correctValue.toLocaleString('de-AT')} ${slide.unit || ''}`
              )
            )
          : null
      ),
      (avgPct !== null || targetPct !== null)
        ? el('div', { class: 'estimate-line-card' },
            el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' } },
              el('strong', { style: { fontSize: '0.95rem' } }, 'Schätzbereich im Überblick'),
              el('div', { style: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap' } },
                avgPct !== null ? el('span', { class: 'pill pill--crimson' }, '● Durchschnitt') : null,
                targetPct !== null ? el('span', { class: 'pill pill--petrol' }, '● Zielwert') : null
              )
            ),
            el('div', { class: 'estimate-line' },
              avgPct !== null ? el('div', { class: 'estimate-pin estimate-pin--avg', style: { left: `${avgPct.toFixed(1)}%` } }) : null,
              targetPct !== null ? el('div', { class: 'estimate-pin estimate-pin--target', style: { left: `${targetPct.toFixed(1)}%` } }) : null
            ),
            el('div', { style: { display: 'flex', justifyContent: 'space-between' }, class: 'hint tabular' },
              el('span', {}, `${slide.min.toLocaleString('de-AT')} ${slide.unit || ''}`.trim()),
              el('span', {}, `${slide.max.toLocaleString('de-AT')} ${slide.unit || ''}`.trim())
            )
          )
        : null,
      isRevealed && agg.closest?.length
        ? el('div', { class: 'card' },
            el('strong', { style: { fontSize: '1.15rem' } }, 'Am nächsten dran:'),
            el('div', { class: 'roster-chips' },
              ...agg.closest.map((c, i) =>
                el('span', { class: 'roster-chip tabular' }, `${i + 1}. ${c.name}: ${c.value.toLocaleString('de-AT')}`)
              )
            )
          )
        : null,
      isRevealed && agg.explanation
        ? el('div', { class: 'explain-box', style: { fontSize: '1.15rem' } }, agg.explanation)
        : null
    );
  } else if (slide.type === 'ranking') {
    const ranked = agg.ranked || [];
    const maxPts = Math.max(1, ...ranked.map((r) => r.points));
    body = el('div', { class: 'bar-list' },
      ...ranked.map((item, pos) => {
        const color = TILE_COLORS[pos % TILE_COLORS.length];
        return el('div', { class: 'bar-row' },
          el('div', {
            class: 'bar-row__fill',
            style: {
              width: `${Math.round((item.points / maxPts) * 100)}%`,
              background: color
            }
          }),
          el('div', { class: 'bar-row__content' },
            el('span', { class: 'bar-row__label' },
              el('span', { class: 'bar-row__key', style: { background: color } }, `#${pos + 1}`),
              el('span', {}, item.label)
            ),
            el('span', { class: 'tabular' },
              `${item.points} Pkt.${item.firstChoices ? ` · ${item.firstChoices}× #1` : ''}`
            )
          )
        );
      })
    );
  } else if (slide.type === 'scale') {
    const maxScale = slide.maxScale || 5;
    const statements = agg.statements || [];
    body = el('div', { class: 'scale-stage-list' },
      ...statements.map((st) => {
        const pct = Math.max(0, Math.min(100, (st.avg / maxScale) * 100));
        return el('div', { class: 'scale-stage-row' },
          el('strong', { style: { fontSize: '1.2rem' } }, st.label),
          el('div', {},
            el('div', { class: 'scale-track' },
              el('div', { class: 'scale-track__fill', style: { width: `${pct.toFixed(1)}%` } }),
              st.count > 0 ? el('div', { class: 'scale-track__marker', style: { left: `${pct.toFixed(1)}%` } }) : null
            ),
            el('div', { style: { display: 'flex', justifyContent: 'space-between', marginTop: '0.35rem' }, class: 'hint' },
              el('span', {}, slide.minLabel || '1'),
              el('span', {}, slide.maxLabel || String(maxScale))
            )
          ),
          el('span', { class: 'pill pill--petrol tabular', style: { fontSize: '1.15rem' } }, `Ø ${st.avg} / ${maxScale} (${st.count})`)
        );
      })
    );
  } else if (slide.type === 'open') {
    const entries = agg.entries || [];
    body = entries.length
      ? el('div', { class: 'open-stage-grid' },
          ...entries.slice(0, 12).map((e, idx) =>
            el('article', {
              class: 'open-stage-card',
              style: { borderLeftColor: TILE_COLORS[idx % TILE_COLORS.length] }
            },
              el('p', { style: { margin: '0 0 0.5rem' } }, e.text),
              el('span', { class: 'hint', style: { margin: 0 } }, e.author)
            )
          )
        )
      : el('div', { class: 'card' }, el('p', { class: 'stage-subtitle' }, 'Warte auf offene Karten-Beiträge vom Publikum …'));
  } else {
    const items = (state.qaItems || []).slice(0, 12);
    body = items.length
      ? el('div', { class: 'qa-stage-grid' },
          ...items.map((item) =>
            el('article', {
              class: `qa-stage-card ${item.pinned ? 'is-pinned' : ''} ${item.answered ? 'is-answered' : ''}`
            },
              el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' } },
                el('span', { class: 'hint', style: { margin: 0 } }, item.author),
                el('span', { class: 'pill pill--crimson tabular' }, `▲ ${item.upvoteCount}`)
              ),
              el('p', { style: { margin: 0, fontSize: '1.2rem', fontWeight: 600 } }, item.text),
              item.pinned || item.answered
                ? el('div', { style: { display: 'flex', gap: '0.4rem' } },
                    item.pinned ? el('span', { class: 'pill pill--ochre' }, '📌 Angepinnt') : null,
                    item.answered ? el('span', { class: 'pill pill--petrol' }, '✅ Beantwortet') : null
                  )
                : null
            )
          )
        )
      : el('div', { class: 'card' }, el('p', { class: 'stage-subtitle' }, 'Stellt eure Fragen und Ideen über das Handy!'));
  }

  return el('section', { class: 'stage-enter', style: { display: 'flex', flexDirection: 'column', gap: '1.4rem' } }, head, body);
}

function renderLeaderboardOrPodium() {
  const lb = state.leaderboard || [];
  const isPodium = state.mode === 'podium';
  const top3 = [lb[1], lb[0], lb[2]];

  const podium = isPodium && lb.length
    ? el('div', { class: 'podium-grid' },
        top3.map((row, slotIdx) => {
          const place = slotIdx === 0 ? 2 : (slotIdx === 1 ? 1 : 3);
          return el('div', { class: `podium-step podium-step--${place}` },
            el('div', { style: { fontSize: '2rem' } }, place === 1 ? '🥇' : (place === 2 ? '🥈' : '🥉')),
            el('h2', { style: { margin: '0.4rem 0 0.2rem', fontSize: '1.4rem' } }, row ? row.name : '–'),
            row ? el('div', { class: 'pill pill--crimson tabular', style: { marginTop: '0.5rem' } }, `${row.score} Pkt.`) : null
          );
        })
      )
    : null;

  const table = el('table', { class: 'lb-table' },
    el('thead', {},
      el('tr', {},
        el('th', {}, 'Platz'),
        el('th', {}, 'Name'),
        el('th', {}, 'Richtige'),
        el('th', {}, 'Punkte')
      )
    ),
    el('tbody', {},
      ...(lb.length
        ? lb.map((r) =>
            el('tr', {},
              el('td', { class: 'tabular' }, `${r.rank}.`),
              el('td', { style: { fontWeight: 700 } }, r.name),
              el('td', { class: 'tabular' }, String(r.correctCount)),
              el('td', { class: 'tabular', style: { fontWeight: 800, color: 'var(--crimson)' } }, String(r.score))
            )
          )
        : [el('tr', {}, el('td', { colspan: 4 }, 'Noch keine Ergebnisse vorhanden.'))])
    )
  );

  return el('section', { class: 'stage-enter', style: { display: 'flex', flexDirection: 'column', gap: '1.25rem' } },
    el('h1', { class: 'stage-title' }, isPodium ? `Siegerehrung – ${state.quizTitle}` : 'Aktuelle Quiz-Rangliste'),
    podium,
    table
  );
}

function renderStage() {
  if (!state) return;
  if (state.mode === 'lobby') {
    stageEl.replaceChildren(renderLobby());
  } else if (state.mode === 'leaderboard' || state.mode === 'podium') {
    stageEl.replaceChildren(renderLeaderboardOrPodium());
  } else if (state.slide) {
    stageEl.replaceChildren(renderSlideStage(state.slide));
  }
}

setInterval(() => {
  const numEl = document.getElementById('beamer-timer-num');
  if (numEl && state?.slideEndsAt && state.slidePhase === 'open') {
    const rem = formatRemaining(state.slideEndsAt, Date.now() + serverOffsetMs);
    numEl.textContent = String(rem);
    if (rem <= 5 && rem > 0 && rem !== lastTickSec) {
      lastTickSec = rem;
      stageSound.tick();
    }
  } else {
    lastTickSec = null;
  }
}, 250);
