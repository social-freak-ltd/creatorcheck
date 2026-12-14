# Contributing to creatorcheck

Thanks for helping. Bug reports, platform fixes and small, focused pull requests are all welcome.

## Set up

Requires Node.js 20 or newer.

```sh
git clone https://github.com/social-freak-ltd/creatorcheck.git
cd creatorcheck
npm ci
npm run lint        # Biome format and lint
npm run typecheck   # tsc
npm test            # Vitest, offline against fixtures
npm run build       # tsup
```

Run the CLI from source with `npx tsx src/cli.ts audit @handle`.

## Ground rules

- **Tests never touch the network.** Every provider test runs against recorded fixtures in `test/fixtures/`. CI is offline, and a test that needs a live platform will be rejected.
- **Fixtures are public and anonymous.** Capture a logged-out response from the platform's public page, trim it to what the test needs, and replace the creator's handle, name, ID and bio with made-up ones. Never commit cookies, tokens, API keys, responses captured while logged in, or anything that identifies a real private person.
- **Write the parsing yourself.** Don't paste code from other scrapers or closed-source tools into creatorcheck. It's MIT, and we need to know every line can be.
- **Keep the manners.** Changes must keep the stop-on-first-block rule and the per-platform pace in `src/core/governor.ts`. We won't merge retry loops after a block, proxy rotation, captcha solving, cookie import or login support.
- **Keep the spend rule.** Nothing may call the Social Fetch API unless the user passed `--provider socialfetch` or `--fallback socialfetch`.
- **Missing stays missing.** If a platform doesn't publish a field, leave it `undefined`. Don't add zeros or guesses.
- **Neutral wording.** Flag messages describe numbers ("the engagement doesn't match the views"), never intent ("this creator bought views").
- **No telemetry, ever.** No analytics, crash reporting or update checks.
- **One kind of change per pull request**: a fix, a feature, a refactor or a dependency bump.

## Changing the score

The scorer in `src/core/scorer.ts` is the part people rely on for money decisions. A change to a threshold, a flag or the verdict bands needs:

1. a test case in `test/scorer.test.ts` that shows the before and after,
2. the matching change to `docs/scoring.md`,
3. a line under "Unreleased" in `CHANGELOG.md`, because it changes verdicts people already have.

## When a platform changes its page

This is the most common and most useful contribution.

1. Run `creatorcheck doctor` and the failing command.
2. Record a fresh, anonymised fixture of the new response.
3. Update the provider in `src/providers/local/` and its test.
4. Open a pull request that links the "Platform changed" issue.

## Adding a platform

Open an issue first. A new platform needs a public, logged-out source that works from a home connection, and a clear line on what works locally and what doesn't, for the table in the README.

## Pull requests

- Describe what changed and why, and how you tested it.
- Add a line to `CHANGELOG.md` under "Unreleased" for anything users will notice.
- CI must pass: Biome, `tsc`, Vitest and the build.

By contributing, you agree your contribution is licensed under the MIT License, and you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
