# Changelog

All notable changes to the Live Quiz web app (`quiz/`) are documented in this file.
Versioning follows [Semantic Versioning](https://semver.org/).

## [1.2.0] - 2026-12-20

### Added
- Bilingual (DE/EN) **Impressum & Datenschutz / Legal & Privacy** footer trigger and native `<dialog>` modal on `/` and `/host`, disclosing operator details (§ 25 MedienG / Art. 13 GDPR), zero cookies/tracking, strictly necessary `localStorage`/`sessionStorage` keys, quiz data processing, 14-day Nginx log retention, and data subject rights.

## [1.1.0] - 2026-12-20

### Added
- App versioning (`package.json` SemVer + optional `APP_COMMIT` and `APP_BUILD_DATE` build metadata passed from Docker/Ansible).
- Authenticated version readout in Host Studio header badge, `Auswertung & System` panel, `/api/host/metrics`, and server startup banner (while keeping `/health` minimal `{"ok":true}`).
- This `CHANGELOG.md` to track releases.

### Fixed
- Slide Editor multi-save reliability: single `state:host` broadcast per save, ack payload sync, and pre-save validation.
- Fixed literal `"null"` badge text rendered by `replaceChildren` in Host Studio and Beamer views.

### Security
- Resolved all CodeQL findings (0 open alerts): updated `express-rate-limit`, replaced loop-based trailing slash trimming with an O(n) loop, and tightened rate-limit handling.

## [1.0.0] - 2026-12-14

### Added
- Initial multi-quiz Live Quiz, Poll, Wordcloud, Scale, Ranking, Estimate, Open Cards & Q&A release.
- SQLite WAL persistence, Kahoot-style Standby/Start/Stop lifecycle, and `/beamer/<slug>/<code>` room-code gate.
- Neutral **Live Quiz** branding, *Live Auditorium & Broadcast Desk* UI redesign, Regie-Stepper, and persistent `autoLeaderboard` toggle.
- Self-hosted zero-dependency QR code generation (`uqr`) and hardened Nginx/Docker IaC sized for 200+ concurrent mobile clients.
