import { test } from "node:test";
import assert from "node:assert/strict";
import { compatibleRun } from "../src/modules/providers/compatible.js";
const event = (data) => `data: ${JSON.stringify(data)}\n\n`;
const stream = (text) =>
  new Response(text, { headers: { "content-type": "text/event-stream" } });
const profile = { baseUrl: "https://fixture.invalid/v1", model: "fixture" };
const TOOL = {
  type: "function",
  function: {
    name: "step_tool",
    parameters: { type: "object", properties: { tool: { type: "string" } } },
  },
};
const fenceBodies = (text) =>
  [...text.matchAll(/```step-tool\n([\s\S]*?)\n```/g)].map((m) =>
    JSON.parse(m[1]),
  );

test("native tool calls stream back as step-tool requests the loop already reads", async () => {
  let body;
  const args = JSON.stringify({
    tool: "changes",
    input: "notes.md",
    content: 'บรรทัด "หนึ่ง"\n```js\nx\n```',
  });
  const fetcher = async (_url, options) => {
    body = JSON.parse(options.body);
    return stream(
      event({ choices: [{ delta: { content: "จะบันทึกไฟล์" } }] }) +
        event({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "a",
                    function: { name: "step_tool", arguments: args.slice(0, 20) },
                  },
                ],
              },
            },
          ],
        }) +
        event({
          choices: [
            { delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(20) } }] } },
          ],
        }) +
        event({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 1,
                    function: { name: "step_tool", arguments: '{"tool":"skill","input":"step-tor"}' },
                  },
                ],
              },
              finish_reason: "tool_calls",
            },
          ],
        }) +
        "data: [DONE]\n\n",
    );
  };
  const text = await compatibleRun(
    "task",
    profile,
    { nativeTools: [TOOL] },
    fetcher,
  );
  assert.deepEqual(body.tools, [TOOL]);
  assert.ok(text.startsWith("จะบันทึกไฟล์"));
  const [write, skill] = fenceBodies(text);
  assert.deepEqual(write, JSON.parse(args));
  assert.deepEqual(skill, { tool: "skill", input: "step-tor" });
  // A code fence inside content cannot end the block early.
  assert.equal(text.match(/```/g).length, 4);
});

test("arguments that are not JSON stay unreadable for the loop to report; other function names keep their name", async () => {
  const fetcher = async () =>
    stream(
      event({
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, function: { name: "step_tool", arguments: '{"tool":"files",' } },
                { index: 1, function: { name: "read_file", arguments: '{"path":"a.md"}' } },
              ],
            },
          },
        ],
      }) + "data: [DONE]\n\n",
    );
  const text = await compatibleRun("task", profile, { nativeTools: [TOOL] }, fetcher);
  const blocks = [...text.matchAll(/```step-tool\n([\s\S]*?)\n```/g)].map((m) => m[1]);
  assert.equal(blocks[0], '{"tool":"files",');
  assert.deepEqual(JSON.parse(blocks[1]), { tool: "read_file", path: "a.md" });
});

test("without native tools, or on the Anthropic protocol, tool calls stay refused and no tools are sent", async () => {
  let body;
  const calling = async (_url, options) => {
    body = JSON.parse(options.body);
    return stream(
      event({
        choices: [
          { delta: { tool_calls: [{ index: 0, function: { name: "x", arguments: "{}" } }] } },
        ],
      }) + "data: [DONE]\n\n",
    );
  };
  await assert.rejects(compatibleRun("task", profile, {}, calling), /PROVIDER_TOOL_DENIED/);
  assert.ok(!Object.hasOwn(body, "tools"));
  const anthropic = async (_url, options) => {
    body = JSON.parse(options.body);
    return stream(
      event({ type: "content_block_start", content_block: { type: "tool_use" } }) +
        event({ type: "message_stop" }),
    );
  };
  await assert.rejects(
    compatibleRun("task", { ...profile, protocol: "anthropic" }, { key: "k", nativeTools: [TOOL] }, anthropic),
    /PROVIDER_TOOL_DENIED/,
  );
  assert.ok(!Object.hasOwn(body, "tools"));
  await assert.rejects(
    compatibleRun("task", profile, { nativeTools: Array(9).fill(TOOL) }, calling),
    /INVALID_INPUT/,
  );
});

test("parallel tool calls whose fragments interleave by index each become their own request, in index order", async () => {
  const a = JSON.stringify({
    tool: "reference",
    input: "hr-welfare",
    args: { action: "outline" },
  });
  const b = JSON.stringify({ tool: "reference", input: "afp-claims" });
  const c = JSON.stringify({ tool: "skill", input: "thai-official-documents" });
  const call = (index, fields) => ({ index, ...fields });
  const fetcher = async () =>
    stream(
      event({
        choices: [
          {
            delta: {
              tool_calls: [
                call(0, {
                  id: "c0",
                  type: "function",
                  function: { name: "step_tool", arguments: a.slice(0, 9) },
                }),
                call(1, {
                  id: "c1",
                  type: "function",
                  function: { name: "step_tool", arguments: b.slice(0, 5) },
                }),
              ],
            },
          },
        ],
      }) +
        event({
          choices: [
            {
              delta: {
                tool_calls: [
                  call(2, {
                    id: "c2",
                    function: { name: "step_tool", arguments: c },
                  }),
                ],
              },
            },
          ],
        }) +
        event({
          choices: [
            {
              delta: {
                tool_calls: [call(1, { function: { arguments: b.slice(5) } })],
              },
            },
          ],
        }) +
        event({
          choices: [
            {
              delta: {
                tool_calls: [call(0, { function: { arguments: a.slice(9) } })],
              },
              finish_reason: "tool_calls",
            },
          ],
        }) +
        "data: [DONE]\n\n",
    );
  const text = await compatibleRun(
    "task",
    profile,
    { nativeTools: [TOOL] },
    fetcher,
  );
  assert.deepEqual(fenceBodies(text), [
    JSON.parse(a),
    JSON.parse(b),
    JSON.parse(c),
  ]);
});

test("a service that leaves index out starts each parallel call with an id and continues it without one", async () => {
  const a = JSON.stringify({ tool: "files", input: "a.md" });
  const b = JSON.stringify({ tool: "files", input: "b.md" });
  const fetcher = async () =>
    stream(
      event({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  id: "x",
                  function: { name: "step_tool", arguments: a.slice(0, 7) },
                },
              ],
            },
          },
        ],
      }) +
        event({
          choices: [
            {
              delta: { tool_calls: [{ function: { arguments: a.slice(7) } }] },
            },
          ],
        }) +
        event({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    id: "y",
                    function: { name: "step_tool", arguments: b.slice(0, 4) },
                  },
                ],
              },
            },
          ],
        }) +
        event({
          choices: [
            {
              delta: { tool_calls: [{ function: { arguments: b.slice(4) } }] },
            },
          ],
        }) +
        "data: [DONE]\n\n",
    );
  const text = await compatibleRun(
    "task",
    profile,
    { nativeTools: [TOOL] },
    fetcher,
  );
  assert.deepEqual(fenceBodies(text), [JSON.parse(a), JSON.parse(b)]);
});

test("a service that refuses the function offer is asked once more without it", async () => {
  const bodies = [];
  const fetcher = async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    if (bodies.length === 1)
      return new Response(
        JSON.stringify({ error: { message: "tools are not supported" } }),
        {
          status: 400,
          headers: { "content-type": "application/json" },
        },
      );
    return stream(
      event({
        choices: [
          {
            delta: {
              content: '```step-tool\n{"tool":"files","input":"a.md"}\n```',
            },
          },
        ],
      }) + "data: [DONE]\n\n",
    );
  };
  const text = await compatibleRun(
    "task",
    profile,
    { nativeTools: [TOOL] },
    fetcher,
  );
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0].tools, [TOOL]);
  assert.ok(!Object.hasOwn(bodies[1], "tools"));
  assert.deepEqual(fenceBodies(text), [{ tool: "files", input: "a.md" }]);
});

test("the native tool loop runs each call through the host and sends results back as tool messages", async () => {
  const bodies = [];
  const usages = [];
  const replies = [
    event({ choices: [{ delta: { content: "ขอเปิดไฟล์" } }] }) +
      event({
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, id: "c1", function: { name: "files", arguments: '{"input":"a.md","args":{"action":"read"}}' } },
                { index: 1, id: "c2", function: { name: "reference", arguments: '{"input":"hr"}' } },
              ],
            },
          },
        ],
      }) +
      event({ usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } }) +
      "data: [DONE]\n\n",
    event({ choices: [{ delta: { content: "สรุป: ไฟล์ a.md มีวันที่ 1" } }] }) +
      event({ usage: { prompt_tokens: 200, completion_tokens: 20, total_tokens: 220 } }) +
      "data: [DONE]\n\n",
  ];
  const fetcher = async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    return stream(replies[bodies.length - 1]);
  };
  const ran = [];
  const answer = await compatibleRun(
    "งาน",
    profile,
    {
      nativeTools: [TOOL],
      nativeToolCall: async (call) => {
        ran.push(call.name);
        return JSON.stringify({ ok: true, text: "ผล " + call.name });
      },
      onUsage: (u) => usages.push(u),
    },
    fetcher,
  );
  assert.equal(answer, "สรุป: ไฟล์ a.md มีวันที่ 1");
  assert.deepEqual(ran, ["files", "reference"]);
  assert.equal(bodies.length, 2);
  const second = bodies[1].messages;
  const assistant = second.find((m) => m.role === "assistant");
  assert.equal(assistant.content, "ขอเปิดไฟล์");
  assert.deepEqual(
    assistant.tool_calls.map((c) => [c.id, c.function.name]),
    [
      ["c1", "files"],
      ["c2", "reference"],
    ],
  );
  assert.deepEqual(
    second.filter((m) => m.role === "tool").map((m) => [m.tool_call_id, JSON.parse(m.content).text]),
    [
      ["c1", "ผล files"],
      ["c2", "ผล reference"],
    ],
  );
  // The host keeps the largest observation, so the loop reports the running sum.
  assert.equal(usages.at(-1).total, 330);
});

test("the native tool loop ends with a reply that may not call tools once the round cap is reached", async () => {
  const bodies = [];
  const call = event({
    choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "files", arguments: '{"input":"x"}' } }] } }],
  });
  const fetcher = async (_url, options) => {
    const body = JSON.parse(options.body);
    bodies.push(body);
    return stream(
      (body.tool_choice === "none" ? event({ choices: [{ delta: { content: "จบ" } }] }) : call) + "data: [DONE]\n\n",
    );
  };
  const answer = await compatibleRun(
    "งาน",
    profile,
    { nativeTools: [TOOL], nativeToolRounds: 3, nativeToolCall: async () => '{"ok":true}' },
    fetcher,
  );
  assert.equal(answer, "จบ");
  assert.equal(bodies.length, 4);
  assert.equal(bodies[3].tool_choice, "none");
  // Calls without an id get one, so every tool message answers a call.
  assert.equal(bodies[1].messages.at(-1).tool_call_id, "call_0_0");
});

test("without the loop callback, many functions are refused as before", async () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ ...TOOL, function: { ...TOOL.function, name: "t" + i } }));
  await assert.rejects(compatibleRun("x", profile, { nativeTools: many }, async () => stream("")), /INVALID_INPUT/);
  await assert.rejects(
    compatibleRun("x", profile, { nativeTools: many, nativeToolCall: async () => "" }, async () =>
      stream(event({ choices: [{ delta: { content: "ok" } }] }) + "data: [DONE]\n\n"),
    ).then(() => {
      throw new Error("ACCEPTED");
    }),
    /ACCEPTED/,
  );
});

test("the native tool loop sends a reply's reasoning back in the field it came in (DeepSeek thinking mode)", async () => {
  const bodies = [];
  const replies = [
    event({ choices: [{ delta: { reasoning_content: "ต้องอ่านไฟล์" } }] }) +
      event({ choices: [{ delta: { tool_calls: [{ index: 0, id: "r1", function: { name: "files", arguments: '{"input":"a"}' } }] } }] }) +
      "data: [DONE]\n\n",
    event({ choices: [{ delta: { content: "เสร็จ" } }] }) + "data: [DONE]\n\n",
  ];
  const fetcher = async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    return stream(replies[bodies.length - 1]);
  };
  const answer = await compatibleRun(
    "งาน",
    profile,
    { nativeTools: [TOOL], nativeToolCall: async () => '{"ok":true}' },
    fetcher,
  );
  assert.equal(answer, "เสร็จ");
  const assistant = bodies[1].messages.find((m) => m.role === "assistant");
  assert.equal(assistant.reasoning_content, "ต้องอ่านไฟล์");
  assert.equal(assistant.reasoning, undefined);
});
