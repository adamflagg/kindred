# Bunk Request Pipeline: CSV to Solver-Ready Requests

Complete reference for how CSV files become `bunk_requests` records the solver can use.

## Overview

```text
CSV File (CampMinder export)
    │
    ▼
┌─────────────────────────────────┐
│  STAGE 1: Frontend Upload       │  React → Go API
│  (BunkRequestsUpload component) │
└───────────────┬─────────────────┘
                ▼
┌─────────────────────────────────┐
│  STAGE 2: Go CSV Sync           │  Go → PocketBase
│  (bunk_requests.go)             │
│  Creates original_bunk_requests │
│  with MD5 delta detection       │
└───────────────┬─────────────────┘
                ▼
┌─────────────────────────────────┐
│  STAGE 3: Python Orchestrator   │  Go HTTP → FastAPI → Python
│  (RequestOrchestrator)          │
│  3-phase pipeline:              │
│    Phase 1: AI Parse            │
│    Phase 2: Name Resolution     │
│    Phase 3: AI Disambiguation   │
│  Creates bunk_requests          │
└─────────────────────────────────┘
```

## Data Transformations at a Glance

```text
CSV Row (1 row per camper)
  ↓ Go: 1 row → up to 5 original_bunk_requests (one per field)
original_bunk_requests
  ↓ Python Loader: groups by person, uses field names as dict keys
Raw request dict (one per person, all fields merged)
  ↓ _prepare_parse_requests: splits into individual ParseRequests
ParseRequest (one per field per person)
  ↓ Phase 1 AI: extracts multiple names from free text
ParseResult → [ParsedRequest, ParsedRequest, ...] (multiple targets per field)
  ↓ Phase 2: resolves each name to a person
(ParseResult, [ResolutionResult, ...])
  ↓ Phase 3: disambiguates remaining ambiguous cases
Final (ParsedRequest, resolution_info)
  ↓ Request Builder: determines status, priority, confidence
BunkRequest → saved to PocketBase bunk_requests table
```

**Named individuals only:** Every `bunk_request` must name a specific camper. Unnamed group references ("last year's bunkmates", "kids from her school") and categorical exclusions ("loud kids") are dropped: the parse prompts extract nothing for them, and a `bunk_with` or `not_bunk_with` with no target name is skipped before resolution. The answer itself stays in `original_bunk_requests` for staff to read.

---

## Stage 1: Frontend Upload

**Files:** `frontend/src/components/BunkRequestsUpload.tsx` → `frontend/src/services/sync.ts`

1. User selects CSV file in the `BunkRequestsUpload` component
2. `uploadBunkRequestsCSV(file, fetchWithAuth, year?)` sends multipart POST to:
   ```text
   /api/custom/sync/bunk_requests_upload?run_sync=true&run_process_requests=true&year=2026
   ```
3. Query params control chaining:
   - `run_sync=true` triggers Go CSV sync after upload
   - `run_process_requests=true` chains Python processing after sync completes
   - `year` picks the season: the primary when omitted, else one of the two synced seasons (N or N−1). Any other year returns 400

---

## Stage 2: Go CSV Sync

**Files:** `pocketbase/sync/api.go` (upload handler) → `pocketbase/sync/bunk_requests.go` (sync logic)

### 2a. Upload Handler

**Function:** `handleBunkRequestsUpload` (`api.go`)

```text
Multipart POST received
    │
    ├─ readCSVFromMultipart()
    │   ├─ Read file part (50MB limit)
    │   ├─ Strip UTF-8 BOM if present
    │   └─ Return raw CSV bytes
    │
    ├─ parseAndValidateCSV()
    │   ├─ LazyQuotes=true, TrimLeadingSpace=true, FieldsPerRecord=-1
    │   └─ Return trimmed headers
    │
    ├─ findMissingColumns() — case-insensitive check for:
    │   ├─ "PersonID" (required)
    │   ├─ "Last Name" (required)
    │   └─ "First Name" (required)
    │
    ├─ determineUploadYear()
    │   ├─ Default: the primary season (`viewedSeason`)
    │   └─ Override: ?year= must be a synced season (N or N−1), else 400
    │
    ├─ Refuse (400) a file that names fewer than half the enrolled campers with stored answers
    │
    ├─ saveCSVWithBackup()
    │   ├─ Save to pb_data/bunk_requests/{year}_latest.csv
    │   └─ Backup existing file as {year}_backup_{timestamp}.csv
    │
    ├─ Write upload_metadata.json (filename, timestamp, size, header count; each season's newest upload)
    │   └─ A failed write answers 500 and imports nothing: the file could be refused as older
    │
    └─ IF run_sync=true: startUpload() (bunk_upload_run.go)
        ├─ an upload, bunk_requests or process_requests is running (any season):
        │  queue one "csv_upload" item for this season, answer queued=true
        └─ otherwise start in the background, answer sync_started=true:
            ├─ primary: runJobToEnd(ctx, "bunk_requests", …)
            │  N−1: runForSeason with that season's own instance (reads <year>_latest.csv)
            └─ IF run_process_requests=true AND sync succeeded:
                └─ NewRequestProcessor(app).Sync(ctx), Year = the upload's season → calls Python API
```

**No upload is lost.** The queued item does both jobs, and starts when the run in its way ends, like any queued press (`takeQueuedSync`). The nightly does not wait for an upload, so either job can still find its slot taken; the upload then goes back in the queue. The queue is in memory: after a restart the nightly reads the file.

**A short file never empties the season** (`leavesOutMost`). The upload refuses it. If one is on disk anyway, the import still stores its rows but skips both cleanup sweeps and logs a warning.

**An older file is never imported** (`bunk_upload_guard.go`). The import records the upload it filled the season from on its own `sync_runs` row (`sub_stats.csv.upload`), which travels with the database. If the file on disk was uploaded earlier than that, as after copying a database down from another server or restoring an old disk, the run changes nothing, logs one warning naming both upload times, and ends as a success with no counts. Nothing is purged, and the scheduled or upload-chained `process_requests` stands down too; Process Requests pressed by hand still runs. The same contents are never "older", an older export uploaded again counts as new, and a database with no upload on record imports as before.

The refused run's `sync_runs` row keeps both upload times (`sub_stats.csv.refused`), and the Intake Requests card on Manage > Sync says which notes were kept until a later run no longer refuses the file.

### 2b. CSV Column Mapping

**5 CSV columns → 5 internal fields** (`csvFieldMap`, `bunk_requests.go:39-45`). Two wire values were renamed in #1142 (migration `1500000106`) so they no longer collide with the `RequestType` names `bunk_with` / `not_bunk_with`:

| CSV Column Header | Internal Field | AI Required? |
|---|---|---|
| `Share Bunk With` | `bunk_request_form` | Yes |
| `Do Not Share Bunk With` | `staff_not_bunk_with` | Yes |
| `Internal Bunk Notes` | `internal_notes` | Yes |
| `BunkingNotes Notes` | `bunking_notes` | Yes |
| `RetParent-Socializewithbest` | `socialize_with` | No (dropdown) |

### 2c. Per-Row Processing and Delta Detection

**Function:** `processRow` (`bunk_requests.go`)

```text
For each CSV row:
    │
    ├─ Extract PersonID (parse as int, skip if invalid)
    │
    ├─ Check enrollment: is person in validPersonIDs map?
    │   └─ NO → skip silently (not enrolled this year)
    │
    └─ For EACH of the 5 fields:
        │
        ├─ Get field content from CSV column
        │
        ├─ IF the camper's last bunking session has ended (followFile): store what
        │  the file says (new words, a first answer, or a blank cell, which deletes
        │  the original_bunk_requests record), read nothing, touch no bunk_requests
        │  row, and go to the next field
        │
        ├─ IF content is empty and the row has the cell (or, for socialize_with,
        │  CampMinder's own field was read and is blank):
        │   └─ In one transaction, DELETE the original_bunk_requests record and the
        │      bunk_requests made from it (staff's edits too; hand-made ones stay)
        │
        └─ IF content exists:
            ├─ Calculate MD5 hash: md5(content) → hex string
            │
            ├─ Query existing record: person + year + field combo
            │
            ├─ IF existing record found:
            │   ├─ Compare content_hash values
            │   ├─ SAME hash → SKIP (no change detected)
            │   └─ DIFFERENT hash → UPDATE record:
            │       ├─ Set new content + content_hash, content_changed = true
            │       └─ CLEAR processed timestamp → triggers reprocessing
            │
            └─ IF no existing record:
                └─ CREATE new record:
                    ├─ requester: PocketBase person ID (relation)
                    ├─ year: upload year
                    ├─ field: "bunk_request_form" | "staff_not_bunk_with" | etc.
                    ├─ content: raw CSV text
                    ├─ content_hash: MD5 hex
                    └─ processed: "" (empty — awaiting processing)
```

### 2d. original_bunk_requests Record Schema

| Field | Type | Purpose |
|---|---|---|
| `requester` | relation (persons) | PocketBase person ID |
| `year` | int | Camp year |
| `field` | select | One of: bunk_request_form, staff_not_bunk_with, bunking_notes, internal_notes, socialize_with |
| `content` | text | Raw text extracted from CSV cell |
| `content_hash` | text | MD5 hex digest for delta detection |
| `content_changed` | bool | The text changed since its requests were written; cleared when the answer is marked read |
| `processed` | datetime | Empty = needs processing; timestamp = already processed |

---

## Stage 3: Python Orchestrator

### Entry Path

```text
Go process_requests.go
    → HTTP POST /api/internal/process-requests (shared secret in X-Kindred-Internal-Secret)
        → FastAPI run_process_requests()
            → process_bunk_requests()
                → RequestOrchestrator.process_requests()
```

**Go wrapper** (`process_requests.go`): Calls Python with a 120-minute timeout (`PROCESS_REQUESTS_TIMEOUT_MINUTES` overrides it). Passes year, session, source_fields, limit, force, clear_existing, debug, trace.

**Off the event loop** (`shared/own_thread.py`): `process_bunk_requests()` does all of its work on a thread, in an event loop of its own, so the API answers other requests while a run reads and saves. Code in a run must not use an asyncio object made outside it.

