import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createDefaultSlides } from '../data/default-slides.js';

const VALID_BRANCHES = new Set([
  'Innsbruck',
  'Wien',
  'Graz',
  'Salzburg',
  'Bologna',
  'BBB',
  'Sonstige'
]);

const VALID_MODES = new Set(['lobby', 'slide', 'leaderboard', 'podium']);
const VALID_PHASES = new Set(['open', 'locked', 'revealed']);

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampNum(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function sanitizeMultilineText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim().slice(0, maxLen);
}

export function validateSlide(raw, index = 0) {
  const id = sanitizeText(raw?.id || `slide-${index + 1}-${crypto.randomUUID().slice(0, 8)}`, 64);
  const type = ['poll', 'wordcloud', 'quiz', 'estimate', 'ranking', 'qa'].includes(raw?.type)
    ? raw.type
    : 'poll';
  const title = sanitizeText(raw?.title || `Folie ${index + 1}`, 180);
  const subtitle = sanitizeText(raw?.subtitle || '', 220);

  if (type === 'poll') {
    const options = Array.isArray(raw?.options)
      ? raw.options.map((o) => sanitizeText(String(o), 100)).filter(Boolean).slice(0, 10)
      : [];
    return {
      id,
      type,
      title,
      subtitle,
      options: options.length >= 2 ? options : ['Option A', 'Option B']
    };
  }

  if (type === 'wordcloud') {
    return {
      id,
      type,
      title,
      subtitle,
      maxEntriesPerPlayer: clampInt(raw?.maxEntriesPerPlayer, 1, 5, 3),
      placeholder: sanitizeText(raw?.placeholder || 'Dein Stichwort …', 90)
    };
  }

  if (type === 'quiz') {
    const options = Array.isArray(raw?.options)
      ? raw.options.map((o) => sanitizeText(String(o), 120)).filter(Boolean).slice(0, 6)
      : [];
    const safeOptions = options.length >= 2 ? options : ['Antwort A', 'Antwort B'];
    return {
      id,
      type,
      title,
      subtitle,
      options: safeOptions,
      correctIndex: clampInt(raw?.correctIndex, 0, safeOptions.length - 1, 0),
      durationSec: clampInt(raw?.durationSec, 5, 180, 25),
      explanation: sanitizeMultilineText(raw?.explanation || '', 400)
    };
  }

  if (type === 'estimate') {
    const min = clampNum(raw?.min, -1_000_000, 1_000_000, 0);
    const maxRaw = clampNum(raw?.max, -1_000_000, 10_000_000, 100);
    const max = maxRaw > min ? maxRaw : min + 100;
    const step = clampNum(raw?.step, 1, Math.max(1, max - min), 1);
    const correctValue = clampNum(raw?.correctValue, min, max, Math.round((min + max) / 2));
    return {
      id,
      type,
      title,
      subtitle,
      min,
      max,
      step,
      correctValue,
      unit: sanitizeText(raw?.unit || '', 30),
      durationSec: clampInt(raw?.durationSec, 5, 180, 25),
      explanation: sanitizeMultilineText(raw?.explanation || '', 400)
    };
  }

  if (type === 'ranking') {
    const items = Array.isArray(raw?.items)
      ? raw.items.map((item) => sanitizeText(String(item), 120)).filter(Boolean).slice(0, 10)
      : [];
    const safeItems = items.length >= 2 ? items : ['Punkt 1', 'Punkt 2', 'Punkt 3'];
    return {
      id,
      type,
      title,
      subtitle,
      items: safeItems,
      maxSelect: clampInt(raw?.maxSelect, 1, Math.min(5, safeItems.length), Math.min(3, safeItems.length))
    };
  }

  return {
    id,
    type: 'qa',
    title,
    subtitle,
    placeholder: sanitizeText(raw?.placeholder || 'Deine Frage oder Anregung …', 120)
  };
}

export class QuizStore {
  constructor({ dataDir, onChange } = {}) {
    this.dataDir = dataDir || path.resolve(process.cwd(), 'data');
    this.statePath = path.join(this.dataDir, 'state.json');
    this.onChange = typeof onChange === 'function' ? onChange : () => {};
    this.writeQueue = Promise.resolve();
    this.saveTimer = null;
    this.slideTimer = null;
    this.state = this.createInitialState();
  }

  createInitialState() {
    return {
      mode: 'lobby',
      currentSlideIndex: 0,
      slidePhase: 'open',
      slideStartedAt: null,
      slideEndsAt: null,
      allowAnytimeQa: true,
      revealedSlideIds: [],
      slides: createDefaultSlides(),
      players: {},
      responses: {},
      qaItems: []
    };
  }

