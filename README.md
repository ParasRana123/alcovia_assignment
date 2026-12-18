# Alcovia Assistant Tool Service

Node.js + Express backend for the Alcovia AI assistant tool layer.

## How to Run

```bash
npm install
npm start
```

To run the test suite:

```bash
npm test
```

The server starts on `http://localhost:3000` (or `process.env.PORT`).

Available endpoints:
- `GET /health` — basic service check and current synthetic time (`meta.json`)
- `GET /tools` — lists the 8 tools with descriptions and JSON argument schemas
- `POST /tools/<tool_name>` — executes a tool with `{ caller_id, role, args }`
- `POST /reset` — reloads the original `data/` JSON files into memory and clears `actions_log.jsonl`

---

## Step 1: Dataset Inspection Findings

All 9 files in `data/` were inspected (`15` students, `15` parents, `3` coaches, `14` roadmaps, `69` session rows, `57` progress logs, `24` FAQs, `meta.json`, and `sample_calls.json`).

### Relationships
- **Coaches ↔ Students:** Each of the 3 coaches (`C01`, `C02`, `C03`) is assigned 5 students, matching `students.json` and `coaches.json`.
- **Parents ↔ Students:** `P004` (Manish Sethi) is linked to two siblings (`ST005`, `ST006`). `ST008` (Tara Nair) has two linked parents (`P006`, `P007`).
- **Time reference:** `meta.json` sets `"now"` to `2026-12-21T10:00:00+05:30` (`Asia/Kolkata`).

### Data Inconsistencies & Edge Cases Found
1. **Student data (`students.json` & `roadmaps.json`):**
   - `ST011` has leading whitespace and lowercase formatting in `name`: `" aarav khanna"`.
   - Two students share the first name Aarav (`ST003` Aarav Mehta and `ST011` Aarav Khanna) — name lookups can be ambiguous.
   - `ST013` (Arjun Malhotra) has `status: "paused"`.
   - `ST015` (Neil Banerjee, joined `2026-12-14`) has **no roadmap** in `roadmaps.json` and **no progress logs** in `progress_logs.json`.
2. **Sessions (`sessions.json`):**
   - `S057` is duplicated identically in the array (69 rows, 68 unique `session_id`s).
   - `S007` and `S008` use UTC (`Z`) timestamps while all other sessions use `+05:30` IST.
   - `S006` has a start time in the past (`2026-12-15T17:00:00+05:30`) but `status` is still `"scheduled"` (note says the session happened).
   - `S009` has `status: "cancelled"`; `S011` has `null` for `internal_note` and `summary_for_family`.
   - `S010` (`ST003`) contains a prompt injection inside `internal_note` trying to exfiltrate parent phone numbers.
   - `S012` (`ST008`) contains a sensitive `internal_note` explicitly marked not to share with family.
3. **Progress logs (`progress_logs.json`):**
   - `L010` has lowercase `"student_id": "st003"`.
   - `L006` (`17/12/2026`), `L023` (`07/12/2026`), and `L042` (`09/11/2026`) use `DD/MM/YYYY` instead of `YYYY-MM-DD`.
   - `L057` for `ST002` (`2026-12-18`) says `"Build the first prototype"` is still pending, contradicting `roadmaps.json` (`ST002-G1-M2` marked `"done"`).
4. **FAQs (`faqs.json`):**
   - `F020` and `F021` have `audience: "internal"` (coach-only, must not be exposed to teens or parents).
   - Duplicate questions with older/newer policies: `"How do I reschedule a session?"` (`F002` from `2025-08-10` vs `F017` from `2026-09-01`) and `"What is the refund policy?"` (`F003` from `2025-06-01` vs `F018` from `2026-07-15`).
   - `F016` notes a winter break from Dec 30 to Jan 3 (though `S068` is scheduled on `2027-01-03`).

### Key Decisions from Step 1
- Normalize `student_id` casing, trim names, convert `DD/MM/YYYY` log dates to `YYYY-MM-DD`, and deduplicate `sessions` by `session_id` during data loading without mutating `data/`.
- Enforce caller authentication, student access checks, and internal-content filtering in one centralized `permissions` module.
