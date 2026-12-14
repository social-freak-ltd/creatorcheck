# Changelog

All notable changes to creatorcheck are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-12-14

First release.

### Added

- `creatorcheck audit <handle|url>`: one creator's verdict, score, metrics, flags and, with `--quote`, the implied CPM and a fair maximum price at `--target-cpm` (default $35).
- `creatorcheck batch <file>`: audit a CSV or TXT list and rank it.
- `creatorcheck compare <creator...>`: 2 to 10 creators side by side.
- `creatorcheck doctor` and `creatorcheck platforms`: what this IP can reach, and what works locally vs in the cloud.
- `creatorcheck mcp`: stdio MCP server with `audit_creator`, `compare_creators` and `estimate_sponsorship_price`.
- Local provider for YouTube (channel and recent videos), TikTok (a few profiles before the bot check) and Instagram (about 3 to 10 profiles before the login wall). No key, no login, stops on the first block.
- Optional Social Fetch provider, used only with `--provider socialfetch` or `--fallback socialfetch`.
- Scoring on settled (7+ day) posts: median vs mean, like-rate floor (2.0% YouTube and TikTok, 1.5% Instagram), and the flags `VIEW_BOT_SUSPECTED`, `LOW_ENGAGEMENT_FLOOR`, `OUTLIER_INFLATED_MEAN`, `SHORTS_DILUTION` and `OVERPRICED_CPM`.
- Output as `table`, `json`, `jsonl`, `csv` and `md` (a sponsorship brief). Audit report schema version 1.
- Agent skill: `npx skills add social-freak-ltd/creatorcheck`.

[Unreleased]: https://github.com/social-freak-ltd/creatorcheck/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/social-freak-ltd/creatorcheck/releases/tag/v0.1.0