### 3a. Loading from Database

**File:** `bunking/sync/bunk_request_processor/process_requests.py` → `integration/original_requests_loader.py`

```text
OriginalRequestsLoader(pb, year, session_cm_ids)
    │
    ├─ load_persons_cache()
    │   ├─ Query attendees for the year
    │   ├─ Filter by valid bunking sessions
    │   └─ Build _person_sessions[cm_id] → [session_cm_ids]
    │
    ├─ IF force=true:
    │   └─ clear_processed_flags() — reset processed="" on matching records
    │
    ├─ count_already_processed() — visibility metric for stats
    │
    ├─ fetch_requests_needing_processing()
    │   ├─ Filter: year={year} AND field IN {fields} AND processed=""
    │   ├─ Session filtering:
    │   │   ├─ ≤50 valid persons → add requester.cm_id filter to PB query
    │   │   └─ >50 valid persons → fetch all, filter in Python
    │   ├─ Expand: requester (person details: cm_id, name, grade, school)
    │   └─ Sort: -updated (most recent first)
    │
    └─ convert_to_orchestrator_input()
        ├─ Group requests by requester_cm_id
        ├─ For each person:
        │   ├─ Resolve session (first matching target session)
        │   ├─ build_row(): person info, plus requester_school and session_names (id → name)
        │   │   for Phase 3 alone. Admin > Debug builds its rows here too
        │   ├─ Use V2 field names as dict keys (bunk_with, not_bunk_with, etc.)
        │   │   No mapping needed — field names are used directly
        │   └─ Track _original_request_ids[field] = pb_record_id
        └─ Return list[dict] — one per person, multiple fields per row
```

### 3b. Orchestrator Main Flow

**File:** `orchestrator/orchestrator.py` — `process_requests()` (lines 939-1161)

```text
process_requests(raw_requests, clear_existing, progress_callback)
    │
    ├── 1. STAFF NAME DETECTION
    │   └─ Extract notes from bunking_notes + internal_notes
    │   └─ Build global staff/parent name set for filtering during resolution
    │
    ├── 2. CLEAR (runs right before step 11 saves the new requests, so a run that stops early deletes nothing)
    │   └─ Always: the requests of each answer marked content_changed
    │   └─ If clear_existing=true (a forced rebuild): those of every answer being read
    │   └─ Never those of an answer whose AI call failed: they stay until a run reads it
    │
    ├── 3. PREPARE PARSE REQUESTS (_prepare_parse_requests)
    │   │  For each raw_request row, for each of 5 fields:
    │   │
    │   ├─ Empty text → SKIP
    │   ├─ is_no_preference(text)? → SKIP
    │   │   Matches: "no bunk requests", "no preference", "none", "n/a", "na"
    │   ├─ strip_na_prefix(text)?
    │   │   "N/A; but likes kids their grade" → "but likes kids their grade"
    │   ├─ bunking_notes special handling:
    │   │   └─ parse_multi_staff_notes() extracts:
    │   │       ├─ Staff attribution: "FIRST LAST (datetime)"
    │   │       ├─ Cleaned content (staff signatures removed)
    │   │       └─ staff_metadata {name, timestamp}
    │   │   └─ oldest_first(): CampMinder often has the newest line on top, and the prompt and
    │   │       staff_metadata take the last one for the newest. Only when every line has a date
    │   │       that can be read; otherwise the order stays
    │   ├─ Session validation: skip if person not enrolled or not in target sessions
    │   ├─ SPECIAL: socialize_with field → NO AI needed
    │   │   └─ _parse_socialize_preference() maps dropdown values directly:
    │   │       ├─ "Kids their own grade and one grade above" → OLDER
    │   │       └─ "Kids their own grade and one grade below" → YOUNGER
    │   │   └─ Added to pre_parsed_results (bypasses Phase 1)
    │   └─ ALL OTHER FIELDS → Create ParseRequest for AI parsing
    │
    │   Returns: (parse_requests, pre_parsed_results)
    │
    ├── 4. PHASE 1: AI PARSE
    │   └─ phase1_service.batch_parse(parse_requests)
    │       ├─ Input sanitization (detect injection attempts, confidence penalties)
    │       ├─ Context building (name, grade, staff metadata; the row carries no session, school,
    │       │   congregation or city for this phase, so its prompt has no such line)
    │       ├─ Batch AI processing (transient error retry + exponential backoff)
    │       │   ├─ Batch-level: up to 5 retries per batch for transient errors
    │       │   ├─ Item-level: individual failures tagged, batch continues
    │       │   └─ Phase-level: up to 3 retry rounds (30s/60s/60s delays)
    │       │       with reconciliation logging (transient vs permanent)
    │       ├─ Staff's "not bunk with": asked once more when the AI found no name in it
    │       └─ Returns list[ParseResult], each containing:
    │           ├─ parsed_requests: list[ParsedRequest] — one per extracted name
    │           │   Each: target_name, request_type, confidence, age_preference,
    │           │          csv_position, needs_clarification, ambiguity_reason,
    │           │          metadata (including AI reasoning)
    │           ├─ needs_historical_context: bool
    │           └─ metadata
    │   Combine with pre_parsed_results (socialize_with)
    │
    ├── 5. POST-PARSE VALIDATION CHAIN
    │   ├─ _validate_request_types()
    │   │   └─ Enforce field→type rules (not_bunk_with must be NOT_BUNK_WITH, etc.)
    │   ├─ _filter_temporal_conflicts()
    │   │   ├─ Pass 1: Remove is_superseded=true requests
    │   │   └─ Pass 2: Group by target; of bunk_with and not_bunk_with the later temporal_date
    │   │       replaces the earlier. Without two different dates both stay and both are approved
    │   │       (owner, 2027-01-01). Pre-Check's self_conflict leaves a pair from staff's notes alone
    │   └─ _validate_target_names_in_source()
    │       ├─ Reject hallucinated names not found in source text
    │       │   (hyphens, apostrophes, dots and accents don't count: "J.J." is found in "JJ")
    │       │   (two or three words are read as one name, "Mary Ann" for "Maryann", unless all are small words: "as her" is not Asher)
    │       ├─ Reject unit/cabin names
    │       ├─ Accept age preferences (no target name needed)
    │       └─ Accept staff-review fallback records (empty target_name + needs_clarification=true)
    │
    ├── 6. INITIALIZE CACHES
    │   ├─ temporal_name_cache.initialize() — O(1) person name lookups
    │   └─ social_graph.initialize() (if smart resolution enabled in config)
    │
    ├── 6b. ONE NAME READ AS TWO (processing/one_name_read_as_two.py)
    │   └─ "Quiana" and "Voss" become one request again when the text says "Quiana Voss" and exactly one
    │       enrolled child has that full name (see "Phase 2 Detail")
    │
    ├── 7. PHASE 2: LOCAL NAME RESOLUTION
    │   └─ See "Phase 2 Detail" section below
    │
    ├── 8. PHASE 2.5: HISTORICAL GROUP VERIFICATION
    │   └─ Verify multiple named targets were actually in same bunk in prior year
    │   └─ Confidence boost +0.10 (capped at 0.95) if verified
    │
    ├── 9. PHASE 3: AI DISAMBIGUATION (unresolved cases only)
    │   └─ See "Phase 3 Detail" section below
    │
    ├── 10. CONFLICT DETECTION & RESOLUTION (then the campers an answer only names: processing/only_named.py)
    │   ├─ Generate unresolved person IDs (deterministic negative MD5 hash)
    │   ├─ ConflictDetector (enriched with AttendeeRepository for full session visibility)
    │   │   ├─ Build session map from requester data + bulk attendee lookup for unknown targets
    │   │   ├─ TARGET_NOT_ENROLLED: target has no bunking enrollment → DECLINED (checked first)
    │   │   ├─ A friend enrolled in the request's session too is not cross-session (see "Which Session a Request Counts In")
    │   │   ├─ BUNK_WITH cross-session → SESSION_MISMATCH → DECLINED
    │   │   ├─ NOT_BUNK_WITH cross-session → CROSS_SESSION_SATISFIED → auto-RESOLVED
    │   │   ├─ AG silo: AG sessions are distinct session IDs, so regular↔AG requests
    │   │   │   are caught by cross-session detection (no special AG logic needed)
    │   │   └─ Session metadata (requester_session, target_session) captured for bunk staff review
    │   └─ Apply resolution (remove losing side)
    │
    ├── 11. CREATE BUNK REQUESTS
    │   ├─ request_builder.build_requests()
    │   │   ├─ Priority calculation (1-4 scale)
    │   │   └─ Status determination:
    │   │       ├─ No person_cm_id → PENDING
    │   │       ├─ Negative cm_id (unresolved hash) → PENDING
    │   │       ├─ Confidence ≥ auto_resolve_threshold → RESOLVED
    │   │       ├─ Confidence < threshold → PENDING
    │   │       ├─ Has conflict (SESSION_MISMATCH) → DECLINED
    │   │       ├─ Target not enrolled (TARGET_NOT_ENROLLED) → DECLINED
    │   │       └─ auto_satisfied (cross-session NOT_BUNK_WITH) → RESOLVED
    │   ├─ _apply_validation_pipeline()
    │   │   ├─ Self-Reference: Detect A→A requests, flag for staff review
    │   │   └─ Deduplication: Remove duplicates, keep highest priority
    │   └─ _save_bunk_requests() → PocketBase bunk_requests table
    │       ├─ created → counted in `created`
    │       ├─ already there (unique index 400) → skipped, counted in `skipped`
    │       └─ any other refusal → counted in `errors`; its source answer is left unprocessed
    │
    └── 12. MARK ORIGINALS AS PROCESSED
        └─ Set processed=UTC_timestamp on all source original_bunk_requests
        └─ First, what became of each answer (see "Every Answer Has a Request or a Reason")
        └─ Except answers whose AI call or save failed: they stay unprocessed and retry next run
        └─ Prevents reprocessing on next run
```

---

## Phase 2 Detail: Name Resolution

**File:** `services/phase2_resolution_service.py` + `resolution/resolution_pipeline.py`

