---
name: creatorcheck
description: >-
  Vet YouTube, TikTok and Instagram creators before a brand pays for a
  sponsorship, with the creatorcheck CLI or MCP server. Use when the user asks
  whether a creator's views or engagement look real, whether a sponsorship
  quote is fair, what a creator's typical (median) views are, how to rank or
  shortlist creators for a campaign, or how several creators compare. Works
  locally with no API key for YouTube, and for a few TikTok and Instagram
  profiles before those platforms block.
---

# creatorcheck

creatorcheck reads a creator's recent public posts and returns one audit report: a verdict (`green`, `yellow`, `red` or `insufficient_data`), a 0 to 100 score, the metrics behind it, plain-English flags, and, when the user has a quote, a fair maximum price at their target CPM. It runs on the user's machine.

## When to use it

Reach for creatorcheck when the user wants to know:

- whether a creator's views and engagement look like a real audience
- what a typical video from the creator gets (the median), not the average
- whether a quoted price for a sponsored post is fair, and what a fair price would be
- which creators on a list are worth contacting first
- how two to ten creators compare on real reach and engagement

Don't use it for follower demographics, audience location, brand-safety reviews of content, or follower-list sampling. creatorcheck doesn't fetch those.

## Pick the command

| The user wants | Run |
|---|---|
| One creator checked | `npx creatorcheck audit <handle or url> -f json` |
| One creator on a given platform | add `-p youtube`, `-p tiktok` or `-p instagram` |
| A quote checked | add `--quote <usd>` (and `--target-cpm <usd>` if the user gave one; the default is 35) |
| A list ranked | `npx creatorcheck batch <file.csv> -f json` |
| Creators side by side | `npx creatorcheck compare <a> <b> [...] -f json` (2 to 10) |
| A brief to paste or send | `-f md` |
| Why a platform returns nothing | `npx creatorcheck doctor` |
| Which platforms work locally | `npx creatorcheck platforms` |

Other flags for `audit`: `-n <n>` sets how many recent posts to sample (default 12). `--include-shorts` counts YouTube Shorts in the sample; leave it off when the user is buying a long-form integration.

Always pass `-f json` or `-f jsonl` when you'll read the output yourself. The default on a terminal is a table meant for people.

Through MCP the same work is three tools: `audit_creator`, `compare_creators` and `estimate_sponsorship_price`.

A `batch` CSV needs a `handle` column (a handle or a profile URL). `platform` and `quote` columns are optional. A plain text file with one creator per line also works.

## Reading the report

The fields that matter most:

- `verdict` and `score`. Green: the numbers support the price. Yellow: something needs a human look. Red: at least one hard problem, or a low score. `insufficient_data`: fewer than 3 posts with view counts, so there is nothing to judge.
- `metrics.medianViews`: what a typical settled post (7 or more days old) gets. This is the number to price on, because a sponsored post will most likely land near it.
- `metrics.meanViews` and `metrics.outlierRatio` (mean divided by median). A ratio above 2.5 means one or two hits are inflating the average.
- `metrics.medianLikeRatePct` and `metrics.postsPassingLikeFloor`. The like-rate floor is 2.0% on YouTube and TikTok and 1.5% on Instagram.
- `metrics.impliedCpmUsd` (quote per 1,000 median views) and `metrics.fairPriceMaxUsd` (median views / 1,000 x target CPM).
- `flags[]`, each with `code`, `severity` and `message`. Codes: `VIEW_BOT_SUSPECTED`, `LOW_ENGAGEMENT_FLOOR`, `OUTLIER_INFLATED_MEAN`, `SHORTS_DILUTION`, `OVERPRICED_CPM`.

Fields the platform didn't publish are missing, never zero. Don't fill them in.

When you report back:

1. Lead with the verdict and the one or two flags that drove it, in plain words.
2. Give the median views, the like rate and, if there was a quote, the fair max price next to the quote.
3. Link the creator's profile URL from `profile.url` so the user can check it themselves.
4. Use neutral wording. Say "the engagement is far below what real audiences leave" or "these numbers don't support this price". Never say a named creator is a fraud, a cheat or is buying views. creatorcheck measures numbers; it can't prove intent.

A good negotiation line for the user, when the quote is high: offer the fair max price and show the median, the implied CPM and the target CPM behind it.

## When a platform blocks

creatorcheck stops a platform on its first block (HTTP 429, a bot check, a captcha or Instagram's login page). It keeps the results it already has and prints one short message.

Do this:

1. Report what you did get, and say plainly which platform stopped and why.
2. Tell the user the two options: wait a while (an hour or more for Instagram) and try again, or finish in the cloud by adding `--provider socialfetch`, which needs a Social Fetch API key in `SOCIALFETCH_API_KEY` and spends credits.
3. Let the user choose.

Don't do this:

- Don't rerun the same command in a loop or with a shorter delay. That gets the user's IP flagged for longer.
- Don't add `--provider socialfetch` or `--fallback socialfetch` yourself. Those spend the user's Social Fetch credits. Use them only when the user asked for the cloud on this task, even if `SOCIALFETCH_API_KEY` is set.
- Don't suggest proxies, captcha solvers, logging in or cookies to get around a block.

YouTube rarely blocks a home connection. TikTok and Instagram block after a few profiles. For a list of more than a handful of TikTok or Instagram creators, tell the user up front that the local run will probably stop partway, before you start.

If creatorcheck reports that a platform changed its page (a schema drift error), that's a bug in creatorcheck, not a block, and the cloud isn't the fix. Suggest running `creatorcheck doctor` and filing an issue at https://github.com/social-freak-ltd/creatorcheck/issues with the output.

## Running from CI

Platforms block datacenter IPs (GitHub Actions, cloud VMs) much sooner than home IPs. For a scheduled job, the honest options are running it from the user's own machine, or `--provider socialfetch` with `SOCIALFETCH_API_KEY` stored as a secret.
