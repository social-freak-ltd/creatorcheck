# creatorcheck

Check a YouTube, TikTok or Instagram creator's numbers before you pay for a sponsorship. Free, local, no API key.

```sh
npx creatorcheck audit @handle --quote 1500
```

creatorcheck reads a creator's recent public posts, works out what a typical video actually gets (the median, not the average), checks whether the likes and comments look like real people, and tells you what the slot is worth at your target CPM. It runs on your machine and talks to the platforms directly. It sends nothing anywhere else.

## What works free locally vs. where platforms block

Know this before you rely on it. Run `creatorcheck doctor` to check it from your own connection, and `creatorcheck platforms` to print this table for your installed version.

| Platform | Free locally? | What to expect | Cloud (`--provider socialfetch`) |
|---|---|---|---|
| **YouTube** | **Yes, no key** | Channel, subscriber count and recent videos with views, likes and comments, from the public channel and watch pages. Works well from a home connection. | Yes |
| **TikTok** | **A few profiles** | Profile and recent video stats when TikTok serves them. After a few lookups from one IP, TikTok shows a bot check. creatorcheck stops there. | Yes |
| **Instagram** | **About 3 to 10 profiles** | Profile and recent posts for the first few lookups. Then Instagram sends you to its login page. creatorcheck stops there. | Yes |
| Any platform from **CI or a server** | Often no | Datacenter IPs (GitHub Actions, cloud VMs) get blocked far sooner than home IPs. | Yes |

When TikTok or Instagram blocks you, creatorcheck keeps what it already has, prints one short message, and gives you two choices: wait and try again later, or finish in the cloud with one flag:

```sh
creatorcheck audit @handle -p instagram --provider socialfetch
```

## What it catches

A creator quotes you $1,500 for a dedicated video. The channel page says 182K subscribers and the average video gets 45,000 views. Here is what creatorcheck says:

```
$ npx creatorcheck audit @example_inflated --quote 1500

  youtube · @example_inflated · 182K subscribers
  12 recent long-form videos, 10 settled (7+ days old)

  RED   score 12/100

  Median views (settled)     4,200
  Mean views                45,040
  Mean / median              10.7x     flag above 2.5x
  Median like rate           0.40%     floor 2.0%
  Median comment rate        0.03%
  Views / subscribers         2.3%
  Videos at the like floor   1 of 10

  Quote                     $1,500
  Implied CPM                 $357     warn above $60, fail above $100
  Fair max price              $147     at a $35 CPM

  FAIL  LOW_ENGAGEMENT_FLOOR   Median like rate 0.40% is under the 2.0% floor. 1 of 10 settled videos meets it.
  FAIL  OVERPRICED_CPM         $1,500 for a 4,200-view median is a $357 CPM.
  WARN  OUTLIER_INFLATED_MEAN  One video with 413,000 views lifts the mean to 10.7x the median.
```

(Example output for a made-up channel.)

One viral video makes the average look ten times better than a normal upload. Your sponsored video will most likely land near the median, 4,200 views. At a $35 CPM that's worth $147, not $1,500. And 4 likes per 1,000 views is far below what real audiences leave, which is why the verdict is red.

creatorcheck shows its working so you can check it. It never calls anyone a fraud. A red verdict means "these numbers don't support this price", and you should look closer before you pay. How each number is worked out: [docs/scoring.md](docs/scoring.md).

## Install

Requires Node.js 20 or newer.

```sh
npx creatorcheck --help        # run without installing
npm install -g creatorcheck    # or install the binary
```

## Quickstart

```sh
# Audit one creator. The platform is read from the URL, or pass -p.
npx creatorcheck audit @handle
creatorcheck audit https://www.youtube.com/@handle
creatorcheck audit @handle -p tiktok

# Check a quote against your target CPM (default $35)
creatorcheck audit @handle --quote 750 --target-cpm 25

# Audit a list and get a ranked shortlist
creatorcheck batch creators.csv

# Put 2 to 10 creators side by side
creatorcheck compare @creator_one @creator_two @creator_three

# Check which platforms this IP can reach right now
creatorcheck doctor

# Start the MCP server (stdio) for an AI agent
creatorcheck mcp

# Add the agent skill to Claude Code, Cursor or Codex
npx skills add social-freak-ltd/creatorcheck
```

A terminal gets a readable table. A pipe gets JSONL, one audit per line, so `creatorcheck batch creators.csv | jq .verdict` works.

## Commands

