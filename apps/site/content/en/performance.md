---
description: Practical performance characteristics, context-protection chain, built-in limits for queues, drafts, approvals, logs, snapshots, and exports, cache fallbacks, and local TUI benchmarks.
---

# Performance and limits

omdsh treats terminal responsiveness as an architectural concern: linear session replay, per-block layout caching, coalesced streaming frames, and line-level terminal diffing keep long sessions and large previews responsive.

## 1. Context protection chain

Before context overflow reaches the model, omdsh applies several sized guardrails. Each keeps the durable log intact while bounding what a request carries:

| Stage | Guardrail and behavior |
|---|---|
| **Oversized tool results (spill)** | A tool result above **50,000 estimated tokens** is spilled to a private file; the model receives a bounded preview plus the spill path, and the session log carries the replacement. The full output remains reachable by reading or grepping that path. |
| **Overflow recovery and summary pruning** | During context-overflow recovery and in a summary request that does not fit its model, a tool result over **8,192 characters** is pruned to its head **4,096** and tail **1,024** characters plus a marker; the complete original stays in the session log. (The compaction summary’s own summary-result limits are default 2,048/1,536/448.) |
| **Image budget offload** | When an image-capable route rejects a request as over its image budget, the oldest retained input images are replaced with placeholders on the request surface and the request is retried; the session log keeps the full history. |
| **Automatic and manual compaction** | The basic compaction engine compacts at the lower of **90% of the context window** or **window minus 32,768 tokens** headroom (defaults), retaining a verbatim tail; `/compact` forces one useful idle-session compaction below the threshold. Compaction failures preserve the previous request model and surface the reason. |

## 2. Practical limits you will notice in daily use

When content grows huge, omdsh enforces clear guardrails to protect terminal responsiveness and context budgets:

| Scenario | Built-in guardrail and behavior |
|---|---|
| **Long sessions (thousands of turns)** | Linear replay plus cached completed blocks mean typing and scrolling never re-format old turns. Run `/compact` when footer `Ctx` passes 75% to keep model latency low; automatic compaction also engages near the pressure threshold above. |
| **Large files & diffs (`/diff`)** | Loads **128 KiB** initially and doubles with `L` (`Load more`) up to **4 MiB**; open larger or binary files externally with `O`. Horizontal panning slices only visible rows on demand. |
| **Very long streaming replies** | Dense deltas coalesce inside an 8 ms frame window, reuse the rendered transcript prefix before the active tail along with unchanged blocks’ inline Markdown lexes and resolved block layouts across appends, cache painted sticky prompt labels, and skip already-frozen scrollback rows so long replies stay responsive unless link definitions or layout width change. |
| **File recovery snapshots (`Alt+R`)** | Automatically skips capture if a file exceeds **128 MiB**, a snapshot exceeds **1 GiB**, a workspace or manifest exceeds **10,000** entries, or a manifest exceeds **8 MiB**, so normal turns stay fast; snapshots are never pruned automatically. Restore is blocked under `Read only`. |
| **Images & archive exports** | Local image admission accepts up to **50 MiB** encoded per image (stored normalized target **4 MiB**, 2048×2048); preview decoding caps at **32 MiB / 40 MP**; model routes own their request image budgets (for example pi-ai defaults to a **20 MiB** aggregate request budget, about 0.75 MiB per budget share, offloading oldest images when exceeded); `/export archive` caps at **64 MiB** uncompressed. |
| **tmux / multiplexer resizing** | Coalesces resize bursts before redrawing while preserving host scrollback; press `Alt+L` anytime to repaint the live viewport after reattaching. |

### Queue, draft, approval, log, snapshot, and export limits

| Area | Limit or behavior |
|---|---|
| **Message queue** | No fixed queue-length cap in the TUI; the queue card previews each message up to **8,192 characters** and truncates labels to **120 cells**. Unaccepted inputs persist per session in `omdsh/drafts/pending/`; recovered inputs after restart require explicit `Alt+R` confirmation and never auto-send. |
| **Composer drafts** | Saved per session (including per subagent) in `omdsh/drafts/` after a 500 ms typing debounce and on pause, switch, or exit; draft image blobs use content-addressed `0600` files. No explicit draft byte cap; drafts clear on send/explicit clear and are excluded from exports. Interactive TTY only. |
| **Approvals / remembered rules** | Up to **500** rules under `$OMDSH_HOME/omdsh/approval-rules/`; actions or reasons over **64 KiB** cannot be remembered; unreadable rule files fail closed. CUA application and system-input approvals use a **30-second** Host timeout by default. |
| **Plugin logs** | `$OMDSH_HOME/omdsh/logs/omdsh.log` is owner-only, append-only, and **not rotated**; inspect or delete it to reset. Only interactive TTY runs redirect plugin console output there. |
| **File recovery snapshots** | Per file **128 MiB**, per snapshot **1 GiB**, **10,000** entries per workspace/manifest/report, manifest/report file **8 MiB**; interrupted workers may leave unconfirmed completion; no automatic pruning. |
| **Exports and scripting** | `/export archive` uncompressed cap **64 MiB** and refuses to overwrite; Markdown/HTML transcript exports have no archive cap. `omdsh exec` stdin prompt cap **8 MiB**, pending NDJSON output cap **32 MiB**, shutdown grace **5 s**. |
| **Other bounded stores** | Input history keeps **1,000** most recent unique entries; favorite models cap at **16**; Timeline checkpoints cap at **2 MiB**; model-list edits and drafts retain their documented validation limits. |