For each `ParsedRequest` that has a `target_name` to resolve:

### One Name Read as Two

Many last names are first names too, so the AI sometimes gives a full name back as two single names, and the second becomes a request nobody made. `_join_names_read_as_two` makes one request of them before anything is looked up (owner, 2027-01-01), when all of this holds:

- Both are a single word and the same kind of wish.
- In the text the second stands right after the first, on one line, with only a space between (`stand_side_by_side`). A comma, "and", "&", a slash or a new line makes two names, and so does a second word that also stands by itself elsewhere.
- Together they are the full name of exactly one child enrolled that season, the camper not counted. The lookup is the name steps' own: first or preferred name, then what it is short for.

With two children of that name, or three words that can be read as two children, the answer stays as the AI read it. The names after the joined one move up a place, so the first wish stays the first.

### What the AI Leaves Out of Staff's "Not Bunk With"

An answer in `staff_not_bunk_with` never ends with nothing (owner, 2027-01-01). When the AI finds no name in it, Phase 1 asks once more, and a second reply that works is treated like any other. After that `_keep_unread_answers_for_staff` (`processing/staffs_field_answers.py`) adds a `not_bunk_with` for what is still missing:

- Every other enrolled camper whose first or preferred name and last name stand in the answer in full, and whom the AI gave no request for. The AI's "Quiana" counts for one Quiana.
- When the AI gave none at all, also each other name between the commas beside such a full one ("Quiana Voss, Quinnie").
- When there is no full name either, one request with staff's own words as its name.

It is matched like any request, but is always Pending, with `needs_review` when a camper was found, and its confidence is 0, so that no later sweep approves it. The enrollment sweep still declines it when the camper is not coming. What a form or a note asks about the same camper does not count: only the field's own request does. An answer of only "N/A", "none", "no" or a dash gets nothing, and one whose AI call failed is read by the next run instead.

`kept_for_staff` in the request's metadata says what it stands for: the name, or `*` for the whole answer. When the unchanged answer is read again, a request it already stands for is not made a second time, also when staff have since said which camper was meant, and nothing is kept for a name the AI did read the first time (`_without_those_staff_have`).

### A Camper an Answer Only Names

The form and staff's two notes can name a camper the AI gives no request for. Just before the requests are saved, `_campers_only_named` (`processing/only_named.py`) looks in each answer the AI read for the full name of another enrolled camper: the first or preferred name, its first word, or a nickname of it, right before the full last name, with nothing but a space, a quote or a bracket between. A first name alone, or a last name first, is not one. Each becomes one Pending request with the reason `only_named` and confidence 0 (owner, 2027-01-01).

- **What the words ask for is not judged.** The camper may be a friend, someone to keep apart, or only mentioned. The row is stored as a `bunk_with`, and the Status column says "Only named: with or not?" until staff decide or make it a "not with".
- **None is made when the camper has a request already**, from any answer or typed in by hand, of any kind and in any status: declined, merged, or given to another camper by staff. One from a session the camper has left counts only when staff declined it, not when the nightly job did because of the move. Nor is one made for what a note takes back (the AI read it), or from an entry of a note dated 3+ years before the season, by a year in its text or by the date staff signed it with.
- **A request read later answers the question.** When a later run saves a request for the camper, from any answer and of any kind, a row that still waits goes out of sight behind it (`_answer_only_named`), unless staff worked on it. It is no source of that request. It stays there when staff change that request's kind, and it is back when the request goes or staff say it is for somebody else. An answer read in the same run as the request, or after it, makes no row, and is not read again when the request goes.
- **It comes after all matching**, so it changes nothing about the other requests: it makes no request mutual, no conflict, and no other friend the first. Named in two answers it is one row, the form's. When the form is reworded or emptied, the other one is read again if it has the camper's last name (`readSharersAgain` in `pocketbase/sync/bunk_requests.go`), so the name still waits. Not for a row staff declined.
- **Two campers of that name:** the one who shares a session with the camper, or else the name without a match.
- **One staff declined is not asked again**, also after the answer is reworded, as long as an answer still only names the camper (`_still_only_named`; an answer this run did not read counts by its text). The import does not have the other answer read again for that. An emptied answer takes the decline with it, and then no other answer is read again. One the sweep declined for another session is no decision of staff, and is made again from the new words. A real request read later stands on its own beside the declined row, and one from the reworded answer replaces it.
- The enrollment sweep treats it as any other `bunk_with`: a camper in another session is declined with `session_mismatch`.
- The cabin roster PDF leaves it out until staff approve it, as it may be a keep-apart (`resolution_method` is `only_named`, whatever the reason says later).

Staff's "not bunk with" answer has its own rule, above.

### Every Answer Has a Request or a Reason

Just before the answers are stamped read, the run logs one line (`orchestrator/answers_read.py`): how many have a request, made now or there already, and for the rest one reason each. The reasons are only N/A, the AI found nothing, no name was given, the name is not in the answer or is a cabin unit, a later entry takes it back, the camper is not enrolled, and no request could be made. Answers left for the next run are counted apart.

Two kinds without a request are also a warning of the run, with the camper's id and the field, never the text: staff's "not bunk with", and a request form that names an enrolled camper in full. The Go job writes warnings to the server log; no screen shows them.

### Pre-Pipeline Fast Paths

Tried in order before the resolution pipeline. First match wins.

```text
A. STAFF NAME FILTER
   └─ IF target is in detected staff/parent name set (notes fields only):
       ├─ IF the pipeline finds only enrolled campers with exactly that full name,
       │      and it is not the requester's own name: keep its result
       └─ ELSE confidence=0.0, method="staff_filtered", no other fast path, no Phase 3

B. PRIOR BUNKMATE RESOLUTION (if "last year" keywords detected)
   └─ Look up prior year bunkmates → match by name
       ├─ Exact match: confidence=0.95, method="prior_bunkmate_exact"
       └─ First name only: confidence=0.90, method="prior_bunkmate_first_name"

C. AI ID VALIDATION (if AI provided a target_cm_id)
   ├─ Validate person exists in DB
   ├─ Validate name matches (exact/normalized/nickname/partial)
   ├─ IF complete mismatch: detect hallucination, fall through to pipeline
   └─ IF match: confidence=0.75-0.95, method="ai_id_validated"

D. AI CANDIDATE RESOLUTION (if AI provided candidate list)
   └─ Score each candidate: session match (+0.3) + grade proximity (+0.2)
   └─ Best score > 0.5 → resolved at min(0.75, score)
```

### Resolution Pipeline (Cascade)

If no fast path resolved the name, try strategies in order. First confident match wins.

**A name gives the same answer whoever else is in the run.** Every strategy reads a child's sessions from the map of the season's enrolled campers (`_enrolled_sessions`), all of them and not only the first, also in a run of only some sessions. A child who is not in the map is not enrolled; the strategies don't ask the database about her.

**Before the strategies:**

- A full stop after a single last letter is taken off: "Noah D." is read as "Noah D", a first name and an initial. Longer endings ("Jr.") keep theirs.
- The grade and age filter narrows the children a name fits. If it would leave nobody of a name written in full, the children of that name in the requester's session come back. Those in another session stay out, so a namesake in the requester's own session still wins.

#### Strategy 1: Exact Match (`resolution/strategies/exact_match.py`)

- First+Last name DB lookup (case-insensitive)
- Parent surname fallback: "Emma Smith" matches "Emma Johnson" if parent is Smith. The later strategies still look for a child who fits by her own name ("Emily Smith"): the one in the requester's session is meant (else the one in another session of the requester), and if both are, both stay as candidates for the friend graph, then staff (the AI is not asked). A parent's name that only sounds alike (phonetic step) counts for a child of the requester's own sessions only, and not for a child whose own last name sounds like it
- Session validation:

| Scenario | Confidence |
|---|---|
| Single match, same session | **0.95** |
| Single match, different session | **0.85** |
| Single match, no session info | **0.90** |
| Multiple matches, unique in session | **0.95** |
| Multiple matches, still ambiguous | **0.50** |
| All matches in different sessions | **0.0** (impossible) |

**Session matching uses `bulk_get_sessions_for_persons()`** which queries attendee enrollments and returns `session_cm_id` values. This must filter to bunking-relevant session types only (`main`, `embedded`, `ag`) to avoid family camp / quest enrollments corrupting the session comparison. See `VALID_BUNKING_SESSION_TYPES` in `session_repository.py`.

#### Strategy 2: Fuzzy Match (`resolution/strategies/fuzzy_match.py`)

Five-step cascade:

1. **Nickname variations** (Bob→Robert, Kate→Katherine): confidence ~0.85. All long forms are looked up before anyone is chosen: if several children fit, the only one in the requester's session wins, otherwise the name is ambiguous, and the phonetic step is not asked to settle it. Sources: built-in groups, camp overrides (`config/nicknames_override.json`), `nicknames` PyPI library.
2. **Jaro-Winkler first name similarity** (Charlie→Charlotte, Zoey→Zoe): confidence ~0.85. Threshold configurable via PB config `jaro_winkler_threshold` (default 0.85). Also checks `preferred_name`. Falls back to full `all_persons` pool when candidates are empty, catching last-name misspellings (Jonhson→Johnson). Full-pool matches tagged `match_type: "jaro_winkler_full_pool"`.
3. **Spelling variations** (Alexis↔Alexus, Stephine↔Stephanie): confidence ~0.85
4. **Normalized search** (substring matching in full/preferred names): confidence ~0.80
5. **Parent surname match**: confidence ~0.70

Session adjustments: same session +0.0, different session -0.10, not enrolled -0.05.

#### Strategy 3: Phonetic Match (`resolution/strategies/phonetic_match.py`)

Three algorithms:

1. **Soundex** (consonant→digit mapping): confidence ~0.70
2. **Metaphone** (language-aware phonetics): confidence ~0.65
3. **Nickname groups** (bidirectional group membership): confidence ~0.75

Session adjustments: same session +0.05, different session -0.20, not enrolled -0.05.

A last name of one letter ("Noah D") is skipped here: an initial has no sound of its own, and its code is that of any short last name.