```
creatorcheck audit <handle|url>     audit one creator
  -p, --platform youtube|tiktok|instagram   (read from the URL when you pass one)
      --quote <usd>                 the price you were quoted; adds the price check
      --target-cpm <usd>            what 1,000 real views are worth to you (default: 35)
  -n, --limit <n>                   recent posts to sample (default: 12)
      --include-shorts              count YouTube Shorts in the sample (default: long-form only)
  -f, --format table|json|jsonl|csv|md      (default: table on a TTY, jsonl when piped)

creatorcheck batch <file>           audit every creator in a CSV or TXT file, ranked
creatorcheck compare <creator...>   2 to 10 creators side by side
creatorcheck doctor                 check which platforms this IP can reach right now
creatorcheck platforms              local support vs cloud support, with reasons
creatorcheck mcp                    stdio MCP server

Global:
  --provider local|socialfetch      (default: local)
  --fallback socialfetch            (opt-in: on a block, continue in the cloud. Never automatic.)
  env SOCIALFETCH_API_KEY           (only read when you pass one of the two flags above)
  --no-hints | env CREATORCHECK_NO_HINTS=1
```

`batch` takes a CSV with a `handle` column (a handle or a profile URL) and optional `platform` and `quote` columns, or a plain text file with one creator per line. See [examples/creators.csv](examples/creators.csv).

`-f md` writes a short sponsorship brief you can paste into a doc or an email. See [examples/sample-audit.md](examples/sample-audit.md).

## The spend rule

creatorcheck never spends a Social Fetch credit unless you pass `--provider socialfetch` or `--fallback socialfetch` on that run.

- Having `SOCIALFETCH_API_KEY` set is not consent. Without one of those flags, creatorcheck doesn't read it.
- `--fallback socialfetch` only kicks in after a platform has blocked the local run, and only for that platform.
- There is no telemetry. No analytics, no crash reports, no update checks. The local provider talks to YouTube, TikTok and Instagram and nothing else.

## How creatorcheck behaves when a platform blocks you

Your home IP is the thing at risk, so creatorcheck is polite by default.

- **Slow and one at a time.** Requests to each platform are spaced out, never fired in parallel.
- **It stops on the first block.** On the first HTTP 429, bot check, captcha or login wall, creatorcheck stops that platform and keeps the results it already has. It does not retry in a loop, and it never tries to get past a captcha or a login page.
- **Other creators carry on.** In `batch` and `compare`, an Instagram block doesn't stop the YouTube creators.
- **One message, once.** You see a single short note saying what blocked and what you can do. `--no-hints` turns it off.

If a platform changes its page and creatorcheck can't read it any more, that's our bug, not a block. creatorcheck says so, with a link to file an issue, and doesn't suggest the cloud. See [docs/faq.md](docs/faq.md).

## MCP server

`creatorcheck mcp` starts a stdio MCP server with three tools: `audit_creator`, `compare_creators` and `estimate_sponsorship_price`.

Claude Desktop (`claude_desktop_config.json`) or Cursor (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "creatorcheck": {
      "command": "npx",
      "args": ["-y", "creatorcheck", "mcp"]
    }
  }
}
```

Ready-made files: [examples/claude-desktop.json](examples/claude-desktop.json) and [examples/cursor-mcp.json](examples/cursor-mcp.json).

## Agent skill

```sh
npx skills add social-freak-ltd/creatorcheck
```

The skill teaches Claude Code, Cursor and Codex when to run creatorcheck, how to read the result, and what not to do when a platform blocks (don't loop, don't spend credits the user didn't ask to spend). It's in [skills/creatorcheck/SKILL.md](skills/creatorcheck/SKILL.md).

## Output

Every format carries the same audit report (schema version 1):

- `profile`: platform, handle, URL, follower count and the other profile fields the platform publishes
- `verdict`: `green`, `yellow`, `red` or `insufficient_data`
- `score`: 0 to 100
- `metrics`: `sampleCount`, `settledCount`, `medianViews`, `meanViews`, `outlierRatio`, `medianLikeRatePct`, `medianCommentRatePct`, `viewsToFollowersPct`, `postsPassingLikeFloor`, `impliedCpmUsd`, `fairPriceMaxUsd`
- `flags`: `code`, `severity` (`info`, `warn` or `fail`) and a plain-English `message`
- `posts`: the sampled posts with their views, likes, comments and shares
- `quoteUsd`, when you passed `--quote`
- `source`: which provider fetched the data, when, and the schema version

A number the platform doesn't publish is left out, never filled with zero.

## Docs

- [How the score works](docs/scoring.md): median vs mean, settled videos, the like-rate floor, each flag, and the CPM math
- [Providers](docs/providers.md): local vs Social Fetch, what each platform allows, and running from CI
- [FAQ](docs/faq.md)
- [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Licence

MIT. See [LICENSE](LICENSE).

---

Built and maintained by [Social Fetch](https://www.socialfetch.dev/?utm_source=creatorcheck&utm_medium=readme&utm_campaign=footer). It's the open-source version of the check we run on every creator before we sponsor them.
