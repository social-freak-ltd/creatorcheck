# How the score works

creatorcheck answers two questions about a creator:

1. Do the views and engagement look like a real audience?
2. Is the price fair for the reach a sponsored post will most likely get?

Everything below is computed from the creator's recent public posts. The code is in `src/core/scorer.ts`, and if this page and the code ever disagree, the code wins and this page has a bug.

## 1. Median, not mean

The number most people look at is the average (mean) views per video. It's also the number most likely to mislead you.

Views on social platforms are lopsided. Most uploads land in a normal range, and once in a while one video takes off and gets 10 or 100 times more. The mean adds that hit to every other video and divides, so one viral video can make a channel look many times bigger than it is on a normal day.

The median is the middle video when you sort them by views. A single hit can't move it much. Your sponsored video is one upload on a normal day, so the median is the best guess of what it will get.

Example, ten settled videos:

| Video | Views |
|---|---|
| 1 | 413,000 |
| 2 | 6,100 |
| 3 | 5,200 |
| 4 | 4,800 |
| 5 | 4,400 |
| 6 | 4,000 |
| 7 | 3,700 |
| 8 | 3,300 |
| 9 | 3,100 |
| 10 | 2,800 |

- Mean: 450,400 / 10 = **45,040**
- Median: the middle two are 4,400 and 4,000, so **4,200**
- Mean / median (`outlierRatio`): **10.7x**

A sponsor who prices on 45,040 pays for ten times the reach they'll probably get.

**`OUTLIER_INFLATED_MEAN`** (warn) fires when `meanViews / medianViews` is above **2.5**.

## 2. Settled posts only

A video keeps collecting views for days after it goes up. A two-day-old video hasn't finished, so counting it would drag the median down unfairly.

creatorcheck only uses **settled** posts, at least **7 days** old, for the median, mean and engagement rates. `metrics.sampleCount` is how many posts it looked at; `metrics.settledCount` is how many were old enough to count. If a platform doesn't give a publish date, creatorcheck falls back to using the posts it has, rather than throwing them away.

If fewer than **3** posts have view counts, the verdict is **`insufficient_data`**. There's nothing honest to say about one or two videos.

## 3. Long-form vs Shorts

YouTube Shorts, TikToks and Reels get views in a different way from long-form video: a view is counted after a second or two of autoplay in a feed. A channel can have huge Shorts numbers and a much smaller long-form audience, and a sponsor buying a 60-second read inside a 15-minute video needs the long-form number.

- On YouTube, the sample is **long-form only** by default. `--include-shorts` adds Shorts to it.
- Each post carries a `kind`: `long_form`, `short`, `reel`, `post` or `unknown`.
- **`SHORTS_DILUTION`** (warn) fires when **half or more** of the sampled videos are Shorts. The numbers may describe a Shorts audience rather than the long-form one you'd be buying.

## 4. The like-rate floor

Like rate is likes divided by views, per post. Real audiences leave likes at a fairly steady rate. Bought views (from view bots and view farms) usually come with almost no likes or comments, because nobody is actually watching.

The floors creatorcheck uses:

| Platform | Like-rate floor |
|---|---|
| YouTube | **2.0%** (20 likes per 1,000 views) |
| TikTok | **2.0%** |
| Instagram | **1.5%** |

- `metrics.medianLikeRatePct`: the median like rate across settled posts
- `metrics.postsPassingLikeFloor`: how many settled posts meet the floor
- `metrics.medianCommentRatePct`: the median comment rate, shown for context

**`LOW_ENGAGEMENT_FLOOR`** (warn or fail) fires when the median like rate is under the floor, or when fewer than 2 in 10 settled posts meet it. It's a fail when the shortfall is large.

Plenty of honest creators sit a bit under 2.0%, especially big general-interest channels. That's why one low number is a warning, not a verdict. It becomes a strong signal when it lines up with the other checks.

## 5. View-bot signals

**`VIEW_BOT_SUSPECTED`** (fail) fires when the median like rate is **under 0.8%** on videos with **5,000 views or more**.

At that size, a real audience doesn't leave fewer than 8 likes per 1,000 views across a whole run of videos. Channels with bought views typically show 0.05% to 0.5%: thousands of views, a handful of likes.

The flag's wording is neutral on purpose. It means the engagement doesn't match the views. It doesn't prove who bought them or why: views can be bought by a third party, come from an embedded autoplay, or come from an ad campaign the creator ran. Look closer before you pay.

## 6. Fair price and CPM

CPM is the cost per 1,000 views. It's how media buyers compare prices across creators of different sizes.

You give creatorcheck a **target CPM**, what 1,000 real views are worth to you. The default is **$35**, a common rate for developer and B2B audiences. Consumer niches are often lower; set yours with `--target-cpm`.

```
fairPriceMaxUsd = (medianViews / 1000) x targetCpm
impliedCpmUsd   = quoteUsd / (medianViews / 1000)
```

With the example above (median 4,200, target $35, quote $1,500):

```
fairPriceMaxUsd = (4,200 / 1000) x 35   = $147
impliedCpmUsd   = 1,500 / (4,200 / 1000) = $357
```

**`OVERPRICED_CPM`** fires when you pass `--quote`:

| Implied CPM | Severity |
|---|---|
| above **$60** | warn |
| above **$100** | fail |

The fair max price uses the median on purpose. If the creator's next video does better, good. Don't pay up front for a viral hit that may not happen again.

## 7. Score and verdict

The score runs from 0 to 100. Each flag takes points off, fails more than warns. The verdict comes from the score and the flags together:

| Verdict | When |
|---|---|
| `green` | Score **70 or more** and **no warn or fail** flags |
| `yellow` | Score **45 to 69**, or only warnings |
| `red` | Score **under 45**, or **any fail** flag |
| `insufficient_data` | Fewer than **3** posts with view counts |

The example channel gets `red`: `LOW_ENGAGEMENT_FLOOR` and `OVERPRICED_CPM` both fail, and `OUTLIER_INFLATED_MEAN` warns.

## 8. Other numbers in the report

- `metrics.viewsToFollowersPct`: median views as a share of followers. Low values are normal on big, older accounts, where most followers no longer watch. Use it for context, not as proof of anything.
- `metrics.sampleCount` and `metrics.settledCount`: how much evidence the verdict rests on. A verdict from 3 settled posts is weaker than one from 10.

## What creatorcheck doesn't check

- Follower lists (fake-follower sampling). Platforms only show those to logged-in accounts, and creatorcheck doesn't log in.
- Audience location, age or gender. Only the creator can share those, from their own analytics. Ask for a screenshot.
- Comment quality. A future version may sample comments for generic or duplicate text.
- Whether the content suits your brand. Watch a few videos.