#### Strategy 4: School Disambiguation (`resolution/strategies/school_disambiguation.py`)

Used when multiple same-named candidates remain ambiguous:

- School name normalization (abbreviation mapping: "elementary school"→"es", etc.)
- Location verification (city + state match)
- Grade proximity scoring:

| Match Quality | Confidence |
|---|---|
| Same school + same grade + same session | **0.90** |
| Same school + same grade | **0.85** |
| Same school + adjacent grade (±1) | **0.70** |
| Same school only | **0.75** |

### Post-Pipeline: Single Name Candidates

**File:** `resolution/resolution_pipeline.py` (`_generate_single_name_candidates`)

First-name-only targets (no last name) that went unresolved after the pipeline get session-filtered candidate lists via `find_by_first_name`, capped at 5 candidates, at confidence 0.3 with method `single_name_candidates`. These are passed to Phase 3 for AI disambiguation. 35 hits in the March 25 production run.

### Post-Pipeline: Social Graph Enhancement

For cases still ambiguous after the pipeline, if NetworkX analyzer is configured:

- Analyze social connections between requester and candidates
- Smart resolve if connection strength margin ≥ 0.1 between candidates
- Otherwise rank all candidates, the requester's session in front, then whoever asked for the requester, then by social score, and only then keep ten for the model. Children of other sessions stay, lower (#866). Phase 2's own first-name lists are cut the same way, with the requester herself last. Having asked back only moves a child up the list; it adds no score, so it never settles a name without review

### Disposition Rules

**File:** `disposition/disposition_rules.py` (`determine_disposition`), called from `services/request_builder.py`

The weighted confidence formula (`confidence/confidence_scorer.py`, `0.70 × name_score + …`) was **deleted in #823** and replaced by explicit, priority-ordered rules. A resolved match keeps the confidence its resolution strategy produced; the rules decide its status. Unresolved names (no person, or a negative hash ID) are PENDING and never reach them, except that a staff note dated 3+ years before the season declines whatever its resolution (`stale_dated_note`, #1801).

Reciprocity and household co-requests are batch signals, detected across the whole batch before the requests are built (`processing/batch_signals.py`, `detect_batch_signals`), and passed in as inputs.

**BUNK_WITH** (first match wins):

| Rule | Status | Reason |
|---|---|---|
| Requester not attending (every request type) | DECLINED | `requester_not_attending` |
| Target not attending | DECLINED | `target_not_attending` |
| Target has no bunking session | DECLINED | `target_not_enrolled` |
| Target only waitlisted (or applied, or asked about it) | DECLINED | `target_not_attending` |
| Different session | DECLINED | `session_mismatch` |
| A first name alone, and the two are a boy and a girl | PENDING | `first_name_boy_and_girl` |
| A first name alone, and the two are more than one grade apart | PENDING | `first_name_grades_apart` |
| A boy and a girl, outside an all-gender session, when one of the next three rows would resolve it | DECLINED | `boy_and_girl` |
| Exact match | RESOLVED | `exact_match` |
| Reciprocal, confidence ≥ 0.70 (`RECIPROCAL_MIN_CONFIDENCE`) | RESOLVED | `reciprocal_match` |
| Not reciprocal, confidence ≥ the auto-resolve threshold (`CONFIDENCE_THRESHOLDS["resolved"]` in `core/constants.py`) | RESOLVED | `high_confidence_match` |
| Anything else | PENDING | `needs_review` |

**NOT_BUNK_WITH** is more permissive (`NOT_BUNK_WITH_THRESHOLD = 0.80`): a target not attending, not enrolled or only waitlisted declines, and at confidence ≥ 0.80 a cross-session target resolves as `cross_session_satisfied` and a same-session one as `auto_resolved`. Below 0.80 it waits for review. The first-name rules hold here too, after the declines and before both resolves.

