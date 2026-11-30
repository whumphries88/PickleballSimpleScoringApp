# Pickle PAE: Rating-Weighted Pickleball Scoring

A mobile-friendly Progressive Web App (PWA) for recording pickleball games, tracking players, and comparing performance using **Points Above Expected (PAE)**.

Built with plain HTML, CSS, and JavaScript, hosted on GitHub Pages, with Firebase for Google authentication and shared cloud storage. No build step or backend server required.

**Live app:** https://whumphries88.github.io/PickleballSimpleScoringApp/

## How PAE Works

PAE measures how many more (or fewer) points a player scores compared to what their DUPR rating predicts.

```text
Rating          R = player's singles DUPR (doubles: average doubles DUPR of the pair)
Expected share  E_A = 1 / (1 + 10^(-(R_A - R_B) / 1.5))
Expected points Exp_A = E_A × (points_A + points_B)
PAE             PAE_A = points_A − Exp_A   (PAE_B = −PAE_A)
```

A scale of 1.5 makes a 0.5 rating gap predict approximately 11–5, matching DUPR's published rule of thumb.

This is an approximation, not DUPR's unpublished formula.

In **Settings**, administrators and editors can adjust how much ratings matter (A lot / Normal / A little).

PAE from games to 15 or 21 is scaled by `11 / target`, so every game contributes on a comparable basis.

The app also provides traditional round-robin standings based on wins and point differential.

## Features

- Singles and doubles scoring.
- Player management with singles and doubles DUPR ratings.
- Game history organized by playing sessions.
- Round-robin and rating-weighted PAE standings.
- Google sign-in with approved-user access.
- Real-time synchronization across devices.
- Shared Firebase Firestore database.
- Role-based permissions (`admin`, `editor`, `viewer`).
- JSON backup export and import.
- Installable PWA with mobile-friendly light and dark themes.

## Architecture

The application is hosted as a static website on GitHub Pages.

```text
GitHub Pages
    |
    v
Pickle PAE (HTML / CSS / JavaScript)
    |
    +-- Firebase Authentication (Google sign-in)
    |
    +-- Cloud Firestore
          |
          +-- Players
          +-- Sessions
          +-- Games
          +-- Shared settings
          +-- Approved members
```

Firebase Authentication identifies users, while Firestore Security Rules enforce access permissions.

The app uses Firestore listeners to synchronize changes between connected devices.

### Firebase Project

The application currently uses the Firebase project:

`pickle-pae-dev`

Despite the project ID, this is the shared database used by the official app.

Firestore data is organized under:

```text
groups/
  pickle-pae/
    members/
    players/
    sessions/
    games/
    settings/
```

Each game references a session and stores the player ratings used when the game was recorded, preserving historical PAE calculations when ratings change.

## User Access and Permissions

Users sign in with Google. Only approved accounts can access shared application data.

| Permission | Admin | Editor | Viewer |
|---|---|---|---|
| View players, games, and standings | Yes | Yes | Yes |
| View live updates | Yes | Yes | Yes |
| Add or edit players | Yes | Yes | No |
| Record or edit games | Yes | Yes | No |
| Manage sessions | Yes | Yes | No |
| Change shared scoring settings | Yes | Yes | No |
| Download or share backups | Yes | Yes | Yes |
| Import backups into Firestore | Yes | No | No |

### Approving a New User

1. Ask the user to open the app and sign in with Google.
2. They will see an **Account not approved** message containing their Firebase Authentication UID.
3. Open [Firebase Console](https://console.firebase.google.com/project/pickle-pae-dev/firestore).
4. Navigate to `groups → pickle-pae → members`.
5. Create a document using their Firebase UID as the Document ID.
6. Add the following fields:

| Field | Type | Example |
|---|---|---|
| `role` | string | `viewer` |
| `email` | string | `friend@gmail.com` |
| `name` | string | `Friend` |

7. Save the document and ask the user to refresh the app.

Supported roles are `admin`, `editor`, and `viewer`.

The Firebase UID, not the email address, is used to authorize access.

**Note:** Firebase project ownership is separate from app membership. Being a Firebase project Owner does not automatically grant access through the Pickle PAE interface.

## Files

| File | Purpose |
|---|---|
| `index.html`, `styles.css` | Application layout and mobile-first styling |
| `pae.js` | PAE calculations and explanations |
| `app.js` | Application UI, game/session management, backups |
| `firebase-auth.js` | Firebase initialization, Google authentication, cloud synchronization, and access handling |
| `firestore.rules` | Firestore access-control rules |
| `sw.js` | PWA service-worker cache |
| `manifest.webmanifest`, `icons/` | PWA installation metadata and icons |
| `tests/pae.test.js` | Automated PAE calculation tests |
| `FIREBASE-SETUP.md` | Additional Firebase configuration instructions |

**Important:** Increment the cache `VERSION` in `sw.js` when deploying changes so installed PWAs receive updated application files.

## Run Locally

No build process is required.

Start a local HTTP server:

```bash
python -m http.server 8000
```

Then open:

http://localhost:8000

Alternatively, use VS Code's Live Server extension.

Firebase Authentication must authorize `localhost` for local Google sign-in.

The application uses the configured Firebase project, so local development can affect shared data. Avoid recording test games against the production database.

To run the scoring tests:

```bash
node --test tests/pae.test.js
```

For scoring demonstrations, open `demo.html` if available. Demo mode uses separate local storage.

## Deployment

The official application is hosted at:

https://whumphries88.github.io/PickleballSimpleScoringApp/

### GitHub Pages

1. Push or merge changes into the repository's `main` branch.
2. GitHub Pages deploys the site from the configured branch and root directory.
3. Wait for the Pages deployment to complete.
4. Refresh the website or installed PWA.

The application uses relative paths and works under the `/PickleballSimpleScoringApp/` subpath.

### Firebase Configuration

Firebase is configured separately from GitHub Pages.

- Google Authentication must be enabled.
- `whumphries88.github.io` must be listed under Firebase Authentication's authorized domains.
- Firestore Security Rules must be published in Firebase Console.
- Users must have membership documents to access shared data.

**Updating `firestore.rules` in GitHub does not automatically deploy those rules to Firebase.** Publish rule changes separately through Firebase Console.

## Data Storage and Backups

Players, games, sessions, and shared scoring settings are synchronized through Cloud Firestore.

Unlike the original localStorage-only version, shared game history is no longer tied to one browser or phone.

The application also supports JSON backups:

- **Download backup:** Export the currently loaded application data.
- **Share backup:** Share the exported data through supported browser sharing options.
- **Import backup to cloud:** Add records from an existing JSON backup without overwriting records with matching IDs. Available to administrators.

Backups are still recommended before major changes or data migrations.

Firestore synchronization requires network connectivity. The PWA may load previously cached application files offline, but cloud synchronization and offline editing are not guaranteed.

## Installing the App

### Android

1. Open the official app in Chrome.
2. Tap **⋮ → Add to Home screen → Install**.
3. Launch Pickle PAE from the home screen.

### iPhone

1. Open the official app in Safari.
2. Tap **Share → Add to Home Screen**.
3. Launch the installed app.

## Development and Contributions

The official source repository is:

https://github.com/whumphries88/PickleballSimpleScoringApp

Changes should be proposed through pull requests.

Before merging changes, verify:

- Existing PAE tests pass.
- Google authentication still works.
- Admin, Editor, and Viewer permissions behave correctly.
- Firestore synchronization works across devices.
- Existing players, games, and historical standings are preserved.
- The PWA cache version is updated when necessary.

The Firebase project and its data are managed independently of GitHub Pages.
