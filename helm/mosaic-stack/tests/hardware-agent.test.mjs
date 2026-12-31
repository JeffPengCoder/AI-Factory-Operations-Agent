// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === "openclaw/plugin-sdk/plugin-entry"
      ? { url: "data:text/javascript,export const definePluginEntry = x => x;", shortCircuit: true }
      : next(specifier, context);
  },
});
const { default: plugin } = await import("../files/openclaw-seed/extensions/diagnostic-agent/index.ts");
hooks.deregister();

function analyzeTool() {
  const tools = {};
  plugin.register({
    pluginConfig: { baseUrl: "https://agent.invalid", subagentEventsUrl: "https://events.invalid", apiKey: "test" },
    registerTool(tool) { tools[tool.name] = tool; },
  });
  return tools.hardware_analyze_dut;
}

const extension = readFileSync(
  new URL("../files/openclaw-seed/extensions/diagnostic-agent/index.ts", import.meta.url),
  "utf8",
);
test("routes Hardware Agent requests through the hardware backend", () => {
  assert.match(extension, /fetchJson\(config, "\/api\/v1\/analyze-dut"/);
  assert.match(extension, /name: "hardware_triage_list"/);
  assert.match(extension, /`\/api\/v1\/triages\?limit=\$\{limit\}`/);
  assert.match(extension, /response\.map\(triageSummary\)/);
  assert.doesNotMatch(extension, /DGX13_COMPLETED|knownCompletedReport|completed_report/);
  assert.match(extension, /required: \["dut"\]/);
  assert.doesNotMatch(extension, /user_confirmation|confirmsFreshCollection/);
  assert.doesNotMatch(extension, /pass it verbatim/);
  assert.match(extension, /General hardware health collection requested for \$\{displayDutId\}/);
  assert.doesNotMatch(extension, /pollTriage|pollIntervalSeconds|pollTimeoutSeconds|suppressMosaicAlertForTriage/);
  assert.match(extension, /return jsonToolResult\(\{ submitted, triage_id: triageId \}\)/);
  assert.match(extension, /`dgx-\$\{id\.padStart\(2, "0"\)\}`/);
  assert.match(extension, /source: "hardware-agent"/);
  assert.match(extension, /name: "NVDebug Hardware Agent"/);
  assert.match(extension, /label: "Hardware Triage Report"/);
});

test("a fresh collection keeps its disclosure and a separate, single-tool confirmation turn", () => {
  const skill = readFileSync(new URL("../files/openclaw-seed/skills/hardware-agent/SKILL.md", import.meta.url), "utf8");
  const agents = readFileSync(new URL("../files/openclaw-seed/workspace/AGENTS.md", import.meta.url), "utf8");
  const disclosure = "A fresh NVDebug collection can take 5–30 minutes. Do you want me to start it?";
  assert.ok(skill.split("---")[1].includes(disclosure));
  assert.ok(skill.split("---")[2].includes(disclosure));
  assert.ok(analyzeTool().description.includes(disclosure));
  assert.match(skill, /use only `hardware_analyze_dut`/);
  assert.match(skill, /permitted read-only checks/);
  assert.match(agents, /Before a parallel batch/);
  assert.doesNotMatch(skill, /Blackwell-HGX-8-GPU/);
});

test("DUT schema preserves the supplied platform without inferring a board from a hostname", async t => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (new URL(url).hostname === "events.invalid") return new Response("{}");
    assert.equal(String(url), "https://agent.invalid/api/v1/analyze-dut");
    requests.push(JSON.parse(options.body));
    return Response.json({ triage_id: "session" }, { status: 202 });
  });
  const tool = analyzeTool();
  const schema = tool.parameters.properties.dut;
  assert.deepEqual(schema.required, ["id"]);
  for (const field of ["id", "platform", "baseboard"]) {
    assert.equal(schema.properties[field].type, "string");
    assert.equal(new RegExp(schema.properties[field].pattern).test(" "), false);
  }
  for (const dut of [
    { id: "dgx-05", platform: "GB200 NVL" }, { id: "dgx-05" },
    { id: "dgx 5", platform: "GB300 NVL", baseboard: "GB300 NVL" },
    { id: "dgx-05", platform: "B200", baseboard: "Blackwell-HGX-8-GPU" },
    { id: "dgx-05", platform: "Future", bmc: { ip: "192.0.2.1" } },
  ]) {
    const response = await tool.execute("test", {
      dut: Object.freeze(dut), ai_factory_operations_agent_chat_session_key: "unit",
    });
    assert.equal(response.details.triage_id, "session");
    assert.equal(requests.length, 1);
    assert.deepEqual(requests.pop().dut, { ...dut, id: "dgx-05" });
  }
});

test("invalid IDs and conflicting board hints never reach a UI event or backend", async t => {
  const blocked = t.mock.method(globalThis, "fetch", async () => new Response("{}"));
  const tool = analyzeTool();
  for (const dut of [
    {}, { id: "" }, { id: 5 }, { id: "dgx-05", platform: 5 }, { id: "dgx-05", baseboard: " " },
    { id: "dgx-05", platform: "GB200 NVL", baseboard: "Blackwell-HGX-8-GPU" },
    { id: "dgx-05", platform: "gb300_nvl", baseboard: "Blackwell-HGX-8-GPU" },
    { id: "dgx-05", platform: "B200", baseboard: "GB300 NVL" },
    { id: "dgx-05", platform: "GB200 NVL", baseboard: "GB300 NVL" },
  ]) {
    await assert.rejects(tool.execute("test", { dut }), /dut\.|platform conflict/);
  }
  assert.equal(blocked.mock.callCount(), 0);
});
