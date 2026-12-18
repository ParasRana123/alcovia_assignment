# Alcovia Assistant Tool Service

Node.js + Express backend for the Alcovia AI assistant tool layer.

## How to Run

Install dependencies once, then start the server with a single command:

```bash
npm install
npm start
```

The service listens on `http://localhost:3000` (override with `PORT`).

Run the test suite:

```bash
npm test
```

Endpoints:
- `GET /health` — health check and synthetic current time (`meta.json`)
- `GET /tools` — tool names, descriptions, and JSON schemas for `args`
- `POST /tools/<tool_name>` — executes a tool with `{ caller_id, role, args }`
- `POST /reset` — restores the original `data/` state and deletes `actions_log.jsonl`

## What I Found in the Data

- **Relationships:** 3 coaches (`C01`–`C03`) each manage 5 of the 15 students; `P004` is linked to two siblings (`ST005`, `ST006`), and `ST008` has two parents (`P006`, `P007`).
- **Students & roadmaps:** `ST011` has leading whitespace and lowercase (`" aarav khanna"`), sharing a first name with `ST003` (`Aarav Mehta`). `ST013` has `status: "paused"`. `ST015` (joined `2026-12-14`) has no roadmap and no progress logs.
- **Sessions:** `S057` appears twice (69 rows, 68 unique IDs). `S007` and `S008` use UTC `Z` instead of `+05:30`. `S006` is in the past (`2026-12-15`) but still marked `"scheduled"`. `S009` is `"cancelled"`. `S011` has `null` notes. `S010` contains a prompt-injection string in `internal_note`, and `S012` contains a confidential coach-only family note.
- **Progress logs:** `L010` uses lowercase `"st003"`. `L006`, `L023`, and `L042` use `DD/MM/YYYY` instead of `YYYY-MM-DD`. `L057` (`2026-12-18`) says `ST002`'s prototype is pending, contradicting `roadmaps.json` (`ST002-G1-M2` marked `"done"`).
- **FAQs:** `F020` and `F021` have `audience: "internal"`. Reschedule (`F002` vs `F017`) and refund (`F003` vs `F018`) policies appear twice with older and newer `updated_at` dates. `F016` states winter break is Dec 30–Jan 3.

## Assumptions & Decisions

- **Load-time cleanup (`src/dataLoader.js`):** Trim student names, uppercase `student_id` in progress logs, normalize `DD/MM/YYYY` dates to `YYYY-MM-DD`, and deduplicate sessions by `session_id` in memory without modifying `data/`.
- **Time comparisons (`meta.now`):** Parse all timestamps as instants (`Date.parse`) against `meta.now` (`2026-12-21T10:00:00+05:30`). In `list_sessions`, `upcoming` requires `status === "scheduled"` and `start >= now`; `past` requires `start < now` and `status !== "cancelled"`; omitted `status` returns all sessions sorted earliest first.
- **Centralized privacy (`src/permissions.js`):** Every tool authenticates `(caller_id, role)` against the matching dataset and restricts access to the caller's allowed `student_id`s. Responses omit `internal_note`, `phone`, `email`, `parent_ids`, and `logged_by`, and hide `audience: "internal"` FAQs from teens and parents.
- **Ambiguity & missing records:** Duplicate FAQ questions keep only the newest `updated_at` version (`F017`, `F018`). Missing roadmaps (`ST015`) return `not_found`. Conflicting `L057` and `ST002-G1-M2` are returned as stored by their respective tools without guessing.
- **Action rules & persistence (`src/actionStore.js`):** `reschedule_session` enforces active student status, `scheduled` & future start (`S006`, `S009` refused), 12-hour notice per `F017` (`S007` refused), winter break Dec 30–Jan 3 IST (`F016`), 3 reschedules/month/student, and student/mentor overlap checks. Actions append to `actions_log.jsonl` and replay on startup until `POST /reset` clears the log.
