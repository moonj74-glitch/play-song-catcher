# Offline archive batch bridge (candidate)

Source application: Song Catcher 0.10.9, private-source commit 9a1632180f0be634d7b9631e13d2d000ab3a3746. Adapter 1.0.1. The 0.10.10 archive import draft adds a browser importer for its results without changing the Song Catcher library/save schema. This command uses the existing local chord, melody and center-focus engines. It needs Node.js, no network service, and no new dependency.

## Manifest

Use an approved local manifest with schemaVersion 1 and a jobs array (maximum 100). Each job requires an assetId, absolute sourcePath, SHA-256 of the original file, and audioKind: melody, mix, backing, or unknown. Optionally supply a verified segment (startSec and endSec relative to the original recording), existing lyrics locator and timing, known chord chart locator, and musical facts.

Example using an illustrative synthetic file (replace the path and SHA with the fixture's actual values):

    {
      "schemaVersion": 1,
      "jobs": [{
        "assetId": "synthetic-demo",
        "sourcePath": "C:\\approved-local-tests\\fixture.wav",
        "sourceSha256": "<64 lowercase hexadecimal characters>",
        "audioKind": "mix",
        "exportMidi": true,
        "segment": {"startSec": 12.0, "endSec": 20.0},
        "lyrics": {
          "locator": "synthetic:fixture-words",
          "timing": "verified",
          "words": [{"text": "Hello", "startSec": 13.2}]
        },
        "facts": {
          "bpm": {"value": 120, "source": "fixture specification"},
          "key": {"value": "C", "source": "fixture specification"},
          "meter": {"value": 4, "source": "fixture specification"}
        }
      }]
    }

A lyric object may include exact supplied lyric/transcript text in the optional text field. The adapter preserves that wording and line breaks; when the timing is uncertain it remains separate from the chord timeline. All lyric word onsets must be inside the selected segment and relative to the original file. Use timing "uncertain" or "none" when word timing is unavailable; the result remains a timed chord list without invented alignment. Supply optional tuning/capo with value and source. Meter value is beats per bar (2, 3, 4, or 6); any supplied denominator can be retained as additional provenance. The adapter does not detect meter. Set exportMidi to true to request a draft one-track melody MIDI when explicit BPM, key and meter and melody notes are available. MIDI uses segment-relative note time and carries tempo and key; meter remains in the JSON. The original-source time origin and MIDI SHA-256 are retained. Missing requirements are reported as pending. A known chord chart locator is retained and flagged for comparison before preferring a draft; the original chart is unmodified.

Supported input: conventional RIFF WAV, mono/stereo PCM 8/16/24/32-bit or IEEE float32, 8–96 kHz. Source SHA is streamed; selected PCM is read in one-second blocks, downsampled for the engine. Select a validated cue segment of at most five minutes for a long tape. Unsupported codecs, invalid bounds, damaged data and hash mismatches are explicit failures. The full tape stays out of the app's storage.

## Run

From the private candidate root:

    node tools/song-catcher-batch.js "C:\approved-local-tests\manifest.json" --dry-run
    node tools/song-catcher-batch.js "C:\approved-local-tests\manifest.json" --write "C:\approved-local-tests\results"

Dry run emits JSON plus the chart to stdout and writes no results. Write creates a deterministic per-job directory containing analysis.json and chords.txt, and melody.mid when requested and eligible. The existing output is checked before an exact job is skipped; mismatched output is preserved for review. The source file is opened read-only, hash-checked before and after analysis, and never copied or changed. A selected PCM hash, source timing, engine identity, timestamps, metadata provenance, draft notes, flags and both chart and machine-readable result checksums are recorded. Use an approved private output folder separate from the original audio.
 
Exit 0 means all jobs produced drafts or were skipped as exact completed jobs. Exit 1 means at least one individual job failed (other results are still recorded). Exit 2 means the manifest or invocation is invalid.

The chord track only provides triad candidates, with no calibrated numerical confidence. Melody-only results are labeled inferred harmonization. Center-focus splitting does not reliably remove every vocal or instrument. Key, tempo, and tuning estimates remain drafts; meter is pending without explicit facts. Verified word onsets may anchor a suggested chord, while uncertain timing stays unaligned. No source title or lyrics are invented. The human-readable chart always includes the timestamped full chord candidate list.

## Acceptance

    node tests/test-batch.js

Synthetic fixture only: expected independent basic triads, timing and word anchors, original and segment fingerprint, exact repeat skip, source preservation, failure return codes, no lyrics, uncertain timing and melody-only suggestions. Existing app saves and exports are exercised by the unchanged app's test suites; a real-phone and real-recording listening check remain independent human acceptance. This candidate is intended for the existing Song Catcher owner to review and integrate. Do not run a whole archive batch or use real private recordings until the Archive owner supplies an already-cleared, bounded sample under the applicable permissions.
