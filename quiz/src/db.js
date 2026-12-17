import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export class QuizDatabase {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.dbPath = path.join(dataDir, 'quiz.db');
    fs.mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS quizzes (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        join_code TEXT,
        title TEXT NOT NULL,
        is_live INTEGER NOT NULL DEFAULT 0,
        mode TEXT NOT NULL DEFAULT 'lobby',
        current_slide_index INTEGER NOT NULL DEFAULT 0,
        slide_phase TEXT NOT NULL DEFAULT 'open',
        slide_started_at INTEGER,
        slide_ends_at INTEGER,
        allow_anytime_qa INTEGER NOT NULL DEFAULT 1,
        show_qr_overlay INTEGER NOT NULL DEFAULT 0,
        hide_results INTEGER NOT NULL DEFAULT 0,
        reactions_enabled INTEGER NOT NULL DEFAULT 1,
        join_locked INTEGER NOT NULL DEFAULT 0,
        quiz_locked INTEGER NOT NULL DEFAULT 0,
        auto_leaderboard INTEGER NOT NULL DEFAULT 1,
        revealed_slide_ids_json TEXT NOT NULL DEFAULT '[]',
        slides_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS players (
        quiz_id TEXT NOT NULL,
        id TEXT NOT NULL,
        name TEXT NOT NULL,
        branch TEXT NOT NULL,
        score INTEGER NOT NULL DEFAULT 0,
        correct_count INTEGER NOT NULL DEFAULT 0,
        last_seen INTEGER NOT NULL,
        PRIMARY KEY (quiz_id, id),
        FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS responses (
        quiz_id TEXT NOT NULL,
        slide_id TEXT NOT NULL,
        player_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        submitted_at INTEGER NOT NULL,
        PRIMARY KEY (quiz_id, slide_id, player_id),
        FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS qa_items (
        id TEXT PRIMARY KEY,
        quiz_id TEXT NOT NULL,
        text TEXT NOT NULL,
        author TEXT NOT NULL,
        branch TEXT NOT NULL DEFAULT '',
        anonymous INTEGER NOT NULL DEFAULT 1,
        upvotes_json TEXT NOT NULL DEFAULT '[]',
        answered INTEGER NOT NULL DEFAULT 0,
        pinned INTEGER NOT NULL DEFAULT 0,
        hidden INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_responses_quiz_slide ON responses(quiz_id, slide_id);
      CREATE INDEX IF NOT EXISTS idx_qa_quiz ON qa_items(quiz_id);
    `);

    // Idempotent schema migration for existing SQLite databases
    const cols = new Set(this.db.prepare('PRAGMA table_info(quizzes)').all().map((c) => c.name));
    if (!cols.has('join_code')) {
      this.db.exec('ALTER TABLE quizzes ADD COLUMN join_code TEXT');
    }
    if (!cols.has('quiz_locked')) {
      this.db.exec('ALTER TABLE quizzes ADD COLUMN quiz_locked INTEGER NOT NULL DEFAULT 0');
    }
    if (!cols.has('auto_leaderboard')) {
      this.db.exec('ALTER TABLE quizzes ADD COLUMN auto_leaderboard INTEGER NOT NULL DEFAULT 1');
    }
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_quizzes_join_code ON quizzes(join_code)');

    this.stmt = {
      listQuizzes: this.db.prepare('SELECT * FROM quizzes ORDER BY is_live DESC, created_at ASC'),
      listPlayersByQuiz: this.db.prepare('SELECT * FROM players WHERE quiz_id = ?'),
      listResponsesByQuiz: this.db.prepare('SELECT * FROM responses WHERE quiz_id = ?'),
      listQaByQuiz: this.db.prepare('SELECT * FROM qa_items WHERE quiz_id = ? ORDER BY created_at DESC'),

      upsertQuiz: this.db.prepare(`
        INSERT INTO quizzes (
          id, slug, join_code, title, is_live, mode, current_slide_index, slide_phase,
          slide_started_at, slide_ends_at, allow_anytime_qa, show_qr_overlay,
          hide_results, reactions_enabled, join_locked, quiz_locked, auto_leaderboard, revealed_slide_ids_json,
          slides_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          slug = excluded.slug,
          join_code = excluded.join_code,
          title = excluded.title,
          is_live = excluded.is_live,
          mode = excluded.mode,
          current_slide_index = excluded.current_slide_index,
          slide_phase = excluded.slide_phase,
          slide_started_at = excluded.slide_started_at,
          slide_ends_at = excluded.slide_ends_at,
          allow_anytime_qa = excluded.allow_anytime_qa,
          show_qr_overlay = excluded.show_qr_overlay,
          hide_results = excluded.hide_results,
          reactions_enabled = excluded.reactions_enabled,
          join_locked = excluded.join_locked,
          quiz_locked = excluded.quiz_locked,
          auto_leaderboard = excluded.auto_leaderboard,
          revealed_slide_ids_json = excluded.revealed_slide_ids_json,
          slides_json = excluded.slides_json,
          updated_at = excluded.updated_at
      `),
      clearAllLive: this.db.prepare('UPDATE quizzes SET is_live = 0'),
      setLiveQuiz: this.db.prepare('UPDATE quizzes SET is_live = 1, updated_at = ? WHERE id = ?'),
      deleteQuiz: this.db.prepare('DELETE FROM quizzes WHERE id = ?'),

      upsertPlayer: this.db.prepare(`
        INSERT INTO players (quiz_id, id, name, branch, score, correct_count, last_seen)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(quiz_id, id) DO UPDATE SET
          name = excluded.name,
          branch = excluded.branch,
          score = excluded.score,
          correct_count = excluded.correct_count,
          last_seen = excluded.last_seen
      `),
      updatePlayerScore: this.db.prepare('UPDATE players SET score = ?, correct_count = ? WHERE quiz_id = ? AND id = ?'),
      deletePlayer: this.db.prepare('DELETE FROM players WHERE quiz_id = ? AND id = ?'),
      deletePlayersByQuiz: this.db.prepare('DELETE FROM players WHERE quiz_id = ?'),

      upsertResponse: this.db.prepare(`
        INSERT INTO responses (quiz_id, slide_id, player_id, payload_json, submitted_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(quiz_id, slide_id, player_id) DO UPDATE SET
          payload_json = excluded.payload_json,
          submitted_at = excluded.submitted_at
      `),
      deleteResponsesBySlide: this.db.prepare('DELETE FROM responses WHERE quiz_id = ? AND slide_id = ?'),
      deleteResponsesByPlayer: this.db.prepare('DELETE FROM responses WHERE quiz_id = ? AND player_id = ?'),
      deleteResponsesByQuiz: this.db.prepare('DELETE FROM responses WHERE quiz_id = ?'),

      upsertQa: this.db.prepare(`
        INSERT INTO qa_items (id, quiz_id, text, author, branch, anonymous, upvotes_json, answered, pinned, hidden, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          upvotes_json = excluded.upvotes_json,
          answered = excluded.answered,
          pinned = excluded.pinned,
          hidden = excluded.hidden
      `),
      deleteQaItem: this.db.prepare('DELETE FROM qa_items WHERE quiz_id = ? AND id = ?'),
      deleteQaByQuiz: this.db.prepare('DELETE FROM qa_items WHERE quiz_id = ?')
    };
  }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  checkpointPassive() {
    try {
      this.db.exec('PRAGMA wal_checkpoint(PASSIVE)');
    } catch {}
  }

  getFileSizeBytes() {
    let total = 0;
    for (const file of [this.dbPath, `${this.dbPath}-wal`]) {
      try {
        total += fs.statSync(file).size;
      } catch {}
    }
    return total;
  }

  close() {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } catch {}
    this.db.close();
  }
}
