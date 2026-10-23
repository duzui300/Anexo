# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- WXT + React + TypeScript project foundation with strict TypeScript, ESLint, Prettier, Vitest,
  Playwright, and GitHub Actions.
- Anexo design tokens, brand assets, popup, welcome, options, and UI lab.
- Three injected surfaces (sidebar, right rail, overlay) with shadow DOM isolation, theme sync,
  and cleanup.
- Background single-writer database with Zod validation, migrations, corrupt-payload backups,
  and serialized semantic commands.
- Working Control Center with display, feature, privacy, library, and about sections; local data
  export/import/reset; and live ChatGPT adapter diagnostics.
- ChatGPT adapter spike: selectors, capability probes, navigation lifecycle, observers, a
  credentials-based backend client, and tolerant normalizers for conversations and projects.
- Mock ChatGPT and mock OpenAI-compatible servers for local development and e2e tests.
- Local-only UI reference capture harness for the original packed extension (gitignored).
- Unit tests for commands, migrations, deep merge, selectors, text utilities, and conversation
  normalization; Playwright smoke tests for surfaces, settings persistence, adapter diagnostics,
  and extension pages.

## [0.0.1] - 2026-10-24

- Initial scaffold.
