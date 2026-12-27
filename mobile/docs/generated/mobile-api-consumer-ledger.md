<!--
Copyright © 2024–2026 Jasper Ford
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# Mobile API Consumer Ledger

Last reviewed: 2026-12-27

> GENERATED FILE — do not edit by hand.
> Regenerate with `npm run api:ledger` from `mobile/`.

Every Laravel endpoint the Expo client calls, and whether the API still exposes it.
The Jest suite mocks the HTTP client, so it cannot detect a renamed or deleted route.
This ledger is the compensating control.

Verified against: `docs/generated/laravel-api-route-inventory.json (2427 distinct API paths)`

> Not verified against `openapi.json`. That file documents only a subset of the
> application routes and has produced false drift findings for working endpoints.

| Measure | Count |
| --- | --- |
| API modules read | 71 |
| Call sites | 843 |
| Distinct method + endpoint pairs | 678 |
| Verified against openapi.json | 678 |
| **Missing from Laravel routes** | **0** |
| **Method mismatch** | **0** |
| Dynamic, not verifiable | 107 |
| Inline `fetch()` bypassing the client | 0 |

## Not verifiable (endpoint assembled at runtime)

These are not failures. They are the honest edge of what static reading can prove,
and the places a contract test earns the most.

| Location | Method | Reason |
| --- | --- | --- |
| eventCommunications.ts:158 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventCommunications.ts:170 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventCommunications.ts:180 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventCommunications.ts:190 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventCommunications.ts:204 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventCommunications.ts:218 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventCommunications.ts:232 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventCommunications.ts:245 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventOfflineCheckin.ts:240 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventOfflineCheckin.ts:247 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventOfflineCheckin.ts:255 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventOfflineCheckin.ts:269 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventOfflineCheckin.ts:281 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventOfflineCheckin.ts:293 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventOfflineCheckin.ts:307 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventOfflineCheckin.ts:320 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventOfflineCheckin.ts:331 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventOfflineCheckin.ts:371 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventOfflineCheckin.ts:380 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventOfflineCheckin.ts:399 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventOfflineCheckin.ts:419 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventOfflineCheckin.ts:429 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventOfflineCheckin.ts:440 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:212 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:220 | PUT | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:230 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:289 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:306 | PUT | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:307 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:338 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:364 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:384 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:402 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:450 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:464 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:480 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:493 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:505 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:523 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:544 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:566 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:593 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:622 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:646 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:660 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:684 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventRegistration.ts:711 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventSafety.ts:138 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventSafety.ts:148 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventSafety.ts:160 | DELETE | variable "endpoint" is assigned more than one endpoint in this module |
| eventSafetyManagement.ts:68 | PUT | variable "endpoint" is assigned more than one endpoint in this module |
| eventSafetyManagement.ts:74 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventSafetyManagement.ts:80 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventTemplates.ts:165 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventTemplates.ts:173 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventTemplates.ts:182 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventTemplates.ts:192 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventTemplates.ts:237 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventTemplates.ts:251 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventTickets.ts:138 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| eventTickets.ts:149 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| eventTickets.ts:161 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:982 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1136 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1156 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1169 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1181 | PUT | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1194 | DELETE | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1208 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1230 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1253 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1264 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1282 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1295 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1318 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1324 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1340 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1356 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1367 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1373 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1379 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1385 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1397 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1407 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1422 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1439 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1445 | PUT | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1454 | PUT | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1463 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1474 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1485 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1513 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| events.ts:1567 | POST | endpoint literal nests a template inside an interpolation and could not be resolved statically |
| feed.ts:349 | GET | variable "path" is not a literal endpoint in this module |
| ideation.ts:250 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| ideation.ts:251 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| ideation.ts:281 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| ideation.ts:282 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| ideation.ts:299 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| ideation.ts:300 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| ideation.ts:413 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| ideation.ts:414 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| ideation.ts:488 | POST | variable "endpoint" is assigned more than one endpoint in this module |
| marketplace.ts:768 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| marketplace.ts:769 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| marketplace.ts:1096 | GET | variable "endpoint" is assigned more than one endpoint in this module |
| marketplace.ts:1097 | GET | variable "endpoint" is assigned more than one endpoint in this module |

## Verified endpoints

