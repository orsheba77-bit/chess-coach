# Chess Coach Implementation Plan

**Goal:** Chess.com username -> in-browser analysis -> puzzles matched to weaknesses and level.
**Architecture:** Static Vite site. Pure logic modules (tested in Vitest) under a thin DOM UI; Stockfish workers; prebuilt puzzle JSON per theme.
**Spec:** docs/superpowers/specs/2026-12-28-chess-coach-design.md
**Execution:** native, in-session (user asked to start immediately).

## Global constraints
Hebrew RTL UI, board LTR. No server, no login. Last 50 games. 10 puzzles a session. Mistake = win% drop >= 15.

## Review focus
- Unknown username / no games / rate limit: distinct Hebrew message.
- Chess variants and custom start positions: skipped.
- Alternative checkmate in a puzzle: accepted.
- Player with no classified mistakes: still gets a session.
- Repeat visit: analysed games are not re-analysed.

## Tasks
- [x] 1. `src/chesscom.ts` fetchRecentGames(username, limit, fetchFn): Game[]
- [x] 2. `src/themes.ts` detectTactic, endgameTheme, classifyMistake
- [x] 3. `src/engine.ts` Engine.evaluate; `src/analyze.ts` analyzeGame
- [x] 4. `scripts/build-puzzles.mjs`; `src/training.ts` buildSession, updateRating
- [x] 5. `src/puzzle.ts` PuzzleRun state machine
- [x] 6. `src/storage.ts`, UI, styles
- [x] 7. Browser run with real engine and mocked Chess.com; then real data
