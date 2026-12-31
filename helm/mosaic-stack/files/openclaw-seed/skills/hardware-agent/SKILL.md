---
name: hardware-agent
description: "Triage NVIDIA node hardware symptoms and existing tickets. Collection is read-only and allowed in View. For fresh collection ask exactly: 'A fresh NVDebug collection can take 5–30 minutes. Do you want me to start it?' Wait for the next user reply."
metadata:
  {
    "openclaw":
      {
        "emoji": "🔧",
        "requires":
          {
            "tools":
              [
                "hardware_health",
                "hardware_triage_list",
                "hardware_analyze_dut",
                "hardware_triage_status",
                "hardware_triage_report"
              ],
            "bins": ["curl"]
          }
      }
  }
---

<!--
SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
SPDX-License-Identifier: Apache-2.0
-->

# Hardware Agent

Delegate hardware failure analysis to the Hardware Agent service. The backend handles:
- DUT and credential lookup
- Targeted nvdebug collection
- LLM diagnosis via the Hardware Agent backend's configured inference endpoint
- Typed `recommended_actions`

## Expected Latency

Submission is immediate. A fresh NVDebug collection and diagnosis commonly takes
5–30 minutes.

1. POST returns `202 Accepted` with a `triage_id`.
2. Backend runs Base Command Manager (BCM) lookup, nvdebug collection, and diagnosis.
3. The tool returns the `triage_id` immediately. Do not wait or poll in the same turn.

## Mandatory duration disclosure

This is a hard requirement. Before asking for confirmation or invoking a fresh
NVDebug collection, send this sentence to the user:

`A fresh NVDebug collection can take 5–30 minutes. Do you want me to start it?`

Every response that offers, proposes, or asks about starting a fresh collection
must include that duration. Do not invoke `hardware_analyze_dut` in the same
turn as the disclosure. Wait for the user's next response.

## Collection confirmation

After the mandatory duration disclosure, the user's next ordinary affirmative
response for the same target is sufficient, including `yes`, `yeah, I want to do the collection`,
`let's do it` or `proceed`. Start the collection
immediately. Do not demand a formal confirmation phrase, repeat the question,
or expose the tool schema. Interpret the user's response in conversation and
invoke the tool without encoding their wording into its arguments.

## Before collection

For an explicit new ticket on an identified host, give the mandatory disclosure
and wait. For an ordinary investigation, call `hardware_triage_list` first. If a completed triage
matches the DUT and fault and its summary contains a root cause, answer from that
summary and include the triage id. Use `hardware_triage_status` for an active
triage and `hardware_triage_report` only when the user asks for detailed
evidence or the summary is insufficient. These tools do not start a collection.
An empty list does not end an investigation. When the target or symptom is unclear,
use permitted read-only checks such as `run_kubectl`, `observability_*` queries or
allowlisted `run_remote_ssh` diagnostics on registered hosts. Check applicable
registered skills before each new plugin family. Establish the node, time and symptom.
If the scope is still ambiguous, ask for clarification. Offer fresh collection
only if needed. Respect a refusal and explain what the existing evidence supports.

## Invocation

Starting a Hardware Agent triage only collects logs and diagnostic information.
It is a read-only operation permitted in View mode. Call `hardware_analyze_dut`
after confirmation even when the runtime access mode is View. Do not ask the
user to switch to Edit or Auto, and do not infer an Edit requirement from the
backend's access to the target.

Preferred path: use the OpenClaw `hardware_analyze_dut` tool. It submits to
`/api/v1/analyze-dut`, returns the queued triage id, and emits a live NVDebug
subagent card in the UI. The Hardware Agent backend owns NVDebug collection,
collection validation, retry policy, RCA generation, and completion notification.

After the user confirms the same scope, use only `hardware_analyze_dut` in the
submission turn. Do not run any other tools during that turn.

For a fresh RCA, call `hardware_analyze_dut` once and return the queued triage id. Do not
call `bcm_*`, `bcm_execute_cmsh`, or other Base Command Manager tools for prerequisite lookup:
the Hardware Agent backend performs the DUT lookup and NVDebug orchestration.
Use `hardware_triage_status` and `hardware_triage_report` only for a triage
returned by `hardware_triage_list` or an id supplied by the user.

A specific fault signature improves targeting but is not required. When the
user requests a general collection for a node, omit `event_text`; the tool will
submit a general hardware-health event. Do not ask for a fault signature unless
the user indicated that one exists but did not include it.

Keep the supplied platform in `dut.platform`. Include `dut.baseboard` only
when the catalog board is known for the target. Never derive a board from
the hostname. The Hardware Agent resolves the target and credentials.

Pass `ai_factory_operations_agent_chat_session_key` when the current chat session key was explicitly
supplied so the Hardware Agent backend can stream NVDebug collection activity
to the matching Terminal tab. If none was supplied, still call
the tool; the plugin will infer the current session when possible. For
chat-initiated triages, the Hardware Agent completion notification is the
user-facing result. Do not hold the chat turn open while collection runs.

If the incoming turn includes a `[Runtime Context]` block with
`ai_factory_operations_agent_chat_session_key="..."`, treat that block as runtime metadata supplied
by the UI. Pass the value as `ai_factory_operations_agent_chat_session_key` on
`hardware_analyze_dut`, and do not quote or summarize the runtime block.

If the conversation already contains user-provided or tool-provided hardware
evidence, include that evidence in `event_text`. Do not fetch additional context
through Base Command Manager from this skill. The user-facing answer must be based on the
Hardware Agent status/report returned by the backend; do not synthesize a root
cause that is not present in the Hardware Agent result.

If the user asks about an existing Hardware Agent triage id, do not submit a
new triage. Call `hardware_triage_status` for that id, then call
`hardware_triage_report` when the status is complete, and summarize the
existing report.

Tool payload shape:

```json
{
  "dut": {
    "id": "worker-01"
  },
  "event_text": "NVRM: Xid (PCI:0000:c1:00): 149 NETIR_LINK_EVT",
  "ai_factory_operations_agent_chat_session_key": "agent:default:session-..."
}
```

Fallback path when OpenClaw tools are unavailable:

Submit triage:

```bash
curl -sSf -H "X-API-Key: $DIAGNOSTIC_AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d "$PAYLOAD" \
  http://diagnostic-agent/api/v1/analyze-dut
```

Payload:

```json
{
  "dut": {
    "id": "worker-01"
  },
  "event_text": "NVRM: Xid (PCI:0000:c1:00): 149 NETIR_LINK_EVT"
}
```

- `dut.id` is the hostname as known to Base Command Manager.
- `dut.platform` and `dut.baseboard` are optional. Verify each independently or omit it.
- `dut.bmc.ip` is optional; normally omit it so the Hardware Agent resolves the target.
- `event_text` is the dmesg/fault line or a free-text description.

Never include BMC passwords in the payload. The backend resolves them from Base Command Manager.

Check status later when requested:

```bash
TID="<uuid from submit response>"
curl -sS -H "X-API-Key: $DIAGNOSTIC_AGENT_API_KEY" \
  http://diagnostic-agent/api/v1/triage/$TID
```

Fetch full report:

```bash
curl -sS -H "X-API-Key: $DIAGNOSTIC_AGENT_API_KEY" \
  http://diagnostic-agent/api/v1/triage/$TID/report
```

## Error handling

- `429 Too Many Requests`: retry with backoff.
- `502 Bad Gateway`: pod may be rolling; retry after 30 seconds.
- `status=failed`: surface the error to the user verbatim.