**A first name alone** (`disposition/first_name_alone.py`; owner, 2027-01-01): nothing but "Quiana" was written, and the child found is more than one grade away or of the other gender. She stays on the request as a suggestion and it waits, whichever step found her (the name steps, last year's cabin, friend links, the AI) and even when she asked back. "More than one grade" is what a cabin can't hold (`MAX_UNIQUE_GRADES_PER_BUNK - 1`). A last name or an initial, a missing grade (0 counts as missing) or gender, or an all-gender session, and the rule does not apply. The reason is also kept in `metadata.first_name_not_enough`, so a separation the enrollment sweep brings back waits as well. It is about that one answer: when one staff note says "Quiana" and the other gives her full name, the two become one request with the status the full name got (the family's form and a staff note stay two, so the one that says only "Quiana" waits), and neither the deduplicator nor a staff merge copies the note to another request. The kept request then also holds that name in `metadata.fuller_name`, when matching was sure of it, so the sweep does not take it for a first name alone.

**A boy and a girl** (`disposition/boy_and_girl.py`; owner, 2027-01-01): no cabin outside the all-gender sessions holds both, so a wish the rules would resolve is declined instead, a friend who asks back included. A match they are not sure of (a last name given as one initial, a name that only sounds alike) was probably meant for somebody else, and staff don't look for that among the declined ones: it keeps waiting as `needs_review`. It goes by CampMinder's gender field (`persons.gender`), which the cabins and the solver follow, never by gender identity. A missing or "Other" gender stops nothing, and a wish to be kept apart is never declined for it. The other declines come first: where the friend is can change, and the enrollment sweep brings such a request back by its reason. A first name alone waits too, however sure the match. The solver loses nothing by it: it set such a request aside before. But a camper whose only requests are declined is on neither check's list, as with a friend in another session.

**AGE_PREFERENCE:** Two resolution paths with different confidence levels. A directional preference resolves (`directional_preference`); an undirected one stays PENDING (`undirected_preference`). An answer that asks for both older and younger is undirected: the database has one place for an answer's age, and nobody can say which one it means. The dropdown is a plain choice no AI reads, so a filled-in one is always approved (owner, 2027-01-01).

| Source | Direction | Confidence | Method |
|---|---|---|---|
| `socialize_with` dropdown | Directional (OLDER or YOUNGER) | **1.0** | Pre-parsed, exact dropdown match |
| AI-parsed from `bunk_with` | Directional (OLDER or YOUNGER) | **0.90** | `age_preference` — AI extracted direction from reasoning |
| AI-parsed, direction unreadable | None | **0.50** | `age_preference_undirected` — staff review needed |

Directional mapping: the AI returns the direction in `age_direction` ("wants to be with older kids", "same age or older" → older). The rules it follows are one shared file, `config/prompts/_partials/age_preference_rules.txt`.

**Own age or own grade makes no request.** Both answers on the form already include the camper's own grade, so "kids his own age", "own grade", "younger or older" and a cabin or unit placement give no `age_preference`; a friend named in the same text is still a request. A text that asks for nothing else gives an empty list, which is a good parse: the answer is marked processed and the family's words stay on the camper.

**A grade named with no older or younger is compared with the camper's own.** A higher grade, alone or beside the camper's own, is older ("7th graders" or "6th/7th" for a 6th grader); a lower one is younger ("5th/6th"). Only the camper's own grade, or grades on both sides of it ("5th/6th/7th"), makes no request. The camper's grade can be missing, and 0 is stored both for kindergarten and for "no grade", so there the AI does not guess and leaves the direction out.

No direction is only for those answers and for a text that asks for older or younger kids but cannot be read; `age_preference` is then None and the request goes to staff review at 0.50 confidence.

**Traces:** the Phase 2 trace still carries `Phase2FinalResult.confidence_factors` (`debug/trace_models.py`), filled from the winning candidate's score breakdown in the orchestrator, not from a formula.

---

## Group References: Staff-Review Only

**Removed in PR #891.** The pipeline previously auto-expanded unnamed group references (siblings, last-year bunkmates, classmates, congregation) into individual bunk requests via `PlaceholderExpander` and a resolver registry. Production data showed ~61 garbage expansions per 1 useful result, so the feature was deleted.

Current behavior:

- Every `bunk_request` must name a specific camper.
- Unnamed group references ("last year's bunkmates", "kids from her school", "her twin" with no name given) and categorical exclusions ("loud kids") are dropped. The parse prompts extract nothing for them, `validate_request_type_for_field` skips a `bunk_with` or `not_bunk_with` with no target name, and `"unclear"` is not an accepted target. No `bunk_request` is written; the answer stays in `original_bunk_requests`.
- A staff-review record for these was documented here after #891 but never built (no code ever set `ambiguity_reason="no_named_individual"`). It was removed from the docs and from `parse_internal_notes.txt` in #2931.

See the six parse prompt templates under `config/prompts/parse_*.txt` for the AI-facing guidance. `HistoricalVerificationService` and `find_prior_year_bunkmates()` are retained for named-individual lookups like "Mike from last year" where the AI has a concrete name to resolve.

---

## Phase 3 Detail: AI Disambiguation

**File:** `services/phase3_disambiguation_service.py`

Only invoked for ambiguous results that have candidates but couldn't be uniquely resolved.

A list that rests on a parent's last name (`ResolutionResult.rests_on_a_parents_name`: two children with such a parent, or one such child and one who fits by her own name) skips this phase. The AI is never told parents' names, so it can't know why those children fit. If the friend graph doesn't settle the name, it waits for staff (PENDING).

```text
For each ambiguous resolution:
    │
    ├─ Build context (ContextBuilder.build_disambiguation_context):
    │   ├─ target_name and Phase 2's candidates cut to 10 (no second search)
    │   ├─ Per candidate: name, school, grade, age. On a list of several, also the
    │   │   friend-graph distance and friends in common; on a list with one child,
    │   │   which skips the friend graph, her city and congregation. Never parents' names
    │   ├─ Requester name, school, and the name of the session the request is for
    │   │   ("Unknown" when there is none)
    │   ├─ The other names in the same answer
    │   └─ Candidates who bunked with the requester last year, marked
    │       (find_prior_year_bunkmates)
    │
    ├─ Batch AI disambiguation call (temporary API errors are retried by
    │   BatchProcessor, as in Phase 1)
    │
    └─ Results:
        ├─ AI ranks candidates (ranked_selections):
        │   ├─ JW re-ranker checks the picks against the SAME 10 the model saw
        │   ├─ First-name-only target: confidence capped at 0.50
        │   └─ method="ai_disambiguation"
        │
        ├─ AI says no_match, or the re-ranker rejects every pick:
        │   └─ Stays unresolved (PENDING)
        │
        └─ Every name Phase 3 sent carries phase3_sent=true and the model's
            reasons in ai_p3_reasoning ({ranked_selections, reranker} or
            {no_match_reason}); those names get ai_parsed=true. A name in the
            same answer that Phase 2 resolved keeps ai_parsed=false and its
            ai_p1_reasoning.
```

---

## Delta Handling

The system has **two layers of delta detection**:

| Layer | Mechanism | Where | What Triggers Reprocessing |
|---|---|---|---|
| **Go → original_bunk_requests** | MD5 content hash | `bunk_requests.go:processRow()` | Content actually changed (hash differs). Clears `processed` flag. |
| **Python → bunk_requests** | `processed=""` flag | `original_requests_loader.py` | `processed` field is empty (never processed, or cleared by Go after change). |

**Force reprocessing:** Pass `force=true` to clear `processed` flags → Python re-fetches and reprocesses everything.

**Normal flow:**
1. Go computes MD5 of new CSV content
2. Compares to stored `content_hash` on existing record
3. Same hash → skip (no work). Different hash → update content, clear `processed`
4. Python only fetches records where `processed=""` — only changed/new records
5. Python deletes the requests made from an answer marked `content_changed`, whichever run it is, then saves the new ones. An answer read again with its text unchanged (below) is not marked, so what staff did with its requests stays
6. After processing, Python sets `processed` to current UTC timestamp and clears `content_changed`, but only where `content_hash` is still the one it read. An answer that changed during the run waits for the next one, and so do the camper's other answers, which may share a request with it

**Two answers can share one request.** When two of the family's answers, or two of staff's, ask for the same thing, staff see one request, under the stronger question (§ "One Speaker, One Request"). So when that answer changes or is cleared, the import also clears `processed` on the others behind the row (`readSharersAgain`), and the run that follows brings back what they asked for.

**The "changed answer" mark** on the session board's "What's new" window outlives that clearing: the run copies `content_changed` onto its own rows (`debug_pipeline_summary.answer_changed`). The window lists the season's newest upload that had answers to read, so its marks stay until the season's next one. An answer that was only added, or read again unchanged, is not marked, even when a failed run left it unread first. A changed answer stays marked until a run reads it, so after a failed run the next upload's run shows it as changed.

**A new answer can replace requests too.** When an answer was cleared while the processor was reading it, its request is saved with no answer behind it. If the family answers again before the next import has removed that request, the new answer is stored with `content_changed` set. Not once the camper's summer is over.

**Once the camper's summer is over, the stored words still follow the file, and no upload makes, changes or deletes a request** (owner, 2026-12-24, 2026-12-26 and 2026-12-27; `campersWhoseSummerIsOver`, `followFile`). The requests are then the record of that summer. The words are not only summer's: families rewrite the same answers when they sign up for another program, and the weekend pages show them. An answer names no session, so a camper with several is done when the last of them has ended: the day after its end date, camp time. Only active enrollments in main, embedded and all-gender sessions count, so a fall weekend changes nothing. What that means for all five fields:

- **Changed words** replace `content` only. `content_hash`, `processed` and `content_changed` stay, so nothing is read. If the camper signs up for another summer session, the next import finds a hash that no longer matches and has the answer read then. If the file is back to the words last read by then, they are stored again and nothing is read.
- **A first answer** is stored with `processed` set and no `content_hash`: not read now, but read after such a sign-up.
- **An answer still waiting to be read** (its run failed, or `reconcile_request_lifecycle` asked for it again) is read only while its words are the summer's own. If they came in after the summer, the import sets `processed`, empties `content_hash` and clears `content_changed`.
- **A blank cell** deletes the answer and leaves its requests.
- **A camper missing from the file** keeps both, answers and requests.

A camper no longer enrolled is not covered: theirs still go.

**Deleting a merged request frees the other one** (`pocketbase/bunk_requests/merged_away.go`). Staff merge two requests by hiding one behind the other (`merged_into`), and the processor joins two the same way. When the kept one is deleted, the hidden one is shown again. If staff had declined the kept one, or changed whom or what it asks for, or had declined another one behind it and not decided since, one the processor had hidden comes back waiting (`needs_review`), because approved it would undo what they decided; the family's dropdown comes back approved. When the hidden one is deleted, its question leaves the kept one's `source_fields`, `merged_sources` and source links, and a request the processor joined gives back what it took from that answer (a higher confidence, a status a fuller name had settled), unless another answer still behind it says the same.

### Which Session a Request Counts In

**File:** `bunk_request_processor/shared/request_session.py`

A camper can be enrolled in two summer sessions, and their answer is read for one of them. When the friend it names is not in that one but shares another with the camper, the request is saved in the session they share (owner ruling 2026-12-23). The rule is `session_to_count_in`:

1. The friend is in the session the answer was read for: it stays there.
2. Otherwise, a session both are enrolled in that has not ended (the lowest CampMinder id, if there are several).
3. Otherwise it stays, and the disposition rules above decline a `bunk_with` or settle a `not_bunk_with`.

Two places ask it: the processor before it saves, and Phase C (below) for a request already stored, so a request also moves when the second enrollment comes later. A session that has ended takes no request, so a finished summer stays as it was. A name nobody in the first session answers to is looked for once more from the camper's other sessions (`ResolutionPipeline.batch_resolve`); two campers of that name in two of those are left for the AI or staff.

A forced run of one session clears only the requests filed in that session. One the rule put in the camper's other session stays as it is, staff's work on it included.

### When a Camper Switches Session

**File:** `pocketbase/sync/reconcile_request_lifecycle.go` (nightly, before `process_requests`)

A request belongs to one session, and the solver reads only the session it is solving. A switch changes no form answer, so neither delta layer above sees it. This job does. For each requester it compares the sessions on their stored requests with **every** session they are enrolled in that season (`status_id = 2`, any session type), so a camper in two sessions, or in a summer session and a family weekend, has not moved.

| What it finds | What it does |
|---|---|
| A request in a session the camper is no longer in | Declines it as `session_mismatch`; never deletes it. What it was is kept in `metadata.before_session_move` |
| An answer with such a request (declined already or not) and no request in any session the camper is in | Clears `processed`, so the answer is read again for the new session |
| A request it just declined that no session the camper is in has, though another request of the same answer is in one (see "Which Session a Request Counts In") | The same |
| The camper is back in the session | Puts back the requests this job declined, exactly as they were. One naming another camper waits until Phase C (below) would leave it standing: the friend is enrolled in the session, or the one to be kept apart in any summer session |
| A request staff edited, made by hand or merged | The same as the rows above (owner ruling 2026-12-23): nothing but its status and reason changes, so a merged pair still points at each other. The run logs how many (`staff_requests_declined`) |
| A request already declined, by staff or by the pipeline | Never writes it, so nothing brings it back |
| No summer session left, or an enrollment whose session cannot be read | Skips the camper; the upload's purge handles campers who left |

An answer is always read again on the night one of its requests is declined here, unless the same request is already in a session the camper is in. After that, an answer already read since the camper's enrollment last changed is not read again, whatever that read produced. That is what stops a declined leftover sending the same answer to the AI every night.

Each camper is handled in one transaction that reads their requests afresh, so a staff edit made while the job runs is kept, and a request is never declined without its answer being cleared.

**Staff can still overrule it.** Saving one of these declined requests in Kindred (Approve, Reject or an edit) makes it staff's own again: a hook in `pocketbase/bunk_requests/hooks.go` drops the note and the `session_mismatch` reason, so nothing puts the request back after staff rejected it. The hook is needed because a Reject on a declined row changes nothing the job could see. The bulk Reject saves these too, though it sends nothing for any other row that is already declined. An Undo of either puts the note back, so the request is the job's again. While the camper is still away, a request staff approve again is declined again by the next run, with a fresh note.

A request staff made by hand has no form answer behind it, so nothing re-creates it in the new session. Staff have to add it there.

### When the Other Camper Cancels, Moves or Gets In

The target side is Phase C (`orchestrator/target_enrollment_reconcile.py`). It runs at the end of every processing run, and on a night with no new answers too, but never on a dry run. It gives each stored request the status the disposition rules above would give it for where the *requestee* is now:

| Where the other camper is | `bunk_with` | `not_bunk_with` |
|---|---|---|
| Enrolled in the session | Stands; one declined for enrollment comes back PENDING `enrollment_change` | The same |
| Enrolled in another summer session | DECLINED `session_mismatch` | Keeps its status: the two are apart. One declined for this comes back RESOLVED `cross_session_satisfied`, or PENDING `needs_review` below 0.80 confidence or after a merge, or PENDING with the first-name reason when a first name alone is not enough |
| Enrolled only in a family weekend or another session without cabins to request | DECLINED `session_mismatch` | The same |
| Enrolled nowhere: cancelled, or only waitlisted (or applied, or asked about it) | DECLINED `target_not_attending` | The same |

"The session" is the one the request counts in (above). Phase C moves a request there first, unless the requester has left the session it is in or the same request already exists in the other one. A move keeps the status and reason unless the table changes them, and it waits for a complete attendee sync as a decline does.

**A boy and a girl in the session** are checked there too, in a session that has not ended and is not an all-gender one. A `bunk_with` the matching itself approved is declined as `boy_and_girl`: that reaches requests from before the rule, and a gender changed in CampMinder. One that waits keeps waiting. One approved on a first name alone, a `not_bunk_with` included, goes back to PENDING `first_name_boy_and_girl`, as it would on a first reading. One declined for the friend's enrollment, whose friend is now in the session, is declined as `boy_and_girl` when the rules are sure of the stored match, and otherwise comes back PENDING as any other. One declined for it comes back PENDING `needs_review` when the field no longer says a boy and a girl, or when the friend has left this session for an all-gender one the camper is in too (the request moves there). Two who are in both sessions at once stay declined: the request counts in one session only. What staff approved, rejected, merged or made by hand stays as they left it. An approval from before `staff_touched` is known by its reason: the matching never approves with `needs_review`.

Waitlisted is not enrolled (owner ruling 2026-12-23), for this session or another. A request naming a waitlisted camper stays declined until that camper gets in, then comes back for staff to approve. If staff approve one before that, the next night's run declines it again.

Nothing is written when the request reads right already. Declines wait when the season's newest attendee sync failed, had errors or rejections, or removed rows, because a camper missing from one short read would cost staff their approval. A cancellation changes a row and removes none, so it is still caught the same night. A declined request staff have touched comes back only when the friend enrolls in the session.

Phase C brings a request back only while the requester is still in that session. It also leaves alone a request this job will put back itself. Phase C runs on uploads too, and there it could reach a returned camper's request first and leave staff's approval waiting for review. A request staff merged while it was set aside is the exception: unless its `before_session_move` note is its own (an older merge may have copied the other request's), this job leaves it and Phase C reopens it as pending.

---

## Who Reads a Request's Words

Every signed-in user reads `bunk_requests`: who asks, for whom, the kind, the status and which form
question it came from. The words need `bunking.manage` (owner, 2026-12-26), because some come from
Internal Notes and Bunking Notes: `original_text`, `source_fragment`, `source_detail`, `parse_notes`,
`keywords_found`, `ai_p1_reasoning`, `ai_p3_reasoning`, `confidence_explanation`,
`manual_review_reason`, `resolution_notes` and all of `metadata`, which repeats them.

Those fields are `hidden` on the collection (migration 1500000291), so PocketBase leaves them out of
replies and refuses to filter or sort by them. `pocketbase/bunk_requests/private_words.go` sends them
to admins and holders of `bunking.manage`, and saves what those staff write to them. FastAPI reads as
a superuser and gets them all, so a route open to everyone must not pass them on. A new text or JSON
column fails `TestBunkRequestWordsNeedBunkingManage` until it is hidden or listed there as open.

## Field Classification

| Field | Source | AI Parse? | Parse Method | Output Type |
|---|---|---|---|---|
| `bunk_with` | Parent form | Yes | AI extracts person names | BUNK_WITH requests |
| `not_bunk_with` | Parent form | Yes | AI extracts person names | NOT_BUNK_WITH requests |
| `bunking_notes` | Staff notes | Yes | AI extracts names + context | BUNK_WITH or NOT_BUNK_WITH |
| `internal_notes` | Staff notes | Yes | AI extracts names + context | BUNK_WITH or NOT_BUNK_WITH |
| `socialize_with` | Parent dropdown | No | Direct mapping | AGE_PREFERENCE (OLDER/YOUNGER) |

**What real seasons show:** most source rows are `bunk_with`. Age preferences that the AI reads out of `bunk_with` text far outnumber the `socialize_with` dropdown. `bunk_with` also produces NOT_BUNK_WITH requests, because parents write negative wishes there rather than in the separate `not_bunk_with` field, which is almost empty. `bunking_notes` generates both BUNK_WITH and NOT_BUNK_WITH from staff notes.

---

## One Speaker, One Request

**Files:** `processing/deduplicator.py` (the rules), `processing/stored_requests.py` (what earlier runs saved), `_hide_behind` in `orchestrator.py` (the save)

Two speak about a camper: the family (the form, the dropdown, and what it told us, typed in by hand as `manual`) and staff (their "do not bunk with" field and the two notes). What one speaker asks for in several answers is one request, whichever night each is read (owner, 2027-01-01). The family's and staff's are never joined: each keeps its own request and what was decided about it, so a friend named in the form and in a staff note is two. Before the deduplicator runs, the camper's stored requests for the same are put into the batch beside the new ones, each as its own answer alone made it. So the same rules decide every case, and every order ends the same.

- **Only the same meaning is joined:** the same child (or, when nobody was found, the same name written), the same kind, the same session. Together and apart never, older and younger never, and one that is unclear about the age with nothing.
- **Every answer keeps a request of its own.** The weaker ones are hidden behind the one that leads (`merged_into`), as in a staff merge. The leading one lists them in `source_fields` and `metadata.merged_sources`, and `bunk_request_sources` links every answer to it, its own with `is_primary`. So Split works, and an answer that changes or is emptied brings the other back.
- **The processor's own joins are told from staff's merges** by `metadata.joined_into` on the hidden request (the one it was hidden behind). A staff merge has `merged_from` on the kept one instead. `metadata.before_join` on the leading one says what it took from the others, for when one leaves.
- **What staff did stays.** A later answer that is not stronger goes behind a request staff approved, declined, changed or merged, and changes only its list of answers. A stronger one leads and takes staff's approval with it. If staff had declined the weaker one, the stronger one waits for them (`needs_review`): they have not seen that it asks for the same.
- **Nothing in force goes out of sight behind something that is not** (`may_hide`). An approved request never goes behind one that waits or that Kindred declined, only behind staff's own, or behind one that waits because staff declined what is behind it (beside that one it would undo the decline). One that waits never goes behind one that does not, unless both write the same name: staff would not see the doubt. Then both stand until staff decide.
- **When staff change whom or what a request asks for** (`saveStaffEdit` in `pocketbase/bunk_requests/merged_away.go`), what the processor had hidden behind it is a request of its own again, in the same save. Only one that writes the same name stays when staff pick another child: what they say about the name goes for it too.
- **Split stays split.** A split marks both requests (`metadata.split_apart`), a reworded answer takes the mark over, and the processor joins none of them again.
- **What is typed in by hand outlives every upload** (owner, 2027-01-01). The form naming the same friend leads, with the typed-in one behind it. When the form changes or is emptied, only the form's request goes, and the typed-in one is shown again. A form request that staff declined never hides one typed in later.
- **Staff can decide while a run is saving.** Before it saves a join, the run looks at the stored requests in it once more. If one is not as it was read, nothing of that join is saved, and the next run reads the answer again.
- **The same answer read again** changes nothing. Two requests stored apart before 2027-01-01 become one when one of their answers is read again.
- Requests joined before 2027-01-01 have no hidden request for the weaker answers, only their lines in `merged_sources`. They can't be split until their answers are read again.

The key varies by request type:

| Request Type | Key | Cross-Field? | Rationale |
|---|---|---|---|
| AGE_PREFERENCE | `(requester, "older" or "younger", AGE_PREFERENCE, speaker, year, session)` | Within one speaker | The form's text and the dropdown that ask for the same age are one request. A stored one counts as staff left it (`age_preference_target`) |
| BUNK_WITH / NOT_BUNK_WITH | `(requester, target, type, speaker, year, session)` | Within one speaker | Staff's field and a staff note about the same child are one request. A hard separation (staff's field, or for the family one typed in by hand) leads its speaker's answers, so it is never softened |
| Nobody named, or an unclear age | the same with `None` in second place | No | Joined with no other answer. The same answer saying it twice is one request |

`speaker` is `source_from_field` of the answer: `family` or `staff`. When requests share a key, the one that leads is chosen by `source_priority` (the form, then by hand, except that a "not with" typed in by hand is a ban and comes before the form's, then staff's "do not bunk with", then the two staff notes, then the dropdown), then an approved one before any other, then by confidence, then by the order the questions are read in (`strongest_first`). An old staff note (`stale_dated_note`) never leads a current answer. `join()` lists every answer in `merged_sources`.

**AGE_PREFERENCE cross-field dedup:** If `bunk_with` produces AGE_PREFERENCE OLDER (AI-parsed from "I want older kids") and `socialize_with` also produces AGE_PREFERENCE OLDER (dropdown), both are the family's, get the same key, and are one request.

**When the form and the dropdown disagree** on older or younger, each is a request of its own and both are approved (owner, 2027-01-01): reading finds out what each answer asks for and settles no conflict. That is for Optimize and for staff.

- **The dropdown's request never goes behind one that is not approved** (`may_hide`). A form answer that says neither older nor younger waits alone, and declining it leaves the dropdown's. A form request that waits, or that staff or an enrollment job declined, does not take a new dropdown answer behind it either, also when both ask for the same age. Nor does one that waits because staff declined the same age typed in by hand.
- **When an answer changes or is emptied**, its own request goes and the other answer's stays as it is. A dropdown answer also leaves the `merged_sources` of the requests it was merged into (`_take_dropdown_off_lists` for a changed answer, `takeDropdownOffLists` in the Go import for an emptied one): before every answer kept a request of its own, that list was all there was of it.
- **What staff did stays.** A request staff edited, made, merged or split again is never changed by a later answer. The answer that changed is another matter: its old request goes with staff's work on it, as for every request type.
- **A staff note** about older or younger is staff's own request, and is not compared with the family's.
- **Which one counts** is for Optimize. It gives the dropdown no weight, so of two that disagree the form's counts. If the dropdown ever gets weight for a family that has nothing else, "nothing else" must also mean no approved older or younger from the form.

`tests/integration/pocketbase/test_age_answers_through_the_night.py` runs these cases through the real jobs.

---

## Session Types and Multi-Enrollment

**File:** `data/repositories/session_repository.py`

Campers may be enrolled in multiple sessions simultaneously (e.g., Session 2 + Family Camp + B'Mitzvah Program). Only bunking-relevant sessions matter for name resolution session matching.

```python
VALID_BUNKING_SESSION_TYPES = {"main", "embedded", "ag"}
```

| Type | Sessions (2026) | Examples |
|---|---|---|
| `main` | 4 | Session 2, Session 3, Session 4, Starter Camp 1 |
| `embedded` | 3 | Session 2a, Session 3a, Starter Camp 2 |
| `ag` | 3 | All-Gender Cabin sessions |

Non-bunking types: `family`, `quest`, `bmitzvah`, `hebrew`, `teen`, `tli`, `training`, `adult`, `school`, `other`.

**Multi-enrollment is common:** most campers are in one session, but a real share are in two, and some are in three or four.

`bulk_get_sessions_for_persons()` in `AttendeeRepository` must use `get_full_list` (not `get_list`) to handle multi-enrolled campers, and filter results to `VALID_BUNKING_SESSION_TYPES` so that family camp enrollments don't corrupt session matching.

---

## What Each Stage Contributed (March 2026 Runs)

Three full runs in March 2026 were compared stage by stage. This repo is public, so the results are given in words. The pipeline has changed since: `disposition/disposition_rules.py` now decides the status, and group expansion was removed (PR #891).

- **Session matching decides most of the outcome.** One bug there left most requests pending; fixing it made most of them resolve without staff.
- **Exact matching carries the pipeline.** It resolved the large majority of names. Fuzzy, phonetic, single-name and school matches almost never resolved by themselves and mostly went to staff review. Matches among last year's bunkmates were few, and all of them resolved.
- **A drop in the resolved share can be a failed AI call.** The last run looked worse only because OpenAI errors silently dropped requests (fixed in PR #794).

| Stage | What it did |
|---|---|
| No-preference detection | Useful. Skips "n/a" and "none", all in `bunk_with` |
| NA prefix stripping | Useful. Keeps an age preference after an "N/A;" prefix. **Gap:** text like "None. Preference for own grade/older" is caught by no-preference detection first, which drops the preference |
| Type validation | Safety net. Enforces not_bunk_with → NOT_BUNK_WITH and rejects group references with no name |
| Reciprocal detection | High value. A large share of requests are reciprocal |
| Unit name validation, hallucination detection | Rare, and correct when they fired |
| Temporal conflict filter | Never fired. Relevant only for the notes fields |
| Self-reference detection | Never fired. A free safety net |
| Staff name detection | Mostly false positives: it matched sentence fragments such as "Also add" and "I just" |

### Unresolved Names

Names that match nobody are misspellings, children not enrolled yet, and people who are not campers. A first name alone gives a candidate list for Phase 3.

Known resolution gaps (unchanged from prior analysis):

- **Nickname-to-full-name prefix matching**: "Liv Garcia" → Olivia Garcia exists but `preferred_name` is "Olivia" not "Liv". No prefix matching strategy.
- **Parenthetical nicknames**: "Liam (Nickname)" — nickname in parentheses not stripped before matching.
- **Single-letter spelling variations**: "Emma Johnson" vs "Emma Johnsen" — close enough for fuzzy but not always caught.
- **Input normalization**: " Noah Johnson" (leading whitespace), "EMMA CHEN" (all-caps).
- **AI misparses from notes**: "AG-identified campers" — staff shorthand parsed as person names.
- **NOT_BUNK_WITH misparses**: categorical exclusions (demographic or trait references) parsed as person target names from bunking_notes. These are category references, not individuals. Addressed by PR #891: now emitted as a single PENDING staff-review record with `ambiguity_reason="no_named_individual"` rather than an invented target name.
- ~~**Parent surname index empty**~~: fixed. It was no cache bug: `parent_names` is a JSON column, so PocketBase's client returns a list, and `Person.parents` read only JSON text and answered "no parents" for every child. Test it from a real SDK `Record`, not from a JSON string.

---

## Architectural Improvement Opportunities

Identified from production data analysis (2026-03-18). Pending implementation.

1. **Split socialize_with** out of the main pipeline. Fork early (after direct parse), merge before dedup. socialize_with currently rides through 10+ stages as a no-op passenger.
2. **Lazy + concurrent cache init.** Temporal name cache and social graph initialize unconditionally. Guard on whether any AI-parsed results need name resolution. Run both concurrently (`asyncio.gather`).
3. ~~**Remove Phase 2.5**~~ — Addressed by PR #780: `historical_year` now extracted by AI parse and wired through to Phase 2.5 verification.
4. **Scope temporal conflict filter** to notes fields only (zero hits on other fields).
5. **Scope NA stripping** to `bunk_with` only (zero hits on other fields).
6. **Guard staff detection** on `source_fields` filter (no-op when processing non-notes fields).
7. ~~**Conditional post-expansion conflict filter**~~ — Superseded: group-expansion feature removed entirely in PR #891.
8. **Fix Phase 3 string contract.** Phase 3 exclusion uses `rr.method != "age_preference"` (fragile string). Use `RequestType.AGE_PREFERENCE` enum.
9. ~~**Improve Phase 2 resolution**~~ — Partially addressed by PR #780: jellyfish Jaro-Winkler matching catches close name variants (one letter more or less), `nicknames` library provides broader nickname coverage (Rob→Robert), and preferred_name matching in exact strategy. Remaining gap: prefix matching (Liv→Olivia) not yet implemented.
10. ~~**Expand conflict detection**~~ — Addressed: ConflictDetector now receives AttendeeRepository for full session visibility. BUNK_WITH cross-session → auto-DECLINED, NOT_BUNK_WITH cross-session → auto-RESOLVED.
11. ~~**Method-aware auto-resolve thresholds**~~ — Superseded by cross-session auto-decline. The 0.6975 PENDING cases are now correctly DECLINED (BUNK_WITH) or RESOLVED (NOT_BUNK_WITH) based on session enrollment data.
13. **Extract shared strategy methods to BaseMatchStrategy.** `_apply_session_adjustment_simple()`, `_calculate_confidence()`, and `_disambiguate_with_session()` are duplicated across `FuzzyMatchStrategy` and `PhoneticMatchStrategy`. Extract to base class to reduce ~160 lines of duplication.
14. **Fix N+1 spread filter query in resolution pipeline.** `resolution_pipeline.py` batch-loads all persons at line 212, but re-queries `person_repo.find_by_cm_id(requester_cm_id)` inside the per-request loop at line 284 when spread filter is enabled. Should reuse the pre-loaded dict.

### Proposed Conditional Gating Architecture

One pipeline with conditional stages + late merge for socialize_with:

```text
Input: original_bunk_requests rows
  │
  ├─ [if notes fields in scope]: Staff name detection (build global set)
  │
  ├─ Fork by parse type:
  │   ├─ socialize_with ──→ direct parse ──→ HOLD
  │   └─ AI fields ──→ Prepare parse requests (NA strip, no-pref)
  │                      │
  │                      ├─ Phase 1: AI Parse (with retry rounds)
  │                      ├─ Type validation
  │                      ├─ [if notes fields]: Temporal conflict filter
  │                      ├─ Source text validation
  │                      │
  │                      ├─ [lazy, concurrent]: Cache init (temporal + social graph)
  │                      ├─ Phase 2: Local resolution
  │                      ├─ [if unresolved]: Phase 3 AI disambiguation
  │                      │
  │                      ├─ Conflict detection (BUNK_WITH/NOT_BUNK_WITH only)
  │                      └─ Request builder
  │
  ├─ MERGE POINT ◄── socialize_with results + AI-resolved results
  │
  ├─ Self-reference validation
  ├─ Deduplication (cross-field — catches AGE_PREFERENCE overlap here)
  ├─ Reciprocal detection
  │
  ├─ Save to bunk_requests
  └─ Mark original_bunk_requests processed
```

---

## Key Constants and Thresholds

**Source:** `shared/constants.py`, `core/constants.py`, `disposition/disposition_rules.py`, PocketBase `config` table

| Constant | Default | Purpose |
|---|---|---|
| Auto-resolve threshold | 0.85 | Confidence ≥ this → RESOLVED status |
| Reciprocal floor | 0.70 | A reciprocal BUNK_WITH (A→B and B→A both exist) at or above this → RESOLVED (`RECIPROCAL_MIN_CONFIDENCE`; the old +0.10 boost went with #823) |
| Historical verification boost | +0.10 | Added when prior-year bunk verified (capped 0.95) |
| Exact match same-session | 0.95 | Highest local resolution confidence |
| Fuzzy nickname base | 0.85 | Nickname variation match |
| Phonetic soundex base | 0.70 | Soundex phonetic match |
| Unresolved ID range | -1B to -1M | Deterministic negative IDs from MD5 hash |

---

## Key Files Reference

### Go (Stage 2)
| File | Purpose |
|---|---|
| `pocketbase/sync/api.go` | Upload handler, CSV validation, save with backup |
| `pocketbase/sync/bunk_requests.go` | CSV→original_bunk_requests sync with MD5 delta |
| `pocketbase/sync/process_requests.go` | Thin Go wrapper calling Python API |
| `pocketbase/sync/reconcile_request_lifecycle.go` | Makes requests follow a camper who switched session |

### Python (Stage 3)

#### Entry & Loading
| File | Purpose |
|---|---|
| `api/routers/internal.py` | FastAPI endpoint `/api/internal/process-requests` |
| `bunk_request_processor/process_requests.py` | Main entry: load config, load data, run orchestrator |
| `bunk_request_processor/integration/original_requests_loader.py` | Load from original_bunk_requests, delta filtering, mark processed |

#### Orchestrator & Phases
| File | Purpose |
|---|---|
| `bunk_request_processor/orchestrator/orchestrator.py` | Main pipeline: 3 phases + validation + conflict detection |
| `bunk_request_processor/services/phase1_parse_service.py` | AI parsing: text → ParsedRequests |
| `bunk_request_processor/services/phase2_resolution_service.py` | Name resolution: ParsedRequest → ResolutionResult |
| `bunk_request_processor/services/phase3_disambiguation_service.py` | AI disambiguation for ambiguous cases |

#### Resolution Strategies
| File | Purpose |
|---|---|
| `bunk_request_processor/resolution/resolution_pipeline.py` | Cascade orchestrator for strategies |
| `bunk_request_processor/resolution/strategies/exact_match.py` | First+Last name DB lookup |
| `bunk_request_processor/resolution/strategies/fuzzy_match.py` | Nickname, spelling, normalized, parent surname |
| `bunk_request_processor/resolution/strategies/phonetic_match.py` | Soundex, Metaphone, nickname groups |
| `bunk_request_processor/resolution/strategies/school_disambiguation.py` | School+grade+location disambiguation |

#### Supporting Services
| File | Purpose |
|---|---|
| `bunk_request_processor/services/staff_note_parser.py` | Extract staff attribution from bunking_notes |
| `bunk_request_processor/services/request_builder.py` | Build final BunkRequest with status/priority/metadata |
| `bunk_request_processor/services/staff_name_detector.py` | Detect staff/parent names to exclude |
| `bunk_request_processor/processing/batch_signals.py` | Detect A→B + B→A reciprocal pairs and household co-requests (inputs to the disposition rules) |
| `bunk_request_processor/processing/one_name_read_as_two.py` | Joins a child's full name the AI gave back as two |
| `bunk_request_processor/processing/only_named.py` | Finds the campers an answer names in full and no request is for |
| `bunk_request_processor/disposition/disposition_rules.py` | RESOLVED / PENDING / DECLINED for a resolved match |
| `bunk_request_processor/processing/deduplicator.py` | Cross-field bunk request deduplication |
| `bunk_request_processor/conflict/conflict_detector.py` | Detect and resolve conflicting requests |
| `bunk_request_processor/data/repositories/session_repository.py` | Session type classification, `VALID_BUNKING_SESSION_TYPES` |

#### Data & Models
| File | Purpose |
|---|---|
| `bunk_request_processor/core/models.py` | ParseRequest, ParsedRequest, ParseResult, BunkRequest, Person |
| `bunk_request_processor/shared/constants.py` | SourceField enum (V2 names), processing fields, patterns, thresholds |
| `bunk_request_processor/core/constants.py` | AI confidence thresholds |
| `bunk_request_processor/integration/ai_service.py` | Shared AI types, re-exported from `ai_types.py` |
| `bunk_request_processor/integration/batch_processor.py` | Batch AI calls with rate limiting |

### Frontend (Stage 1)
| File | Purpose |
|---|---|
| `frontend/src/components/BunkRequestsUpload.tsx` | Upload UI component |
| `frontend/src/services/sync.ts` | `uploadBunkRequestsCSV()` API call |

---

## Pipeline Debug Trace Reference

The pipeline debug tool captures trace data at every phase when `collect_traces=true` is set on the process-requests API, or when using the Pipeline Debug page's "New Trace" flow. Traces are stored in the `debug_pipeline_traces` PocketBase collection as JSON.

**Schema source:** `bunking/sync/bunk_request_processor/debug/trace_models.py`
**TypeScript types:** `frontend/src/components/pipeline-debug/types.ts`

### What Each Phase Captures

| Phase | Key | What's Captured |
|---|---|---|
| **Pre-P1** | `pre_phase1` | Action taken (parsed/skipped/direct_mapped), skip reason, original vs cleaned text, staff metadata, requester info (name, CM ID, grade), session IDs, socialize mapped value, field path, N/A prefix stripped |
| **P1 Parse** | `phase1_parse` | Per intent: target name, request type, confidence, keywords, AI reasoning + chain-of-thought, parse notes, needs_clarification, temporal info. Plus: ran flag, token count, processing time, sanitization (suspicious detection, risk level, confidence penalty), raw AI response, is_valid, error message |
| **Validation** | `validation` | Type validation (passed flag + rejected list), temporal conflicts (filtered count + details), source text validation (rejected count, hallucinated names, unit/cabin names) |
| **P2 Resolution** | `phase2_resolution[]` | Per intent: target name, fast paths tried + results, all candidates with score breakdowns (session match, grade proximity, social signal, spread filter), pipeline strategies tried in order with confidence/candidate counts, final result (person CM ID, name, confidence, method, resolved/ambiguous flags, **confidence_factors** from scorer — formula, component scores, weights, weighted total), staff filtered flag, hallucination detected, social graph details (enhanced, connection strength, shared friends, smart resolved, reranked), spread filter applied |
| **P2.5 Historical** | `historical_verification` | Whether verification ran, boost applied flag, original confidence, boosted confidence (boost is +0.10, capped at 0.95) |
| **P3 Disambiguation** | `phase3_disambiguation[]` | Per intent: target name, ran flag, candidates sent (top 10 with details), AI context, AI selection (person CM ID), AI reasoning + chain-of-thought, result status (not_needed/resolved/no_match/still_ambiguous), confidence before/after |
| **Post-Pipeline** | `post_pipeline` | Conflict detection (has_conflict + serialized V2Conflict details with type, severity, auto_resolvable), self-reference detected, reciprocal (detected, boost applied, boost amount, pair CM ID), deduplication (was_duplicate, kept_over), final bunk requests list (requester/target CM IDs, names, request type, status [RESOLVED/PENDING/DECLINED/DEDUPED], confidence, priority, resolution method, is_placeholder, declined reason). Deduped-out requests are marked status=DEDUPED in traces rather than showing stale pre-dedup status. |

### Debug Tool UI

The Pipeline Debug page (`/summer/debug/pipeline`) provides:
- **Batch overview**: Select a trace-enabled run → see summary table with PB-native filtering (status, confidence, resolution method, session, source field, Phase 3 triggered)
- **Drill-down**: Click a row → React Flow canvas with 7 phase nodes. Click any node → detail panel showing all captured data for that phase
- **New Trace**: Pick a specific camper → run their requests through the pipeline (optionally stop at any phase) → see results immediately
- **Re-execution**: "Run Again" (single phase, dry-run) or "Run From Here →" (cascade through remaining phases)

---

## Known Issues (as of v3.11, 2026-03-26)

### P0: Critical

**PB Go-side timeout shorter than API processing time.** The Go sync caller (`process_requests.go`) used a 35-minute timeout (now 120 minutes by default, `PROCESS_REQUESTS_TIMEOUT_MINUTES`). A full-force run took longer than two hours. PocketBase logs `context deadline exceeded` and thinks the run failed, but the FastAPI API continues processing as an orphan and completes successfully. Data is written but the Go caller doesn't know.

### P1: High

**~~OpenAI transient failures silently drop requests.~~** Fixed in PR #794. `BatchProcessor` now retries all transient errors (timeout, 500, rate limit, connection) with exponential backoff at the batch level (up to 5 retries). `openai_provider.parse_request()` re-raises transient errors for callers to retry. Individual item failures within a batch are tagged and the batch continues. Phase 1 adds up to 3 retry rounds (30s/60s/60s) with reconciliation logging showing transient vs permanent failures.

**~~Confidence threshold `> 0.9` should be `>= 0.9`.~~** Obsolete: #823 deleted `confidence_scorer.py` and an exact match now resolves by rule (`exact_match`). As found: `confidence_scorer.py:198` uses strictly greater than. ExactMatchStrategy returns 0.90 for no-session-info and parent-surname matches. These get classified as "partial" (name_score=0.7) instead of "exact" (name_score=1.0), producing confidence 0.6975 instead of 0.9075. Those exact matches stayed pending, even with the reciprocal boost.

**PocketBase 400 on large IN clause.** Bulk person lookup with ~240 IDs exceeds PocketBase's URL/filter length limit. Need to chunk bulk lookups into smaller batches.

**~~OBR processed flag doesn't distinguish success vs error.~~** Fixed: an answer whose AI call failed is not stamped read, so the next run reads it (`_hold_back_failed_ai_calls`).

### P2: Medium

**AI response logging at INFO.** Every AI response with full request text and parsed output (~800+ lines per run). Single biggest log noise source. Should be DEBUG.

**API key partially logged.** `process_requests.py` logs the first eight and last four characters at INFO level. Even truncated, should be masked entirely.

**Staff name detection false positives.** Heuristic matches sentence fragments as staff names: 'Also add', 'Director', 'Eve to', 'I just', 'This was'. It also matches a camper a note quotes ('Quiana Voss said'); an enrolled camper's exact full name is matched all the same. Needs tighter matching (minimum word count, name-like pattern check).

**NOT_BUNK_WITH AI misparses** (historical, fixed in PR #891). Category references from bunking_notes were being parsed as person names. These are group/category descriptors, not individuals; the current pipeline drops them (see Group References above).

**N/A entries with trailing age preferences.** No-preference detection catches entries like "None. Preference for own grade/older" and "N/A\nOwn Grade/Younger", dropping the trailing age preference content. These should be parsed for the age preference after stripping the N/A prefix.


**`_estimate_batch_size` uses midpoint average, not actual batch sizes.** When a batch fails, `batch_parse_requests` estimates the failed batch's size as `(MIN_BATCH_SIZE + MAX_BATCH_SIZE) // 2` = 27, but actual batch sizes vary with dynamic sizing. This can silently skip items or double-count them in the failure path. Should track actual batch sizes alongside batch results instead of re-estimating.

**`batch_disambiguate` failure fallback uses wrong size estimate.** Uses `len(disambiguation_requests) // max(1, len(batch_results))` (floor division) to estimate failed batch size. Wrong whenever batches are unequal in size (which is the normal case with dynamic batching). Same root cause as `_estimate_batch_size` — actual sizes aren't preserved.

**Duplicate `_create_failed_result` in two classes.** `BatchProcessor._create_failed_result` and `Phase1ParseService._create_failed_result` are identical — same signature, same `ParseResult` construction, same metadata shape. Should be extracted to a shared utility in `core/models.py` or Phase1 should delegate to `self.batch_processor._create_failed_result()`.

### P3: Low

**Some records escape force-clear.** Force mode skipped a few already-processed records. These have a different field pattern that escapes the clear filter.

**~~Reciprocal formula slot dead.~~** Obsolete: #823 deleted the formula; reciprocity is now a disposition input (`batch_signals.py`). As found: `reciprocal_score = 0.0` hardcoded in `confidence_scorer.py:321` with 0.05 weight. The actual reciprocal boost (+0.1) is applied separately by `reciprocal_detector.apply_reciprocal_boost()`. The formula slot should be removed or unified with the detector.

**Log level audit needed.** Multiple INFO-level messages should be DEBUG: "Processing batch request X/Y", "AI parsed RequestType.AGE_PREFERENCE from bunk_with field", "Created unresolved request for...", "Invalid RequestType.BUNK_WITH request without target name", session graph build stats, cache building details, individual name resolution matches.

**Fuzzy matches near threshold.** Some fuzzy matches sit at confidence 0.8175, just below the 0.85 auto-resolve threshold. Method-aware thresholds (e.g., exact_match at 0.82 trusted more than phonetic at 0.87) would rescue these.