  async init() {
    await fs.mkdir(this.dataDir, { recursive: true });
    try {
      const raw = await fs.readFile(this.statePath, 'utf8');
      const parsed = JSON.parse(raw);
      const slides = Array.isArray(parsed.slides) && parsed.slides.length
        ? parsed.slides.map((s, idx) => validateSlide(s, idx))
        : createDefaultSlides();

      const slideIndex = clampInt(parsed.currentSlideIndex, 0, Math.max(0, slides.length - 1), 0);
      const players = parsed.players && typeof parsed.players === 'object' ? parsed.players : {};
      for (const p of Object.values(players)) {
        if (p && typeof p === 'object') p.connected = false;
      }

      this.state = {
        mode: VALID_MODES.has(parsed.mode) ? parsed.mode : 'lobby',
        currentSlideIndex: slideIndex,
        slidePhase: VALID_PHASES.has(parsed.slidePhase) ? parsed.slidePhase : 'open',
        slideStartedAt: typeof parsed.slideStartedAt === 'number' ? parsed.slideStartedAt : null,
        slideEndsAt: typeof parsed.slideEndsAt === 'number' ? parsed.slideEndsAt : null,
        allowAnytimeQa: parsed.allowAnytimeQa !== false,
        revealedSlideIds: Array.isArray(parsed.revealedSlideIds) ? parsed.revealedSlideIds : [],
        slides,
        players,
        responses: parsed.responses && typeof parsed.responses === 'object' ? parsed.responses : {},
        qaItems: Array.isArray(parsed.qaItems) ? parsed.qaItems : []
      };

      this.recomputeScores();
      this.armSlideTimer();
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        console.warn('Warnung beim Laden von state.json, starte mit Standardwerten:', err.message);
      }
      await this.flush();
    }
  }

  scheduleSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.enqueueWrite();
    }, 200);
  }

  enqueueWrite() {
    const snapshot = JSON.stringify(this.state, null, 2);
    this.writeQueue = this.writeQueue.then(async () => {
      await fs.mkdir(this.dataDir, { recursive: true });
      const tmpPath = `${this.statePath}.tmp`;
      await fs.writeFile(tmpPath, snapshot, 'utf8');
      await fs.rename(tmpPath, this.statePath);
    }).catch((err) => {
      console.error('Fehler beim Speichern von state.json:', err);
    });
    return this.writeQueue;
  }

  async flush() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    return this.enqueueWrite();
  }

  dispose() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.slideTimer) {
      clearTimeout(this.slideTimer);
      this.slideTimer = null;
    }
  }

  getCurrentSlide() {
    return this.state.slides[this.state.currentSlideIndex] || null;
  }

  armSlideTimer() {
    if (this.slideTimer) {
      clearTimeout(this.slideTimer);
      this.slideTimer = null;
    }
    if (this.state.mode !== 'slide' || this.state.slidePhase !== 'open' || !this.state.slideEndsAt) {
      return;
    }
    const remainingMs = this.state.slideEndsAt - Date.now();
    if (remainingMs <= 0) {
      this.state.slidePhase = 'locked';
      this.state.slideEndsAt = null;
      this.scheduleSave();
      this.onChange();
      return;
    }
    this.slideTimer = setTimeout(() => {
      this.slideTimer = null;
      if (this.state.mode === 'slide' && this.state.slidePhase === 'open') {
        this.state.slidePhase = 'locked';
        this.state.slideEndsAt = null;
        this.scheduleSave();
        this.onChange();
      }
    }, remainingMs);
  }

  recomputeScores() {
    const revealedSet = new Set(this.state.revealedSlideIds);
    for (const player of Object.values(this.state.players)) {
      player.score = 0;
      player.correctCount = 0;
    }

    for (const slide of this.state.slides) {
      if (!revealedSet.has(slide.id)) continue;
      const slideResponses = this.state.responses[slide.id];
      if (!slideResponses) continue;

      if (slide.type === 'quiz') {
        for (const [playerId, entry] of Object.entries(slideResponses)) {
          const player = this.state.players[playerId];
          if (!player || !entry) continue;
          if (entry.choiceIndex === slide.correctIndex) {
            const ratio = typeof entry.remainingRatio === 'number'
              ? Math.max(0, Math.min(1, entry.remainingRatio))
              : 0.5;
            const pts = Math.round(500 + 500 * ratio);
            player.score += pts;
            player.correctCount += 1;
          }
        }
      } else if (slide.type === 'estimate') {
        const span = Math.max(1, (slide.max - slide.min) * 0.45);
        for (const [playerId, entry] of Object.entries(slideResponses)) {
          const player = this.state.players[playerId];
          if (!player || !entry || typeof entry.value !== 'number') continue;
          const diff = Math.abs(entry.value - slide.correctValue);
          const pts = Math.max(0, Math.round(1000 * (1 - diff / span)));
          player.score += pts;
          if (diff === 0) player.correctCount += 1;
        }
      }
    }
  }

  joinPlayer({ playerId, name, branch }) {
    const cleanName = sanitizeText(name, 28);
    if (!cleanName || cleanName.length < 2) {
      throw new Error('Bitte gib einen Namen mit mindestens 2 Zeichen ein.');
    }
    const cleanBranch = VALID_BRANCHES.has(branch) ? branch : 'Sonstige';
    const id = sanitizeText(playerId || '', 64) || crypto.randomUUID();
    const existing = this.state.players[id];
    if (existing) {
      existing.name = cleanName;
      existing.branch = cleanBranch;
      existing.connected = true;
      existing.lastSeen = Date.now();
    } else {
      this.state.players[id] = {
        id,
        name: cleanName,
        branch: cleanBranch,
        score: 0,
        correctCount: 0,
        connected: true,
        lastSeen: Date.now()
      };
    }
    this.recomputeScores();
    this.scheduleSave();
    return this.state.players[id];
  }

  setPlayerConnection(playerId, connected) {
    const p = this.state.players[playerId];
    if (!p) return;
    p.connected = Boolean(connected);
    p.lastSeen = Date.now();
  }

  submitAnswer(playerId, payload) {
    const player = this.state.players[playerId];
    if (!player) throw new Error('Bitte melde dich zuerst mit deinem Namen an.');
    if (this.state.mode !== 'slide') throw new Error('Aktuell ist keine Frage geöffnet.');
    if (this.state.slidePhase !== 'open') throw new Error('Die Antwortzeit ist bereits abgelaufen.');

    const slide = this.getCurrentSlide();
    if (!slide) throw new Error('Keine aktive Folie gefunden.');

    if (!this.state.responses[slide.id]) {
      this.state.responses[slide.id] = {};
    }
    const now = Date.now();

    if (slide.type === 'poll' || slide.type === 'quiz') {
      const idx = Number.parseInt(payload?.choiceIndex, 10);
      if (!Number.isInteger(idx) || idx < 0 || idx >= slide.options.length) {
        throw new Error('Ungültige Auswahl.');
      }
      if (slide.type === 'quiz' && this.state.responses[slide.id][playerId]) {
        throw new Error('Du hast für diese Quizfrage bereits geantwortet.');
      }
      let remainingRatio = 1;
      if (slide.type === 'quiz' && this.state.slideEndsAt && this.state.slideStartedAt) {
        const total = Math.max(1000, this.state.slideEndsAt - this.state.slideStartedAt);
        remainingRatio = Math.max(0, Math.min(1, (this.state.slideEndsAt - now) / total));
      }
      this.state.responses[slide.id][playerId] = {
        choiceIndex: idx,
        remainingRatio,
        submittedAt: now
      };
    } else if (slide.type === 'estimate') {
      const val = Number(payload?.value);
      if (!Number.isFinite(val) || val < slide.min || val > slide.max) {
        throw new Error(`Bitte gib einen Wert zwischen ${slide.min} und ${slide.max} ein.`);
      }
      this.state.responses[slide.id][playerId] = {
        value: val,
        submittedAt: now
      };
    } else if (slide.type === 'wordcloud') {
      const rawWords = Array.isArray(payload?.words)
        ? payload.words
        : (typeof payload?.word === 'string' ? [payload.word] : []);
      const existing = this.state.responses[slide.id][playerId]?.words || [];
      const incoming = rawWords
        .map((w) => sanitizeText(String(w), 32))
        .filter((w) => w.length >= 2);
      if (!incoming.length) {
        throw new Error('Bitte gib mindestens ein Wort mit 2 Zeichen ein.');
      }
      const merged = [...existing];
      for (const word of incoming) {
        if (merged.length >= slide.maxEntriesPerPlayer) break;
        if (!merged.some((m) => m.toLowerCase() === word.toLowerCase())) {
          merged.push(word);
        }
      }
      this.state.responses[slide.id][playerId] = {
        words: merged,
        submittedAt: now
      };
    } else if (slide.type === 'ranking') {
      const order = Array.isArray(payload?.order) ? payload.order : [];
      const unique = [];
      for (const idx of order) {
        const parsed = Number.parseInt(idx, 10);
        if (Number.isInteger(parsed) && parsed >= 0 && parsed < slide.items.length && !unique.includes(parsed)) {
          unique.push(parsed);
        }
      }
      if (!unique.length || unique.length > slide.maxSelect) {
        throw new Error(`Bitte wähle 1 bis ${slide.maxSelect} Prioritäten aus.`);
      }
      this.state.responses[slide.id][playerId] = {
        order: unique,
        submittedAt: now
      };
    } else if (slide.type === 'qa') {
      throw new Error('Nutze bitte das Q&A-Formular für Beiträge.');
    }

    player.lastSeen = now;
    this.scheduleSave();
    return this.state.responses[slide.id][playerId];
  }

  submitQa(playerId, { text, anonymous }) {
    const slide = this.getCurrentSlide();
    const qaOpen = this.state.allowAnytimeQa || (this.state.mode === 'slide' && slide?.type === 'qa');
    if (!qaOpen) {
      throw new Error('Die Q&A-Ideenwand ist aktuell pausiert.');
    }
    const cleanText = sanitizeMultilineText(text, 280);
    if (cleanText.length < 3) {
      throw new Error('Bitte gib mindestens 3 Zeichen ein.');
    }
    const player = this.state.players[playerId];
    const isAnonymous = Boolean(anonymous) || !player;
    const item = {
      id: `qa-${crypto.randomUUID().slice(0, 8)}`,
      text: cleanText,
      author: isAnonymous ? 'Anonym' : player.name,
      branch: isAnonymous ? '' : player.branch,
      anonymous: isAnonymous,
      upvotes: playerId ? [playerId] : [],
      answered: false,
      pinned: false,
      hidden: false,
      createdAt: Date.now()
    };
    this.state.qaItems.unshift(item);
    this.scheduleSave();
    return item;
  }

  toggleQaUpvote(playerId, qaId) {
    if (!playerId) throw new Error('Bitte melde dich zuerst an.');
    const item = this.state.qaItems.find((q) => q.id === qaId && !q.hidden);
    if (!item) throw new Error('Beitrag nicht gefunden.');
    const idx = item.upvotes.indexOf(playerId);
    if (idx >= 0) {
      item.upvotes.splice(idx, 1);
    } else {
      item.upvotes.push(playerId);
    }
    this.scheduleSave();
    return item;
  }

  moderateQa({ qaId, action }) {
    const idx = this.state.qaItems.findIndex((q) => q.id === qaId);
    if (idx === -1) throw new Error('Beitrag nicht gefunden.');
    const item = this.state.qaItems[idx];
    if (action === 'togglePin') item.pinned = !item.pinned;
    else if (action === 'toggleAnswered') item.answered = !item.answered;
    else if (action === 'toggleHidden') item.hidden = !item.hidden;
    else if (action === 'delete') this.state.qaItems.splice(idx, 1);
    else throw new Error('Unbekannte Moderations-Aktion.');
    this.scheduleSave();
  }

  setMode(mode) {
    if (!VALID_MODES.has(mode)) throw new Error('Ungültiger Modus.');
    this.state.mode = mode;
    if (mode === 'slide') {
      const slide = this.getCurrentSlide();
      if (slide && this.state.slidePhase === 'open') {
        this.startTimerForSlide(slide);
      }
    } else {
      this.state.slideEndsAt = null;
      this.armSlideTimer();
    }
    this.scheduleSave();
  }

  startTimerForSlide(slide) {
    const now = Date.now();
    this.state.slideStartedAt = now;
    if ((slide.type === 'quiz' || slide.type === 'estimate') && slide.durationSec > 0) {
      this.state.slideEndsAt = now + slide.durationSec * 1000;
    } else {
      this.state.slideEndsAt = null;
    }
    this.armSlideTimer();
  }

  goToSlide(index) {
    const safeIndex = clampInt(index, 0, Math.max(0, this.state.slides.length - 1), 0);
    this.state.currentSlideIndex = safeIndex;
    this.state.mode = 'slide';
    const slide = this.getCurrentSlide();
    if (!slide) return;
    if (this.state.revealedSlideIds.includes(slide.id)) {
      this.state.slidePhase = 'revealed';
      this.state.slideStartedAt = null;
      this.state.slideEndsAt = null;
      this.armSlideTimer();
    } else {
      this.state.slidePhase = 'open';
      this.startTimerForSlide(slide);
    }
    this.scheduleSave();
  }

  setPhase(phase) {
    if (!VALID_PHASES.has(phase)) throw new Error('Ungültige Phase.');
    const slide = this.getCurrentSlide();
    if (!slide) return;
    this.state.mode = 'slide';
    this.state.slidePhase = phase;

    if (phase === 'open') {
      this.state.revealedSlideIds = this.state.revealedSlideIds.filter((id) => id !== slide.id);
      this.startTimerForSlide(slide);
    } else if (phase === 'locked') {
      this.state.slideEndsAt = null;
      this.armSlideTimer();
    } else if (phase === 'revealed') {
      this.state.slideEndsAt = null;
      this.armSlideTimer();
      if (!this.state.revealedSlideIds.includes(slide.id)) {
        this.state.revealedSlideIds.push(slide.id);
      }
    }
    this.recomputeScores();
    this.scheduleSave();
  }

  extendTimer(seconds = 10) {
    const slide = this.getCurrentSlide();
    if (!slide || this.state.mode !== 'slide' || this.state.slidePhase !== 'open') return;
    const base = Math.max(Date.now(), this.state.slideEndsAt || Date.now());
    this.state.slideEndsAt = base + clampInt(seconds, 5, 60, 10) * 1000;
    if (!this.state.slideStartedAt) this.state.slideStartedAt = Date.now();
    this.armSlideTimer();
    this.scheduleSave();
  }

  toggleAnytimeQa(enabled) {
    this.state.allowAnytimeQa = Boolean(enabled);
    this.scheduleSave();
  }

  saveSlides(rawSlides) {
    if (!Array.isArray(rawSlides) || !rawSlides.length) {
      throw new Error('Mindestens eine Folie muss vorhanden sein.');
    }
    const validated = rawSlides.map((s, i) => validateSlide(s, i));
    const currentId = this.getCurrentSlide()?.id;
    this.state.slides = validated;
    const newIdx = validated.findIndex((s) => s.id === currentId);
    this.state.currentSlideIndex = newIdx >= 0 ? newIdx : Math.min(this.state.currentSlideIndex, validated.length - 1);
    this.recomputeScores();
    this.scheduleSave();
  }

  resetDefaultSlides() {
    this.state.slides = createDefaultSlides();
    this.state.currentSlideIndex = 0;
    this.state.mode = 'lobby';
    this.state.slidePhase = 'open';
    this.state.slideStartedAt = null;
    this.state.slideEndsAt = null;
    this.state.revealedSlideIds = [];
    this.armSlideTimer();
    this.recomputeScores();
    this.scheduleSave();
  }

  resetResponses({ includePlayers = false, includeQa = false } = {}) {
    this.state.responses = {};
    this.state.revealedSlideIds = [];
    if (includeQa) this.state.qaItems = [];
    if (includePlayers) {
      this.state.players = {};
    }
    this.state.mode = 'lobby';
    this.state.currentSlideIndex = 0;
    this.state.slidePhase = 'open';
    this.state.slideStartedAt = null;
    this.state.slideEndsAt = null;
    this.armSlideTimer();
    this.recomputeScores();
    this.scheduleSave();
  }

  getLeaderboard() {
    return Object.values(this.state.players)
      .sort((a, b) => (b.score - a.score) || (b.correctCount - a.correctCount) || a.name.localeCompare(b.name, 'de'))
      .map((p, idx) => ({
        rank: idx + 1,
        id: p.id,
        name: p.name,
        branch: p.branch,
        score: p.score,
        correctCount: p.correctCount,
        connected: p.connected
      }));
  }

  aggregateSlide(slide, { includeSecrets = false } = {}) {
    if (!slide) return null;
    const isRevealed = includeSecrets || this.state.revealedSlideIds.includes(slide.id) || (slide.id === this.getCurrentSlide()?.id && this.state.slidePhase === 'revealed');
    const slideResponses = this.state.responses[slide.id] || {};
    const responseEntries = Object.entries(slideResponses);
    const responseCount = responseEntries.length;

    if (slide.type === 'poll' || slide.type === 'quiz') {
      const counts = slide.options.map(() => 0);
      for (const [, entry] of responseEntries) {
        if (Number.isInteger(entry?.choiceIndex) && entry.choiceIndex >= 0 && entry.choiceIndex < counts.length) {
          counts[entry.choiceIndex] += 1;
        }
      }
      return {
        responseCount,
        counts,
        correctIndex: isRevealed && slide.type === 'quiz' ? slide.correctIndex : null,
        explanation: isRevealed && slide.type === 'quiz' ? slide.explanation : ''
      };
    }

    if (slide.type === 'estimate') {
      const values = responseEntries
        .map(([, entry]) => entry?.value)
        .filter((v) => typeof v === 'number');
      const avg = values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;
      const sorted = [...values].sort((a, b) => a - b);
      const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
      const closest = isRevealed
        ? responseEntries
            .map(([pid, entry]) => ({
              name: this.state.players[pid]?.name || 'Gast',
              value: entry.value,
              diff: Math.abs(entry.value - slide.correctValue)
            }))
            .sort((a, b) => a.diff - b.diff)
            .slice(0, 3)
        : [];
      return {
        responseCount,
        values,
        avg,
        median,
        closest,
        correctValue: isRevealed ? slide.correctValue : null,
        explanation: isRevealed ? slide.explanation : ''
      };
    }

    if (slide.type === 'wordcloud') {
      const freq = new Map();
      for (const [, entry] of responseEntries) {
        for (const w of entry?.words || []) {
          const norm = w.trim();
          if (!norm) continue;
          const key = norm.toLowerCase();
          const cur = freq.get(key) || { text: norm, count: 0 };
          cur.count += 1;
          freq.set(key, cur);
        }
      }
      const words = [...freq.values()]
        .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text, 'de'))
        .slice(0, 40);
      return { responseCount, words };
    }

    if (slide.type === 'ranking') {
      const scores = slide.items.map(() => 0);
      const firstChoices = slide.items.map(() => 0);
      for (const [, entry] of responseEntries) {
        const order = Array.isArray(entry?.order) ? entry.order : [];
        order.forEach((itemIdx, pos) => {
          if (itemIdx >= 0 && itemIdx < scores.length) {
            scores[itemIdx] += Math.max(1, slide.maxSelect - pos);
            if (pos === 0) firstChoices[itemIdx] += 1;
          }
        });
      }
      const ranked = slide.items
        .map((label, idx) => ({
          index: idx,
          label,
          points: scores[idx],
          firstChoices: firstChoices[idx]
        }))
        .sort((a, b) => b.points - a.points || b.firstChoices - a.firstChoices);
      return { responseCount, ranked };
    }

    return { responseCount: this.state.qaItems.filter((q) => !q.hidden).length };
  }

  sanitizeSlideForPublic(slide) {
    if (!slide) return null;
    const isRevealed = this.state.revealedSlideIds.includes(slide.id) || (slide.id === this.getCurrentSlide()?.id && this.state.slidePhase === 'revealed');
    if (slide.type === 'quiz' && !isRevealed) {
      const { correctIndex, explanation, ...rest } = slide;
      return rest;
    }
    if (slide.type === 'estimate' && !isRevealed) {
      const { correctValue, explanation, ...rest } = slide;
      return rest;
    }
    return slide;
  }

  getVisibleQa(playerId = null) {
    return this.state.qaItems
      .filter((q) => !q.hidden)
      .sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || (Number(a.answered) - Number(b.answered)) || (b.upvotes.length - a.upvotes.length) || (b.createdAt - a.createdAt))
      .map((q) => ({
        id: q.id,
        text: q.text,
        author: q.author,
        branch: q.branch,
        upvoteCount: q.upvotes.length,
        hasUpvoted: playerId ? q.upvotes.includes(playerId) : false,
        answered: q.answered,
        pinned: q.pinned,
        createdAt: q.createdAt
      }));
  }

  createPlayerBroadcastContext() {
    const slide = this.getCurrentSlide();
    const leaderboard = this.getLeaderboard();
    const rankByPlayerId = new Map(leaderboard.map((r) => [r.id, r.rank]));
    const visibleQa = this.state.qaItems
      .filter((q) => !q.hidden)
      .sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || (Number(a.answered) - Number(b.answered)) || (b.upvotes.length - a.upvotes.length) || (b.createdAt - a.createdAt))
      .map((q) => ({
        base: {
          id: q.id,
          text: q.text,
          author: q.author,
          branch: q.branch,
          upvoteCount: q.upvotes.length,
          answered: q.answered,
          pinned: q.pinned,
          createdAt: q.createdAt
        },
        upvoteSet: new Set(q.upvotes)
      }));

    return {
      serverTime: Date.now(),
      mode: this.state.mode,
      currentSlideIndex: this.state.currentSlideIndex,
      totalSlides: this.state.slides.length,
      slidePhase: this.state.slidePhase,
      slideStartedAt: this.state.slideStartedAt,
      slideEndsAt: this.state.slideEndsAt,
      allowAnytimeQa: this.state.allowAnytimeQa,
      playerCount: Object.keys(this.state.players).length,
      connectedCount: Object.values(this.state.players).filter((p) => p.connected).length,
      slideId: slide?.id || null,
      slide: this.sanitizeSlideForPublic(slide),
      aggregate: this.aggregateSlide(slide, { includeSecrets: false }),
      topLeaderboard: leaderboard.slice(0, 5),
      rankByPlayerId,
      visibleQa
    };
  }

  getPlayerStateFromContext(playerId, ctx) {
    const myPlayer = playerId ? (this.state.players[playerId] || null) : null;
    const myRank = myPlayer ? (ctx.rankByPlayerId.get(playerId) || null) : null;
    const myAnswer = ctx.slideId && playerId ? (this.state.responses[ctx.slideId]?.[playerId] || null) : null;

    return {
      serverTime: ctx.serverTime,
      mode: ctx.mode,
      currentSlideIndex: ctx.currentSlideIndex,
      totalSlides: ctx.totalSlides,
      slidePhase: ctx.slidePhase,
      slideStartedAt: ctx.slideStartedAt,
      slideEndsAt: ctx.slideEndsAt,
      allowAnytimeQa: ctx.allowAnytimeQa,
      playerCount: ctx.playerCount,
      connectedCount: ctx.connectedCount,
      slide: ctx.slide,
      aggregate: ctx.aggregate,
      myPlayer: myPlayer ? { ...myPlayer, rank: myRank } : null,
      myAnswer,
      topLeaderboard: ctx.topLeaderboard,
      qaItems: ctx.visibleQa.map((q) => ({
        ...q.base,
        hasUpvoted: playerId ? q.upvoteSet.has(playerId) : false
      }))
    };
  }

  getPlayerState(playerId) {
    return this.getPlayerStateFromContext(playerId, this.createPlayerBroadcastContext());
  }

  getBeamerState() {
    const slide = this.getCurrentSlide();
    const leaderboard = this.getLeaderboard();
    const playersList = Object.values(this.state.players)
      .sort((a, b) => b.lastSeen - a.lastSeen)
      .slice(0, 60)
      .map((p) => ({ id: p.id, name: p.name, branch: p.branch, connected: p.connected }));

    return {
      serverTime: Date.now(),
      mode: this.state.mode,
      currentSlideIndex: this.state.currentSlideIndex,
      totalSlides: this.state.slides.length,
      slidePhase: this.state.slidePhase,
      slideStartedAt: this.state.slideStartedAt,
      slideEndsAt: this.state.slideEndsAt,
      allowAnytimeQa: this.state.allowAnytimeQa,
      playerCount: Object.keys(this.state.players).length,
      connectedCount: Object.values(this.state.players).filter((p) => p.connected).length,
      playersList,
      slide: this.sanitizeSlideForPublic(slide),
      aggregate: this.aggregateSlide(slide, { includeSecrets: false }),
      leaderboard: leaderboard.slice(0, 10),
      qaItems: this.getVisibleQa(null)
    };
  }

  getHostState() {
    const slide = this.getCurrentSlide();
    const leaderboard = this.getLeaderboard();
    return {
      serverTime: Date.now(),
      mode: this.state.mode,
      currentSlideIndex: this.state.currentSlideIndex,
      slidePhase: this.state.slidePhase,
      slideStartedAt: this.state.slideStartedAt,
      slideEndsAt: this.state.slideEndsAt,
      allowAnytimeQa: this.state.allowAnytimeQa,
      revealedSlideIds: this.state.revealedSlideIds,
      playerCount: Object.keys(this.state.players).length,
      connectedCount: Object.values(this.state.players).filter((p) => p.connected).length,
      slides: this.state.slides,
      currentSlide: slide,
      currentAggregate: this.aggregateSlide(slide, { includeSecrets: true }),
      responseCountsBySlide: Object.fromEntries(
        this.state.slides.map((s) => [s.id, Object.keys(this.state.responses[s.id] || {}).length])
      ),
      leaderboard,
      qaItems: [...this.state.qaItems]
        .sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || (b.upvotes.length - a.upvotes.length) || (b.createdAt - a.createdAt))
        .map((q) => ({
          ...q,
          upvoteCount: q.upvotes.length
        }))
    };
  }

  exportMarkdown() {
    const now = new Date().toLocaleString('de-AT', { dateStyle: 'medium', timeStyle: 'short' });
    const lines = [
      '# sh.asus Vollversammlung – Auswertung Quiz, Feedback & Q&A',
      '',
      `- **Exportiert am:** ${now}`,
      `- **Teilnehmende:** ${Object.keys(this.state.players).length}`,
      `- **Q&A-Beiträge (sichtbar):** ${this.state.qaItems.filter((q) => !q.hidden).length}`,
      ''
    ];

    lines.push('## 1. Quiz-Rangliste (Top 10)', '');
    const lb = this.getLeaderboard().slice(0, 10);
    if (!lb.length) {
      lines.push('_Noch keine Teilnehmenden._', '');
    } else {
      lines.push('| Platz | Name | Außenstelle | Punkte | Richtige |');
      lines.push('| ---: | :--- | :--- | ---: | ---: |');
      for (const row of lb) {
        lines.push(`| ${row.rank} | ${row.name} | ${row.branch} | ${row.score} | ${row.correctCount} |`);
      }
      lines.push('');
    }

    lines.push('## 2. Q&A & Ideenwand (nach Upvotes sortiert)', '');
    const qaSorted = [...this.state.qaItems]
      .filter((q) => !q.hidden)
      .sort((a, b) => b.upvotes.length - a.upvotes.length || b.createdAt - a.createdAt);
    if (!qaSorted.length) {
      lines.push('_Keine Beiträge eingereicht._', '');
    } else {
      for (const q of qaSorted) {
        const status = q.answered ? ' ✅ Beantwortet' : '';
        const pin = q.pinned ? ' 📌' : '';
        lines.push(`- **[${q.upvotes.length} Upvotes]**${pin}${status} ${q.text} _(${q.author}${q.branch ? `, ${q.branch}` : ''})_`);
      }
      lines.push('');
    }

    lines.push('## 3. Ergebnisse je Folie', '');
    for (const [idx, slide] of this.state.slides.entries()) {
      const agg = this.aggregateSlide(slide, { includeSecrets: true });
      lines.push(`### ${idx + 1}. ${slide.title} (${slide.type})`);
      lines.push(`- **Antworten:** ${agg.responseCount}`);
      if (slide.type === 'poll' || slide.type === 'quiz') {
        slide.options.forEach((opt, i) => {
          const mark = slide.type === 'quiz' && i === slide.correctIndex ? ' ✅' : '';
          lines.push(`  - ${opt}${mark}: **${agg.counts[i]}**`);
        });
      } else if (slide.type === 'estimate') {
        lines.push(`  - Zielwert: **${slide.correctValue} ${slide.unit}**, Durchschnitt: **${agg.avg ?? '–'}**, Median: **${agg.median ?? '–'}**`);
      } else if (slide.type === 'wordcloud') {
        const top = agg.words.slice(0, 15).map((w) => `${w.text} (${w.count})`).join(', ');
        lines.push(`  - Top-Begriffe: ${top || '_keine_'}`);
      } else if (slide.type === 'ranking') {
        agg.ranked.forEach((r, pos) => {
          lines.push(`  ${pos + 1}. ${r.label} — **${r.points} Punkte** (${r.firstChoices}× Platz 1)`);
        });
      }
      lines.push('');
    }

    return lines.join('\n');
  }

  exportCsv() {
    const esc = (v) => {
      const str = String(v ?? '').replace(/"/g, '""');
      return `"${str}"`;
    };
    const rows = [
      ['Kategorie', 'Titel / Frage', 'Autor / Außenstelle', 'Antwort / Inhalt', 'Stimmen / Punkte / Status'].map(esc).join(';')
    ];

    for (const row of this.getLeaderboard()) {
      rows.push(['Rangliste', `Platz ${row.rank}`, `${row.name} (${row.branch})`, `${row.correctCount} richtige`, `${row.score} Punkte`].map(esc).join(';'));
    }

    for (const q of this.state.qaItems.filter((item) => !item.hidden)) {
      rows.push(['Q&A / Idee', q.answered ? 'Beantwortet' : 'Offen', `${q.author}${q.branch ? ` (${q.branch})` : ''}`, q.text, `${q.upvotes.length} Upvotes`].map(esc).join(';'));
    }

    for (const slide of this.state.slides) {
      const agg = this.aggregateSlide(slide, { includeSecrets: true });
      if (slide.type === 'poll' || slide.type === 'quiz') {
        slide.options.forEach((opt, i) => {
          rows.push([slide.type.toUpperCase(), slide.title, '-', opt, `${agg.counts[i]} Stimmen`].map(esc).join(';'));
        });
      } else if (slide.type === 'wordcloud') {
        for (const w of agg.words) {
          rows.push(['WORDCLOUD', slide.title, '-', w.text, `${w.count}x`].map(esc).join(';'));
        }
      } else if (slide.type === 'ranking') {
        for (const r of agg.ranked) {
          rows.push(['RANKING', slide.title, '-', r.label, `${r.points} Punkte`].map(esc).join(';'));
        }
      } else if (slide.type === 'estimate') {
        rows.push(['ESTIMATE', slide.title, '-', `Ziel: ${slide.correctValue} ${slide.unit}`, `Schnitt: ${agg.avg ?? '-'} / Median: ${agg.median ?? '-'}`].map(esc).join(';'));
      }
    }

    return `\uFEFF${rows.join('\r\n')}`;
  }
}
