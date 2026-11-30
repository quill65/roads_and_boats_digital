# Security Specification & Red-Team Threat Model (Firestore)

## 1. Data Invariants
1. **Creator & Participant Ownership**: Every `/matches/{matchId}` document must originate from an email-verified authenticated user (`creatorUid == request.auth.uid`), with `participantUids` bounded (`<= 8`) and initialized to `[request.auth.uid]`.
2. **Terminal State Locking**: Once a match reaches `status == 'finished'`, no subsequent updates are permitted.
3. **Master Gate on Subcollections**: `/matches/{matchId}/bookmarks/{bookmarkId}` and `/users/{userId}/gameNotes/{noteId}` cannot exist without a valid parent match where `request.auth.uid` is listed in `participantUids`.
4. **Private Map Notes Isolation**: Private planning notes are stored exclusively under `/users/{userId}/gameNotes/{noteId}` and can only be read, listed, created, updated, or deleted when `userId == request.auth.uid` and `ownerUid == request.auth.uid`.
5. **Temporal Integrity**: `createdAt` and `updatedAt` must always equal server `request.time` on creation, and `createdAt` is immutable on updates while `updatedAt == request.time`.
6. **Zero Unfiltered List Queries**: `allow list` on `/matches` strictly verifies `request.auth.uid in resource.data.participantUids`; `allow list` on bookmarks and private notes strictly verifies `resource.data.ownerUid == request.auth.uid` without `get()`/`exists()` inside `allow list`.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Match Create**: `request.auth == null` creating `/matches/ABCD1234` -> Denied (`isVerifiedUser()` fails).
2. **Unverified Email Spoof**: `request.auth != null` with `email_verified: false` creating `/matches/ABCD1234` -> Denied (`email_verified == true` required).
3. **Identity Spoofing on Match Create**: Authenticated user `uid_a` sets `creatorUid: "uid_b"` -> Denied (`incoming().creatorUid == request.auth.uid` fails).
4. **Shadow Ghost Field Injection**: Match create or update includes unexpected field `isAdminOverride: true` -> Denied (`keys().hasOnly(...)` / `affectedKeys().hasOnly(...)` fails).
5. **ID Poisoning**: Document path `matchId` contains spaces or exceeds 128 chars (or differs from `incoming().id`) -> Denied (`isValidId(matchId)` fails).
6. **Creator Hijack Update**: Participant `uid_b` updates `creatorUid` or `createdAt` on `/matches/ABCD1234` -> Denied (`creatorUid == existing().creatorUid`, `createdAt == existing().createdAt`).
7. **Post-Finish Mutation (Terminal State Bypass)**: Updating `gameSnapshot` or `round` when `existing().status == 'finished'` -> Denied (`existing().status != 'finished'`).
8. **Client Timestamp Forgery**: Setting `updatedAt` or `createdAt` to a client clock timestamp instead of `serverTimestamp()` -> Denied (`== request.time` fails).
9. **Solo Match Intrusion**: Non-participant `uid_b` attempts to join a match where `existing().isSolitaire == true` -> Denied (`!existing().isSolitaire` fails).
10. **Cross-Player Private Note Read**: User `uid_b` tries `get` or `list` on `/users/uid_a/gameNotes/...` -> Denied (`userId == request.auth.uid` fails).
11. **Orphan Bookmark Creation**: Creating `/matches/NONEXISTENT/bookmarks/bm_1` without a valid parent match -> Denied (Master Gate `isMatchParticipant(matchId)` fails).
12. **Unbounded String / Array Poisoning**: Passing `name` > 80 chars, `text` > 240 chars, or `participantUids` > 8 items -> Denied (type & `.size()` checks in `isValidMatch` / `isValidPrivateMapNote`).
