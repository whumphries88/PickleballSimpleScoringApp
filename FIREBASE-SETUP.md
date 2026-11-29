# Pickle PAE — Firebase development integration

This ZIP is a development build, not a production-ready release. It uses Firebase project `pickle-pae-dev` and GitHub Pages without npm. It does **not** modify your friend's repository or migrate any real data automatically.

## Before deploying

1. In Firebase Authentication enable Google sign-in and authorize `mlipouski.github.io` (hostname only).
2. In Firestore **Rules**, paste `firestore.rules` and publish. The database denies access until a membership record exists.
3. Sign in to the deployed app. The screen will show your Firebase **UID**. In Firebase Console > Firestore Database > Data, manually create collection `groups`, document `pickle-pae`, subcollection `members`, document **your UID**. Add string field `role` = `admin`. This is the one-time admin bootstrap; never add a public self-registration rule.
4. Reload the app. Once approved, the interface shows the shared cloud dataset (initially empty).
5. For a friend, let them sign in once and send you their UID; create `groups/pickle-pae/members/<their UID>` with string `role` = `editor`. Reload their app. Do not use their email address as the document ID.
6. Deploy only to your fork, not the original repository. Keep a separate production Firebase project later.

## Upload to your fork

Create a feature branch, copy these files into the fork, commit, and merge into **your fork's** `main` to trigger its GitHub Pages deployment. Do not replace the repo with a ZIP containing a nested top-level directory. Verify service-worker `v20` is loaded; on mobile, fully close/reopen the PWA if it shows a stale copy.

## Test plan

1. Verify an unsigned user sees a sign-in gate rather than stale local games.
2. Sign in with an approved account and create two players and a game. Verify Firestore `groups/pickle-pae/players`, `sessions`, `games` documents exist.
3. Sign in on a second device as another approved user. Verify scores update on both screens without refresh.
4. Sign in with an unapproved Google account. Verify access is denied. Test direct Firestore reads/writes with the Firebase Emulator Suite before production deployment.
5. Edit a rating and confirm historical game rating snapshots remain unchanged.
6. Verify export backup from the original app before importing any real records.

## Importing historical localStorage records

On the original phone, open the original app > Settings > Download backup. Keep the original JSON in a safe place. **Do not clear browser data.**

On the development fork, sign in as an `admin`, then select **Import backup to cloud** above the app. The importer validates the backup with the existing `normalize()` function, previews counts and ID collisions, and adds only missing players/sessions/games. It never overwrites existing IDs, deletes documents, or replaces shared settings. Repeat imports are safe with respect to IDs, but an import interrupted midway can leave a partial set of new documents; retry to finish.

After importing, check game counts, player ratings, dates, and PAE standings against the original app. Set shared scoring settings manually to match the old app before comparing standings. The cloud importer is intentionally additive and does not import device-specific UI state.

## Known limitations — review before production

- Browser Firestore writes require connectivity; this build does not enable persistent offline write queues. Use it online for score entry.
- Simultaneous edits of the **same** game or player are last-writer-wins. Different documents are written independently. Do not edit the same game on two devices concurrently.
- Firestore rules validate top-level fields and membership, but need more extensive nested schema and deletion-policy tests before exposing this as a production service.
- Live Firebase integration, cross-browser Google popup behavior, security emulator tests, and PWA offline behavior **have not been run** in this environment. Only local syntax and existing PAE tests were checked.
- The previous local backup importer remains available for local-only data but is blocked from replacing the in-memory cloud dataset when cloud-connected. Use the **Import backup to cloud** button instead.
- Admin management is through the Firebase Console; there is no in-app invite interface.
- Firebase API configuration is public client configuration, not an administrator secret. Never commit service-account credentials.

## Verification commands

`node --test tests/pae.test.js`

`node --check app.js && node --check firebase-auth.js`
