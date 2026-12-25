# Agent workflow (LangGraph)

The incident investigation agent is a **single-agent, fixed-topology graph**. It decides what to search for and how
to interpret evidence, but the order of steps is explicit. That makes it predictable, testable and explainable, which
matters more for incident response than open-ended autonomy. There is no multi-agent setup because no step needs it.

Code: `backend/app/agents/investigation.py` (graph and nodes) and `backend/app/agents/runner.py` (persistence,
checkpointer, approval).

## Graph

```mermaid
flowchart TD
  S((start)) --> PL[parse_logs<br/>deterministic facts L1..Ln]
  PL --> PN[plan<br/>LLM: summary, missing info, up to 3 queries]
  PN --> SK[search_knowledge<br/>hybrid retrieval per query → K1..]
  SK --> SI[search_incidents<br/>similar past incidents → I1..]
  SI -->|repository linked and GitHub connected| GC[github_context<br/>recent commits → G1..]
  SI -->|otherwise| EV
  GC --> EV[evaluate<br/>LLM report + code validation]
  EV -->|external action proposed| AP[await_approval<br/>interrupt]
  EV -->|nothing to approve| FI
  AP --> EX[execute_actions<br/>approved ones only]
  EX --> FI[finalize<br/>save report to incident]
  FI --> E((end))
```

## State

`InvestigationState` (a `TypedDict`) is the only thing passed between nodes:

| Key | Set by | Content |
| --- | --- | --- |
| `run_id`, `org_id`, `user_id`, `incident_id` | runner | from the `agent_runs` row, never from model output |
| `incident` | runner, parse_logs | title, description, severity, service, environment, logs (last 60k chars), repository, category, top errors |
| `log_facts` | parse_logs | `[{id: "L1", statement}]` |
| `plan` | plan | summary, missing information, search queries |
| `knowledge_evidence` | search_knowledge | `[{id: "K1", title, page, section, snippet, document_id, query}]` (≤8) |
| `incident_evidence` | search_incidents | `[{id: "I1", title, status, category, resolution, similarity}]` |
| `github_available`, `github_evidence` | search_incidents, github_context | `[{id: "G1", repo, sha, message, date, html_url}]` |
| `report`, `proposed_actions` | evaluate | validated report; actions such as `create_github_issue` |
| `approval`, `executed_actions` | await_approval, execute_actions | human decision and results |
| `llm_available` | plan | false → evidence-only mode |
| `errors` | any node | reducer `operator.add`: nodes append, never overwrite |

## Nodes

| Node | LLM? | What it does |
| --- | --- | --- |
| `parse_logs` | no | `analyze_logs()` → verifiable facts with ids `L1..` |
| `plan` | yes (JSON) | restates the problem, lists missing information, proposes ≤3 search queries. Without an LLM: falls back to the title and top error as queries |
| `search_knowledge` | no | runs hybrid retrieval for each query (top 3), deduplicates, assigns `K` ids |
| `search_incidents` | no | semantic similarity over past incidents (excluding this one) |
| `github_context` | no | 10 most recent commits of the linked repository |
| `evaluate` | yes (JSON) | writes the report from the evidence, then **code validates it** (below) |
| `await_approval` | no | `interrupt()`: the graph pauses and is checkpointed |
| `execute_actions` | no | runs only approved actions with the organization's GitHub credential |
| `finalize` | no | stores the report with all evidence on the incident; `open` → `investigating` |

### Validation in `evaluate` (facts vs. hypotheses)

The prompt asks the model to separate verified facts, hypotheses with confidence, and recommended actions, each citing
evidence ids. The code then enforces it regardless of what the model wrote:

- Evidence ids are filtered to ids that actually exist in this run (`L*`, `K*`, `I*`, `G*`).
- A "verified fact" with no remaining evidence is **demoted to a low-confidence hypothesis** and counted in
  `demoted_facts`; the UI says how many claims were moved.
- Confidence and priority values are clamped to allowed enums; lengths are capped.
- A GitHub issue is proposed only if the model asked for one **and** a repository is linked and GitHub is connected.

## Edges and conditional routing

`add_conditional_edges` picks the next node from state:
- after `search_incidents`: `github_context` if `github_available`, else `evaluate`;
- after `evaluate`: `await_approval` if `proposed_actions`, else `finalize`.

## Tool execution

Nodes call the same services as the API (retriever, incident similarity, GitHub client) through `_tool()`, which
records every call in `tool_executions` with input, output summary, status, latency and `agent_run_id`. Each node also
appends a timeline entry (`node`, `status`, `summary`, `duration_ms`) to `agent_runs.steps`; the UI polls it to show
live progress.

## Checkpointing

The graph is compiled with a checkpointer and invoked with `thread_id = agent run id`:
- **PostgreSQL** (`DATABASE_URL` is PostgreSQL): LangGraph `PostgresSaver` with a psycopg connection pool; tables are
  created by `saver.setup()`. A run waiting for approval survives restarts and redeploys.
- **Other databases** (unit tests on SQLite): `InMemorySaver`.

After every node LangGraph saves the state, so resuming continues exactly where the graph paused.

## Human approval (human-in-the-loop)

1. `await_approval` calls `interrupt({"proposed_actions": …})`. `graph.invoke()` returns with `__interrupt__`; the runner
   sets the run to `awaiting_approval` and stores the proposals.
2. The incident page and run page show each action (repository, title, body) with checkboxes.
3. `POST /agents/runs/{id}/approval` with `approved_action_ids` (members and above). Unknown ids are ignored; the
   decision is audited.
4. The runner resumes with `Command(resume=decision)`. `execute_actions` executes only approved actions; others are
   marked `rejected`. Results (issue number and URL, or the error) are stored on the run and the report.
5. Runs can be cancelled while queued or awaiting approval.

If the checkpoint is missing (in-memory saver after a restart), the runner executes the approved actions directly from
the stored proposals through the same `execute_approved()` function, so approval is never lost silently.

## Failure handling

| Failure | Behaviour |
| --- | --- |
| No LLM configured | `plan` falls back to heuristic queries; `evaluate` returns an **evidence-only** report (facts from logs, retrieved evidence, no hypotheses), clearly labelled in the UI |
| LLM error or invalid JSON in `plan`/`evaluate` | error appended to `errors`; fallback queries or evidence-only report; the run still completes |
| Retrieval / Qdrant error | node logs a failed step, records the error, continues with the evidence it has |
| GitHub error in `github_context` | step marked failed, investigation continues without commits |
| GitHub error while executing an approved action | action marked `failed` with the message; other actions continue |
| Unexpected exception | run marked `failed` with a short message; full trace in server logs |
| Concurrent start | a second investigation for the same incident returns `409` while one is queued, running or awaiting approval |

Retries: LLM calls are not retried automatically (a failed call is recorded in `llm_calls` and the graph degrades
gracefully). To add retries, LangGraph supports per-node `RetryPolicy` in `add_node(..., retry_policy=...)`.

## Tests

`backend/tests/test_incidents_agent.py` covers: evidence-only mode, the exact node sequence, fact demotion, no
approval without GitHub, the approval path that creates an issue only after approval, rejection, and the 409 on
concurrent runs. The suite also runs on PostgreSQL, which exercises `PostgresSaver`.