| Method | Endpoint | Call sites |
| --- | --- | --- |
| POST | `/api/ai/chat` | chat.ts:86 |
| POST | `/api/ai/chat/feedback` | chat.ts:131 |
| GET | `/api/ai/chat/starters` | chat.ts:121 |
| GET | `/api/ai/conversations/{param}` | chat.ts:117 |
| POST | `/api/auth/forgot-password` | auth.ts:293 |
| POST | `/api/auth/login` | auth.ts:267 |
| POST | `/api/auth/logout` | auth.ts:432 |
| POST | `/api/auth/refresh-token` | auth.ts:446 |
| POST | `/api/auth/resend-verification-by-email` | auth.ts:366 |
| POST | `/api/auth/reset-password` | auth.ts:309 |
| POST | `/api/auth/verify-email` | auth.ts:335 |
| POST | `/api/totp/verify` | auth.ts:170 |
| POST | `/api/v2/appreciations` | appreciations.ts:70 |
| POST | `/api/v2/appreciations/{param}/react` | appreciations.ts:80 |
| POST | `/api/v2/auth/2fa/setup` | auth.ts:157, twoFactor.ts:77 |
| GET | `/api/v2/auth/2fa/status` | twoFactor.ts:60 |
| POST | `/api/v2/auth/2fa/verify` | auth.ts:164, twoFactor.ts:87 |
| POST | `/api/v2/auth/register` | auth.ts:282 |
| GET | `/api/v2/auth/registration-info` | auth.ts:394 |
| POST | `/api/v2/auth/validate-invite` | auth.ts:406 |
| GET | `/api/v2/blog` | blog.ts:43 |
| GET | `/api/v2/blog/{param}` | blog.ts:54 |
| GET | `/api/v2/blog/categories` | blog.ts:63 |
| POST | `/api/v2/bookmarks` | feed.ts:462 |
| GET | `/api/v2/categories` | exchanges.ts:239 |
| GET | `/api/v2/clubs` | clubs.ts:31 |
| GET | `/api/v2/comments` | comments.ts:75, exchanges.ts:294 |
| POST | `/api/v2/comments` | comments.ts:87, exchanges.ts:301 |
| DELETE | `/api/v2/comments/{param}` | comments.ts:107 |
| PUT | `/api/v2/comments/{param}` | comments.ts:99 |
| POST | `/api/v2/comments/{param}/reactions` | comments.ts:114 |
| GET | `/api/v2/community/this-month` | community.ts:26 |
| GET | `/api/v2/connections` | connections.ts:65 |
| DELETE | `/api/v2/connections/{param}` | connections.ts:95 |
| POST | `/api/v2/connections/{param}/accept` | connections.ts:85 |
| POST | `/api/v2/connections/{param}/decline` | connections.ts:90 |
| GET | `/api/v2/connections/pending` | connections.ts:70 |
| POST | `/api/v2/connections/request` | connections.ts:80 |
| GET | `/api/v2/connections/status/{param}` | connections.ts:75 |
| POST | `/api/v2/contact` | staticPages.ts:134 |
| GET | `/api/v2/coupons` | marketplace.ts:1453 |
| GET | `/api/v2/coupons/{param}` | marketplace.ts:1457 |
| POST | `/api/v2/coupons/{param}/qr` | marketplace.ts:1461 |
| POST | `/api/v2/coupons/redeem-qr` | marketplace.ts:1465 |
| POST | `/api/v2/coupons/validate` | marketplace.ts:1116 |
| GET | `/api/v2/courses` | courses.ts:247 |
| POST | `/api/v2/courses` | courses.ts:349, courses.ts:350 |
| GET | `/api/v2/courses/{param}` | courses.ts:259 |
| PUT | `/api/v2/courses/{param}` | courses.ts:358 |
| GET | `/api/v2/courses/{param}/analytics` | courses.ts:535 |
| GET | `/api/v2/courses/{param}/certificate` | courses.ts:544 |
| GET | `/api/v2/courses/{param}/cohorts` | courses.ts:463 |
| POST | `/api/v2/courses/{param}/cohorts` | courses.ts:467, courses.ts:468 |
| POST | `/api/v2/courses/{param}/enroll` | courses.ts:271 |
| GET | `/api/v2/courses/{param}/grading` | courses.ts:519 |
| POST | `/api/v2/courses/{param}/lessons` | courses.ts:410, courses.ts:411 |
| DELETE | `/api/v2/courses/{param}/lessons/{param}` | courses.ts:430 |
| PUT | `/api/v2/courses/{param}/lessons/{param}` | courses.ts:423 |
| POST | `/api/v2/courses/{param}/lessons/{param}/complete` | courses.ts:286 |
| GET | `/api/v2/courses/{param}/progress` | courses.ts:267 |
| POST | `/api/v2/courses/{param}/publish` | courses.ts:362 |
| POST | `/api/v2/courses/{param}/quizzes` | courses.ts:436, courses.ts:437 |
| POST | `/api/v2/courses/{param}/quizzes/{param}/questions` | courses.ts:451, courses.ts:455 |
| POST | `/api/v2/courses/{param}/sections` | courses.ts:370, courses.ts:371 |
| DELETE | `/api/v2/courses/{param}/sections/{param}` | courses.ts:404 |
| PUT | `/api/v2/courses/{param}/sections/{param}` | courses.ts:383 |
| PUT | `/api/v2/courses/{param}/sections/{param}/lessons/reorder` | courses.ts:398 |
| PUT | `/api/v2/courses/{param}/sections/reorder` | courses.ts:392 |
| POST | `/api/v2/courses/{param}/unpublish` | courses.ts:366 |
| POST | `/api/v2/courses/attempts/{param}/grade` | courses.ts:527 |
| GET | `/api/v2/courses/categories` | courses.ts:340 |
| GET | `/api/v2/courses/mine` | courses.ts:345 |
| GET | `/api/v2/courses/quizzes/{param}` | courses.ts:311 |
| POST | `/api/v2/courses/quizzes/{param}/attempt` | courses.ts:328 |
| GET | `/api/v2/donations/{param}/receipt` | donations.ts:50 |
| DELETE | `/api/v2/events/{param}` | events.ts:1500 |
| PUT | `/api/v2/events/{param}/agenda/order` | eventAgendaManagement.ts:79 |
| POST | `/api/v2/events/{param}/agenda/sessions` | eventAgendaManagement.ts:52 |
| PUT | `/api/v2/events/{param}/agenda/sessions/{param}` | eventAgendaManagement.ts:59 |
| POST | `/api/v2/events/{param}/agenda/sessions/{param}/cancel` | eventAgendaManagement.ts:69 |
| GET | `/api/v2/events/{param}/analytics` | eventAnalytics.ts:120 |
| POST | `/api/v2/events/{param}/cancel` | events.ts:1495 |
| GET | `/api/v2/events/{param}/federation-status` | eventFederation.ts:44 |
| PUT | `/api/v2/events/{param}/image-description` | events.ts:1505 |
| GET | `/api/v2/events/{param}/lifecycle-history` | eventLifecycleHistory.ts:62 |
| GET | `/api/v2/events/{param}/people` | eventPeople.ts:116 |
| GET | `/api/v2/events/{param}/people/{param}/history` | eventPeople.ts:66 |
| POST | `/api/v2/events/{param}/people/bulk` | eventPeople.ts:173 |
| DELETE | `/api/v2/events/{param}/rsvp` | events.ts:1146 |
| GET | `/api/v2/events/{param}/safety/reviews` | eventSafetyManagement.ts:84, eventSafetyManagement.ts:95 |
| POST | `/api/v2/events/{param}/safety/reviews` | eventSafetyManagement.ts:101 |
| DELETE | `/api/v2/events/{param}/safety/reviews/{param}` | eventSafetyManagement.ts:106 |
| GET | `/api/v2/events/{param}/staff` | eventStaff.ts:57 |
| POST | `/api/v2/events/{param}/staff` | eventStaff.ts:85 |
| DELETE | `/api/v2/events/{param}/staff/{param}` | eventStaff.ts:92 |
| DELETE | `/api/v2/events/{param}/waitlist` | events.ts:1287 |
| GET | `/api/v2/events/{param}/waitlist` | events.ts:1269 |
| GET | `/api/v2/exchanges` | exchangeRequests.ts:114 |
| POST | `/api/v2/exchanges` | client.ts:829, exchanges.ts:268 |
| DELETE | `/api/v2/exchanges/{param}` | exchangeRequests.ts:209 |
| GET | `/api/v2/exchanges/{param}` | exchangeRequests.ts:122 |
| POST | `/api/v2/exchanges/{param}/accept` | exchangeRequests.ts:141 |
| POST | `/api/v2/exchanges/{param}/complete` | exchangeRequests.ts:161 |
| POST | `/api/v2/exchanges/{param}/confirm` | exchangeRequests.ts:177 |
| POST | `/api/v2/exchanges/{param}/decline` | exchangeRequests.ts:149 |
| POST | `/api/v2/exchanges/{param}/dispute` | exchangeRequests.ts:239 |
| POST | `/api/v2/exchanges/{param}/start` | exchangeRequests.ts:156 |
| GET | `/api/v2/exchanges/check` | exchanges.ts:263 |
| GET | `/api/v2/exchanges/config` | exchanges.ts:258 |
| GET | `/api/v2/exchanges/needs-attention-count` | exchangeRequests.ts:134 |
| GET | `/api/v2/explore` | explore.ts:189 |
| GET | `/api/v2/federation/activity` | federation.ts:277 |
| GET | `/api/v2/federation/connections` | federation.ts:395 |
| POST | `/api/v2/federation/connections` | federation.ts:415 |
| DELETE | `/api/v2/federation/connections/{param}` | federation.ts:407 |
| POST | `/api/v2/federation/connections/{param}/accept` | federation.ts:399 |
| POST | `/api/v2/federation/connections/{param}/reject` | federation.ts:403 |
| GET | `/api/v2/federation/connections/status/{param}/{param}` | federation.ts:411 |
| GET | `/api/v2/federation/events` | federation.ts:316 |
| GET | `/api/v2/federation/groups` | federation.ts:312 |
| GET | `/api/v2/federation/listings` | federation.ts:308 |
| GET | `/api/v2/federation/members` | federation.ts:288 |
| GET | `/api/v2/federation/members/{param}` | federation.ts:296 |
| GET | `/api/v2/federation/members/{param}/reviews` | federation.ts:304 |
| GET | `/api/v2/federation/messages` | federation.ts:320 |
| POST | `/api/v2/federation/messages` | federation.ts:330 |
| POST | `/api/v2/federation/messages/{param}/mark-read` | federation.ts:350 |
| POST | `/api/v2/federation/messages/{param}/translate` | federation.ts:358 |
| POST | `/api/v2/federation/messages/mark-read-batch` | federation.ts:354 |
| POST | `/api/v2/federation/opt-in` | federation.ts:342 |
| POST | `/api/v2/federation/opt-out` | federation.ts:346 |
| GET | `/api/v2/federation/partners` | federation.ts:251 |
| GET | `/api/v2/federation/partners/{param}` | federation.ts:284 |
| GET | `/api/v2/federation/settings` | federation.ts:364 |
| PUT | `/api/v2/federation/settings` | federation.ts:368 |
| POST | `/api/v2/federation/setup` | federation.ts:372 |
| GET | `/api/v2/federation/status` | federation.ts:258, federation.ts:273 |
| POST | `/api/v2/federation/transactions` | federation.ts:338 |
| GET | `/api/v2/feed` | feed.ts:340 |
| GET | `/api/v2/feed/hashtags/{param}` | feed.ts:371 |
| GET | `/api/v2/feed/hashtags/search` | feed.ts:359 |
| GET | `/api/v2/feed/hashtags/trending` | feed.ts:353 |
| POST | `/api/v2/feed/like` | exchanges.ts:287, feed.ts:448 |
| GET | `/api/v2/feed/polls/{param}` | feed.ts:472 |
| POST | `/api/v2/feed/polls/{param}/vote` | feed.ts:479 |
| POST | `/api/v2/feed/posts` | feed.ts:541, feed.ts:542 |
| POST | `/api/v2/feed/posts/{param}/hide` | feedModeration.ts:59 |
| POST | `/api/v2/feed/posts/{param}/not-interested` | feedModeration.ts:70 |
| POST | `/api/v2/feed/posts/{param}/report` | feedModeration.ts:86 |
| POST | `/api/v2/feed/users/{param}/mute` | feedModeration.ts:94 |
| GET | `/api/v2/gamification/badges` | gamification.ts:195, gamification.ts:197 |
| GET | `/api/v2/gamification/challenges` | gamification.ts:262 |
| POST | `/api/v2/gamification/challenges/{param}/claim` | gamification.ts:270 |
| GET | `/api/v2/gamification/collections` | gamification.ts:278 |
| GET | `/api/v2/gamification/daily-reward` | gamification.ts:246 |
| POST | `/api/v2/gamification/daily-reward` | gamification.ts:254 |
| GET | `/api/v2/gamification/leaderboard` | gamification.ts:224 |
| GET | `/api/v2/gamification/nexus-score` | gamification.ts:236, gamification.ts:238 |
| GET | `/api/v2/gamification/profile` | gamification.ts:184, gamification.ts:186 |
| GET | `/api/v2/gamification/shop` | gamification.ts:286 |
| POST | `/api/v2/gamification/shop/purchase` | gamification.ts:294 |
| PUT | `/api/v2/gamification/showcase` | gamification.ts:305 |
| GET | `/api/v2/goals` | goals.ts:131 |
| POST | `/api/v2/goals` | goals.ts:150, goals.ts:151 |
| GET | `/api/v2/goals/{param}` | goals.ts:135 |
| PUT | `/api/v2/goals/{param}` | goals.ts:181 |
| POST | `/api/v2/goals/{param}/complete` | goals.ts:185 |
| GET | `/api/v2/goals/{param}/history` | goals.ts:202 |
| GET | `/api/v2/goals/{param}/insights` | goals.ts:206 |
| POST | `/api/v2/goals/{param}/progress` | goals.ts:194 |
| DELETE | `/api/v2/goals/{param}/reminder` | goals.ts:218 |
| GET | `/api/v2/goals/{param}/reminder` | goals.ts:210 |
| PUT | `/api/v2/goals/{param}/reminder` | goals.ts:214 |
| POST | `/api/v2/goals/from-template/{param}` | goals.ts:167, goals.ts:168 |
| GET | `/api/v2/goals/templates` | goals.ts:159 |
| GET | `/api/v2/goals/templates/categories` | goals.ts:163 |
| DELETE | `/api/v2/group-chatroom-messages/{param}` | groups.ts:921 |
| DELETE | `/api/v2/group-chatrooms/{param}` | groups.ts:896 |
| GET | `/api/v2/group-chatrooms/{param}/messages` | groups.ts:905 |
| POST | `/api/v2/group-chatrooms/{param}/messages` | groups.ts:913 |
| GET | `/api/v2/group-exchanges` | groupExchanges.ts:168 |
| POST | `/api/v2/group-exchanges` | groupExchanges.ts:177, groupExchanges.ts:182 |
| DELETE | `/api/v2/group-exchanges/{param}` | groupExchanges.ts:199 |
| GET | `/api/v2/group-exchanges/{param}` | groupExchanges.ts:172 |
| POST | `/api/v2/group-exchanges/{param}/complete` | groupExchanges.ts:190 |
| POST | `/api/v2/group-exchanges/{param}/confirm` | groupExchanges.ts:186 |
| POST | `/api/v2/group-exchanges/{param}/decline` | groupExchanges.ts:195 |
| POST | `/api/v2/group-exchanges/{param}/participants` | groupExchanges.ts:225 |
| DELETE | `/api/v2/group-exchanges/{param}/participants/{param}` | groupExchanges.ts:230 |
| POST | `/api/v2/group-exchanges/{param}/start` | groupExchanges.ts:213 |
| POST | `/api/v2/group-exchanges/preview` | groupExchanges.ts:204 |
| GET | `/api/v2/group-templates` | groups.ts:719 |
| GET | `/api/v2/groups` | groups.ts:597, volunteeringVolunteer.ts:556 |
| POST | `/api/v2/groups` | groups.ts:706, groups.ts:711 |
| DELETE | `/api/v2/groups/{param}` | groups.ts:1468 |
| GET | `/api/v2/groups/{param}` | groups.ts:604 |
| PUT | `/api/v2/groups/{param}` | groups.ts:715 |
| GET | `/api/v2/groups/{param}/analytics` | groups.ts:1199 |
| GET | `/api/v2/groups/{param}/analytics/comparative` | groups.ts:1211 |
| GET | `/api/v2/groups/{param}/analytics/retention` | groups.ts:1205 |
| GET | `/api/v2/groups/{param}/announcements` | groups.ts:1122 |
| POST | `/api/v2/groups/{param}/announcements` | groups.ts:1417, groups.ts:1422 |
| DELETE | `/api/v2/groups/{param}/announcements/{param}` | groups.ts:1440 |
| PUT | `/api/v2/groups/{param}/announcements/{param}` | groups.ts:1433 |
| POST | `/api/v2/groups/{param}/answers/{param}/accept` | groups.ts:1269 |
| GET | `/api/v2/groups/{param}/challenges` | groups.ts:940 |
| POST | `/api/v2/groups/{param}/challenges` | groups.ts:955 |
| DELETE | `/api/v2/groups/{param}/challenges/{param}` | groups.ts:966 |
| GET | `/api/v2/groups/{param}/chatrooms` | groups.ts:880 |
| POST | `/api/v2/groups/{param}/chatrooms` | groups.ts:888 |
| DELETE | `/api/v2/groups/{param}/chatrooms/{param}/pin/{param}` | groups.ts:936 |
| POST | `/api/v2/groups/{param}/chatrooms/{param}/pin/{param}` | groups.ts:932 |
| GET | `/api/v2/groups/{param}/chatrooms/{param}/pinned` | groups.ts:928 |
| GET | `/api/v2/groups/{param}/discussions` | groups.ts:1090 |
| POST | `/api/v2/groups/{param}/discussions` | groups.ts:1375, groups.ts:1380 |
| GET | `/api/v2/groups/{param}/discussions/{param}` | groups.ts:1107 |
| POST | `/api/v2/groups/{param}/discussions/{param}/messages` | groups.ts:1397, groups.ts:1402 |
| GET | `/api/v2/groups/{param}/files` | groups.ts:1134 |
| POST | `/api/v2/groups/{param}/files` | groups.ts:1149 |
| DELETE | `/api/v2/groups/{param}/files/{param}` | groups.ts:1138 |
| DELETE | `/api/v2/groups/{param}/image` | groups.ts:858 |
| POST | `/api/v2/groups/{param}/image` | groups.ts:845 |
| PUT | `/api/v2/groups/{param}/image-description` | groups.ts:862 |
| GET | `/api/v2/groups/{param}/invites` | groups.ts:1548 |
| DELETE | `/api/v2/groups/{param}/invites/{param}` | groups.ts:1579 |
| POST | `/api/v2/groups/{param}/invites/email` | groups.ts:1569 |
| POST | `/api/v2/groups/{param}/invites/link` | groups.ts:1556 |
| POST | `/api/v2/groups/{param}/join` | groups.ts:1463 |
| GET | `/api/v2/groups/{param}/media` | groups.ts:1170 |
| POST | `/api/v2/groups/{param}/media` | groups.ts:1184 |
| DELETE | `/api/v2/groups/{param}/media/{param}` | groups.ts:1174 |
| GET | `/api/v2/groups/{param}/members` | groups.ts:876 |
| DELETE | `/api/v2/groups/{param}/members/{param}` | groups.ts:1078 |
| PUT | `/api/v2/groups/{param}/members/{param}` | groups.ts:1073 |
| DELETE | `/api/v2/groups/{param}/membership` | groups.ts:1475 |
| GET | `/api/v2/groups/{param}/notification-prefs` | groups.ts:679 |
| PUT | `/api/v2/groups/{param}/notification-prefs` | groups.ts:691 |
| POST | `/api/v2/groups/{param}/qa/vote` | groups.ts:1265 |
| GET | `/api/v2/groups/{param}/questions` | groups.ts:1224 |
| POST | `/api/v2/groups/{param}/questions` | groups.ts:1237, groups.ts:1242 |
| GET | `/api/v2/groups/{param}/questions/{param}` | groups.ts:1228 |
| POST | `/api/v2/groups/{param}/questions/{param}/answers` | groups.ts:1253, groups.ts:1258 |
| GET | `/api/v2/groups/{param}/requests` | groups.ts:1035 |
| POST | `/api/v2/groups/{param}/requests/{param}` | groups.ts:1053, groups.ts:1055 |
| GET | `/api/v2/groups/{param}/scheduled-posts` | groups.ts:972 |
| POST | `/api/v2/groups/{param}/scheduled-posts` | groups.ts:987 |
| DELETE | `/api/v2/groups/{param}/scheduled-posts/{param}` | groups.ts:995 |
| GET | `/api/v2/groups/{param}/task-stats` | groups.ts:1327 |
| GET | `/api/v2/groups/{param}/tasks` | groups.ts:1323 |
| POST | `/api/v2/groups/{param}/tasks` | groups.ts:1347, groups.ts:1352 |
| GET | `/api/v2/groups/{param}/welcome` | groups.ts:999 |
| PUT | `/api/v2/groups/{param}/welcome` | groups.ts:1003 |
| GET | `/api/v2/groups/{param}/wiki` | groups.ts:1276 |
| POST | `/api/v2/groups/{param}/wiki` | groups.ts:1289, groups.ts:1294 |
| DELETE | `/api/v2/groups/{param}/wiki/{param}` | groups.ts:1306 |
| GET | `/api/v2/groups/{param}/wiki/{param}` | groups.ts:1280 |
| PUT | `/api/v2/groups/{param}/wiki/{param}` | groups.ts:1302 |
| GET | `/api/v2/groups/{param}/wiki/{param}/revisions` | groups.ts:1310 |
| GET | `/api/v2/groups/form-capabilities` | groups.ts:661 |
| GET | `/api/v2/groups/invite/{param}` | groups.ts:1583 |
| POST | `/api/v2/groups/invite/{param}/accept` | groups.ts:1588 |
| GET | `/api/v2/help/faqs` | help.ts:49 |
| GET | `/api/v2/ideation-campaigns` | ideation.ts:448 |
| GET | `/api/v2/ideation-campaigns/{param}` | ideation.ts:453 |
| POST | `/api/v2/ideation-campaigns/{param}/challenges` | ideation.ts:379 |
| GET | `/api/v2/ideation-categories` | ideation.ts:235 |
| GET | `/api/v2/ideation-challenges` | ideation.ts:230 |
| DELETE | `/api/v2/ideation-challenges/{param}` | ideation.ts:375 |
| GET | `/api/v2/ideation-challenges/{param}` | ideation.ts:240 |
| PUT | `/api/v2/ideation-challenges/{param}` | ideation.ts:259 |
| POST | `/api/v2/ideation-challenges/{param}/duplicate` | ideation.ts:371 |
| POST | `/api/v2/ideation-challenges/{param}/favorite` | ideation.ts:363 |
| GET | `/api/v2/ideation-challenges/{param}/ideas` | ideation.ts:270 |
| GET | `/api/v2/ideation-challenges/{param}/ideas/drafts` | ideation.ts:317 |
| GET | `/api/v2/ideation-challenges/{param}/outcome` | ideation.ts:384 |
| PUT | `/api/v2/ideation-challenges/{param}/outcome` | ideation.ts:392 |
| PUT | `/api/v2/ideation-challenges/{param}/status` | ideation.ts:367 |
| GET | `/api/v2/ideation-challenges/{param}/team-links` | ideation.ts:358 |
| DELETE | `/api/v2/ideation-comments/{param}` | ideation.ts:435 |
| DELETE | `/api/v2/ideation-ideas/{param}` | ideation.ts:430 |
| GET | `/api/v2/ideation-ideas/{param}` | ideation.ts:308 |
| PUT | `/api/v2/ideation-ideas/{param}` | ideation.ts:312 |
| GET | `/api/v2/ideation-ideas/{param}/comments` | ideation.ts:406 |
| POST | `/api/v2/ideation-ideas/{param}/convert-to-group` | ideation.ts:354 |
| PUT | `/api/v2/ideation-ideas/{param}/draft` | ideation.ts:321 |
| DELETE | `/api/v2/ideation-ideas/{param}/image` | ideation.ts:334 |
| POST | `/api/v2/ideation-ideas/{param}/media` | ideation.ts:342 |
| PUT | `/api/v2/ideation-ideas/{param}/status` | ideation.ts:326 |
| DELETE | `/api/v2/ideation-media/{param}` | ideation.ts:346 |
| GET | `/api/v2/ideation-outcomes/dashboard` | ideation.ts:467 |
| GET | `/api/v2/ideation-tags/popular` | ideation.ts:396 |
| GET | `/api/v2/ideation-templates` | ideation.ts:400 |
| POST | `/api/v2/identity/create-payment` | verification.ts:112 |
| POST | `/api/v2/identity/save-dob` | verification.ts:102 |
| POST | `/api/v2/identity/start` | verification.ts:108 |
| GET | `/api/v2/identity/status` | verification.ts:98 |
| GET | `/api/v2/jobs` | jobs.ts:297 |
| POST | `/api/v2/jobs` | jobs.ts:308, jobs.ts:312 |
| DELETE | `/api/v2/jobs/{param}` | jobs.ts:339 |
| GET | `/api/v2/jobs/{param}` | jobs.ts:346 |
| PUT | `/api/v2/jobs/{param}` | jobs.ts:316, jobs.ts:320 |
| GET | `/api/v2/jobs/{param}/analytics` | jobs.ts:354 |
| GET | `/api/v2/jobs/{param}/applications` | jobs.ts:350 |
| POST | `/api/v2/jobs/{param}/apply` | jobs.ts:416, jobs.ts:437 |
| GET | `/api/v2/jobs/{param}/predictions` | jobs.ts:358 |
| POST | `/api/v2/jobs/{param}/renew` | jobs.ts:334 |
| DELETE | `/api/v2/jobs/{param}/save` | jobs.ts:453 |
| POST | `/api/v2/jobs/{param}/save` | jobs.ts:446 |
| GET | `/api/v2/jobs/alerts` | jobs.ts:500 |
| POST | `/api/v2/jobs/alerts` | jobs.ts:508, jobs.ts:512 |
| DELETE | `/api/v2/jobs/alerts/{param}` | jobs.ts:519 |
| PUT | `/api/v2/jobs/alerts/{param}/resubscribe` | jobs.ts:533 |
| PUT | `/api/v2/jobs/alerts/{param}/unsubscribe` | jobs.ts:526 |
| PUT | `/api/v2/jobs/applications/{param}` | jobs.ts:365, jobs.ts:401 |
| GET | `/api/v2/jobs/applications/{param}/history` | jobs.ts:397 |
| POST | `/api/v2/jobs/applications/{param}/interview` | jobs.ts:375 |
| POST | `/api/v2/jobs/applications/{param}/offer` | jobs.ts:389 |
| POST | `/api/v2/jobs/generate-description` | jobs.ts:329 |
| DELETE | `/api/v2/jobs/interviews/{param}` | jobs.ts:379 |
| PUT | `/api/v2/jobs/interviews/{param}/accept` | jobs.ts:561 |
| GET | `/api/v2/jobs/interviews/{param}/calendar-links` | jobs.ts:549 |
| PUT | `/api/v2/jobs/interviews/{param}/decline` | jobs.ts:572 |
| GET | `/api/v2/jobs/my-applications` | jobs.ts:474 |
| GET | `/api/v2/jobs/my-interviews` | jobs.ts:540 |
| GET | `/api/v2/jobs/my-offers` | jobs.ts:579 |
| GET | `/api/v2/jobs/my-postings` | jobs.ts:493 |
| DELETE | `/api/v2/jobs/offers/{param}` | jobs.ts:393 |
| PUT | `/api/v2/jobs/offers/{param}/accept` | jobs.ts:591 |
| PUT | `/api/v2/jobs/offers/{param}/reject` | jobs.ts:602 |
| GET | `/api/v2/jobs/saved` | jobs.ts:458 |
| GET | `/api/v2/jobs/saved-profile` | jobs.ts:609 |
| GET | `/api/v2/kb` | resources.ts:106 |
| GET | `/api/v2/kb/{param}` | resources.ts:123 |
| POST | `/api/v2/kb/{param}/feedback` | resources.ts:132 |
| GET | `/api/v2/kb/search` | resources.ts:111, resources.ts:116 |
| GET | `/api/v2/legal/{param}` | legal.ts:104 |
| POST | `/api/v2/legal/acceptance/accept-all` | legal.ts:94 |
| GET | `/api/v2/legal/acceptance/status` | legal.ts:82 |
| GET | `/api/v2/listings` | exchanges.ts:187 |
| POST | `/api/v2/listings` | exchanges.ts:244, exchanges.ts:245 |
| DELETE | `/api/v2/listings/{param}` | exchanges.ts:388 |
| GET | `/api/v2/listings/{param}` | exchanges.ts:235 |
| PUT | `/api/v2/listings/{param}` | exchanges.ts:321 |
| DELETE | `/api/v2/listings/{param}/image` | exchanges.ts:383 |
| POST | `/api/v2/listings/{param}/image` | exchanges.ts:372 |
| POST | `/api/v2/listings/{param}/renew` | exchanges.ts:283 |
| POST | `/api/v2/listings/{param}/report` | exchanges.ts:309 |
| DELETE | `/api/v2/listings/{param}/save` | exchanges.ts:276 |
| POST | `/api/v2/listings/{param}/save` | exchanges.ts:272 |
| PUT | `/api/v2/listings/{param}/tags` | exchanges.ts:253 |
| POST | `/api/v2/listings/generate-description` | exchanges.ts:313 |
| GET | `/api/v2/listings/mine` | exchanges.ts:226 |
| GET | `/api/v2/marketplace/categories` | marketplace.ts:755 |
| GET | `/api/v2/marketplace/categories/{param}/template` | marketplace.ts:759 |
| GET | `/api/v2/marketplace/collections` | marketplace.ts:1262 |
| POST | `/api/v2/marketplace/collections` | marketplace.ts:1270 |
| DELETE | `/api/v2/marketplace/collections/{param}` | marketplace.ts:1274 |
| GET | `/api/v2/marketplace/collections/{param}/items` | marketplace.ts:1285 |
| POST | `/api/v2/marketplace/collections/{param}/items` | marketplace.ts:1289 |
| DELETE | `/api/v2/marketplace/collections/{param}/items/{param}` | marketplace.ts:1296 |
| GET | `/api/v2/marketplace/groups/{param}/listings` | marketplace.ts:1236 |
| GET | `/api/v2/marketplace/groups/{param}/stats` | marketplace.ts:1240 |
| GET | `/api/v2/marketplace/listings` | marketplace.ts:706 |
| POST | `/api/v2/marketplace/listings` | marketplace.ts:777, marketplace.ts:779 |
| DELETE | `/api/v2/marketplace/listings/{param}` | marketplace.ts:816 |
| PUT | `/api/v2/marketplace/listings/{param}` | marketplace.ts:804 |
| POST | `/api/v2/marketplace/listings/{param}/images` | marketplace.ts:876 |
| DELETE | `/api/v2/marketplace/listings/{param}/images/{param}` | marketplace.ts:880 |
| PUT | `/api/v2/marketplace/listings/{param}/images/reorder` | marketplace.ts:885 |
| POST | `/api/v2/marketplace/listings/{param}/mark-gone` | marketplace.ts:849 |
| POST | `/api/v2/marketplace/listings/{param}/offers` | marketplace.ts:913 |
| POST | `/api/v2/marketplace/listings/{param}/promote` | marketplace.ts:1308 |
| POST | `/api/v2/marketplace/listings/{param}/renew` | marketplace.ts:857 |
| POST | `/api/v2/marketplace/listings/{param}/report` | marketplace.ts:827 |
| DELETE | `/api/v2/marketplace/listings/{param}/save` | marketplace.ts:853 |
| POST | `/api/v2/marketplace/listings/{param}/save` | marketplace.ts:820 |
| DELETE | `/api/v2/marketplace/listings/{param}/video` | marketplace.ts:895 |
| POST | `/api/v2/marketplace/listings/{param}/video` | marketplace.ts:891 |
| GET | `/api/v2/marketplace/listings/featured` | marketplace.ts:743 |
| GET | `/api/v2/marketplace/listings/free` | marketplace.ts:751 |
| POST | `/api/v2/marketplace/listings/generate-description` | marketplace.ts:812 |
| GET | `/api/v2/marketplace/listings/nearby` | marketplace.ts:739 |
| GET | `/api/v2/marketplace/listings/saved` | marketplace.ts:721 |
| GET | `/api/v2/marketplace/me/pickups` | marketplace.ts:1394 |
| GET | `/api/v2/marketplace/my-offers/{param}` | marketplace.ts:923 |
| DELETE | `/api/v2/marketplace/offers/{param}` | marketplace.ts:946 |
| PUT | `/api/v2/marketplace/offers/{param}/accept` | marketplace.ts:927 |
| PUT | `/api/v2/marketplace/offers/{param}/accept-counter` | marketplace.ts:938 |
| PUT | `/api/v2/marketplace/offers/{param}/counter` | marketplace.ts:934 |
| PUT | `/api/v2/marketplace/offers/{param}/decline` | marketplace.ts:942 |
| POST | `/api/v2/marketplace/orders` | marketplace.ts:1056 |
| GET | `/api/v2/marketplace/orders/{param}` | marketplace.ts:958, marketplace.ts:963 |
| PUT | `/api/v2/marketplace/orders/{param}/cancel` | marketplace.ts:978 |
| PUT | `/api/v2/marketplace/orders/{param}/confirm-delivery` | marketplace.ts:974 |
| GET | `/api/v2/marketplace/orders/{param}/delivery-offers` | marketplace.ts:1000 |
| POST | `/api/v2/marketplace/orders/{param}/delivery-offers` | marketplace.ts:1016 |
| PUT | `/api/v2/marketplace/orders/{param}/delivery-offers/{param}/accept` | marketplace.ts:1023 |
| PUT | `/api/v2/marketplace/orders/{param}/delivery-offers/{param}/cancel` | marketplace.ts:1038 |
| PUT | `/api/v2/marketplace/orders/{param}/delivery-offers/{param}/confirm` | marketplace.ts:1030 |
| POST | `/api/v2/marketplace/orders/{param}/dispute` | marketplace.ts:992 |
| POST | `/api/v2/marketplace/orders/{param}/pickup-reservation` | marketplace.ts:1101 |
| POST | `/api/v2/marketplace/orders/{param}/rate` | marketplace.ts:985 |
| GET | `/api/v2/marketplace/orders/{param}/ratings` | marketplace.ts:996 |
| PUT | `/api/v2/marketplace/orders/{param}/ship` | marketplace.ts:970 |
| POST | `/api/v2/marketplace/orders/checkout-outcome` | marketplace.ts:1069 |
| GET | `/api/v2/marketplace/orders/deliveries` | marketplace.ts:1009 |
| POST | `/api/v2/marketplace/payments/confirm` | marketplace.ts:1079 |
| POST | `/api/v2/marketplace/payments/create-intent` | marketplace.ts:1060 |
| GET | `/api/v2/marketplace/promotions/mine` | marketplace.ts:1304 |
| GET | `/api/v2/marketplace/promotions/products` | marketplace.ts:1300 |
| GET | `/api/v2/marketplace/reports` | marketplace.ts:832 |
| GET | `/api/v2/marketplace/reports/{param}` | marketplace.ts:836 |
| POST | `/api/v2/marketplace/reports/{param}/appeal` | marketplace.ts:844 |
| GET | `/api/v2/marketplace/saved-searches` | marketplace.ts:1244 |
| POST | `/api/v2/marketplace/saved-searches` | marketplace.ts:1254 |
| DELETE | `/api/v2/marketplace/saved-searches/{param}` | marketplace.ts:1258 |
| GET | `/api/v2/marketplace/seller/balance` | marketplace.ts:1170 |
| GET | `/api/v2/marketplace/seller/coupons` | marketplace.ts:1402 |
| POST | `/api/v2/marketplace/seller/coupons` | marketplace.ts:1420 |
| DELETE | `/api/v2/marketplace/seller/coupons/{param}` | marketplace.ts:1445 |
| PUT | `/api/v2/marketplace/seller/coupons/{param}` | marketplace.ts:1441 |
| GET | `/api/v2/marketplace/seller/coupons/{param}/redemptions` | marketplace.ts:1449 |
| GET | `/api/v2/marketplace/seller/dashboard` | marketplace.ts:1211 |
| POST | `/api/v2/marketplace/seller/onboard` | marketplace.ts:1181 |
| GET | `/api/v2/marketplace/seller/onboard/status` | marketplace.ts:1166 |
| GET | `/api/v2/marketplace/seller/payouts` | marketplace.ts:1177 |
| GET | `/api/v2/marketplace/seller/pickup-bookings` | marketplace.ts:1390 |
| POST | `/api/v2/marketplace/seller/pickup-scan` | marketplace.ts:1398 |
| GET | `/api/v2/marketplace/seller/pickup-slots` | marketplace.ts:1314 |
| POST | `/api/v2/marketplace/seller/pickup-slots` | marketplace.ts:1367 |
| DELETE | `/api/v2/marketplace/seller/pickup-slots/{param}` | marketplace.ts:1385 |
| PUT | `/api/v2/marketplace/seller/pickup-slots/{param}` | marketplace.ts:1381 |
| GET | `/api/v2/marketplace/seller/shipping-options` | marketplace.ts:1318 |
| POST | `/api/v2/marketplace/seller/shipping-options` | marketplace.ts:1337 |
| DELETE | `/api/v2/marketplace/seller/shipping-options/{param}` | marketplace.ts:1356 |
| PUT | `/api/v2/marketplace/seller/shipping-options/{param}` | marketplace.ts:1352 |
| GET | `/api/v2/marketplace/sellers/{param}` | marketplace.ts:1185 |
| GET | `/api/v2/marketplace/sellers/{param}/listings` | marketplace.ts:1196 |
| GET | `/api/v2/marketplace/sellers/{param}/ratings` | marketplace.ts:1207 |
| GET | `/api/v2/marketplace/sellers/{param}/shipping-options` | marketplace.ts:1324 |
| GET | `/api/v2/marketplace/settings` | marketplace.ts:710 |
| POST | `/api/v2/matches/{param}/{param}/dismiss` | matches.ts:344 |
| GET | `/api/v2/matches/all` | matches.ts:321 |
| GET | `/api/v2/me/collections` | savedCollections.ts:55 |
| POST | `/api/v2/me/collections` | savedCollections.ts:63 |
| GET | `/api/v2/me/collections/{param}/items` | savedCollections.ts:67 |
| GET | `/api/v2/me/courses` | courses.ts:263 |
| GET | `/api/v2/me/data-export/history` | settings.ts:88 |
| DELETE | `/api/v2/me/saved-items/{param}` | savedCollections.ts:74 |
| DELETE | `/api/v2/members/{param}/endorse` | endorsements.ts:255 |
| POST | `/api/v2/members/{param}/endorse` | endorsements.ts:237 |
| GET | `/api/v2/members/{param}/endorsements` | endorsements.ts:200 |
| GET | `/api/v2/members/nearby` | members.ts:113 |
| POST | `/api/v2/merchant-onboarding/complete` | marketplace.ts:1162 |
| POST | `/api/v2/merchant-onboarding/image` | marketplace.ts:1158 |
| GET | `/api/v2/merchant-onboarding/status` | marketplace.ts:1124 |
| POST | `/api/v2/merchant-onboarding/step-1` | marketplace.ts:1134 |
| POST | `/api/v2/merchant-onboarding/step-2` | marketplace.ts:1141 |
| POST | `/api/v2/merchant-onboarding/step-3` | marketplace.ts:1148 |
| GET | `/api/v2/messages` | messages.ts:213 |
| POST | `/api/v2/messages` | messages.ts:344, messages.ts:345 |
| DELETE | `/api/v2/messages/{param}` | messages.ts:333 |
| GET | `/api/v2/messages/{param}` | messages.ts:222 |
| PUT | `/api/v2/messages/{param}` | messages.ts:329 |
| POST | `/api/v2/messages/{param}/reactions` | messages.ts:325 |
| PUT | `/api/v2/messages/{param}/read` | messages.ts:296 |
| POST | `/api/v2/messages/{param}/report` | memberReports.ts:70 |
| POST | `/api/v2/messages/{param}/request-coordinator` | messages.ts:250 |
| DELETE | `/api/v2/messages/conversations/{param}` | messages.ts:276 |
| POST | `/api/v2/messages/conversations/{param}/restore` | messages.ts:280 |
| GET | `/api/v2/messages/restriction-status` | messages.ts:311 |
| POST | `/api/v2/messages/typing` | messages.ts:304 |
| GET | `/api/v2/messages/unread-count` | messages.ts:292 |
| POST | `/api/v2/messages/voice` | messages.ts:433, messages.ts:434 |
| DELETE | `/api/v2/notifications/{param}` | notifications.ts:119 |
| POST | `/api/v2/notifications/{param}/read` | notifications.ts:105 |
| GET | `/api/v2/notifications/counts` | notifications.ts:100 |
| POST | `/api/v2/notifications/group/read` | notifications.ts:114 |
| GET | `/api/v2/notifications/grouped` | notifications.ts:95 |
| POST | `/api/v2/notifications/read-all` | notifications.ts:110 |
| GET | `/api/v2/onboarding/categories` | onboarding.ts:106 |
| POST | `/api/v2/onboarding/complete` | onboarding.ts:121 |
| GET | `/api/v2/onboarding/config` | onboarding.ts:102 |
| POST | `/api/v2/onboarding/safeguarding` | onboarding.ts:114 |
| GET | `/api/v2/onboarding/safeguarding-options` | onboarding.ts:110 |
| GET | `/api/v2/onboarding/status` | onboarding.ts:98 |
| GET | `/api/v2/partner-venues` | venues.ts:55 |
| GET | `/api/v2/partner-venues/my-visits` | venues.ts:68 |
| GET | `/api/v2/partner-venues/pass` | venues.ts:60 |
| POST | `/api/v2/partner-venues/pass/rotate` | venues.ts:64 |
| POST | `/api/v2/partner-venues/visits/verify/{param}` | venues.ts:73 |
| GET | `/api/v2/podcasts` | podcasts.ts:196 |
| POST | `/api/v2/podcasts` | podcasts.ts:261, podcasts.ts:262 |
| DELETE | `/api/v2/podcasts/{param}` | podcasts.ts:280 |
| GET | `/api/v2/podcasts/{param}` | podcasts.ts:203 |
| PUT | `/api/v2/podcasts/{param}` | podcasts.ts:268 |
| GET | `/api/v2/podcasts/{param}/{param}` | podcasts.ts:207 |
| POST | `/api/v2/podcasts/{param}/archive` | podcasts.ts:276 |
| POST | `/api/v2/podcasts/{param}/artwork` | podcasts.ts:345 |
| POST | `/api/v2/podcasts/{param}/episodes` | podcasts.ts:284, podcasts.ts:285 |
| DELETE | `/api/v2/podcasts/{param}/episodes/{param}` | podcasts.ts:303 |
| PUT | `/api/v2/podcasts/{param}/episodes/{param}` | podcasts.ts:291 |
| POST | `/api/v2/podcasts/{param}/episodes/{param}/archive` | podcasts.ts:299 |
| POST | `/api/v2/podcasts/{param}/episodes/{param}/cover` | podcasts.ts:351 |
| POST | `/api/v2/podcasts/{param}/episodes/{param}/publish` | podcasts.ts:295 |
| POST | `/api/v2/podcasts/{param}/publish` | podcasts.ts:272 |
| GET | `/api/v2/podcasts/{param}/stats` | podcasts.ts:257 |
| POST | `/api/v2/podcasts/{param}/subscribe` | podcasts.ts:215 |
| GET | `/api/v2/podcasts/{param}/validate-feed` | podcasts.ts:253 |
| POST | `/api/v2/podcasts/episodes/{param}/listen` | podcasts.ts:211 |
| POST | `/api/v2/podcasts/episodes/{param}/reaction` | podcasts.ts:222 |
| POST | `/api/v2/podcasts/episodes/{param}/report` | podcasts.ts:229 |
| GET | `/api/v2/podcasts/mine` | podcasts.ts:246 |
| GET | `/api/v2/polls` | events.ts:1305, polls.ts:91 |
| POST | `/api/v2/polls` | polls.ts:76, polls.ts:77 |
| DELETE | `/api/v2/polls/{param}` | polls.ts:126 |
| GET | `/api/v2/polls/{param}` | polls.ts:104 |
| PUT | `/api/v2/polls/{param}` | polls.ts:117 |
| POST | `/api/v2/polls/{param}/close` | polls.ts:122 |
| POST | `/api/v2/polls/{param}/rank` | polls.ts:81 |
| GET | `/api/v2/polls/{param}/ranked-results` | polls.ts:87 |
| POST | `/api/v2/polls/{param}/vote` | events.ts:1313 |
| GET | `/api/v2/polls/categories` | polls.ts:100 |
| GET | `/api/v2/public-page-content/{param}` | staticPages.ts:77 |
| POST | `/api/v2/reactions` | feed.ts:401 |
| GET | `/api/v2/reactions/{param}/{param}/users/{param}` | feed.ts:426 |
| GET | `/api/v2/resources` | resources.ts:96 |
| GET | `/api/v2/resources/categories` | resources.ts:101 |
| POST | `/api/v2/reviews` | reviews.ts:130 |
| DELETE | `/api/v2/reviews/{param}` | reviews.ts:134 |
| GET | `/api/v2/reviews/given` | reviews.ts:106 |
| GET | `/api/v2/reviews/pending` | reviews.ts:119 |
| GET | `/api/v2/reviews/user/{param}` | members.ts:137, reviews.ts:77 |
| POST | `/api/v2/safeguarding/add-choice` | safeguarding.ts:95 |
| GET | `/api/v2/safeguarding/available-options` | safeguarding.ts:77 |
| GET | `/api/v2/safeguarding/my-preferences` | safeguarding.ts:57 |
| POST | `/api/v2/safeguarding/revoke` | safeguarding.ts:99 |
| GET | `/api/v2/search` | search.ts:131 |
| GET | `/api/v2/search/saved` | search.ts:154 |
| POST | `/api/v2/search/saved` | search.ts:162 |
| DELETE | `/api/v2/search/saved/{param}` | search.ts:169 |
| POST | `/api/v2/search/saved/{param}/run` | search.ts:173 |
| GET | `/api/v2/skills/categories` | endorsements.ts:316 |
| GET | `/api/v2/skills/categories/{param}` | endorsements.ts:320 |
| GET | `/api/v2/skills/members` | endorsements.ts:327 |
| GET | `/api/v2/skills/search` | endorsements.ts:299 |
| POST | `/api/v2/support/reports` | support.ts:188, support.ts:189 |
| DELETE | `/api/v2/team-tasks/{param}` | groups.ts:1363 |
| GET | `/api/v2/team-tasks/{param}` | groups.ts:1331 |
| PUT | `/api/v2/team-tasks/{param}` | groups.ts:1359 |
| GET | `/api/v2/tenant/bootstrap` | tenant.ts:154, tenant.ts:174 |
| GET | `/api/v2/tenants` | tenant.ts:189 |
| GET | `/api/v2/users` | client.ts:828, eventPeople.ts:92, members.ts:92 |
| GET | `/api/v2/users/{param}` | members.ts:120 |
| GET | `/api/v2/users/{param}/appreciations` | appreciations.ts:46 |
| DELETE | `/api/v2/users/{param}/block` | settings.ts:149 |
| POST | `/api/v2/users/{param}/block` | settings.ts:145 |
| GET | `/api/v2/users/{param}/block-status` | settings.ts:157 |
| GET | `/api/v2/users/{param}/listings` | members.ts:132 |
| GET | `/api/v2/users/{param}/public-collections` | savedCollections.ts:59 |
| POST | `/api/v2/users/{param}/report` | memberReports.ts:66 |
| GET | `/api/v2/users/blocked` | settings.ts:133 |
| DELETE | `/api/v2/users/me` | settings.ts:129 |
| GET | `/api/v2/users/me` | auth.ts:441 |
| PUT | `/api/v2/users/me` | profile.ts:31 |
| GET | `/api/v2/users/me/activity/dashboard` | activity.ts:72 |
| POST | `/api/v2/users/me/avatar` | profile.ts:101 |
| GET | `/api/v2/users/me/match-preferences` | matches.ts:348 |
| PUT | `/api/v2/users/me/match-preferences` | matches.ts:370 |
| GET | `/api/v2/users/me/parent-accounts` | settings.ts:176 |
| PUT | `/api/v2/users/me/parent-accounts/{param}/permissions` | settings.ts:217 |
| POST | `/api/v2/users/me/password` | profile.ts:44 |
| GET | `/api/v2/users/me/preferences` | settings.ts:162 |
| PUT | `/api/v2/users/me/preferences` | settings.ts:167 |
| GET | `/api/v2/users/me/skills` | endorsements.ts:217 |
| POST | `/api/v2/users/me/skills` | endorsements.ts:263 |
| DELETE | `/api/v2/users/me/skills/{param}` | endorsements.ts:287 |
| PUT | `/api/v2/users/me/skills/{param}` | endorsements.ts:274 |
| GET | `/api/v2/users/me/sub-accounts` | settings.ts:171 |
| POST | `/api/v2/users/me/sub-accounts` | settings.ts:181 |
| DELETE | `/api/v2/users/me/sub-accounts/{param}` | settings.ts:248 |
| GET | `/api/v2/users/me/sub-accounts/{param}/activity` | settings.ts:289 |
| PUT | `/api/v2/users/me/sub-accounts/{param}/approve` | settings.ts:185 |
| PUT | `/api/v2/users/me/sub-accounts/{param}/permissions` | settings.ts:192, settings.ts:208 |
| GET | `/api/v2/volunteering/accessibility-needs` | volunteeringVolunteer.ts:465 |
| PUT | `/api/v2/volunteering/accessibility-needs` | volunteeringVolunteer.ts:473 |
| GET | `/api/v2/volunteering/applications` | volunteering.ts:479 |
| DELETE | `/api/v2/volunteering/applications/{param}` | volunteering.ts:515 |
| PUT | `/api/v2/volunteering/applications/{param}` | volunteering.ts:504 |
| GET | `/api/v2/volunteering/certificates` | volunteering.ts:643 |
| POST | `/api/v2/volunteering/certificates` | volunteering.ts:647 |
| POST | `/api/v2/volunteering/checkin/checkout/{param}` | volunteering.ts:785 |
| POST | `/api/v2/volunteering/checkin/verify/{param}` | volunteering.ts:780 |
| GET | `/api/v2/volunteering/donations` | volunteering.ts:674 |
| POST | `/api/v2/volunteering/donations` | volunteering.ts:726 |
| GET | `/api/v2/volunteering/emergency-alerts` | volunteeringVolunteer.ts:253 |
| PUT | `/api/v2/volunteering/emergency-alerts/{param}` | volunteeringVolunteer.ts:264 |
| GET | `/api/v2/volunteering/expenses` | volunteering.ts:655 |
| POST | `/api/v2/volunteering/expenses` | volunteering.ts:662, volunteeringVolunteer.ts:633 |
| GET | `/api/v2/volunteering/giving-days` | volunteering.ts:670 |
| GET | `/api/v2/volunteering/group-reservations` | volunteeringVolunteer.ts:513 |
| DELETE | `/api/v2/volunteering/group-reservations/{param}` | volunteeringVolunteer.ts:541 |
| POST | `/api/v2/volunteering/group-reservations/{param}/members` | volunteeringVolunteer.ts:532 |
| DELETE | `/api/v2/volunteering/group-reservations/{param}/members/{param}` | volunteeringVolunteer.ts:537 |
| POST | `/api/v2/volunteering/hours` | volunteering.ts:751 |
| PUT | `/api/v2/volunteering/hours/{param}/verify` | volunteering.ts:511 |
| GET | `/api/v2/volunteering/hours/summary` | volunteering.ts:519 |
| GET | `/api/v2/volunteering/incidents` | volunteeringVolunteer.ts:437 |
| POST | `/api/v2/volunteering/incidents` | volunteeringVolunteer.ts:419 |
| GET | `/api/v2/volunteering/incidents/report-options` | volunteeringVolunteer.ts:378, volunteeringVolunteer.ts:389 |
| GET | `/api/v2/volunteering/my-organisations` | volunteering.ts:523 |
| GET | `/api/v2/volunteering/my-waitlists` | volunteeringVolunteer.ts:96 |
| GET | `/api/v2/volunteering/opportunities` | organisations.ts:78, volunteering.ts:462 |
| POST | `/api/v2/volunteering/opportunities` | volunteering.ts:734 |
| DELETE | `/api/v2/volunteering/opportunities/{param}` | volunteeringOrganiser.ts:55 |
| GET | `/api/v2/volunteering/opportunities/{param}` | volunteering.ts:472 |
| PUT | `/api/v2/volunteering/opportunities/{param}` | volunteering.ts:742 |
| GET | `/api/v2/volunteering/opportunities/{param}/applications` | volunteering.ts:490 |
| POST | `/api/v2/volunteering/opportunities/{param}/apply` | volunteering.ts:759 |
| GET | `/api/v2/volunteering/opportunities/{param}/recurring-patterns` | volunteeringOrganiser.ts:147 |
| POST | `/api/v2/volunteering/opportunities/{param}/recurring-patterns` | volunteeringOrganiser.ts:152 |
| GET | `/api/v2/volunteering/opportunities/{param}/shifts` | volunteering.ts:693, volunteeringOrganiser.ts:81 |
| POST | `/api/v2/volunteering/opportunities/{param}/shifts` | volunteeringOrganiser.ts:86 |
| GET | `/api/v2/volunteering/organisations` | organisations.ts:57 |
| POST | `/api/v2/volunteering/organisations` | organisations.ts:90, organisations.ts:94 |
| GET | `/api/v2/volunteering/organisations/{param}` | organisations.ts:67, volunteering.ts:530 |
| PUT | `/api/v2/volunteering/organisations/{param}` | volunteering.ts:632 |
| GET | `/api/v2/volunteering/organisations/{param}/applications` | volunteering.ts:541 |
| GET | `/api/v2/volunteering/organisations/{param}/campaigns` | volunteeringOrganiser.ts:394 |
| POST | `/api/v2/volunteering/organisations/{param}/campaigns` | volunteeringOrganiser.ts:399 |
| PUT | `/api/v2/volunteering/organisations/{param}/campaigns/{param}` | volunteeringOrganiser.ts:404 |
| GET | `/api/v2/volunteering/organisations/{param}/campaigns/{param}/gifts` | volunteeringOrganiser.ts:409 |
| GET | `/api/v2/volunteering/organisations/{param}/campaigns/{param}/handovers` | volunteeringOrganiser.ts:419 |
| GET | `/api/v2/volunteering/organisations/{param}/campaigns/{param}/history` | volunteeringOrganiser.ts:414 |
| GET | `/api/v2/volunteering/organisations/{param}/expenses` | volunteeringOrganiser.ts:261 |
| PUT | `/api/v2/volunteering/organisations/{param}/expenses/{param}` | volunteeringOrganiser.ts:280 |
| POST | `/api/v2/volunteering/organisations/{param}/handovers/{param}/confirm` | volunteeringOrganiser.ts:424 |
| GET | `/api/v2/volunteering/organisations/{param}/hours/pending` | volunteering.ts:548 |
| GET | `/api/v2/volunteering/organisations/{param}/opportunities` | volunteeringOrganiser.ts:47 |
| GET | `/api/v2/volunteering/organisations/{param}/stats` | volunteering.ts:534 |
| GET | `/api/v2/volunteering/organisations/{param}/volunteers` | volunteering.ts:554 |
| POST | `/api/v2/volunteering/organisations/{param}/wallet/deposit` | volunteering.ts:615 |
| GET | `/api/v2/volunteering/organisations/{param}/wallet/transactions` | volunteering.ts:594 |
| GET | `/api/v2/volunteering/organisations/{param}/wellbeing` | volunteering.ts:590 |
| GET | `/api/v2/volunteering/qualifications` | volunteeringVolunteer.ts:318 |
| POST | `/api/v2/volunteering/qualifications` | volunteeringVolunteer.ts:349 |
| PUT | `/api/v2/volunteering/qualifications/{param}` | volunteeringVolunteer.ts:353 |
| POST | `/api/v2/volunteering/qualifications/{param}/withdraw` | volunteeringVolunteer.ts:357 |
| DELETE | `/api/v2/volunteering/recurring-patterns/{param}` | volunteeringOrganiser.ts:166 |
| PUT | `/api/v2/volunteering/recurring-patterns/{param}` | volunteeringOrganiser.ts:161 |
| GET | `/api/v2/volunteering/shifts` | volunteering.ts:636 |
| DELETE | `/api/v2/volunteering/shifts/{param}` | volunteeringOrganiser.ts:99 |
| PUT | `/api/v2/volunteering/shifts/{param}` | volunteeringOrganiser.ts:91 |
| GET | `/api/v2/volunteering/shifts/{param}/checkin` | volunteeringVolunteer.ts:141 |
| GET | `/api/v2/volunteering/shifts/{param}/checkins` | volunteeringOrganiser.ts:203 |
| POST | `/api/v2/volunteering/shifts/{param}/group-reserve` | volunteeringVolunteer.ts:524 |
| GET | `/api/v2/volunteering/shifts/{param}/roster` | volunteeringOrganiser.ts:198 |
| DELETE | `/api/v2/volunteering/shifts/{param}/signup` | volunteering.ts:770 |
| POST | `/api/v2/volunteering/shifts/{param}/signup` | volunteering.ts:763 |
| DELETE | `/api/v2/volunteering/shifts/{param}/waitlist` | volunteeringVolunteer.ts:110 |
| POST | `/api/v2/volunteering/shifts/{param}/waitlist` | volunteeringVolunteer.ts:105 |
| POST | `/api/v2/volunteering/shifts/{param}/waitlist/promote` | volunteeringVolunteer.ts:115 |
| GET | `/api/v2/volunteering/swaps` | volunteering.ts:684 |
| POST | `/api/v2/volunteering/swaps` | volunteering.ts:710 |
| DELETE | `/api/v2/volunteering/swaps/{param}` | volunteering.ts:722 |
| PUT | `/api/v2/volunteering/swaps/{param}` | volunteering.ts:718 |
| GET | `/api/v2/volunteering/wellbeing` | volunteeringVolunteer.ts:190 |
| POST | `/api/v2/volunteering/wellbeing/checkin` | volunteeringVolunteer.ts:221 |
| GET | `/api/v2/wallet/balance` | wallet.ts:186 |
| GET | `/api/v2/wallet/community-fund` | wallet.ts:245 |
| GET | `/api/v2/wallet/config` | wallet.ts:224 |
| POST | `/api/v2/wallet/donate` | wallet.ts:284 |
| POST | `/api/v2/wallet/operation-status` | wallet.ts:276 |
| GET | `/api/v2/wallet/transactions` | wallet.ts:216 |
| GET | `/api/v2/wallet/transactions/{param}` | wallet.ts:191 |
| POST | `/api/v2/wallet/transfer` | wallet.ts:269 |
| GET | `/api/v2/wallet/user-search` | wallet.ts:253 |
| POST | `/api/webauthn/security-confirm` | twoFactor.ts:65 |
