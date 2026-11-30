# Radio recordings

The Radio catalogue is manually maintained in `src/content/radio/<folder>/index.md`,
with adjacent original artwork. Build with `pnpm build`; validate with
`pnpm check` and `pnpm test`. There are no build-time Mixcloud requests.
Recordings also appear in the site's [combined RSS feed](rss.md).
The initial research pass publishes 132 verified recordings; see the
[research audit](radio-catalogue-research.md) for coverage, evidence, exclusions and
unresolved dates. This is a point-in-time catalogue, not a completeness guarantee.
Browser tests use Playwright's Chromium; on a fresh machine, provision it with
`pnpm exec playwright-core install chromium`.

## Adding a recording

- Keep one entry per recording, including shared broadcasts and reuploads.
  `id` identifies the recording, not an uploading account or presenter. Reconcile
  reuploads manually and retain the same ID rather than publishing another entry.
  `slug` is the unique local route. The build rejects duplicate IDs, routes and
  canonical Mixcloud URLs.
- Set `publishedAt: YYYY-MM-DD` to the site-publication day, separately from the
  broadcast date. Keep it and the persistent ID on ordinary edits or slug changes.
  See the [RSS publication policy and initial backfill evidence](rss.md).
- `category` selects the content row: `a-friendly-wave` for AFW recordings
  (including Island City continuations and shared AFW broadcasts), `island-city`
  for “on FSR.live”, or `other-appearances`. Group by station/event, not solely
  by programme title or uploading account. Row labels/order live in
  `src/config/site-settings.json`. The legacy `island-city` category ID and
  existing episode slugs remain stable.
- Preserve the source `title` and original artwork. `artwork` must be an adjacent
  repository image (e.g. `./artwork.jpg`). Cards crop to square; detail pages retain
  the image's original proportions.
- `credit` describes the confirmed participation. For shared recordings, credit
  the other participants and say “Shared broadcast”; do not label the entire
  recording as Graham's set or invent segment timestamps.
- `duration_seconds` is a positive integer for the **whole linked recording**.
- `mixcloud` is the HTTPS recording URL, not a profile, playlist, widget or audio
  file. `sources` contains labelled public evidence links for manual verification.
- `broadcast` explicitly records date certainty (see below). A verified exact
  date requires a source. Do not use an upload timestamp or infer a date from a
  URL slug. Verified dates sort newest first; undated/uncertain recordings follow
  them, in stable ID order. That placement does not claim they are older.

```yaml
broadcast:
  status: verified
  date: "2026-10-20"
  source: https://afriendlywave.com/
```

When the evidence is incomplete, use `status: uncertain` with a `note` explaining
what is known, or `status: unknown` with no date. These states do not get a
fabricated machine-readable exact date. For example:

```yaml
broadcast:
  status: uncertain
  note: October 2026; exact day unverified
```

The artwork and original title link to the local episode page. At viewport widths
of 48rem and above, each card also has a separate Mixcloud shortcut that opens
in a new tab. It appears on hover or keyboard focus on devices with a fine
pointer and hover support; otherwise it stays visible at those widths.
Detail pages show the programme,
title, original artwork and a plain Mixcloud listening link at every width.
Credits, broadcast dates, full durations and evidence links remain required
repository metadata for manual verification, but are not rendered as separate
fields or a Sources section. The episode template has no body renderer, player
or download.
`tests/radio-catalogue.test.js` checks the published card/detail journeys, programme
counts, representative canonical-link decisions and the minimal presentation.
`tests/radio.test.js` also checks the separate Mixcloud shortcut.
Update the researched expectations when intentionally adding or reclassifying
recordings; keep the
isolated validation scenarios in `tests/radio.test.js` independent of catalogue size.

## Launch recording verification

`afw-2026-10-20`, checked 2026-11-09:

- [Mixcloud recording](https://www.mixcloud.com/afriendlywave/graham-van-pelt-afw-live-on-chir-fm-101326/)
  and [API metadata](https://api.mixcloud.com/afriendlywave/graham-van-pelt-afw-live-on-chir-fm-101326/):
  title “Graham Van Pelt - AFW Live on CHIR FM - 10/20/26”, host Graham Van Pelt
  (`/grahamvanpelt/`), `audio_length: 3585` (59:45).
- The API's `created_time` is **2026-10-21T11:45:01Z**, not the broadcast date.
- [Original episode artwork](https://thumbnailer.mixcloud.com/unsafe/0x0/extaudio/4/5/5/5/8fb4-5e7d-4c36-8b7e-e02ff2507fdc)
  (1728 × 1728 JPEG) explicitly prints “Graham Van Pelt” and “October 20, 2026”.
- [A Friendly Wave](https://afriendlywave.com/) associates that title with this
  exact recording and artwork.
- [CHIR FM programme archive](https://www.chir.fm/a-friendly-wave/programme-archive/)
  embeds [the station listing](https://chirfm.vits.space/player/show/a_friendly_wave/mode/dark/theme/cyan),
  which lists “October 20, 2026” (`2026-10-20_WAVE.mp3`).

The Mixcloud slug's `101326` disagrees with the dated artwork, current title,
programme website and station archive. The catalogued broadcast date is therefore
**2026-10-20**, not October 13 or the October 21 upload date. No co-presenter is
credited in the examined metadata. The duration describes the Mixcloud recording;
no audio comparison with the station archive was performed.
