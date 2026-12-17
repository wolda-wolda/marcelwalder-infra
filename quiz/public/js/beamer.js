import {
  el,
  icon,
  brandMark,
  formatRemaining,
  formatJoinCode,
  spawnFloatingReaction,
  SLIDE_TYPE_LABELS,
  TILE_COLORS
} from './ui.js';
import { stageSound } from './sound.js';

const pathMatch = window.location.pathname.match(/^\/beamer\/([^/]+)\/(\d{6})\/?$/);
const params = new URLSearchParams(window.location.search);
const quizSlug = pathMatch ? decodeURIComponent(pathMatch[1]) : (params.get('q') || '');
const initialCode = pathMatch ? pathMatch[2] : String(params.get('code') || '').replace(/\s+/g, '');

const brandMarkSlot = document.getElementById('beamer-brand-mark');
const stageEl = document.getElementById('beamer-stage');
const titleEl = document.getElementById('beamer-quiz-title');
const metaRow = document.getElementById('beamer-meta');
const playerMeta = document.getElementById('beamer-player-meta');
const joinMeta = document.getElementById('beamer-join-meta');
const qrCorner = document.getElementById('qr-corner');
const soundBtn = document.getElementById('sound-toggle');
const themeBtn = document.getElementById('theme-toggle');
const fullscreenBtn = document.getElementById('fullscreen-btn');

if (brandMarkSlot) {
  brandMarkSlot.replaceChildren(brandMark(24));
}

let state = null;
let serverOffsetMs = 0;
let qrData = { url: window.location.origin, svgNode: null };
let prevPhaseKey = '';
let renderedViewKey = '';
let lastTickSec = null;

function syncSoundButton(on) {
  soundBtn.setAttribute('aria-pressed', String(on));
  soundBtn.replaceChildren(
    icon(on ? 'volume-2' : 'volume-x', 16),
    el('span', {}, on ? 'Ton: An' : 'Ton: Aus')
  );
}

function syncThemeButton(dark) {
  themeBtn.setAttribute('aria-pressed', String(dark));
  themeBtn.replaceChildren(
    icon(dark ? 'moon' : 'sun', 16),
    el('span', {}, dark ? 'Bühne: Dunkel' : 'Bühne: Hell')
  );
}

function syncFullscreenButton() {
  const active = Boolean(document.fullscreenElement);
  fullscreenBtn.setAttribute('aria-pressed', String(active));
  fullscreenBtn.replaceChildren(
    icon(active ? 'minimize' : 'maximize', 16),
    el('span', {}, active ? 'Vollbild aus' : 'Vollbild')
  );
}

syncSoundButton(false);
syncThemeButton(document.body.classList.contains('is-dark'));
syncFullscreenButton();

soundBtn.addEventListener('click', () => {
  const on = stageSound.toggle();
  syncSoundButton(on);
});

themeBtn.addEventListener('click', () => {
  const dark = document.body.classList.toggle('is-dark');
  syncThemeButton(dark);
});

fullscreenBtn.addEventListener('click', () => {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
});

document.addEventListener('fullscreenchange', syncFullscreenButton);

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
  titleEl.textContent = 'Beamer';
  metaRow.hidden = true;
  playerMeta.replaceChildren();
  joinMeta.replaceChildren();
  qrCorner.hidden = true;
  qrCorner.replaceChildren();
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
    placeholder: '000 000',
    'aria-label': '6-stelliger Raum-Code'
  });
  codeIn.addEventListener('input', () => {
    const digits = codeIn.value.replace(/\D+/g, '').slice(0, 6);
    codeIn.value = digits.length > 3 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits;
  });

  const statusErr = el('div', { class: 'stage-gate__error', role: 'alert' });
  const setErr = (msg) => {
    if (!msg) {
      statusErr.replaceChildren();
      return;
    }
    statusErr.replaceChildren(icon('alert-triangle', 16), el('span', {}, msg.replace(/\.$/, '')));
  };
  setErr(errorMsg);

  const form = el('form', {
    class: 'stage-gate__form',
    onSubmit: (e) => {
      e.preventDefault();
      const raw = codeIn.value.replace(/\D+/g, '').slice(0, 6);
      if (raw.length !== 6) {
        setErr('6-stelligen Raum-Code eingeben');
        return;
      }
      setErr('');
      socket.emit('beamer:auth', { code: raw }, (res) => {
        if (!res?.ok) {
          setErr(res?.error || 'Ungültiger Raum-Code');
          return;
        }
        window.history.replaceState(null, '', `/beamer/${encodeURIComponent(res.slug)}/${encodeURIComponent(res.code)}`);
      });
    }
  },
    codeIn,
    el('button', { type: 'submit', class: 'btn btn--primary btn--full' },
      icon('unlock', 16),
      el('span', {}, 'Beamer freischalten')
    ),
    statusErr
  );

  stageEl.replaceChildren(
    el('section', { class: 'stage-gate stage-enter' },
      el('span', { class: 'badge badge--accent' },
        icon('lock', 14),
        el('span', {}, 'Geschützte Bühne')
      ),
      el('h1', { class: 'stage-gate__title' }, 'Beamer mit Raum-Code verbinden'),
      el('p', { class: 'stage-gate__copy' },
        'Öffne den Beamer über den Host-Link oder gib den 6-stelligen Raum-Code aus dem Host-Studio ein'
      ),
      form
    )
  );
}

