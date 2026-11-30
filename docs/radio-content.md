# Radio recordings

The Radio catalogue is manually maintained in `src/content/radio/<folder>/index.md`,
with adjacent original artwork. Recordings appear on `/radio` and in the site's
[combined RSS feed](rss.md). The build does not contact Mixcloud.

## Adding a recording

Create a new folder with `index.md` and the original artwork. Use
[this existing entry](../src/content/radio/afw-2026-10-20/index.md) as a frontmatter example.

- Keep one entry per recording, including shared broadcasts and reuploads.
  `id` identifies the recording, not an uploading account or presenter. Reconcile
  reuploads manually and retain the same ID rather than publishing another entry.
  `slug` is the unique local route. The build rejects duplicate IDs, routes and
  canonical Mixcloud URLs.
- Set `publishedAt: YYYY-MM-DD` to the site-publication day, separately from the
  broadcast date. Keep it and the persistent ID on ordinary edits or slug changes.
  See the [RSS publication policy](rss.md#publishing-and-editing).
- `category` selects the content row: `a-friendly-wave` for AFW recordings
  (including Island City continuations and shared AFW broadcasts), `island-city`
  for “on FSR.live”, or `other-appearances`. Group by station/event, not solely
  by programme title or uploading account. Row labels and order live in
  `src/config/site-settings.json`. Keep existing episode slugs stable.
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

## Checking the addition

- Check that the recording appears in the right `/radio` row and that its detail
  page links to the correct Mixcloud recording.
- Update the affected row's expected routes or count, plus the catalogue totals,
  in `tests/radio-catalogue.test.js`. Keep the isolated validation tests in
  `tests/radio.test.js` independent of catalogue size.
- Run `pnpm check` and `pnpm test`. On a fresh machine, install Chromium for the
  browser tests with `pnpm exec playwright-core install chromium`.
