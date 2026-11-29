# Pickle PAE: rating-weighted pickleball scoring

A Progressive Web App (plain HTML/JS, no build step), singles-first with doubles supported, that records pickleball games and ranks players by
**Points Above Expected (PAE)**: how many more points their side scored than everyone's DUPR predicted.

```
Rating          R = player's singles DUPR (doubles: average doubles DUPR of the pair)
Expected share  E_A = 1 / (1 + 10^(-(R_A - R_B) / 1.5))
Expected points Exp_A = E_A × (points_A + points_B)
PAE             PAE_A = points_A − Exp_A   (PAE_B = −PAE_A)
```

A scale of 1.5 makes a 0.5 rating gap predict about 11–5, matching DUPR's published rule of thumb. This is
an approximation, not DUPR's own (unpublished) formula. In **Settings** you can choose how much ratings matter (A lot / Normal / A little). PAE from games to 15 or 21 is scaled by 11 / target so every game counts alike.

## Files

| File | Purpose |
|---|---|
| `index.html`, `styles.css` | Page shell and styling (mobile-first, light/dark) |
| `pae.js` | Scoring math and plain-language explanations (pure functions, unit-tested) |
| `app.js` | UI, localStorage, backup/import, service-worker registration |
| `sw.js` | Offline cache. **Bump `VERSION` on every deploy** so phones pick up changes |
| `manifest.webmanifest`, `icons/` | Install metadata. Regenerate icons with `node tools/make-icons.js` |
| `tests/pae.test.js` | `node --test tests/pae.test.js` (reproduces the worked example) |

## Run locally

```
python -m http.server 8000      # or VS Code "Live Server"
```
Open http://localhost:8000. In DevTools, open **Application → Manifest / Service workers** to check installability.
For test data, open http://localhost:8000/demo.html (demo mode uses separate storage). **Try an example** loads a 4-player singles round robin: Alice goes 3–0 but finishes last on PAE, and Carol wins.

## Deploy to GitHub Pages and install on the Pixel

1. Create a **public** GitHub repo and push these files to `main`.
2. Repo **Settings → Pages → Deploy from a branch → `main` / root**.
3. On the Pixel, open `https://<you>.github.io/<repo>/` in Chrome → **⋮ → Add to home screen → Install**.

All paths are relative, so the app works from a `/<repo>/` subpath.

## Data safety

Data is stored in Chrome's site storage on the phone. Clearing Chrome's site data deletes it.
Use **Settings → Download backup** (or **Share backup**) after each session. The app shows a reminder after 5 changes.
It also requests persistent storage, and Chrome usually grants this once the app is installed.
