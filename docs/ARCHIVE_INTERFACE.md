# Local archive analysis in Song Catcher (0.10.10 draft)

This is an isolated private candidate based on Song Catcher 0.10.9 source commit 9a1632180f0be634d7b9631e13d2d000ab3a3746. The live app remains the existing release until the candidate is approved, integrated and released. No local recording is transferred to a service. The existing IndexedDB schema is unchanged.

## Use the interface

1. Run the existing local batch adapter on one explicitly authorized WAV segment using a manifest and a private result destination. The [adapter contract](ARCHIVE_BATCH.md) documents the command, identity, segment timing and facts. The adapter can carry an existing transcript/lyric text and verified word onsets; it does not invent missing lyrics, perform new ASR, or claim its chord suggestions are the actual accompaniment.
2. In Song Catcher, open or create the intended song, then open Write and the Local archive analysis card. Choose the generated analysis.json from the private local result. The app checks the result checksum, engine identity, segment and chord/note/lyric bounds. It accepts existing adapter 1.0.0 and new 1.0.1 outputs.
3. Review draft time rows. Edit chord, start/end time, split, remove, or adjust melody pitch and timing. If verified lyric onsets exist the chart anchors edited chords to those words. Untimed supplied text remains unaligned and unchanged, and no words are invented.
4. To audition a source, choose its original WAV explicitly. Its SHA-256 must match the adapter record before in-page playback is available. Listen here seeks to the actual source-relative onset. Source bytes are read only and are never imported into the saved song. To avoid excessive browser memory, the optional in-page fingerprint and audition step is limited to 128 MiB; long sources can be listened to in the existing local player using the displayed source times. No microphone use is required.
5. Save as separate draft version, and confirm the destination song. Song Catcher adds a distinct draft version and local review JSON and chart-text attachments; when explicit tempo, key, meter and adequate notes exist it also adds a draft MIDI attachment generated using the existing engine. Original absolute audio path and transcript/known-chart locators are omitted from the saved review copy; its asset ID, fingerprints, cue, original analysis identity and edited-row provenance remain. The raw local analysis file remains the authoritative source-locator reference.
6. Existing draft text, performance version, song title, other versions and recording links are retained. The importer does not select the new draft for performance. It commits version and attachment files atomically and checks their bytes. An exact repeated edited draft has the same identity and won't create duplicate versions or attachments. A concurrent edit or a storage failure preserves existing data and leaves the preview available.
7. The new draft can later be compared or copied into the writing draft using Song Catcher's existing version controls, with its established confirmation and previous-draft preservation. Only Jason's actual listening/approval can establish a corrected chart.

## Verification

Run the local integration test with the existing installed Playwright dependencies:

    node tests/run-all.js test-batch e2e-archive-import

It creates a separate browser context, synthetic WAV and supplied synthetic text, a synthetic original song and saved recording, and verifies the generated analysis, preview, correction, exact source audition, atomic save, duplicate and conflicting edit recovery, backup/restore, and source bytes. The ordinary user browser profile and real recordings are never used by this test.

For a separately authorized single-source pilot, use the same manifest with a top-level clearanceReference and exactly one job. Optionally supply verifiedTimedChordReference rows (startSec and chord) only when the Archive owner has an independently timed chart. Run the following command from a private environment with the existing local Playwright setup:

    node tests/e2e-archive-pilot.js "C:\\private\\cleared-manifest.json" "C:\\private\\pilot-output"

The harness runs the adapter and verifies the result import in an isolated temporary browser context. It reports counts, source integrity, chart comparison when provided, and preserves the original audio. It rejects network, OneDrive and synced cloud destinations for sensitive pilot outputs. No audio or derived text is written into this source tree.

A separate real recording pilot requires the Archive owner's selected already-cleared source and cue/identity evidence, then uses the same adapter and isolated interface. It must report evidence and actual draft coverage, with musical accuracy pending human comparison when no known chart or independent listening evidence is available. No automatic archive-wide work is included.
