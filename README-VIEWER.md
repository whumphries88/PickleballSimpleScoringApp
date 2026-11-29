# Viewer role patch (development source snapshot)

This package was built from the previously supplied Firebase-integrated ZIP plus the session-picker app.js patch and cleaned firebase-auth.js. It was **not** checked against the latest live GitHub commit (GitHub was unreachable). Review differences before uploading, particularly app.js and firebase-auth.js, to avoid reverting later edits.

Files to update in the repository root: `app.js`, `firebase-auth.js`, `styles.css`, `sw.js`, `firestore.rules`.

1. Have Billy review the changes in a PR to the original repo. Do not deploy until Firestore rules are prepared.
2. In Firebase Console > Firestore Database > Rules, paste the included `firestore.rules` and publish. The GitHub copy does not automatically deploy rules.
3. Merge the app changes after rules are live. Verify an admin/editor can still record a game and a viewer can view players, history, standings, but cannot edit.
4. To approve a viewer, have them sign in once, find their UID under Firebase Authentication > Users, then add `groups/pickle-pae/members/<UID>` with `role: viewer`, `email`, and `name`.

The Firestore rules enforce read-only data access for viewers. The UI also hides editing controls, and the application prevents viewer-initiated mutation actions. Browser sign-in remains open to Google accounts, but only approved members may read the shared data.

Local checks: `node --check app.js`, `node --check firebase-auth.js`, and nine existing PAE tests passed. **Not tested**: live Firebase integration, Firebase Rules emulator, mobile PWA or full UI automation.
