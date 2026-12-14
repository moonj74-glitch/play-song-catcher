# Song Catcher (play copy)

Song Catcher ("working name") is Jason Moon's songwriting app: catch a sung, whistled or played idea, keep the recording safe on the device, and turn it into notes, guitar tab and chords. It runs entirely in the browser. There are no accounts, no servers and no tracking; everything stays in this browser's own storage.

- **Play it:** https://play-song-catcher.jasonmoon.org/
- **This repository** holds only the files the browser needs. GitHub Pages publishes the `main` branch at the address above (the `CNAME` file sets the address). Changes are prepared on other branches and go live only when Jason merges them into `main`.
- **Version:** shown at the foot of the home screen and set in `app.js` (`VERSION`). The offline copy in `sw.js` is named `song-catcher-` plus that version; the two must match.
- **Source and tests:** the development repository is `moonj74-glitch/song-catcher` (release 0.9.3 there). The newer features in this play copy (0.9.5 and later) are not yet recorded there; that is waiting on Jason.

## Keep the address

The browser keeps your recordings, songs and set lists for this one web address. Opening Song Catcher at a different address starts with an empty library. To move a library, use **Download a backup of everything** at the old address, then **Restore a backup or copy** at the new one.

## Not yet done

Song Catcher has not yet been tested on a real iPhone with real voice and guitar.
