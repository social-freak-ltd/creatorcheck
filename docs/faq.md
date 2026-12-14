# FAQ

## Does a red verdict mean the creator is a fraud?

No. creatorcheck measures numbers. A red verdict means the numbers don't support the price, or the engagement doesn't match the views, and you should look closer before you pay. It can't tell you why. Views can be bought by a third party, come from an embedded autoplay, or come from the creator's own ad campaign. Ask the creator for a screenshot of their analytics (median views per video, average view duration, audience countries) and decide from there.

Please don't post creatorcheck output as an accusation against a named person.

## Why median views instead of average views?

Because one viral video can make the average many times bigger than a normal upload, and your sponsored video is a normal upload. The median is the middle video, so a single hit can't move it much. The worked example is in [scoring.md](scoring.md#1-median-not-mean).

## Why does it ignore my creator's newest videos?

They haven't settled. A video keeps gaining views for days, so creatorcheck only uses posts at least 7 days old. `metrics.settledCount` tells you how many it used.

## Why are Shorts left out?

On YouTube the sample is long-form only by default, because Shorts views are counted after a second or two in a feed and don't predict how many people watch a sponsored read in a long video. Pass `--include-shorts` if you're buying a Short.

## Is 2.0% likes really the line between real and fake?

It's a floor, not a verdict. Plenty of honest creators sit a bit under it, especially big general-interest channels. One low number is a warning. It turns into a strong signal when it lines up with others, like an inflated average and a very low comment rate. Under 0.8% on videos with 5,000 or more views is a different story: real audiences of that size don't leave that few likes across a run of videos. Instagram's floor is 1.5%.

## What target CPM should I use?

What 1,000 real views are worth to you. The default, $35, is a common rate for developer and B2B audiences. Consumer niches are often $10 to $25. If you know what your past sponsorships returned, work back from that. Set it with `--target-cpm`.

## TikTok or Instagram stopped after a few creators. Is it broken?

No. That's the platform's limit for logged-out visitors from one IP, and creatorcheck stops on the first block so your IP isn't flagged for longer. Wait (an hour or more for Instagram) and try again, or finish with `--provider socialfetch`. See [providers.md](providers.md).

## Can't you just add proxies, cookies or a captcha solver?

No, and we won't merge them. creatorcheck reads what the platforms show logged-out visitors, at a polite pace, and stops when they say stop. If you need more than that, the Social Fetch provider is the supported way.

## It says the platform changed its page (SCHEMA_DRIFT)

That's our bug, not a block. Platforms change their pages without notice. Run `creatorcheck doctor`, then open a [Platform changed issue](https://github.com/social-freak-ltd/creatorcheck/issues/new?template=platform-changed.yml) with the output. We aim to fix those within 48 hours.

## Will it spend my Social Fetch credits?

Only if you pass `--provider socialfetch` or `--fallback socialfetch` on that run. Having `SOCIALFETCH_API_KEY` set isn't enough. Without one of those flags, creatorcheck doesn't read the key.

## Does it send any data anywhere?

The local provider talks to YouTube, TikTok and Instagram and nothing else. There's no telemetry, no analytics, no crash reporting and no update check. The Social Fetch provider sends the handles you asked about to the Social Fetch API, and only when you chose it.

## Does it work from GitHub Actions?

Often not with the local provider. Platforms block datacenter IPs much sooner than home connections. Run scheduled jobs from your own machine, or use `--provider socialfetch` in CI with the key stored as a secret.

## Can I check follower quality (fake followers)?

Not in v1. Follower lists are only shown to logged-in accounts, and creatorcheck doesn't log in.

## Can my AI agent use it?

Yes. `creatorcheck mcp` is a stdio MCP server with `audit_creator`, `compare_creators` and `estimate_sponsorship_price`. Config for Claude Desktop and Cursor is in [examples/](../examples). For Claude Code, Cursor and Codex there's also an agent skill: `npx skills add social-freak-ltd/creatorcheck`.

## Can I use it as a library?

Yes. `import { auditCreator, scoreCreator, compareCreators } from "creatorcheck"`. The report shape is exported as a zod schema (`AuditReportSchema`), so you can validate saved reports too.

## Who makes it?

[Social Fetch](https://www.socialfetch.dev/?utm_source=creatorcheck&utm_medium=docs&utm_campaign=faq), a social media data API. We run this check on every creator before we sponsor them, and built creatorcheck as the open-source version. It's MIT licensed and works without us.
