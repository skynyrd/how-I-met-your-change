# Token use

A story is told by your own Claude Code, so it counts against your Claude
plan's limits. This page covers where the tokens go, what the engine does to
use fewer of them without writing a worse story, and how to see what a story
used.

## Where the tokens go

A story takes one call per stage, one per step, and one for every 40 changes
to sort, plus a few small follow-ups when they are needed. Most of the calls
send the change's code, so input grows with the size of the change. For a
324-line change across 14 files (58 diff blocks, one step), the prompts were
about this size (measured at roughly 4 characters a token):

| Call | Model | Sent |
|---|---|---|
| Sort (two batches) | the analysis model, unless Settings choose another | 13k + 7k |
| Investigate | Opus, with read-only tools | 19k for the first turn, more for each later turn |
| Structure | Opus | 22k |
| Narrative | Opus | 22k |
| Each step | Opus | 22k |
| Synthesis | Opus | 1.5k |

Three things multiply that:

- **Effort.** Thinking is billed as output, and higher effort thinks longer.
- **Investigation turns.** Every round of tool calls sends the whole
  conversation so far again. It comes from the prompt cache, which is
  cheaper but still counts.
- **Repairs.** A repair is a second full call: the whole prompt, the first
  answer and the problems.

## What the engine does about it

None of the following changes what the model reads for the parts that
matter, or the effort you chose for analysis and writing.

| Change | What it does |
|---|---|
| **Repairs only for broken answers** | An answer that only has advisory issues (a missing note, a text over its length) is accepted. The gap is then filled by a small follow-up: notes for just the blocks without one, or one shortening call for the whole story. If a follow-up fails, the story keeps its fallback (summary notes, fitting) |
| **Effort where it matters** | Analysis and writing use your effort. Narrow calls are capped below it: the synthesis (it sums up what is already written) and the notes follow-up at `high`, shortening at `low`. A cap only lowers the effort and never raises it, and "Written by …" names the effort you chose |
| **Investigation in few turns** | The prompt asks for all the reads the model already knows it needs in one turn, and for line ranges rather than whole files. `read_file` never sends lines the call has already shown |
| **Reasons only where they are shown** | Sorting writes a reason only for changes set aside under *Other changes* |
| **Nothing is done twice** | Finished stages are cached. Telling the same change again, or resuming after a usage limit, only calls the model for what changed |

Measured on the same change, with a full second call compared to the
follow-up. Only the calls that differ are shown; the story totals cover
everything sent.

| What happened | Second full call | Follow-up |
|---|---|---|
| A step left 3 blocks without a note | a second step call, 24.1k (story: 131k) | a follow-up, 3.5k (story: 111k) |
| The headline was too long | a second narrative call, 22.1k (story: 129k) | one shortening call, 0.9k (story: 108k) |
| A step left 57 of 58 blocks without a note | a second step call, 23.9k (story: 131k) | a follow-up, 20.7k (story: 128k) |

The follow-ups also write less: only the new notes or the shortened texts,
not the whole answer again, and with less thinking (the notes at `high` at
most, shortening at `low`).

### What isn't done, and why

- **Sharing the prompt cache between stages.** Claude Code caches the start
  of each request: tools first, then the system prompt, then the messages.
  Each stage's JSON schema is a tool definition, so stages diverge at the
  very first part and none can read another's cache. One schema for every
  stage would make the cache shareable, but it would loosen the structured
  output that keeps each stage's answer exact.
- **Cheaper writing.** A lower effort or a smaller model for the narrative
  and the steps would save the most, and would also change the story. That
  choice is yours (below).

## See what a story used

The terminal summary has one line for it:

```
Model use: 132k tokens in (15% read from cache) · 4.4k out · details: himyc usage 14a03bf3
```

`himyc usage` shows every call of your latest story. Give it the start of a
story's id (from `himyc ls`) to see another one:

```
call              model      effort  input  cached  output  turns
triage:1          Opus 5.5   xhigh   13.4k       0    1.4k      1
investigate       Opus 5.5   xhigh   39.3k   19.5k      76      2
present:C1        Opus 5.5   xhigh   22.3k       0    1.8k      1
present:C1:notes  Opus 5.5   high     3.6k       0      96      1
synthesis         Opus 5.5   high     1.6k       0     134      1
assemble:shorten  Opus 5.5   low       965       0      36      1
```

(Some rows are left out. The numbers come from a run against the test
double, so yours will differ.)

- **input**: every input token, cached or not. **cached**: the part read
  back from Claude's prompt cache.
- **output** includes thinking.
- **turns**: round trips. One means a single answer; each round of tool
  calls adds one.
- A call served from the stage cache reads "from the stage cache, free". A
  call that needed a repair reads "needed a second full call".
- The "~$" line is Claude Code's own estimate of what the same tokens would
  cost on the API. On a Claude plan, they count against your usage limits
  instead.

Each call's diagnostics log in `<data dir>/logs/` keeps Claude Code's raw
counts (see [How Claude is run](claude-code.md#diagnostics-logs)).

## Your own levers

Each of these uses fewer tokens and gives a story that knows less:

| Option | Effect |
|---|---|
| `--effort high` (or lower) | Less thinking on every analysis and writing call |
| `--no-investigation` | No reads beyond the diff; the story can't say how the code is reached |
| A smaller range | Fewer lines sent to every call |
| `--model sonnet` | A smaller model for analysis and writing (one run; or in Settings) |
| Settings → Sorting the changes: Sonnet | Sorting reads the whole change once; a smaller model there costs less than Opus |
