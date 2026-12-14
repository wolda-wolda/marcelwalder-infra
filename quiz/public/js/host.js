import {
  el,
  SLIDE_TYPE_LABELS,
  showToast,
  confirmDialog,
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
let activeTab = 'live'; // 'live' | 'editor' | 'export'
let draftSlides = [];
let editorDirty = false;

function connectHost(pin) {
  if (socket) socket.disconnect();
  socket = io({ auth: { role: 'host', pin } });

  socket.on('auth:error', (err) => {
    sessionStorage.removeItem(SS_PIN);
    hostPin = '';
    showToast(err?.message || 'PIN ungültig.', 'error');
    renderLogin();
  });

  socket.on('state:host', (nextState) => {
    state = nextState;
    if (!editorDirty) {
      draftSlides = structuredClone(nextState.slides || []);
    }
    renderHostApp();
  });
}

function renderLogin() {
  const pinInput = el('input', {
    id: 'host-pin-input',
    type: 'password',
    class: 'input',
    required: true,
    minlength: 2,
    placeholder: 'Moderations-PIN (Standard: 1955)',
    'aria-describedby': 'host-pin-hint',
    'data-error': 'host-pin-error'
  });

  const form = el('form', { novalidate: true },
    el('div', { class: 'field' },
      el('label', { for: 'host-pin-input' }, 'Moderations-PIN'),
      el('span', { id: 'host-pin-hint', class: 'hint' }, 'Standardmäßig 1955 (kann in .env geändert werden).'),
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
      el('p', { class: 'hint', style: { marginBottom: '1rem' } }, 'Steuere Beamer, Folien und Q&A in Echtzeit.'),
      form
    )
  );
  initFormValidation(form);
}

function emitHost(event, payload, okMsg) {
  socket.emit(event, payload, (res) => {
    if (!res?.ok) showToast(res?.error || 'Aktion fehlgeschlagen.', 'error');
    else if (okMsg) showToast(okMsg, 'success');
  });
}

importForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!importForm.reportValidity()) return;
  try {
    const parsed = JSON.parse(importInput.value);
    const res = await fetch('/api/host/deck', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-host-pin': hostPin },
      body: JSON.stringify({ slides: parsed })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Import fehlgeschlagen');
    editorDirty = false;
    importDialog.close();
    showToast('Folien-Deck importiert!', 'success');
  } catch (err) {
    showToast(err.message || 'Ungültiges JSON.', 'error');
  }
});