socket.on('beamer:locked', ({ error } = {}) => {
  state = null;
  prevPhaseKey = '';
  renderedViewKey = '';
  renderLockedBeamer(error);
});

socket.on('state:beamer', (nextState) => {
  serverOffsetMs = nextState.serverTime - Date.now();
  state = nextState;

  if (nextState.standby || !nextState.isLive) {
    prevPhaseKey = '';
    renderedViewKey = '';
    titleEl.textContent = 'Standby';
    metaRow.hidden = true;
    playerMeta.replaceChildren();
    joinMeta.replaceChildren();
    qrCorner.hidden = true;
    qrCorner.replaceChildren();
    document.body.classList.remove('has-qr-corner');
    stageEl.replaceChildren(
      el('section', { class: 'stage-gate stage-enter' },
        el('span', { class: 'badge badge--teal' },
          icon('radio', 14),
          el('span', {}, 'Standby')
        ),
        el('h1', { class: 'stage-gate__title' }, 'Sitzung noch nicht gestartet'),
        el('p', { class: 'stage-gate__copy' },
          'Sobald die Moderation die Sitzung startet, erscheinen hier automatisch QR-Code und Raum-Code'
        )
      )
    );
    return;
  }

  metaRow.hidden = false;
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

function cleanUrl(rawUrl) {
  return String(rawUrl || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

function renderTopbar() {
  if (!state) return;
  titleEl.textContent = state.quizTitle || 'Live Quiz';

  const countLabel = state.playerCount === 1
    ? `1 Teilnehmende (${state.connectedCount} aktiv)`
    : `${state.playerCount} Teilnehmende (${state.connectedCount} aktiv)`;
  playerMeta.replaceChildren(
    icon('users', 16),
    el('span', { class: 'tabular' }, countLabel)
  );

  if (state.joinCode) {
    joinMeta.hidden = false;
    joinMeta.replaceChildren(
      el('span', { class: 'beamer-topbar__url' }, cleanUrl(qrData.url)),
      el('span', { class: 'code-badge' }, formatJoinCode(state.joinCode))
    );
  } else {
    joinMeta.hidden = true;
    joinMeta.replaceChildren();
  }
}

function renderCornerQr() {
  if (!state || !state.showQrOverlay || state.mode === 'lobby' || !qrData.svgNode) {
    qrCorner.hidden = true;
    qrCorner.replaceChildren();
    document.body.classList.remove('has-qr-corner');
    return;
  }
  qrCorner.replaceChildren(...[
    qrData.svgNode.cloneNode(true),
    el('div', { class: 'qr-corner__url' }, cleanUrl(qrData.url)),
    state.joinCode ? el('div', { class: 'qr-corner__code' }, formatJoinCode(state.joinCode)) : null
  ].filter(Boolean));
  qrCorner.hidden = false;
  document.body.classList.add('has-qr-corner');
}

function renderLobby(animate) {
  const qrWrap = el('div', { class: 'qr-svg-wrap' });
  if (qrData.svgNode) {
    qrWrap.append(qrData.svgNode.cloneNode(true));
  } else {
    qrWrap.append(el('p', { class: 'qr-loading' }, 'QR-Code wird geladen …'));
  }

  const players = state.playersList || [];
  const chips = players.map((p) =>
    el('span', { class: 'roster-chip' }, p.name)
  );

  return el('section', { class: `lobby-grid${animate ? ' stage-enter' : ''}` },
    el('div', { class: 'qr-card' },
      el('div', { class: 'qr-card__caption' },
        icon('qr-code', 18),
        el('span', {}, 'Mit dem Smartphone beitreten')
      ),
      qrWrap,
      el('div', { class: 'qr-url' }, cleanUrl(qrData.url)),
      state.joinCode
        ? el('div', { class: 'qr-code-banner' },
            el('div', { class: 'qr-code-banner__label' }, 'Raum-Code'),
            el('div', { class: 'qr-code-banner__digits tabular' }, formatJoinCode(state.joinCode))
          )
        : null
    ),
    el('div', { class: 'lobby-info' },
      el('div', { class: 'lobby-info__head' },
        el('span', { class: 'badge badge--teal' },
          el('span', { class: 'live-dot is-live', 'aria-hidden': 'true' }),
          el('span', {}, 'Lobby geöffnet')
        ),
        el('h1', { class: 'stage-title' }, state.quizTitle || 'Live Quiz'),
        el('p', { class: 'stage-subtitle' },
          'Scanne den QR-Code oder öffne die Adresse im Browser – direkt ohne App'
        )
      ),
      el('div', { class: 'lobby-steps' },
        el('div', { class: 'lobby-step' },
          el('span', { class: 'lobby-step__num' }, '1'),
          el('span', {}, 'QR scannen oder Link öffnen')
        ),
        el('div', { class: 'lobby-step' },
          el('span', { class: 'lobby-step__num' }, '2'),
          el('span', {}, 'Raum-Code eingeben')
        ),
        el('div', { class: 'lobby-step' },
          el('span', { class: 'lobby-step__num' }, '3'),
          el('span', {}, 'Name wählen und starten')
        )
      ),
      el('div', { class: 'roster-section' },
        el('div', { class: 'roster-section__head' },
          el('span', {}, 'Teilnehmende im Raum'),
          el('span', { class: 'tabular mono' }, String(players.length))
        ),
        el('div', { class: 'roster-chips' },
          chips.length
            ? chips
            : el('span', { class: 'hint' }, 'Warte auf die ersten Teilnehmenden …')
        )
      )
    )
  );
}

function renderPhaseBadge() {
  if (state.quizLocked) {
    return el('span', { class: 'badge badge--warn' },
      icon('lock', 14),
      el('span', {}, 'Quiz pausiert')
    );
  }
  if (state.slidePhase === 'open') {
    return el('span', { class: 'badge badge--teal' },
      el('span', { class: 'live-dot is-live', 'aria-hidden': 'true' }),
      el('span', {}, 'Abstimmung offen')
    );
  }
  if (state.slidePhase === 'locked') {
    return el('span', { class: 'badge badge--warn' },
      icon('pause', 14),
      el('span', {}, 'Gesperrt')
    );
  }
  return el('span', { class: 'badge badge--accent' },
    icon('check-circle', 14),
    el('span', {}, 'Aufgelöst')
  );
}

function renderSlideStage(slide, animate) {
  const agg = state.aggregate || {};
  const isRevealed = state.slidePhase === 'revealed';
  const rem = state.slideEndsAt ? formatRemaining(state.slideEndsAt, Date.now() + serverOffsetMs) : null;
  const responseCount = slide.type === 'qa'
    ? (state.qaItems?.length ?? agg.responseCount ?? 0)
    : (agg.responseCount || 0);
  const responseLabel = slide.type === 'qa'
    ? `${responseCount} ${responseCount === 1 ? 'Frage' : 'Fragen'}`
    : `${responseCount} ${responseCount === 1 ? 'Antwort' : 'Antworten'}`;

  const head = el('div', { class: 'stage-head' },
    el('div', { class: 'stage-head__text' },
      el('div', { class: 'meta-row meta-row--divided' },
        el('span', { class: 'meta-item' }, SLIDE_TYPE_LABELS[slide.type] || slide.type),
        el('span', { class: 'meta-item tabular' }, `Folie ${state.currentSlideIndex + 1} von ${state.totalSlides}`),
        el('span', { class: 'meta-item tabular' }, responseLabel)
      ),
      el('h1', { class: 'stage-title' }, slide.title),
      slide.subtitle ? el('p', { class: 'stage-subtitle' }, slide.subtitle) : null
    ),
    el('div', { class: 'stage-head__aside' },
      rem !== null && state.slidePhase === 'open'
        ? el('div', { id: 'beamer-timer-box', class: `stage-timer ${rem <= 5 ? 'is-urgent' : ''}` },
            el('div', { id: 'beamer-timer-num', class: 'stage-timer__num tabular' }, String(rem)),
            el('div', { class: 'stage-timer__label' },
              icon('clock', 14),
              el('span', {}, 'Sekunden')
            )
          )
        : renderPhaseBadge()
    )
  );

  const resultsHidden = Boolean((state.hideResults || agg.hidden) && !isRevealed);
  if (resultsHidden && slide.type !== 'poll' && slide.type !== 'quiz') {
    return el('section', { class: `stage-section${animate ? ' stage-enter' : ''}` },
      head,
      el('div', { class: 'stage-hidden-panel' },
        el('div', { class: 'stage-hidden-panel__icon' }, icon('eye-off', 22)),
        el('p', { class: 'stage-hidden-panel__title' }, 'Ergebnisse bis zur Auflösung verborgen'),
        el('p', { class: 'stage-hidden-panel__meta tabular' }, `Bisher eingegangen: ${responseCount}`)
      )
    );
  }

  let body;

  if (slide.type === 'poll' || slide.type === 'quiz') {
    const showBars = !resultsHidden && (slide.type === 'poll' || isRevealed);
    const total = Math.max(1, agg.responseCount || 0);
    body = el('div', { class: 'bar-list' },
      resultsHidden
        ? el('div', { class: 'status-banner status-banner--warn' },
            icon('eye-off', 16),
            el('div', { class: 'meta-row meta-row--divided status-banner__meta' },
              el('span', { class: 'meta-item' }, 'Ergebnisse bis zur Auflösung verborgen'),
              el('span', { class: 'meta-item tabular' }, `Bisher eingegangen: ${agg.responseCount || 0}`)
            )
          )
        : null,
      ...slide.options.map((opt, idx) => {
        const count = agg.counts?.[idx] ?? 0;
        const pct = Math.round((count / total) * 100);
        const ratio = showBars ? (pct / 100) : 0;
        const isCorrect = isRevealed && slide.type === 'quiz' && agg.correctIndex === idx;
        const isDim = isRevealed && slide.type === 'quiz' && agg.correctIndex !== idx;
        const color = TILE_COLORS[idx % TILE_COLORS.length];

        return el('div', {
          class: `bar-row ${isCorrect ? 'is-correct' : ''} ${isDim ? 'is-dim' : ''}`
        },
          el('div', {
            class: 'bar-row__fill',
            style: {
              transform: `scaleX(${ratio.toFixed(4)})`,
              background: color
            }
          }),
          el('div', { class: 'bar-row__track' },
            el('div', {
              class: 'bar-row__track-fill',
              style: {
                transform: `scaleX(${ratio.toFixed(4)})`,
                background: color
              }
            })
          ),
          el('div', { class: 'bar-row__content' },
            el('div', { class: 'bar-row__label' },
              el('span', { class: 'bar-row__key', style: { background: color } }, String.fromCharCode(65 + idx)),
              el('span', { class: 'bar-row__text' }, opt),
              isCorrect
                ? el('span', { class: 'badge badge--success' },
                    icon('check', 14),
                    el('span', {}, 'Richtig')
                  )
                : null
            ),
            showBars
              ? el('div', { class: 'bar-row__metrics' },
                  el('span', { class: 'bar-row__pct' }, `${pct}%`),
                  el('span', { class: 'bar-row__count tabular' }, `${count} ${count === 1 ? 'Stimme' : 'Stimmen'}`)
                )
              : null
          )
        );
      }),
      isRevealed && agg.explanation
        ? el('div', { class: 'explain-box' }, agg.explanation)
        : null
    );
  } else if (slide.type === 'wordcloud') {
    const words = agg.words || [];
    const maxCount = Math.max(1, ...words.map((w) => w.count));
    body = el('div', { class: 'cloud-stage' },
      words.length
        ? words.map((w, idx) => {
            const size = 1.25 + (w.count / maxCount) * 2.35;
            return el('span', {
              class: 'cloud-word',
              style: {
                fontSize: `${size.toFixed(2)}rem`,
                color: `var(--cloud-${idx % 6})`
              }
            },
              el('span', {}, w.text),
              w.count > 1 ? el('span', { class: 'cloud-word__count' }, String(w.count)) : null
            );
          })
        : el('p', { class: 'stage-subtitle' }, 'Warte auf die ersten Begriffe vom Publikum …')
    );
  } else if (slide.type === 'estimate') {
    const span = Math.max(1, slide.max - slide.min);
    const unitSuffix = slide.unit ? ` ${slide.unit}` : '';
    const formatVal = (val) => `${Number(val).toLocaleString('de-AT')}${unitSuffix}`;
    const toPct = (val) => Math.max(0, Math.min(100, ((val - slide.min) / span) * 100));

    const avgPct = agg.avg !== null && agg.avg !== undefined ? toPct(agg.avg) : null;
    const medianPct = agg.median !== null && agg.median !== undefined ? toPct(agg.median) : null;
    const targetPct = isRevealed && agg.correctValue !== null && agg.correctValue !== undefined
      ? toPct(agg.correctValue)
      : null;

    body = el('div', { class: 'estimate-stage' },
      (avgPct !== null || targetPct !== null)
        ? el('div', { class: 'estimate-gauge-card' },
            el('div', { class: 'estimate-gauge__head' },
              el('span', { class: 'estimate-gauge__title' }, 'Schätzbereich im Überblick'),
              el('div', { class: 'estimate-legend' },
                avgPct !== null
                  ? el('span', { class: 'estimate-legend__item' },
                      el('span', { class: 'legend-dot legend-dot--avg', 'aria-hidden': 'true' }),
                      el('span', {}, 'Durchschnitt')
                    )
                  : null,
                medianPct !== null
                  ? el('span', { class: 'estimate-legend__item' },
                      el('span', { class: 'legend-dot legend-dot--median', 'aria-hidden': 'true' }),
                      el('span', {}, 'Median')
                    )
                  : null,
                targetPct !== null
                  ? el('span', { class: 'estimate-legend__item' },
                      el('span', { class: 'legend-dot legend-dot--target', 'aria-hidden': 'true' }),
                      el('span', {}, 'Zielwert')
                    )
                  : null
              )
            ),
            el('div', { class: 'estimate-axis' },
              el('div', { class: 'estimate-line' },
                medianPct !== null
                  ? el('div', { class: 'estimate-pin estimate-pin--median', style: { left: `${medianPct.toFixed(1)}%` } })
                  : null,
                avgPct !== null
                  ? el('div', { class: 'estimate-pin estimate-pin--avg', style: { left: `${avgPct.toFixed(1)}%` } },
                      el('span', { class: 'estimate-pin__tag' }, formatVal(agg.avg))
                    )
                  : null,
                targetPct !== null
                  ? el('div', { class: 'estimate-pin estimate-pin--target', style: { left: `${targetPct.toFixed(1)}%` } },
                      el('span', { class: 'estimate-pin__tag' }, formatVal(agg.correctValue))
                    )
                  : null
              )
            ),
            el('div', { class: 'estimate-axis__bounds' },
              el('span', {}, formatVal(slide.min)),
              el('span', {}, formatVal(slide.max))
            )
          )
        : null,
      el('div', { class: 'estimate-metrics' },
        el('div', { class: 'stat-tile' },
          el('span', { class: 'stat-tile__label' }, 'Eingereichte Schätzungen'),
          el('div', { class: 'stat-tile__val' }, String(agg.responseCount || 0))
        ),
        el('div', { class: 'stat-tile' },
          el('span', { class: 'stat-tile__label' }, 'Durchschnitt'),
          el('div', { class: 'stat-tile__val stat-tile__val--accent' },
            agg.avg !== null && agg.avg !== undefined ? formatVal(agg.avg) : '–'
          )
        ),
        el('div', { class: 'stat-tile' },
          el('span', { class: 'stat-tile__label' }, 'Median'),
          el('div', { class: 'stat-tile__val stat-tile__val--teal' },
            agg.median !== null && agg.median !== undefined ? formatVal(agg.median) : '–'
          )
        ),
        isRevealed && agg.correctValue !== null && agg.correctValue !== undefined
          ? el('div', { class: 'stat-tile stat-tile--target' },
              el('span', { class: 'stat-tile__label' }, 'Richtiger Zielwert'),
              el('div', { class: 'stat-tile__val' }, formatVal(agg.correctValue))
            )
          : null
      ),
      isRevealed && agg.closest?.length
        ? el('div', { class: 'estimate-closest' },
            el('div', { class: 'estimate-closest__head' },
              icon('award', 18),
              el('span', {}, 'Am nächsten dran')
            ),
            el('div', { class: 'roster-chips' },
              ...agg.closest.map((c, i) =>
                el('span', { class: 'roster-chip tabular' }, `${i + 1}. ${c.name}: ${formatVal(c.value)}`)
              )
            )
          )
        : null,
      isRevealed && agg.explanation
        ? el('div', { class: 'explain-box' }, agg.explanation)
        : null
    );
  } else if (slide.type === 'ranking') {
    const ranked = agg.ranked || [];
    const maxPts = Math.max(1, ...ranked.map((r) => r.points));
    body = el('div', { class: 'bar-list' },
      ...ranked.map((item, pos) => {
        const color = TILE_COLORS[pos % TILE_COLORS.length];
        const ratio = item.points / maxPts;
        return el('div', { class: 'bar-row' },
          el('div', {
            class: 'bar-row__fill',
            style: {
              transform: `scaleX(${ratio.toFixed(4)})`,
              background: color
            }
          }),
          el('div', { class: 'bar-row__track' },
            el('div', {
              class: 'bar-row__track-fill',
              style: {
                transform: `scaleX(${ratio.toFixed(4)})`,
                background: color
              }
            })
          ),
          el('div', { class: 'bar-row__content' },
            el('div', { class: 'bar-row__label' },
              el('span', { class: 'bar-row__key', style: { background: color } }, String(pos + 1)),
              el('span', { class: 'bar-row__text' }, item.label)
            ),
            el('div', { class: 'bar-row__metrics' },
              el('span', { class: 'bar-row__pct' }, `${item.points} Punkte`),
              item.firstChoices
                ? el('span', { class: 'bar-row__count tabular' }, `${item.firstChoices}× Platz 1`)
                : null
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
        const ratio = Math.max(0, Math.min(1, st.avg / maxScale));
        const pct = ratio * 100;
        return el('div', { class: 'scale-stage-row' },
          el('div', { class: 'scale-stage-row__label' }, st.label),
          el('div', { class: 'scale-meter' },
            el('div', { class: 'scale-track' },
              el('div', {
                class: 'scale-track__fill',
                style: { transform: `scaleX(${ratio.toFixed(4)})` }
              }),
              st.count > 0
                ? el('div', { class: 'scale-track__marker', style: { left: `${pct.toFixed(1)}%` } })
                : null
            ),
            el('div', { class: 'scale-meter__poles' },
              el('span', {}, slide.minLabel || '1'),
              el('span', {}, slide.maxLabel || String(maxScale))
            )
          ),
          el('div', { class: 'scale-stage-row__score' },
            el('span', { class: 'scale-stage-row__avg' }, `Ø ${st.avg} / ${maxScale}`),
            el('span', { class: 'scale-stage-row__count tabular' }, `${st.count} ${st.count === 1 ? 'Bewertung' : 'Bewertungen'}`)
          )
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
              el('p', { class: 'open-stage-card__text' }, e.text),
              el('span', { class: 'open-stage-card__author' }, e.author)
            )
          )
        )
      : el('div', { class: 'stage-empty' }, 'Warte auf offene Beiträge vom Publikum …');
  } else {
    const items = (state.qaItems || []).slice(0, 12);
    body = items.length
      ? el('div', { class: 'qa-stage-grid' },
          ...items.map((item) =>
            el('article', {
              class: `qa-stage-card ${item.pinned ? 'is-pinned' : ''} ${item.answered ? 'is-answered' : ''}`
            },
              el('div', { class: 'qa-stage-card__top' },
                el('span', { class: 'qa-stage-card__author' }, item.author),
                el('span', { class: 'qa-stage-card__votes' },
                  icon('chevron-up', 16),
                  el('span', {}, String(item.upvoteCount))
                )
              ),
              el('p', { class: 'qa-stage-card__text' }, item.text),
              item.pinned || item.answered
                ? el('div', { class: 'qa-stage-card__flags' },
                    item.pinned
                      ? el('span', { class: 'badge badge--warn' },
                          icon('pin', 14),
                          el('span', {}, 'Angepinnt')
                        )
                      : null,
                    item.answered
                      ? el('span', { class: 'badge badge--teal' },
                          icon('check', 14),
                          el('span', {}, 'Beantwortet')
                        )
                      : null
                  )
                : null
            )
          )
        )
      : el('div', { class: 'stage-empty' }, 'Fragen und Ideen können jetzt über das Smartphone eingereicht werden');
  }

  return el('section', { class: `stage-section${animate ? ' stage-enter' : ''}` }, head, body);
}

function renderLeaderboardOrPodium(animate) {
  const lb = state.leaderboard || [];
  const isPodium = state.mode === 'podium';
  const top3 = [lb[1], lb[0], lb[2]];

  const podium = isPodium && lb.length
    ? el('div', { class: 'podium-grid' },
        top3.map((row, slotIdx) => {
          const place = slotIdx === 0 ? 2 : (slotIdx === 1 ? 1 : 3);
          return el('div', { class: `podium-step podium-step--${place}` },
            el('div', { class: 'podium-step__emblem' },
              icon(place === 1 ? 'trophy' : 'award', place === 1 ? 26 : 22)
            ),
            el('span', { class: 'podium-step__rank tabular' }, `Platz ${place}`),
            el('h2', { class: 'podium-step__name' }, row ? row.name : '–'),
            row ? el('div', { class: 'podium-step__score' }, `${row.score.toLocaleString('de-AT')} Punkte`) : null
          );
        })
      )
    : null;

  const table = el('div', { class: 'lb-table-wrap' },
    el('table', { class: 'lb-table' },
      el('thead', {},
        el('tr', {},
          el('th', {}, 'Platz'),
          el('th', {}, 'Name'),
          el('th', { class: 'is-num' }, 'Richtige'),
          el('th', { class: 'is-num' }, 'Punkte')
        )
      ),
      el('tbody', {},
        ...(lb.length
          ? lb.map((r) =>
              el('tr', {},
                el('td', { class: 'lb-table__rank' }, `${r.rank}.`),
                el('td', { class: 'lb-table__name' }, r.name),
                el('td', { class: 'is-num tabular' }, String(r.correctCount)),
                el('td', { class: 'is-num lb-table__score' }, r.score.toLocaleString('de-AT'))
              )
            )
          : [el('tr', {}, el('td', { colspan: 4, class: 'lb-table__empty' }, 'Noch keine Ergebnisse vorhanden'))])
      )
    )
  );

  return el('section', { class: `stage-section${animate ? ' stage-enter' : ''}` },
    el('div', { class: 'stage-head__text' },
      el('span', { class: 'badge badge--accent' },
        icon(isPodium ? 'trophy' : 'award', 14),
        el('span', {}, isPodium ? 'Siegerehrung' : 'Zwischenstand')
      ),
      el('h1', { class: 'stage-title' }, isPodium ? (state.quizTitle || 'Siegerehrung') : 'Aktuelle Quiz-Rangliste')
    ),
    podium,
    table
  );
}

function renderStage() {
  if (!state) return;
  const viewKey = `${state.quizId || ''}:${state.mode}:${state.slide?.id || ''}`;
  const animate = viewKey !== renderedViewKey;
  renderedViewKey = viewKey;
  if (state.mode === 'lobby') {
    stageEl.replaceChildren(renderLobby(animate));
  } else if (state.mode === 'leaderboard' || state.mode === 'podium') {
    stageEl.replaceChildren(renderLeaderboardOrPodium(animate));
  } else if (state.slide) {
    stageEl.replaceChildren(renderSlideStage(state.slide, animate));
  }
}

setInterval(() => {
  const numEl = document.getElementById('beamer-timer-num');
  const boxEl = document.getElementById('beamer-timer-box');
  if (numEl && state?.slideEndsAt && state.slidePhase === 'open') {
    const rem = formatRemaining(state.slideEndsAt, Date.now() + serverOffsetMs);
    numEl.textContent = String(rem);
    if (boxEl) boxEl.classList.toggle('is-urgent', rem <= 5);
    if (rem <= 5 && rem > 0 && rem !== lastTickSec) {
      lastTickSec = rem;
      stageSound.tick();
    }
  } else {
    lastTickSec = null;
  }
}, 250);