## 3. Why it stays fast

1. **Linear-time session replay:** Reconstructing durable logs uses a linear pass with a `callId → block index` map so tool-heavy histories scale linearly rather than quadratically.
2. **Direct metering projections:** Token counts, context pressure, and stats come straight from Harness projections instead of re-scanning event logs on every streaming token; when projections are absent, a local linear fold provides the fallback.
3. **Block and streaming caches:** Streaming appends reuse the stable transcript prefix before the trailing live unit, completed Markdown, tool cards, sticky prompt labels, and unchanged streaming Markdown blocks reuse cached layouts by width, and frozen scrollback rows skip re-sanitization and link scans across streaming appends, typing, animations, and scrolling.
4. **Line-level differential output:** Each frame writes only changed visible rows, minimizing terminal work and SSH bandwidth.

### Cache and fast-path fallbacks

The fast paths are deliberately conditional rather than assumed:

- **Width and theme changes:** Any layout width or theme change invalidates width-dependent block layouts, sticky-label caches, and streaming Markdown lexes; the next frame rebuilds them.
- **Link definitions and block identity:** Adding or changing Markdown reference-link definitions, or replacing a block’s content, invalidates cached lexing/layout for affected blocks.
- **Grouping, folds, search, and active state:** Changing grouping, folding, transcript search, or active/inspected state falls back to a full render instead of reusing the stable prefix; scrollback rows that already crossed into native history remain immutable.
- **Projection absence:** If a required Harness projection is missing, stats fall back to folding the durable event log; elapsed time always comes from the first/last event timestamps.
- **Large previews and search:** Previews truncate at 128 KiB and grow only on demand; session search may fall back from the trigram index to short-query newest-first scans (for example one- or two-character terms), scanning stored texts in bounded windows.

## 4. Measured benchmarks (2026-12-29)

Measured locally on **Apple M5 Pro (48 GiB RAM, macOS, Node.js v24.22.3)**. Numbers isolate local TUI CPU work in milliseconds (excluding network, disk I/O, and terminal GPU painting):

| Workload | p50 (ms) | p95 (ms) | Samples |
|---|---:|---:|---:|
| Scroll 119,700-char Markdown preview (160×50) | **0.155** | 0.249 | 20 |
| Pan 10,000-line source preview (45 visible rows) | **0.303** | 0.395 | 10 |
| Replay 10,000 turns with lifecycle events | **5.481** | 7.689 | 7 |
| Replay 20,000 turns with lifecycle events | **7.101** | 7.142 | 7 |
| 10,000-char rich streaming frame (80×50) | **0.199** | 0.290 | 15 |
| 50,000-char rich streaming frame (80×50) | **0.317** | 0.549 | 15 |
| 120,000-char rich streaming frame (80×50) | **0.515** | 0.547 | 15 |
| Render 200 streaming 5,000-turn frames (160×50) | **114.479** | 121.938 | 7 |
| Rank 50,000 project paths for `@query` | **7.692** | 7.858 | 7 |
| Complete 200 slash queries (206 commands) | **33.995** | 35.368 | 7 |

Real PTY interaction samples on the same machine (built binary, local mock LLM, 5 runs): cold start to interactive footer **1,118.3 ms** median (~366 MiB RSS), keystroke response **0.79 ms** median (p95 **1.15 ms**, 50 samples), opening `/tools` **4.54 ms**, opening `/help` **10.50 ms**, opening `/settings` **53.73 ms**, first-turn round-trip **78.83 ms**, and ~0.01 s CPU over 5 idle seconds after a turn.

**Scope of these numbers:** They are single-machine, single-day samples on fixed synthetic inputs, viewport sizes, and a local mock model. They are useful for comparing local regressions on similar hardware, not as universal service-level objectives or guarantees across terminals, operating systems, models, network conditions, or workloads.

## 5. Reproduce locally

Run the built-in benchmark suite from the repository root ([`scripts/benchmark-tui.mts`](https://github.com/agi-fans/oh-my-dsh/blob/main/scripts/benchmark-tui.mts)):

```sh
pnpm install
pnpm benchmark:tui
```

The script reports CPU latency alongside terminal write counts and ANSI byte volume so regressions in complexity or output amplification are easy to catch.

## Related

- [Architecture](architecture.md) — differential rendering, cache fallbacks, and terminal guarantees
- [Status and diagnostics](observability.md) — inspecting live latency, cache hits, projections, and slow calls