async function downloadExport(endpoint, filename) {
  try {
    const res = await fetch(endpoint, { headers: { 'x-host-pin': hostPin } });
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

  const slideNav = el('div', { class: 'card' },
    el('h2', { style: { margin: '0 0 0.75rem', fontSize: '1.05rem' } }, `Folien (${state.slides.length})`),
    el('div', { class: 'slide-nav-list' },
      ...state.slides.map((s, idx) =>
        el('button', {
          type: 'button',
          class: `slide-nav-item ${state.mode === 'slide' && state.currentSlideIndex === idx ? 'is-active' : ''}`,
          onClick: () => emitHost('host:goToSlide', { index: idx })
        },
          el('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '0.4rem' } },
            el('span', { class: 'pill pill--petrol' }, `${idx + 1}. ${SLIDE_TYPE_LABELS[s.type] || s.type}`),
            el('span', { class: 'hint tabular', style: { margin: 0 } }, `${countsMap[s.id] || 0} Antw.`)
          ),
          el('span', { style: { fontWeight: 600, fontSize: '0.92rem' } }, s.title)
        )
      )
    )
  );

  const stageControls = el('div', { class: 'card' },
    el('h2', { style: { margin: '0 0 0.5rem', fontSize: '1.1rem' } }, 'Bühnen-Steuerung'),
    el('div', { class: 'control-bar' },
      el('button', {
        type: 'button',
        class: `btn btn--sm ${state.mode === 'lobby' ? 'btn--primary' : ''}`,
        onClick: () => emitHost('host:setMode', { mode: 'lobby' })
      }, 'Lobby / QR'),
      el('button', {
        type: 'button',
        class: `btn btn--sm ${state.mode === 'slide' ? 'btn--primary' : ''}`,
        onClick: () => emitHost('host:setMode', { mode: 'slide' })
      }, 'Aktive Folie'),
      el('button', {
        type: 'button',
        class: `btn btn--sm ${state.mode === 'leaderboard' ? 'btn--primary' : ''}`,
        onClick: () => emitHost('host:setMode', { mode: 'leaderboard' })
      }, 'Zwischenstand'),
      el('button', {
        type: 'button',
        class: `btn btn--sm ${state.mode === 'podium' ? 'btn--primary' : ''}`,
        onClick: () => emitHost('host:setMode', { mode: 'podium' })
      }, 'Siegerehrung')
    ),
    slide
      ? el('div', { style: { marginTop: '0.9rem', paddingTop: '0.9rem', borderTop: '1px solid var(--border)' } },
          el('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' } },
            el('span', { class: 'pill pill--crimson' },
              `Folie ${state.currentSlideIndex + 1}: ${SLIDE_TYPE_LABELS[slide.type]} · Phase: ${state.slidePhase}`
            ),
            el('span', { class: 'pill tabular' }, `${agg.responseCount || 0} Antworten eingegangen`)
          ),
          el('h3', { style: { margin: '0.6rem 0 0.25rem' } }, slide.title),
          slide.type === 'quiz'
            ? el('p', { class: 'hint' }, `Lösung (nur Host): ${slide.options[slide.correctIndex]}`)
            : (slide.type === 'estimate'
                ? el('p', { class: 'hint' }, `Zielwert (nur Host): ${slide.correctValue} ${slide.unit}`)
                : null),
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
            el('button', {
              type: 'button',
              class: 'btn btn--sm',
              onClick: () => emitHost('host:setPhase', { phase: 'locked' })
            }, 'Sperren'),
            el('button', {
              type: 'button',
              class: 'btn btn--sm btn--petrol',
              onClick: () => emitHost('host:setPhase', { phase: 'revealed' })
            }, 'Auflösen & Punkte'),
            el('button', {
              type: 'button',
              class: 'btn btn--sm',
              onClick: () => emitHost('host:setPhase', { phase: 'open' })
            }, 'Neu öffnen'),
            (slide.type === 'quiz' || slide.type === 'estimate')
              ? el('button', {
                  type: 'button',
                  class: 'btn btn--sm',
                  onClick: () => emitHost('host:extendTimer', { seconds: 10 })
                }, '+10 Sek.')
              : null
          )
        )
      : null,
    el('label', { style: { display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.65rem', fontSize: '0.92rem' } },
      el('input', {
        type: 'checkbox',
        checked: state.allowAnytimeQa,
        onChange: (e) => emitHost('host:toggleAnytimeQa', { enabled: e.target.checked })
      }),
      'Teilnehmende dürfen jederzeit Fragen/Ideen ins Q&A einreichen'
    )
  );

  const qaModeration = el('div', { class: 'card', style: { marginTop: '1rem' } },
    el('h2', { style: { margin: '0 0 0.75rem', fontSize: '1.1rem' } }, `Q&A & Ideenwand moderieren (${state.qaItems.length})`),
    state.qaItems.length
      ? el('div', { style: { display: 'flex', flexDirection: 'column', gap: '0.6rem' } },
          ...state.qaItems.map((q) =>
            el('div', { class: 'editor-card', style: { marginBottom: 0, opacity: q.hidden ? 0.55 : 1 } },
              el('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' } },
                el('strong', {}, `${q.author}${q.branch ? ` (${q.branch})` : ''} · ▲ ${q.upvoteCount}`),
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

  return el('div', { class: 'host-grid' }, slideNav, el('div', {}, stageControls, qaModeration));
}

function createEmptySlide(type) {
  const id = `slide-${Date.now().toString(36)}`;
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
  if (type === 'qa') {
    return { id, type: 'qa', title: 'Offenes Q&A & Ideenwand', subtitle: '', placeholder: 'Frage oder Vorschlag …' };
  }
  return { id, type: 'poll', title: 'Neue Umfrage', subtitle: '', options: ['Option 1', 'Option 2', 'Option 3'] };
}

function buildEditorTab() {
  const newTypeSelect = el('select', { class: 'input', style: { width: 'auto' } },
    ...Object.entries(SLIDE_TYPE_LABELS).map(([k, label]) => el('option', { value: k }, label))
  );

  const toolbar = el('div', { class: 'card', style: { marginBottom: '1rem' } },
    el('div', { style: { display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center' } },
      el('div', { style: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' } },
        newTypeSelect,
        el('button', {
          type: 'button',
          class: 'btn btn--sm btn--petrol',
          onClick: () => {
            draftSlides.push(createEmptySlide(newTypeSelect.value));
            editorDirty = true;
            renderHostApp();
          }
        }, '+ Folie hinzufügen')
      ),
      el('div', { style: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap' } },
        el('button', {
          type: 'button',
          class: 'btn btn--sm',
          onClick: () => downloadExport('/api/host/deck.json', 'sh-asus-quiz-deck.json')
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
              body: 'Alle eigenen Änderungen an den Folien werden durch die 14 Standardfolien ersetzt.',
              confirmLabel: 'Wiederherstellen',
              danger: true
            });
            if (ok) {
              editorDirty = false;
              emitHost('host:resetDefaultSlides', {}, 'Standardfolien wiederhergestellt.');
            }
          }
        }, 'Standard wiederherstellen'),
        el('button', {
          type: 'button',
          class: 'btn btn--sm btn--primary',
          onClick: () => {
            emitHost('host:saveSlides', { slides: draftSlides }, 'Alle Folien live gespeichert!');
            editorDirty = false;
          }
        }, editorDirty ? 'Änderungen speichern *' : 'Änderungen speichern')
      )
    )
  );

  const cards = draftSlides.map((slide, idx) => {
    const markDirty = () => { editorDirty = true; };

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
      const optArea = el('textarea', {
        class: 'input',
        rows: 4,
        onInput: (e) => {
          slide.options = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
          markDirty();
        }
      }, (slide.options || []).join('\n'));
      extraFields.push(el('div', { class: 'field' },
        el('label', {}, 'Antwortoptionen (eine pro Zeile)'),
        optArea
      ));
      if (slide.type === 'quiz') {
        const correctSelect = el('select', {
          class: 'input',
          onChange: (e) => { slide.correctIndex = Number(e.target.value); markDirty(); }
        }, ...(slide.options || []).map((o, i) => el('option', { value: i, selected: i === slide.correctIndex }, `${i + 1}. ${o}`)));
        const durIn = el('input', {
          type: 'number',
          class: 'input',
          min: 5,
          max: 180,
          value: slide.durationSec || 25,
          onInput: (e) => { slide.durationSec = Number(e.target.value); markDirty(); }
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
            el('div', { class: 'field' }, el('label', {}, 'Zeitlimit (Sekunden)'), durIn)
          ),
          el('div', { class: 'field' }, el('label', {}, 'Kurze Erklärung nach Auflösung'), expIn)
        );
      }
    } else if (slide.type === 'estimate') {
      extraFields.push(
        el('div', { class: 'editor-two-col' },
          el('div', { class: 'field' }, el('label', {}, 'Minimum'),
            el('input', { type: 'number', class: 'input', value: slide.min, onInput: (e) => { slide.min = Number(e.target.value); markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', {}, 'Maximum'),
            el('input', { type: 'number', class: 'input', value: slide.max, onInput: (e) => { slide.max = Number(e.target.value); markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', {}, 'Richtiger Wert'),
            el('input', { type: 'number', class: 'input', value: slide.correctValue, onInput: (e) => { slide.correctValue = Number(e.target.value); markDirty(); } })
          ),
          el('div', { class: 'field' }, el('label', {}, 'Einheit'),
            el('input', { type: 'text', class: 'input', value: slide.unit || '', onInput: (e) => { slide.unit = e.target.value; markDirty(); } })
          )
        )
      );
    } else if (slide.type === 'ranking') {
      extraFields.push(
        el('div', { class: 'field' },
          el('label', {}, 'Themen / Punkte (eine pro Zeile)'),
          el('textarea', {
            class: 'input',
            rows: 4,
            onInput: (e) => {
              slide.items = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
              markDirty();
            }
          }, (slide.items || []).join('\n'))
        )
      );
    }

    return el('div', { class: 'editor-card' },
      el('div', { class: 'editor-card__head' },
        el('span', { class: 'pill pill--petrol' }, `${idx + 1}. ${SLIDE_TYPE_LABELS[slide.type] || slide.type}`),
        el('div', { style: { display: 'flex', gap: '0.35rem', flexWrap: 'wrap' } },
          el('button', {
            type: 'button',
            class: 'btn btn--sm',
            disabled: idx === 0,
            onClick: () => {
              [draftSlides[idx - 1], draftSlides[idx]] = [draftSlides[idx], draftSlides[idx - 1]];
              markDirty();
              renderHostApp();
            }
          }, '↑ Hoch'),
          el('button', {
            type: 'button',
            class: 'btn btn--sm',
            disabled: idx === draftSlides.length - 1,
            onClick: () => {
              [draftSlides[idx + 1], draftSlides[idx]] = [draftSlides[idx], draftSlides[idx + 1]];
              markDirty();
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
                markDirty();
                renderHostApp();
              }
            }
          }, 'Löschen')
        )
      ),
      el('div', { class: 'editor-two-col' },
        el('div', { class: 'field' }, el('label', {}, 'Frage / Titel'), titleIn),
        el('div', { class: 'field' }, el('label', {}, 'Untertitel (optional)'), subIn)
      ),
      ...extraFields
    );
  });

  return el('div', {}, toolbar, ...cards);
}

function buildExportTab() {
  return el('div', { style: { display: 'flex', flexDirection: 'column', gap: '1rem' } },
    el('div', { class: 'card' },
      el('h2', { style: { margin: '0 0 0.5rem' } }, 'Protokoll & Daten exportieren'),
      el('p', { class: 'hint', style: { marginBottom: '1rem' } },
        'Exportiere alle Ergebnisse, Ranglisten, Wortwolken, Prioritäten und Q&A-Vorschläge fürs Vorstandsprotokoll.'
      ),
      el('div', { style: { display: 'flex', gap: '0.75rem', flexWrap: 'wrap' } },
        el('button', {
          type: 'button',
          class: 'btn btn--primary',
          onClick: () => downloadExport('/api/host/export.md', 'sh-asus-vv-auswertung.md')
        }, 'Vorstandsprotokoll (.md) herunterladen'),
        el('button', {
          type: 'button',
          class: 'btn btn--petrol',
          onClick: () => downloadExport('/api/host/export.csv', 'sh-asus-vv-auswertung.csv')
        }, 'Excel-Tabelle (.csv) herunterladen')
      )
    ),
    el('div', { class: 'card' },
      el('h2', { style: { margin: '0 0 0.5rem' } }, 'Session zurücksetzen'),
      el('p', { class: 'hint', style: { marginBottom: '1rem' } },
        'Nützlich nach einem Probelauf vor der Vollversammlung.'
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
              body: 'Alle Antworten, Teilnehmenden und Q&A-Beiträge werden gelöscht. Das Folien-Deck bleibt erhalten.',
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
  const header = el('header', { class: 'host-header' },
    el('div', { style: { display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' } },
      el('div', { class: 'brand-badge' },
        el('span', { class: 'brand-dot' }, 'sh.asus'),
        el('span', {}, 'Host-Steuerung')
      ),
      el('span', { class: 'pill pill--petrol tabular' }, `${state.playerCount} Teilnehmende (${state.connectedCount} aktiv)`)
    ),
    el('div', { style: { display: 'flex', gap: '0.5rem' } },
      el('a', { href: '/beamer', target: '_blank', class: 'btn btn--sm' }, 'Beamer öffnen ↗'),
      el('a', { href: '/', target: '_blank', class: 'btn btn--sm' }, 'Teilnehmer-Ansicht ↗')
    )
  );

  const tabs = el('div', { class: 'host-tabs', role: 'tablist' },
    el('button', {
      type: 'button',
      role: 'tab',
      'aria-selected': String(activeTab === 'live'),
      class: `host-tab ${activeTab === 'live' ? 'is-active' : ''}`,
      onClick: () => { activeTab = 'live'; renderHostApp(); }
    }, 'Live-Steuerung'),
    el('button', {
      type: 'button',
      role: 'tab',
      'aria-selected': String(activeTab === 'editor'),
      class: `host-tab ${activeTab === 'editor' ? 'is-active' : ''}`,
      onClick: () => { activeTab = 'editor'; renderHostApp(); }
    }, 'Folien-Editor'),
    el('button', {
      type: 'button',
      role: 'tab',
      'aria-selected': String(activeTab === 'export'),
      class: `host-tab ${activeTab === 'export' ? 'is-active' : ''}`,
      onClick: () => { activeTab = 'export'; renderHostApp(); }
    }, 'Auswertung & Export')
  );

  let body;
  if (activeTab === 'live') body = buildLiveTab();
  else if (activeTab === 'editor') body = buildEditorTab();
  else body = buildExportTab();

  rootEl.replaceChildren(header, tabs, body);
}

if (hostPin) {
  connectHost(hostPin);
} else {
  renderLogin();
}
