# Providers

A provider is where creatorcheck gets a creator's profile and recent posts. There are two, and both return the same shapes, so the score, the flags and every output format work the same whichever one fetched the data.

| Provider | Flag | Needs | Costs |
|---|---|---|---|
| `local` (default) | none, or `--provider local` | Nothing | Free |
| `socialfetch` | `--provider socialfetch`, or `--fallback socialfetch` | `SOCIALFETCH_API_KEY` | Social Fetch credits |

`report.source.provider` in every audit says which provider fetched it.

## local

The local provider reads the same public, logged-out pages you'd see in a private browser window, straight from your machine. It has no API key, no login and no cookies, and it sends nothing to Social Fetch or anyone else.

### YouTube: works

- Reads the public channel page for the channel name, ID and subscriber count, and the recent uploads with their view counts and publish dates.
- Reads each sampled video's public watch page for likes and comment count, spaced out politely.
- Marks Shorts (by URL, or 60 seconds or shorter) so they can be kept out of the long-form sample.
- From a home connection, YouTube rarely blocks this. If it shows a consent page or a bot check, creatorcheck stops YouTube and says so.

### TikTok: a few profiles

- Reads the public profile page for follower count, bio and, when TikTok includes them, recent video stats.
- TikTok often answers repeat or automated requests with a bot check or an empty page. creatorcheck treats either as a block and stops TikTok. From a home connection that usually happens after a few profiles. From a datacenter IP it can happen on the first one.

### Instagram: about 3 to 10 profiles

- Reads the public profile for follower count, bio and recent posts.
- After a few lookups from one IP, Instagram sends logged-out visitors to its login page or answers HTTP 401 or 429. creatorcheck stops Instagram on the first one. Waiting an hour or more usually clears it.
- Follower lists need a logged-in account, so the local provider never fetches them.

### Manners

- Requests to each platform go one at a time, spaced out. Nothing runs in parallel against one platform.
- On the first block (HTTP 429, a bot check, a captcha, a login page), that platform stops for the rest of the run. Results already fetched are kept.
- creatorcheck never tries to get past a captcha or a login wall, never rotates proxies, and never logs in.

### Errors you might see

| Code | Meaning | What to do |
|---|---|---|
| `BLOCKED` | The platform stopped answering this IP (rate limit, bot check, captcha or login page). | Wait and try again later, or use `--provider socialfetch`. |
| `NEEDS_CLOUD` | What you asked for can't be done locally at all. | Use `--provider socialfetch`, or leave it out. |
| `NOT_FOUND` | No such creator on that platform. | Check the handle and the platform (`-p`). |
| `SCHEMA_DRIFT` | The platform changed its page and creatorcheck can't read it. | This is our bug. Run `creatorcheck doctor` and [file an issue](https://github.com/social-freak-ltd/creatorcheck/issues/new?template=platform-changed.yml). The cloud isn't the fix and creatorcheck won't suggest it. |
| `AUTH_REQUIRED` | You chose the cloud provider without a valid `SOCIALFETCH_API_KEY`. | Set the key, or drop the flag. |

## socialfetch

The Social Fetch provider fetches the same data through the [Social Fetch API](https://www.socialfetch.dev/?utm_source=creatorcheck&utm_medium=docs&utm_campaign=providers), which handles the blocks so you don't have to. It's for when you need more than the local limits allow: an agency vetting 50 Instagram creators, a weekly job in CI, or a list that keeps hitting TikTok's bot check.

```sh
export SOCIALFETCH_API_KEY=sfk_...
creatorcheck audit @handle -p instagram --provider socialfetch
```

New accounts get 100 free credits with no card. Each call reports the credits it used.

### The spend rule

creatorcheck never spends a credit unless you pass a flag that says so, on that run:

- `--provider socialfetch`: use the cloud for everything in this run.
- `--fallback socialfetch`: run locally, and only if a platform blocks, finish that platform in the cloud.

Having `SOCIALFETCH_API_KEY` in your environment is not consent. Without one of the flags, creatorcheck doesn't read it and makes no call to Social Fetch. Cloud requests carry `User-Agent: creatorcheck/<version>` and nothing about you beyond the handles you asked for.

## Running from CI or a server

Platforms block datacenter IPs (GitHub Actions, cloud VMs, most hosting) much sooner than home connections. TikTok and Instagram often block them on the first request, and YouTube sometimes does.

For a scheduled job, the honest options are:

1. Run it from your own machine, for example with cron or Task Scheduler.
2. Use `--provider socialfetch` in CI with `SOCIALFETCH_API_KEY` stored as a secret.

## Checking your connection

```sh
creatorcheck doctor      # one light request per platform: reachable, HTTP status, time taken
creatorcheck platforms   # what this version supports locally and in the cloud, with reasons
```

`doctor` is the first thing to run when a platform returns nothing, and the first thing to paste into an issue.
