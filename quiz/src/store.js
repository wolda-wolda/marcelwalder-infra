import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { QuizDatabase } from './db.js';
import { createBlankSlides, createDefaultSlides } from './default-slides.js';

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
const VALID_SLIDE_TYPES = new Set(['poll', 'wordcloud', 'quiz', 'estimate', 'ranking', 'scale', 'open', 'qa']);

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

function slugify(title) {
  const raw = String(title || 'quiz')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return raw || 'quiz';
}

export function validateSlide(raw, index = 0) {
  const id = sanitizeText(raw?.id || `slide-${index + 1}-${crypto.randomUUID().slice(0, 8)}`, 64);
  const type = VALID_SLIDE_TYPES.has(raw?.type) ? raw.type : 'poll';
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
      allowMultiple: Boolean(raw?.allowMultiple),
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

  if (type === 'scale') {
    const statements = Array.isArray(raw?.statements)
      ? raw.statements.map((s) => sanitizeText(String(s), 140)).filter(Boolean).slice(0, 6)
      : [];
    const safeStatements = statements.length >= 1 ? statements : ['Aussage 1', 'Aussage 2'];
    return {
      id,
      type,
      title,
      subtitle,
      statements: safeStatements,
      minLabel: sanitizeText(raw?.minLabel || '1 = Trifft gar nicht zu', 45),
      maxLabel: sanitizeText(raw?.maxLabel || '5 = Trifft voll zu', 45),
      maxScale: clampInt(raw?.maxScale, 3, 10, 5)
    };
  }

  if (type === 'open') {
    return {
      id,
      type,
      title,
      subtitle,
      placeholder: sanitizeText(raw?.placeholder || 'Deine Antwort in 1–2 Sätzen …', 100),
      maxLength: clampInt(raw?.maxLength, 40, 400, 200)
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
    this.onChange = typeof onChange === 'function' ? onChange : () => {};
    this.db = null;
    this.quizzes = new Map();
    this.slideTimers = new Map();
    this.checkpointTimer = null;
  }

  async init() {
    this.db = new QuizDatabase(this.dataDir);
    const rows = this.db.stmt.listQuizzes.all();

    if (!rows.length) {
      await this.seedInitialQuiz();
    } else {
      for (const row of rows) {
        const quiz = this.hydrateQuizRow(row);
        this.quizzes.set(quiz.id, quiz);
        this.recomputeScores(quiz, false);
        this.armSlideTimer(quiz);
      }
      for (const quiz of this.quizzes.values()) {
        if (!quiz.joinCode) {
          quiz.joinCode = this.generateUniqueJoinCode();
          this.saveQuizMeta(quiz);
        }
      }
    }

    this.checkpointTimer = setInterval(() => {
      this.db?.checkpointPassive();
    }, 5 * 60 * 1000);
    this.checkpointTimer.unref?.();
  }

  async seedInitialQuiz() {
    const now = Date.now();
    let legacy = null;
    const legacyPath = path.join(this.dataDir, 'state.json');
    try {
      const raw = await fs.readFile(legacyPath, 'utf8');
      legacy = JSON.parse(raw);
    } catch {}

    const slides = Array.isArray(legacy?.slides) && legacy.slides.length
      ? legacy.slides.map((s, idx) => validateSlide(s, idx))
      : createDefaultSlides();

    const quiz = {
      id: 'quiz-starter',
      slug: 'live-quiz',
      joinCode: this.generateUniqueJoinCode(),
      title: 'Beispiel-Quiz',
      isLive: false,
      mode: VALID_MODES.has(legacy?.mode) ? legacy.mode : 'lobby',
      currentSlideIndex: clampInt(legacy?.currentSlideIndex, 0, Math.max(0, slides.length - 1), 0),
      slidePhase: VALID_PHASES.has(legacy?.slidePhase) ? legacy.slidePhase : 'open',
      slideStartedAt: typeof legacy?.slideStartedAt === 'number' ? legacy.slideStartedAt : null,
      slideEndsAt: typeof legacy?.slideEndsAt === 'number' ? legacy.slideEndsAt : null,
      allowAnytimeQa: legacy?.allowAnytimeQa !== false,
      showQrOverlay: false,
      hideResults: false,
      reactionsEnabled: true,
      joinLocked: false,
      quizLocked: false,
      autoLeaderboard: true,
      revealedSlideIds: Array.isArray(legacy?.revealedSlideIds) ? legacy.revealedSlideIds : [],
      slides,
      players: {},
      responses: {},
      qaItems: [],
      createdAt: now,
      updatedAt: now
    };

    if (legacy?.players && typeof legacy.players === 'object') {
      for (const p of Object.values(legacy.players)) {
        if (p?.id) {
          quiz.players[p.id] = {
            id: String(p.id),
            name: sanitizeText(p.name || 'Gast', 28) || 'Gast',
            branch: VALID_BRANCHES.has(p.branch) ? p.branch : 'Sonstige',
            score: 0,
            correctCount: 0,
            connected: false,
            lastSeen: Number(p.lastSeen) || now
          };
        }
      }
    }
    if (legacy?.responses && typeof legacy.responses === 'object') {
      quiz.responses = legacy.responses;
    }
    if (Array.isArray(legacy?.qaItems)) {
      quiz.qaItems = legacy.qaItems;
    }

    this.recomputeScores(quiz, false);
    this.persistQuizFull(quiz);
    this.quizzes.set(quiz.id, quiz);
    this.armSlideTimer(quiz);
  }

  hydrateQuizRow(row) {
    let slides = [];
    try {
      slides = JSON.parse(row.slides_json).map((s, idx) => validateSlide(s, idx));
    } catch {
      slides = createDefaultSlides();
    }
    if (!slides.length) slides = createDefaultSlides();

    let revealedSlideIds = [];
    try {
      const parsed = JSON.parse(row.revealed_slide_ids_json);
      if (Array.isArray(parsed)) revealedSlideIds = parsed;
    } catch {}

    const players = {};
    for (const p of this.db.stmt.listPlayersByQuiz.all(row.id)) {
      players[p.id] = {
        id: p.id,
        name: p.name,
        branch: p.branch,
        score: p.score,
        correctCount: p.correct_count,
        connected: false,
        lastSeen: p.last_seen
      };
    }

    const responses = {};
    for (const r of this.db.stmt.listResponsesByQuiz.all(row.id)) {
      if (!responses[r.slide_id]) responses[r.slide_id] = {};
      try {
        responses[r.slide_id][r.player_id] = JSON.parse(r.payload_json);
      } catch {}
    }

    const qaItems = [];
    for (const q of this.db.stmt.listQaByQuiz.all(row.id)) {
      let upvotes = [];
      try {
        const parsed = JSON.parse(q.upvotes_json);
        if (Array.isArray(parsed)) upvotes = parsed;
      } catch {}
      qaItems.push({
        id: q.id,
        text: q.text,
        author: q.author,
        branch: q.branch,
        anonymous: Boolean(q.anonymous),
        upvotes,
        answered: Boolean(q.answered),
        pinned: Boolean(q.pinned),
        hidden: Boolean(q.hidden),
        createdAt: q.created_at
      });
    }

    return {
      id: row.id,
      slug: row.slug,
      joinCode: row.join_code || null,
      title: row.title,
      isLive: Boolean(row.is_live),
      mode: VALID_MODES.has(row.mode) ? row.mode : 'lobby',
      currentSlideIndex: clampInt(row.current_slide_index, 0, Math.max(0, slides.length - 1), 0),
      slidePhase: VALID_PHASES.has(row.slide_phase) ? row.slide_phase : 'open',
      slideStartedAt: typeof row.slide_started_at === 'number' ? row.slide_started_at : null,
      slideEndsAt: typeof row.slide_ends_at === 'number' ? row.slide_ends_at : null,
      allowAnytimeQa: Boolean(row.allow_anytime_qa),
      showQrOverlay: Boolean(row.show_qr_overlay),
      hideResults: Boolean(row.hide_results),
      reactionsEnabled: Boolean(row.reactions_enabled),
      joinLocked: Boolean(row.join_locked),
      quizLocked: Boolean(row.quiz_locked),
      autoLeaderboard: row.auto_leaderboard !== 0,
      revealedSlideIds,
      slides,
      players,
      responses,
      qaItems,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  saveQuizMeta(quiz) {
    quiz.updatedAt = Date.now();
    this.db.stmt.upsertQuiz.run(
      quiz.id,
      quiz.slug,
      quiz.joinCode,
      quiz.title,
      quiz.isLive ? 1 : 0,
      quiz.mode,
      quiz.currentSlideIndex,
      quiz.slidePhase,
      quiz.slideStartedAt ?? null,
      quiz.slideEndsAt ?? null,
      quiz.allowAnytimeQa ? 1 : 0,
      quiz.showQrOverlay ? 1 : 0,
      quiz.hideResults ? 1 : 0,
      quiz.reactionsEnabled ? 1 : 0,
      quiz.joinLocked ? 1 : 0,
      quiz.quizLocked ? 1 : 0,
      quiz.autoLeaderboard === false ? 0 : 1,
      JSON.stringify(quiz.revealedSlideIds),
      JSON.stringify(quiz.slides),
      quiz.createdAt,
      quiz.updatedAt
    );
  }

  persistQuizFull(quiz) {
    this.db.transaction(() => {
      this.saveQuizMeta(quiz);
      for (const p of Object.values(quiz.players)) {
        this.db.stmt.upsertPlayer.run(quiz.id, p.id, p.name, p.branch, p.score, p.correctCount, p.lastSeen);
      }
      for (const [slideId, map] of Object.entries(quiz.responses)) {
        for (const [playerId, payload] of Object.entries(map || {})) {
          this.db.stmt.upsertResponse.run(
            quiz.id,
            slideId,
            playerId,
            JSON.stringify(payload),
            payload?.submittedAt || quiz.updatedAt
          );
        }
      }
      for (const q of quiz.qaItems) {
        this.db.stmt.upsertQa.run(
          q.id,
          quiz.id,
          q.text,
          q.author,
          q.branch || '',
          q.anonymous ? 1 : 0,
          JSON.stringify(q.upvotes),
          q.answered ? 1 : 0,
          q.pinned ? 1 : 0,
          q.hidden ? 1 : 0,
          q.createdAt
        );
      }
    });
  }

  async flush() {
    this.db?.checkpointPassive();
  }

  dispose() {
    if (this.checkpointTimer) {
      clearInterval(this.checkpointTimer);
      this.checkpointTimer = null;
    }
    for (const t of this.slideTimers.values()) clearTimeout(t);
    this.slideTimers.clear();
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  getDbSizeBytes() {
    return this.db ? this.db.getFileSizeBytes() : 0;
  }

  getLiveQuiz() {
    for (const q of this.quizzes.values()) {
      if (q.isLive) return q;
    }
    return null;
  }

  getActiveQuizzes() {
    return [...this.quizzes.values()].filter((q) => q.isLive);
  }

  hasActiveQuiz() {
    for (const q of this.quizzes.values()) {
      if (q.isLive) return true;
    }
    return false;
  }

  getPrimaryQuiz() {
    return this.getLiveQuiz() || [...this.quizzes.values()][0] || null;
  }

  getQuiz(quizId) {
    return quizId ? (this.quizzes.get(quizId) || null) : this.getPrimaryQuiz();
  }

  resolveQuizByCode(code) {
    const clean = String(code || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(clean)) return null;
    for (const q of this.quizzes.values()) {
      if (q.joinCode && q.joinCode === clean) return q;
    }
    return null;
  }

  resolveQuizBySlug(slug) {
    if (!slug) return this.getLiveQuiz();
    const clean = String(slug).trim().toLowerCase();
    const digits = clean.replace(/\s+/g, '');
    for (const q of this.quizzes.values()) {
      if (q.slug === clean || q.id === slug || (q.joinCode && q.joinCode === digits)) return q;
    }
    return this.getLiveQuiz();
  }

  resolveQuizByCodeOrSlug(input) {
    const clean = String(input || '').trim().toLowerCase();
    const digits = clean.replace(/\s+/g, '');
    if (!clean) return null;
    for (const q of this.quizzes.values()) {
      if ((q.joinCode && q.joinCode === digits) || q.slug === clean || q.id === input) return q;
    }
    return null;
  }

  generateUniqueJoinCode() {
    const used = new Set([...this.quizzes.values()].map((q) => q.joinCode).filter(Boolean));
    for (let i = 0; i < 100; i += 1) {
      const code = String(crypto.randomInt(100000, 1000000));
      if (!used.has(code)) return code;
    }
    return String(crypto.randomInt(100000, 1000000));
  }

  regenerateJoinCode(quizId) {
    const quiz = this.requireQuiz(quizId);
    quiz.joinCode = this.generateUniqueJoinCode();
    this.saveQuizMeta(quiz);
    return quiz;
  }

  requireQuiz(quizId) {
    const quiz = this.getQuiz(quizId);
    if (!quiz) throw new Error('Quiz nicht gefunden.');
    return quiz;
  }

  listQuizzes() {
    return [...this.quizzes.values()]
      .sort((a, b) => (Number(b.isLive) - Number(a.isLive)) || (a.createdAt - b.createdAt))
      .map((q) => ({
        id: q.id,
        slug: q.slug,
        joinCode: q.joinCode,
        title: q.title,
        isLive: q.isLive,
        quizLocked: q.quizLocked,
        joinLocked: q.joinLocked,
        mode: q.mode,
        slideCount: q.slides.length,
        playerCount: Object.keys(q.players).length,
        connectedCount: Object.values(q.players).filter((p) => p.connected).length,
        qaCount: q.qaItems.filter((item) => !item.hidden).length,
        updatedAt: q.updatedAt
      }));
  }

  makeUniqueSlug(baseTitle) {
    const base = slugify(baseTitle);
    const taken = new Set([...this.quizzes.values()].map((q) => q.slug));
    if (!taken.has(base)) return base;
    let n = 2;
    while (taken.has(`${base}-${n}`)) n += 1;
    return `${base}-${n}`;
  }

  createQuiz({ title, template = 'blank', slides = null }) {
    const cleanTitle = sanitizeText(title, 80) || 'Neues Quiz';
    const now = Date.now();
    const id = `quiz-${crypto.randomUUID().slice(0, 8)}`;
    const slug = this.makeUniqueSlug(cleanTitle);
    const joinCode = this.generateUniqueJoinCode();
    const chosenSlides = Array.isArray(slides) && slides.length
      ? slides.map((s, i) => validateSlide(s, i))
      : ((template === 'demo' || template === 'default') ? createDefaultSlides() : createBlankSlides());

    const quiz = {
      id,
      slug,
      joinCode,
      title: cleanTitle,
      isLive: false,
      mode: 'lobby',
      currentSlideIndex: 0,
      slidePhase: 'open',
      slideStartedAt: null,
      slideEndsAt: null,
      allowAnytimeQa: true,
      showQrOverlay: false,
      hideResults: false,
      reactionsEnabled: true,
      joinLocked: false,
      quizLocked: false,
      autoLeaderboard: true,
      revealedSlideIds: [],
      slides: chosenSlides,
      players: {},
      responses: {},
      qaItems: [],
      createdAt: now,
      updatedAt: now
    };
    this.saveQuizMeta(quiz);
    this.quizzes.set(quiz.id, quiz);
    return quiz;
  }

  duplicateQuiz(sourceQuizId) {
    const src = this.requireQuiz(sourceQuizId);
    return this.createQuiz({
      title: `${src.title} (Kopie)`,
      slides: structuredClone(src.slides)
    });
  }

  renameQuiz(quizId, newTitle) {
    const quiz = this.requireQuiz(quizId);
    const clean = sanitizeText(newTitle, 80);
    if (!clean || clean.length < 2) {
      throw new Error('Bitte gib einen Quiz-Titel mit mindestens 2 Zeichen ein.');
    }
    quiz.title = clean;
    this.saveQuizMeta(quiz);
    return quiz;
  }

  startSession(quizId) {
    const target = this.requireQuiz(quizId);
    target.isLive = true;
    target.quizLocked = false;
    target.mode = 'lobby';
    target.slideStartedAt = null;
    target.slideEndsAt = null;
    if (!target.joinCode) {
      target.joinCode = this.generateUniqueJoinCode();
    }
    this.armSlideTimer(target);
    this.saveQuizMeta(target);
    return target;
  }

  stopSession(quizId) {
    const target = this.requireQuiz(quizId);
    target.isLive = false;
    target.mode = 'lobby';
    target.slideStartedAt = null;
    target.slideEndsAt = null;
    this.armSlideTimer(target);
    for (const p of Object.values(target.players)) {
      p.connected = false;
    }
    target.joinCode = this.generateUniqueJoinCode();
    this.saveQuizMeta(target);
    return target;
  }

  setLiveQuiz(quizId) {
    return this.startSession(quizId);
  }

  deleteQuiz(quizId) {
    if (this.quizzes.size <= 1) {
      throw new Error('Mindestens ein Quiz muss bestehen bleiben.');
    }
    const target = this.requireQuiz(quizId);
    const timer = this.slideTimers.get(target.id);
    if (timer) {
      clearTimeout(timer);
      this.slideTimers.delete(target.id);
    }
    this.db.stmt.deleteQuiz.run(target.id);
    this.quizzes.delete(target.id);
  }

  getCurrentSlide(quiz) {
    return quiz?.slides[quiz.currentSlideIndex] || null;
  }

  armSlideTimer(quiz) {
    const prev = this.slideTimers.get(quiz.id);
    if (prev) {
      clearTimeout(prev);
      this.slideTimers.delete(quiz.id);
    }
    if (quiz.mode !== 'slide' || quiz.slidePhase !== 'open' || !quiz.slideEndsAt) {
      return;
    }
    const remainingMs = quiz.slideEndsAt - Date.now();
    if (remainingMs <= 0) {
      quiz.slidePhase = 'locked';
      quiz.slideEndsAt = null;
      this.saveQuizMeta(quiz);
      this.onChange(quiz.id);
      return;
    }
    const t = setTimeout(() => {
      this.slideTimers.delete(quiz.id);
      if (quiz.mode === 'slide' && quiz.slidePhase === 'open') {
        quiz.slidePhase = 'locked';
        quiz.slideEndsAt = null;
        this.saveQuizMeta(quiz);
        this.onChange(quiz.id);
      }
    }, remainingMs);
    this.slideTimers.set(quiz.id, t);
  }

  recomputeScores(quiz, persist = true) {
    const revealedSet = new Set(quiz.revealedSlideIds);
    for (const player of Object.values(quiz.players)) {
      player.score = 0;
      player.correctCount = 0;
    }

    for (const slide of quiz.slides) {
      if (!revealedSet.has(slide.id)) continue;
      const slideResponses = quiz.responses[slide.id];
      if (!slideResponses) continue;

      if (slide.type === 'quiz') {
        for (const [playerId, entry] of Object.entries(slideResponses)) {
          const player = quiz.players[playerId];
          if (!player || !entry) continue;
          if (entry.choiceIndex === slide.correctIndex) {
            const ratio = typeof entry.remainingRatio === 'number'
              ? Math.max(0, Math.min(1, entry.remainingRatio))
              : 0.5;
            player.score += Math.round(500 + 500 * ratio);
            player.correctCount += 1;
          }
        }
      } else if (slide.type === 'estimate') {
        const span = Math.max(1, (slide.max - slide.min) * 0.45);
        for (const [playerId, entry] of Object.entries(slideResponses)) {
          const player = quiz.players[playerId];
          if (!player || !entry || typeof entry.value !== 'number') continue;
          const diff = Math.abs(entry.value - slide.correctValue);
          player.score += Math.max(0, Math.round(1000 * (1 - diff / span)));
          if (diff === 0) player.correctCount += 1;
        }
      }
    }

    if (persist && this.db) {
      this.db.transaction(() => {
        for (const p of Object.values(quiz.players)) {
          this.db.stmt.updatePlayerScore.run(p.score, p.correctCount, quiz.id, p.id);
        }
      });
    }
  }

  joinPlayer(quizId, { playerId, name, branch, joinCode }) {
    const quiz = this.requireQuiz(quizId);
    if (!quiz.isLive) {
      throw new Error('Diese Sitzung wurde noch nicht gestartet.');
    }
    const id = sanitizeText(playerId || '', 64) || crypto.randomUUID();
    const existing = quiz.players[id];
    const cleanCode = String(joinCode || '').replace(/\s+/g, '');
    if (!existing && (!cleanCode || cleanCode !== quiz.joinCode)) {
      throw new Error('Bitte gib den gültigen 6-stelligen Raum-Code vom Beamer ein.');
    }
    if (quiz.joinLocked && !existing) {
      throw new Error('Der Beitritt ist aktuell von der Moderation pausiert.');
    }
    const cleanName = sanitizeText(name, 28);
    if (!cleanName || cleanName.length < 2) {
      throw new Error('Bitte gib einen Namen mit mindestens 2 Zeichen ein.');
    }
    const cleanBranch = '';
    const now = Date.now();
    if (existing) {
      existing.name = cleanName;
      existing.branch = cleanBranch;
      existing.connected = true;
      existing.lastSeen = now;
    } else {
      quiz.players[id] = {
        id,
        name: cleanName,
        branch: cleanBranch,
        score: 0,
        correctCount: 0,
        connected: true,
        lastSeen: now
      };
    }
    const p = quiz.players[id];
    this.db.stmt.upsertPlayer.run(quiz.id, p.id, p.name, p.branch, p.score, p.correctCount, p.lastSeen);
    return p;
  }

  setPlayerConnection(quizId, playerId, connected) {
    const quiz = this.getQuiz(quizId);
    const p = quiz?.players[playerId];
    if (!p) return;
    p.connected = Boolean(connected);
    p.lastSeen = Date.now();
  }

  kickPlayer(quizId, playerId) {
    const quiz = this.requireQuiz(quizId);
    if (!quiz.players[playerId]) return;
    delete quiz.players[playerId];
    for (const slideId of Object.keys(quiz.responses)) {
      delete quiz.responses[slideId][playerId];
    }
    this.db.transaction(() => {
      this.db.stmt.deleteResponsesByPlayer.run(quiz.id, playerId);
      this.db.stmt.deletePlayer.run(quiz.id, playerId);
    });
  }

  submitAnswer(quizId, playerId, payload) {
    const quiz = this.requireQuiz(quizId);
    if (!quiz.isLive) throw new Error('Diese Sitzung ist aktuell nicht aktiv.');
    if (quiz.quizLocked) throw new Error('Dieses Quiz ist aktuell von der Moderation gesperrt.');
    const player = quiz.players[playerId];
    if (!player) throw new Error('Bitte melde dich zuerst mit deinem Namen an.');
    if (quiz.mode !== 'slide') throw new Error('Aktuell ist keine Frage geöffnet.');
    if (quiz.slidePhase !== 'open') throw new Error('Die Antwortzeit ist bereits abgelaufen.');

    const slide = this.getCurrentSlide(quiz);
    if (!slide) throw new Error('Keine aktive Folie gefunden.');

    if (!quiz.responses[slide.id]) {
      quiz.responses[slide.id] = {};
    }
    const now = Date.now();
    let storedPayload = null;

    if (slide.type === 'poll') {
      if (slide.allowMultiple) {
        const rawList = Array.isArray(payload?.choiceIndices)
          ? payload.choiceIndices
          : (payload?.choiceIndex !== undefined ? [payload.choiceIndex] : []);
        const unique = [];
        for (const v of rawList) {
          const idx = Number.parseInt(v, 10);
          if (Number.isInteger(idx) && idx >= 0 && idx < slide.options.length && !unique.includes(idx)) {
            unique.push(idx);
          }
        }
        if (!unique.length) throw new Error('Bitte wähle mindestens eine Option aus.');
        storedPayload = { choiceIndices: unique, submittedAt: now };
      } else {
        const idx = Number.parseInt(payload?.choiceIndex, 10);
        if (!Number.isInteger(idx) || idx < 0 || idx >= slide.options.length) {
          throw new Error('Ungültige Auswahl.');
        }
        storedPayload = { choiceIndex: idx, submittedAt: now };
      }
    } else if (slide.type === 'quiz') {
      const idx = Number.parseInt(payload?.choiceIndex, 10);
      if (!Number.isInteger(idx) || idx < 0 || idx >= slide.options.length) {
        throw new Error('Ungültige Auswahl.');
      }
      if (quiz.responses[slide.id][playerId]) {
        throw new Error('Du hast für diese Quizfrage bereits geantwortet.');
      }
      let remainingRatio = 1;
      if (quiz.slideEndsAt && quiz.slideStartedAt) {
        const total = Math.max(1000, quiz.slideEndsAt - quiz.slideStartedAt);
        remainingRatio = Math.max(0, Math.min(1, (quiz.slideEndsAt - now) / total));
      }
      storedPayload = { choiceIndex: idx, remainingRatio, submittedAt: now };
    } else if (slide.type === 'estimate') {
      const val = Number(payload?.value);
      if (!Number.isFinite(val) || val < slide.min || val > slide.max) {
        throw new Error(`Bitte gib einen Wert zwischen ${slide.min} und ${slide.max} ein.`);
      }
      storedPayload = { value: val, submittedAt: now };
    } else if (slide.type === 'wordcloud') {
      const rawWords = Array.isArray(payload?.words)
        ? payload.words
        : (typeof payload?.word === 'string' ? [payload.word] : []);
      const existing = quiz.responses[slide.id][playerId]?.words || [];
      const incoming = rawWords.map((w) => sanitizeText(String(w), 32)).filter((w) => w.length >= 2);
      if (!incoming.length) throw new Error('Bitte gib mindestens ein Wort mit 2 Zeichen ein.');
      const merged = [...existing];
      for (const word of incoming) {
        if (merged.length >= slide.maxEntriesPerPlayer) break;
        if (!merged.some((m) => m.toLowerCase() === word.toLowerCase())) merged.push(word);
      }
      storedPayload = { words: merged, submittedAt: now };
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
      storedPayload = { order: unique, submittedAt: now };
    } else if (slide.type === 'scale') {
      const rawRatings = Array.isArray(payload?.ratings) ? payload.ratings : [];
      if (rawRatings.length !== slide.statements.length) {
        throw new Error('Bitte bewerte alle Aussagen.');
      }
      const ratings = rawRatings.map((r) => {
        const n = Number.parseInt(r, 10);
        if (!Number.isInteger(n) || n < 1 || n > slide.maxScale) {
          throw new Error(`Bewertung muss zwischen 1 und ${slide.maxScale} liegen.`);
        }
        return n;
      });
      storedPayload = { ratings, submittedAt: now };
    } else if (slide.type === 'open') {
      const text = sanitizeMultilineText(payload?.text || '', slide.maxLength || 200);
      if (text.length < 2) throw new Error('Bitte gib mindestens 2 Zeichen ein.');
      storedPayload = {
        text,
        author: player.name,
        branch: player.branch,
        submittedAt: now
      };
    } else if (slide.type === 'qa') {
      throw new Error('Nutze bitte das Q&A-Formular für Beiträge.');
    }

    quiz.responses[slide.id][playerId] = storedPayload;
    player.lastSeen = now;
    this.db.stmt.upsertResponse.run(quiz.id, slide.id, playerId, JSON.stringify(storedPayload), now);
    return storedPayload;
  }

  isQaSubmissionOpen(quiz) {
    if (!quiz || !quiz.isLive || quiz.quizLocked) return false;
    const slide = this.getCurrentSlide(quiz);
    if (quiz.mode === 'slide' && slide?.type === 'qa') {
      return quiz.slidePhase === 'open';
    }
    return Boolean(quiz.allowAnytimeQa);
  }

  submitQa(quizId, playerId, { text, anonymous }) {
    const quiz = this.requireQuiz(quizId);
    if (!this.isQaSubmissionOpen(quiz)) {
      throw new Error('Die Q&A-Ideenwand ist aktuell pausiert oder gesperrt.');
    }
    const player = quiz.players[playerId];
    if (!player) {
      throw new Error('Bitte melde dich zuerst mit dem Raum-Code an.');
    }
    if (quiz.qaItems.length >= 500) {
      throw new Error('Maximale Anzahl an Q&A-Beiträgen erreicht.');
    }
    const cleanText = sanitizeMultilineText(text, 280);
    if (cleanText.length < 3) {
      throw new Error('Bitte gib mindestens 3 Zeichen ein.');
    }
    const isAnonymous = Boolean(anonymous);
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
    quiz.qaItems.unshift(item);
    this.db.stmt.upsertQa.run(
      item.id,
      quiz.id,
      item.text,
      item.author,
      item.branch,
      item.anonymous ? 1 : 0,
      JSON.stringify(item.upvotes),
      0,
      0,
      0,
      item.createdAt
    );
    return item;
  }

  toggleQaUpvote(quizId, playerId, qaId) {
    const quiz = this.requireQuiz(quizId);
    if (!this.isQaSubmissionOpen(quiz)) {
      throw new Error('Die Q&A-Ideenwand ist aktuell pausiert oder gesperrt.');
    }
    if (!playerId || !quiz.players[playerId]) {
      throw new Error('Bitte melde dich zuerst mit dem Raum-Code an.');
    }
    const item = quiz.qaItems.find((q) => q.id === qaId && !q.hidden);
    if (!item) throw new Error('Beitrag nicht gefunden.');
    const idx = item.upvotes.indexOf(playerId);
    if (idx >= 0) item.upvotes.splice(idx, 1);
    else item.upvotes.push(playerId);

    this.db.stmt.upsertQa.run(
      item.id,
      quiz.id,
      item.text,
      item.author,
      item.branch || '',
      item.anonymous ? 1 : 0,
      JSON.stringify(item.upvotes),
      item.answered ? 1 : 0,
      item.pinned ? 1 : 0,
      item.hidden ? 1 : 0,
      item.createdAt
    );
    return item;
  }

  moderateQa(quizId, { qaId, action }) {
    const quiz = this.requireQuiz(quizId);
    const idx = quiz.qaItems.findIndex((q) => q.id === qaId);
    if (idx === -1) throw new Error('Beitrag nicht gefunden.');
    const item = quiz.qaItems[idx];
    if (action === 'togglePin') item.pinned = !item.pinned;
    else if (action === 'toggleAnswered') item.answered = !item.answered;
    else if (action === 'toggleHidden') item.hidden = !item.hidden;
    else if (action === 'delete') {
      quiz.qaItems.splice(idx, 1);
      this.db.stmt.deleteQaItem.run(quiz.id, qaId);
      return;
    } else {
      throw new Error('Unbekannte Moderations-Aktion.');
    }
    this.db.stmt.upsertQa.run(
      item.id,
      quiz.id,
      item.text,
      item.author,
      item.branch || '',
      item.anonymous ? 1 : 0,
      JSON.stringify(item.upvotes),
      item.answered ? 1 : 0,
      item.pinned ? 1 : 0,
      item.hidden ? 1 : 0,
      item.createdAt
    );
  }

  setMode(quizId, mode) {
    const quiz = this.requireQuiz(quizId);
    if (!VALID_MODES.has(mode)) throw new Error('Ungültiger Modus.');
    quiz.mode = mode;
    if (mode === 'slide') {
      const slide = this.getCurrentSlide(quiz);
      if (slide && quiz.slidePhase === 'open') {
        this.startTimerForSlide(quiz, slide);
      }
    } else {
      quiz.slideEndsAt = null;
      this.armSlideTimer(quiz);
    }
    this.saveQuizMeta(quiz);
  }

  startTimerForSlide(quiz, slide) {
    const now = Date.now();
    quiz.slideStartedAt = now;
    if (!quiz.quizLocked && (slide.type === 'quiz' || slide.type === 'estimate') && slide.durationSec > 0) {
      quiz.slideEndsAt = now + slide.durationSec * 1000;
    } else {
      quiz.slideEndsAt = null;
    }
    this.armSlideTimer(quiz);
  }

  goToSlide(quizId, index) {
    const quiz = this.requireQuiz(quizId);
    const safeIndex = clampInt(index, 0, Math.max(0, quiz.slides.length - 1), 0);
    quiz.currentSlideIndex = safeIndex;
    quiz.mode = 'slide';
    const slide = this.getCurrentSlide(quiz);
    if (!slide) return;
    if (quiz.revealedSlideIds.includes(slide.id)) {
      quiz.slidePhase = 'revealed';
      quiz.slideStartedAt = null;
      quiz.slideEndsAt = null;
      this.armSlideTimer(quiz);
    } else {
      quiz.slidePhase = 'open';
      this.startTimerForSlide(quiz, slide);
    }
    this.saveQuizMeta(quiz);
  }

  setPhase(quizId, phase) {
    const quiz = this.requireQuiz(quizId);
    if (!VALID_PHASES.has(phase)) throw new Error('Ungültige Phase.');
    const slide = this.getCurrentSlide(quiz);
    if (!slide) return;
    quiz.mode = 'slide';
    quiz.slidePhase = phase;

    if (phase === 'open') {
      quiz.revealedSlideIds = quiz.revealedSlideIds.filter((id) => id !== slide.id);
      this.startTimerForSlide(quiz, slide);
    } else if (phase === 'locked') {
      quiz.revealedSlideIds = quiz.revealedSlideIds.filter((id) => id !== slide.id);
      quiz.slideEndsAt = null;
      this.armSlideTimer(quiz);
    } else if (phase === 'revealed') {
      quiz.slideEndsAt = null;
      this.armSlideTimer(quiz);
      if (!quiz.revealedSlideIds.includes(slide.id)) {
        quiz.revealedSlideIds.push(slide.id);
      }
    }
    this.recomputeScores(quiz);
    this.saveQuizMeta(quiz);
  }

  extendTimer(quizId, seconds = 10) {
    const quiz = this.requireQuiz(quizId);
    const slide = this.getCurrentSlide(quiz);
    if (!slide || quiz.mode !== 'slide' || quiz.slidePhase !== 'open') return;
    const base = Math.max(Date.now(), quiz.slideEndsAt || Date.now());
    quiz.slideEndsAt = base + clampInt(seconds, 5, 60, 10) * 1000;
    if (!quiz.slideStartedAt) quiz.slideStartedAt = Date.now();
    this.armSlideTimer(quiz);
    this.saveQuizMeta(quiz);
  }

  toggleOption(quizId, option, value) {
    const quiz = this.requireQuiz(quizId);
    const allowed = new Set(['allowAnytimeQa', 'showQrOverlay', 'hideResults', 'reactionsEnabled', 'joinLocked', 'quizLocked', 'autoLeaderboard']);
    if (!allowed.has(option)) throw new Error('Unbekannte Option.');
    quiz[option] = typeof value === 'boolean' ? value : !quiz[option];
    if (option === 'quizLocked') {
      if (quiz.quizLocked) {
        quiz.slideEndsAt = null;
        this.armSlideTimer(quiz);
      } else if (quiz.mode === 'slide' && quiz.slidePhase === 'open') {
        const slide = this.getCurrentSlide(quiz);
        if (slide) this.startTimerForSlide(quiz, slide);
      }
    }
    this.saveQuizMeta(quiz);
  }

  startQuiz(quizId) {
    const quiz = this.requireQuiz(quizId);
    quiz.isLive = true;
    quiz.quizLocked = false;
    quiz.currentSlideIndex = 0;
    quiz.mode = 'slide';
    const slide = this.getCurrentSlide(quiz);
    if (slide) {
      quiz.slidePhase = 'open';
      quiz.revealedSlideIds = quiz.revealedSlideIds.filter((id) => id !== slide.id);
      this.startTimerForSlide(quiz, slide);
    }
    this.saveQuizMeta(quiz);
  }

  restartQuiz(quizId, { keepPlayers = true, clearQa = false } = {}) {
    const quiz = this.requireQuiz(quizId);
    quiz.quizLocked = false;
    this.resetResponses(quiz.id, {
      includePlayers: !keepPlayers,
      includeQa: Boolean(clearQa)
    });
  }

  clearAllPlayers(quizId) {
    const quiz = this.requireQuiz(quizId);
    quiz.players = {};
    quiz.responses = {};
    quiz.revealedSlideIds = [];
    this.db.transaction(() => {
      this.db.stmt.deleteResponsesByQuiz.run(quiz.id);
      this.db.stmt.deletePlayersByQuiz.run(quiz.id);
      this.saveQuizMeta(quiz);
    });
  }

  toggleAnytimeQa(quizId, enabled) {
    this.toggleOption(quizId, 'allowAnytimeQa', Boolean(enabled));
  }

  resetCurrentSlide(quizId) {
    const quiz = this.requireQuiz(quizId);
    const slide = this.getCurrentSlide(quiz);
    if (!slide) return;
    delete quiz.responses[slide.id];
    quiz.revealedSlideIds = quiz.revealedSlideIds.filter((id) => id !== slide.id);
    quiz.slidePhase = 'open';
    if (quiz.mode === 'slide') {
      this.startTimerForSlide(quiz, slide);
    } else {
      quiz.slideStartedAt = null;
      quiz.slideEndsAt = null;
      this.armSlideTimer(quiz);
    }
    if (slide.type === 'qa') {
      quiz.qaItems = [];
      this.db.stmt.deleteQaByQuiz.run(quiz.id);
    }
    this.db.stmt.deleteResponsesBySlide.run(quiz.id, slide.id);
    this.recomputeScores(quiz);
    this.saveQuizMeta(quiz);
  }

  saveSlides(quizId, rawSlides) {
    const quiz = this.requireQuiz(quizId);
    if (!Array.isArray(rawSlides) || !rawSlides.length) {
      throw new Error('Mindestens eine Folie muss vorhanden sein.');
    }
    const validated = rawSlides.map((s, i) => validateSlide(s, i));
    const currentId = this.getCurrentSlide(quiz)?.id;
    quiz.slides = validated;
    const newIdx = validated.findIndex((s) => s.id === currentId);
    quiz.currentSlideIndex = newIdx >= 0 ? newIdx : Math.min(quiz.currentSlideIndex, validated.length - 1);
    this.recomputeScores(quiz);
    this.saveQuizMeta(quiz);
  }

  resetDefaultSlides(quizId) {
    const quiz = this.requireQuiz(quizId);
    quiz.slides = createDefaultSlides();
    quiz.currentSlideIndex = 0;
    quiz.mode = 'lobby';
    quiz.slidePhase = 'open';
    quiz.slideStartedAt = null;
    quiz.slideEndsAt = null;
    quiz.revealedSlideIds = [];
    this.armSlideTimer(quiz);
    this.recomputeScores(quiz);
    this.saveQuizMeta(quiz);
  }

  resetResponses(quizId, { includePlayers = false, includeQa = false } = {}) {
    const quiz = this.requireQuiz(quizId);
    quiz.responses = {};
    quiz.revealedSlideIds = [];
    if (includeQa) quiz.qaItems = [];
    if (includePlayers) quiz.players = {};
    quiz.mode = 'lobby';
    quiz.currentSlideIndex = 0;
    quiz.slidePhase = 'open';
    quiz.slideStartedAt = null;
    quiz.slideEndsAt = null;
    this.armSlideTimer(quiz);
    this.db.transaction(() => {
      this.db.stmt.deleteResponsesByQuiz.run(quiz.id);
      if (includeQa) this.db.stmt.deleteQaByQuiz.run(quiz.id);
      if (includePlayers) this.db.stmt.deletePlayersByQuiz.run(quiz.id);
      this.recomputeScores(quiz, false);
      for (const p of Object.values(quiz.players)) {
        this.db.stmt.updatePlayerScore.run(p.score, p.correctCount, quiz.id, p.id);
      }
      this.saveQuizMeta(quiz);
    });
  }

  getLeaderboard(quiz) {
    return Object.values(quiz.players)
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

  aggregateSlide(quiz, slide, { includeSecrets = false } = {}) {
    if (!slide) return null;
    const isRevealed = includeSecrets
      || quiz.revealedSlideIds.includes(slide.id)
      || (slide.id === this.getCurrentSlide(quiz)?.id && quiz.slidePhase === 'revealed');
    const slideResponses = quiz.responses[slide.id] || {};
    const responseEntries = Object.entries(slideResponses);
    const responseCount = slide.type === 'qa'
      ? quiz.qaItems.filter((q) => !q.hidden).length
      : responseEntries.length;

    if (!includeSecrets && quiz.hideResults && !isRevealed) {
      return {
        responseCount,
        hidden: true
      };
    }

    if (slide.type === 'poll' || slide.type === 'quiz') {
      const counts = slide.options.map(() => 0);
      for (const [, entry] of responseEntries) {
        if (Array.isArray(entry?.choiceIndices)) {
          for (const idx of entry.choiceIndices) {
            if (Number.isInteger(idx) && idx >= 0 && idx < counts.length) counts[idx] += 1;
          }
        } else if (Number.isInteger(entry?.choiceIndex) && entry.choiceIndex >= 0 && entry.choiceIndex < counts.length) {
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
      const values = responseEntries.map(([, entry]) => entry?.value).filter((v) => typeof v === 'number');
      const avg = values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;
      const sorted = [...values].sort((a, b) => a - b);
      const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
      const closest = isRevealed
        ? responseEntries
            .map(([pid, entry]) => ({
              name: quiz.players[pid]?.name || 'Gast',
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
        .slice(0, 45);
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

    if (slide.type === 'scale') {
      const statements = slide.statements.map((label, sIdx) => {
        const dist = Array.from({ length: slide.maxScale }, () => 0);
        let sum = 0;
        let count = 0;
        for (const [, entry] of responseEntries) {
          const val = entry?.ratings?.[sIdx];
          if (Number.isInteger(val) && val >= 1 && val <= slide.maxScale) {
            dist[val - 1] += 1;
            sum += val;
            count += 1;
          }
        }
        return {
          label,
          count,
          avg: count ? Number((sum / count).toFixed(2)) : 0,
          distribution: dist
        };
      });
      return { responseCount, statements };
    }

    if (slide.type === 'open') {
      const entries = responseEntries
        .map(([pid, entry]) => ({
          id: pid,
          text: entry?.text || '',
          author: entry?.author || quiz.players[pid]?.name || 'Gast',
          branch: entry?.branch || quiz.players[pid]?.branch || '',
          submittedAt: entry?.submittedAt || 0
        }))
        .filter((e) => e.text)
        .sort((a, b) => b.submittedAt - a.submittedAt)
        .slice(0, 60);
      return { responseCount, entries };
    }

    return { responseCount: quiz.qaItems.filter((q) => !q.hidden).length };
  }

  sanitizeSlideForPublic(quiz, slide) {
    if (!slide) return null;
    const isRevealed = quiz.revealedSlideIds.includes(slide.id)
      || (slide.id === this.getCurrentSlide(quiz)?.id && quiz.slidePhase === 'revealed');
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

  getVisibleQa(quiz, playerId = null) {
    return quiz.qaItems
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

  createPlayerBroadcastContext(quizId) {
    const quiz = this.requireQuiz(quizId);
    const slide = this.getCurrentSlide(quiz);
    const leaderboard = this.getLeaderboard(quiz);
    const rankByPlayerId = new Map(leaderboard.map((r) => [r.id, r.rank]));
    const visibleQa = quiz.qaItems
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
      hasActiveSession: this.hasActiveQuiz(),
      isLive: quiz.isLive,
      quizId: quiz.id,
      quizSlug: quiz.slug,
      joinCode: quiz.joinCode,
      quizTitle: quiz.title,
      serverTime: Date.now(),
      mode: quiz.mode,
      currentSlideIndex: quiz.currentSlideIndex,
      totalSlides: quiz.slides.length,
      slidePhase: quiz.slidePhase,
      slideStartedAt: quiz.slideStartedAt,
      slideEndsAt: quiz.slideEndsAt,
      allowAnytimeQa: quiz.allowAnytimeQa,
      hideResults: quiz.hideResults,
      reactionsEnabled: quiz.reactionsEnabled,
      joinLocked: quiz.joinLocked,
      quizLocked: quiz.quizLocked,
      playerCount: Object.keys(quiz.players).length,
      connectedCount: Object.values(quiz.players).filter((p) => p.connected).length,
      slideId: slide?.id || null,
      slide: this.sanitizeSlideForPublic(quiz, slide),
      aggregate: this.aggregateSlide(quiz, slide, { includeSecrets: false }),
      topLeaderboard: leaderboard.slice(0, 5),
      rankByPlayerId,
      visibleQa
    };
  }

  getStandbyPlayerState() {
    return {
      hasActiveSession: this.hasActiveQuiz(),
      isLive: false,
      myPlayer: null,
      serverTime: Date.now()
    };
  }

  getPlayerStateFromContext(playerId, ctx, quiz) {
    if (!quiz.isLive) {
      return {
        hasActiveSession: ctx.hasActiveSession,
        isLive: false,
        myPlayer: null,
        serverTime: ctx.serverTime
      };
    }
    const myPlayer = playerId ? (quiz.players[playerId] || null) : null;
    const myRank = myPlayer ? (ctx.rankByPlayerId.get(playerId) || null) : null;
    const myAnswer = ctx.slideId && playerId ? (quiz.responses[ctx.slideId]?.[playerId] || null) : null;

    return {
      hasActiveSession: ctx.hasActiveSession,
      isLive: true,
      quizId: ctx.quizId,
      quizSlug: ctx.quizSlug,
      joinCode: myPlayer ? ctx.joinCode : null,
      quizTitle: ctx.quizTitle,
      serverTime: ctx.serverTime,
      mode: ctx.mode,
      currentSlideIndex: ctx.currentSlideIndex,
      totalSlides: ctx.totalSlides,
      slidePhase: ctx.slidePhase,
      slideStartedAt: ctx.slideStartedAt,
      slideEndsAt: ctx.slideEndsAt,
      allowAnytimeQa: ctx.allowAnytimeQa,
      hideResults: ctx.hideResults,
      reactionsEnabled: ctx.reactionsEnabled,
      joinLocked: ctx.joinLocked,
      quizLocked: ctx.quizLocked,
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

  getPlayerState(quizId, playerId) {
    if (!quizId) return this.getStandbyPlayerState();
    const quiz = this.getQuiz(quizId);
    if (!quiz || !quiz.isLive) return this.getStandbyPlayerState();
    return this.getPlayerStateFromContext(playerId, this.createPlayerBroadcastContext(quiz.id), quiz);
  }

  getBeamerState(quizId) {
    const quiz = this.requireQuiz(quizId);
    if (!quiz.isLive) {
      return {
        standby: true,
        isLive: false,
        quizId: quiz.id,
        quizSlug: quiz.slug,
        serverTime: Date.now()
      };
    }
    const slide = this.getCurrentSlide(quiz);
    const leaderboard = this.getLeaderboard(quiz);
    const playersList = Object.values(quiz.players)
      .sort((a, b) => b.lastSeen - a.lastSeen)
      .slice(0, 60)
      .map((p) => ({ id: p.id, name: p.name, branch: p.branch, connected: p.connected }));

    return {
      standby: false,
      quizId: quiz.id,
      quizSlug: quiz.slug,
      joinCode: quiz.joinCode,
      quizTitle: quiz.title,
      isLive: true,
      serverTime: Date.now(),
      mode: quiz.mode,
      currentSlideIndex: quiz.currentSlideIndex,
      totalSlides: quiz.slides.length,
      slidePhase: quiz.slidePhase,
      slideStartedAt: quiz.slideStartedAt,
      slideEndsAt: quiz.slideEndsAt,
      allowAnytimeQa: quiz.allowAnytimeQa,
      showQrOverlay: quiz.showQrOverlay,
      hideResults: quiz.hideResults,
      reactionsEnabled: quiz.reactionsEnabled,
      joinLocked: quiz.joinLocked,
      quizLocked: quiz.quizLocked,
      playerCount: Object.keys(quiz.players).length,
      connectedCount: Object.values(quiz.players).filter((p) => p.connected).length,
      playersList,
      slide: this.sanitizeSlideForPublic(quiz, slide),
      aggregate: this.aggregateSlide(quiz, slide, { includeSecrets: false }),
      leaderboard: leaderboard.slice(0, 10),
      qaItems: this.getVisibleQa(quiz, null)
    };
  }

  getHostState(quizId, systemMetrics = null) {
    const quiz = this.requireQuiz(quizId);
    const slide = this.getCurrentSlide(quiz);
    const leaderboard = this.getLeaderboard(quiz);
    return {
      quizId: quiz.id,
      quizSlug: quiz.slug,
      joinCode: quiz.joinCode,
      quizTitle: quiz.title,
      isLive: quiz.isLive,
      quizzes: this.listQuizzes(),
      serverTime: Date.now(),
      mode: quiz.mode,
      currentSlideIndex: quiz.currentSlideIndex,
      slidePhase: quiz.slidePhase,
      slideStartedAt: quiz.slideStartedAt,
      slideEndsAt: quiz.slideEndsAt,
      allowAnytimeQa: quiz.allowAnytimeQa,
      showQrOverlay: quiz.showQrOverlay,
      hideResults: quiz.hideResults,
      reactionsEnabled: quiz.reactionsEnabled,
      joinLocked: quiz.joinLocked,
      quizLocked: quiz.quizLocked,
      autoLeaderboard: quiz.autoLeaderboard !== false,
      revealedSlideIds: quiz.revealedSlideIds,
      playerCount: Object.keys(quiz.players).length,
      connectedCount: Object.values(quiz.players).filter((p) => p.connected).length,
      slides: quiz.slides,
      currentSlide: slide,
      currentAggregate: this.aggregateSlide(quiz, slide, { includeSecrets: true }),
      responseCountsBySlide: Object.fromEntries(
        quiz.slides.map((s) => [
          s.id,
          s.type === 'qa'
            ? quiz.qaItems.filter((q) => !q.hidden).length
            : Object.keys(quiz.responses[s.id] || {}).length
        ])
      ),
      leaderboard,
      qaItems: [...quiz.qaItems]
        .sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || (b.upvotes.length - a.upvotes.length) || (b.createdAt - a.createdAt))
        .map((q) => ({
          ...q,
          upvoteCount: q.upvotes.length
        })),
      systemMetrics
    };
  }

  exportMarkdown(quizId) {
    const quiz = this.requireQuiz(quizId);
    const now = new Date().toLocaleString('de-AT', { dateStyle: 'medium', timeStyle: 'short' });
    const lines = [
      `# ${quiz.title} – Auswertung Quiz, Feedback & Q&A`,
      '',
      `- **Exportiert am:** ${now}`,
      `- **Teilnehmende:** ${Object.keys(quiz.players).length}`,
      `- **Q&A-Beiträge (sichtbar):** ${quiz.qaItems.filter((q) => !q.hidden).length}`,
      ''
    ];

    lines.push('## 1. Quiz-Rangliste (Top 10)', '');
    const lb = this.getLeaderboard(quiz).slice(0, 10);
    if (!lb.length) {
      lines.push('_Noch keine Teilnehmenden._', '');
    } else {
      lines.push('| Platz | Name | Punkte | Richtige |');
      lines.push('| ---: | :--- | ---: | ---: |');
      for (const row of lb) {
        lines.push(`| ${row.rank} | ${row.name} | ${row.score} | ${row.correctCount} |`);
      }
      lines.push('');
    }

    lines.push('## 2. Q&A & Ideenwand (nach Upvotes sortiert)', '');
    const qaSorted = [...quiz.qaItems]
      .filter((q) => !q.hidden)
      .sort((a, b) => b.upvotes.length - a.upvotes.length || b.createdAt - a.createdAt);
    if (!qaSorted.length) {
      lines.push('_Keine Beiträge eingereicht._', '');
    } else {
      for (const q of qaSorted) {
        const status = q.answered ? ' ✅ Beantwortet' : '';
        const pin = q.pinned ? ' 📌' : '';
        lines.push(`- **[${q.upvotes.length} Upvotes]**${pin}${status} ${q.text} _(${q.author})_`);
      }
      lines.push('');
    }

    lines.push('## 3. Ergebnisse je Folie', '');
    for (const [idx, slide] of quiz.slides.entries()) {
      const agg = this.aggregateSlide(quiz, slide, { includeSecrets: true });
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
      } else if (slide.type === 'scale') {
        for (const st of agg.statements) {
          lines.push(`  - ${st.label}: **Ø ${st.avg} / ${slide.maxScale}** (${st.count} Bewertungen)`);
        }
      } else if (slide.type === 'open') {
        for (const e of agg.entries) {
          lines.push(`  - „${e.text}“ _(${e.author})_`);
        }
      }
      lines.push('');
    }

    return lines.join('\n');
  }

  exportCsv(quizId) {
    const quiz = this.requireQuiz(quizId);
    const esc = (v) => {
      const raw = String(v ?? '');
      const neutralized = /^[\t\r ]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
      return `"${neutralized.replace(/"/g, '""')}"`;
    };
    const rows = [
      ['Kategorie', 'Titel / Frage', 'Autor', 'Antwort / Inhalt', 'Stimmen / Punkte / Status'].map(esc).join(';')
    ];

    for (const row of this.getLeaderboard(quiz)) {
      rows.push(['Rangliste', `Platz ${row.rank}`, row.name, `${row.correctCount} richtige`, `${row.score} Punkte`].map(esc).join(';'));
    }

    for (const q of quiz.qaItems.filter((item) => !item.hidden)) {
      rows.push(['Q&A / Idee', q.answered ? 'Beantwortet' : 'Offen', q.author, q.text, `${q.upvotes.length} Upvotes`].map(esc).join(';'));
    }

    for (const slide of quiz.slides) {
      const agg = this.aggregateSlide(quiz, slide, { includeSecrets: true });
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
      } else if (slide.type === 'scale') {
        for (const st of agg.statements) {
          rows.push(['SCALE', slide.title, '-', st.label, `Ø ${st.avg} / ${slide.maxScale} (${st.count})`].map(esc).join(';'));
        }
      } else if (slide.type === 'open') {
        for (const e of agg.entries) {
          rows.push(['OPEN', slide.title, e.author, e.text, '-'].map(esc).join(';'));
        }
      } else if (slide.type === 'estimate') {
        rows.push(['ESTIMATE', slide.title, '-', `Ziel: ${slide.correctValue} ${slide.unit}`, `Schnitt: ${agg.avg ?? '-'} / Median: ${agg.median ?? '-'}`].map(esc).join(';'));
      }
    }

    return `\uFEFF${rows.join('\r\n')}`;
  }
}
