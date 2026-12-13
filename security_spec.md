# LudoVerse Security Specification & Red-Team Spec

## 1. Data Invariants
1. **PII Isolation**: `/users/{userId}` holds private email and user preferences and can only be read or written by the authenticated owner (`request.auth.uid == userId`) or an admin.
2. **Public Leaderboard Safety**: `/publicProfiles/{userId}` stores zero PII (no email/phone) and can only be written by its verified owner.
3. **Match Integrity**: `/matches/{matchId}` requires `ownerUid == request.auth.uid`, `request.auth.uid in participantUids`, bounded arrays (`<= 4`), and immutable `createdAt == request.time`. Matches cannot be updated or deleted by clients once recorded.
4. **Server-Authoritative Gameplay**: All dice rolls, turn advancement, captures, and win detection during live multiplayer happen on the server over authenticated WebSockets; Firestore never accepts raw mid-game client state mutations.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Shadow Field Injection on User Create**: `{ uid, email, ..., isAdmin: true }` -> Rejected by `hasOnly(...)`.
2. **Identity Spoofing on Profile**: Creating `/publicProfiles/victimUid` while signed in as `attackerUid` -> Rejected by `isOwner(userId)` and `data.uid == request.auth.uid`.
3. **Unverified Email Write**: Writing with `email_verified: false` -> Rejected by `isVerifiedUser()`.
4. **PII Scrape Attempt**: Reading `/users/otherUid` while signed in as `attackerUid` -> Rejected by `isOwner(userId)`.
5. **1MB String Poisoning**: Setting `displayName` to a 10,000-character string -> Rejected by `size() <= 32`.
6. **ID Poisoning**: Creating `/matches/invalid$id..` -> Rejected by `isValidId(matchId)`.
7. **Timestamp Forgery**: Creating a match with backdated `createdAt` -> Rejected by `incoming().createdAt == request.time`.
8. **Immutable Field Tampering**: Updating `users/{uid}` to mutate `createdAt` or `uid` -> Rejected by `incoming().createdAt == existing().createdAt` and `affectedKeys().hasOnly(...)`.
9. **Unbounded Array Bomb**: Sending `participantUids` with 20 entries -> Rejected by `size() <= 4`.
10. **Non-Participant Match Spoof**: Recording a match in `/matches/{id}` without `request.auth.uid` in `participantUids` -> Rejected by `request.auth.uid in incoming().participantUids`.
11. **Match History Rewrite**: Updating an existing `/matches/{id}` to change `winnerUid` -> Rejected by `allow update: if false;`.
12. **Blanket List Query**: Listing `/users` or listing `/matches` without filtering by `participantUids` -> Rejected by `allow list` rules.
