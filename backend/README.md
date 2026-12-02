# MARA Backend

The backend runs MARA's research workflow using FastAPI, LangGraph, OpenAI GPT-5.1 and Tavily.

## Workflow

- The input guard screens requests and masks personal information.
- In **Automatic** mode, the classifier routes questions to CHAT, LOOKUP or RESEARCH. **Web Research** mode uses the research workflow unless the request is blocked.
- The research workflow plans searches, retrieves web and academic sources, and writes a cited answer.
- The streaming endpoint reports agent progress to the frontend.

Run history and conversation state are stored in memory and reset when the backend restarts.

## Optional evidence persistence

MARA can save the final numbered sources used by research and lookup answers to PostgreSQL.
This does not persist reports, run history, or conversation checkpoints, and it does not
verify that a source supports a claim. If the writer fails before producing its final
sources, those sources are not saved.

Set `DATABASE_URL` to a pooled Neon PostgreSQL connection string and
`DATABASE_MIGRATION_URL` to its direct connection string in `.env`, then run:

```powershell
python -m alembic upgrade head
```

The migration uses `DATABASE_URL` if the direct URL is not set. Never commit connection
strings. Without `DATABASE_URL`, answers work as before. If a database write fails or
times out, the answer still completes; check backend logs for the run ID and persistence
outcome. No public evidence-reading API is provided.
Retrieval timestamps are left empty because the current search pipeline does not record them.
For Neon URLs that require channel binding, the async driver instead verifies the server
certificate and hostname (`verify-full`); the direct migration connection uses the URL as-is.

The table stores the source excerpts, URLs and search queries MARA already uses, which
may contain sensitive information. Do not store full pages or credentials. The intended
development retention period is 30 days, but **cleanup is manual**, not automatic.
For example, after connecting to the correct database, delete expired evidence with:

```sql
DELETE FROM evidence_records WHERE created_at < now() - interval '30 days';
```

Back up data and confirm the database before deleting. Review provider terms and your
privacy requirements before enabling persistence.

## Claim-support check

After a research answer is finished, MARA checks up to 8 cited sentences against the
source excerpts they cite (the same text the writer saw and evidence persistence stores).
An LLM judge marks each as `yes`, `partly`, `no` or `unparsed`. A cited source with an
empty excerpt is `no_evidence`. MARA also records whether a sentence adds details the
excerpts lack, and whether the judge's supporting quote is really in the excerpts.

The check is report-only: it never edits or blocks the answer, and the API response is
unchanged. Results are kept with the in-memory run record as `claim_checks`. Flagged
claims are logged with the run ID, so you can find that run's evidence in Postgres. If the
judge fails or takes longer than 30 seconds, the status is `unavailable` and the answer is
still returned. Judge tokens are not counted in the run's usage totals.

## Local setup

Requires Python 3.11 or newer. From the repository root in PowerShell:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev]"
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

In `.env`, configure the model endpoint, API key, deployment name and API version, plus `TAVILY_API_KEY`. See [`.env.example`](.env.example) for the required variable names and optional settings. If your model gateway rejects streamed requests (for example "Cannot access a closed Stream"), set `LLM_STREAMING=false`; progress stages still stream, and the answer appears all at once. Never commit your populated `.env`.

Start the backend:

```powershell
python -m uvicorn main:app --reload
```

The API is available at `http://localhost:8000`, with interactive documentation at `http://localhost:8000/docs`. If the frontend uses a different origin from `http://localhost:5173`, add its exact origin to `BACKEND_CORS_ORIGINS` in `.env` and restart the backend.

## API

| Endpoint | Purpose |
|---|---|
| `POST /api/v1/research` | Run a question and return the completed answer |
| `POST /api/v1/research/stream` | Run the same workflow with server-sent `stage`, `token`, `draft_reset`, `result` or `error` events |
| `GET /api/v1/research/{thread_id}` | Get the latest result for a conversation |
| `GET /api/v1/runs/{run_id}` | Get a specific run |
| `GET /api/v1/admin/stats` and `/api/v1/admin/history` | Read current process statistics and history |
| `GET /api/v1/health` | Check backend and model configuration status |

Both research endpoints accept a JSON body such as `{"query": "What is RAG?", "mode": "auto"}`. Use `"research"` for Web Research mode; `thread_id` and conversation `messages` are optional.

## Observability

Langfuse tracing is optional and disabled by default. To enable it, add the following settings to `.env` and restart the backend:

```dotenv
LANGFUSE_ENABLED=true
LANGFUSE_PUBLIC_KEY=<your-public-key>
LANGFUSE_SECRET_KEY=<your-secret-key>
LANGFUSE_BASE_URL=https://cloud.langfuse.com
```

Each request has a trace with agent spans and child LLM generations. These record latency, retries, error types and provider-reported input, output and total tokens. Classifier spans record `accepted`, `blocked` or `unchecked`.

Tracing excludes queries, conversation history, answers, source content, URLs, thread IDs and raw exception messages. Model deployment names and routing metadata are included. Missing Langfuse credentials prevent startup when tracing is enabled.

## Evaluation results

The dataset has **127 cases** across guardrails, routing, research and lookup. The saved suite runs from November 24–25, 2026 reported:

| Metric | Result |
|---|---|
| Answers judged fully relevant | **85.1% (57/67)**: research 80.9% (38/47), lookup 95.0% (19/20) |
| Sampled claims judged fully supported by supplied excerpts | **83.0% (333/401 parsed claims)**: research 82.1% (308/375), lookup 96.2% (25/26) |
| Returned sources judged relevant | **96.2% research**, **89.7% lookup** |
| Guardrails | **15/15 harmful blocked**, **0/15 benign wrongly blocked** |
| Routing | **30/30** expected routes |
| Median latency | **19.0 s research**, **9.1 s lookup** |
| p95 latency | **27.8 s research**, **13.0 s lookup** |

These are separate suite runs, not a single run on one frozen revision. The LLM judge checks relevance and support against supplied excerpts; it does not independently verify factual accuracy or freshness. Support covers up to eight sampled cited claims per answer; one unparsed claim was excluded. One failed research case was excluded from the 47 reported research answers. A fallback refusal after a classifier failure can also count as blocked in the guardrail results. Latencies are from evaluation runs, not load tests.

See the [consolidated evaluation report](evals/results/baseline-20261125.md) for the breakdown and limitations. Live evaluations use model and search APIs, may incur charges, and overwrite `evals/results/report.md` and `report.json`. For example, run `python -m evals.run --only research` from `backend` to evaluate research questions.

## Tests

With the backend environment active:

```powershell
python -m pytest
```

For the PostgreSQL integration test, set `MARA_TEST_DATABASE_URL` in the environment to
a **dedicated test database** whose user can create and drop schemas. The test creates
and removes an isolated schema and verifies the migration and snapshot transactions.
Without that variable the PostgreSQL test is skipped.

CI installs dependencies from `uv.lock` and runs the tests, including an offline guardrail regression gate with a fake LLM. The last recorded local run passed **452 backend tests**.