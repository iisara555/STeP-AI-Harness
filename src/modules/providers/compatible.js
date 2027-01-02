import { parseRateLimitHeaders, providerUsage } from "./usage.js";
// The raw stream is far larger than the answer in it: some services send one event of about 500 bytes per token,
// reasoning included, so an answer of 32,000 tokens can pass 16 MB. This only stops a stream that never ends; the
// text, one event and the tool calls have limits of their own.
const STREAM_BYTES = 24_000_000;
// One request and its reply, as long as one Desktop model step (STEP_TIMEOUT_MS): a long draft streams for many
// minutes. Each round of the native tool loop gets its own, so a long task is not cut by the rounds before it.
const ROUND_TIMEOUT_MS = 1_200_000;
// A stream that goes silent is treated as cut. Before the first event a model may load or think without a sign.
const FIRST_EVENT_MS = 600_000;
const STREAM_IDLE_MS = 180_000;
// Cut streams the native tool loop asks for again in one run, each time with everything it has read so far.
const ROUND_RETRY_DELAYS_MS = [1000, 4000];
const TOOLS_AT_ONCE = 3;
const RESULT_PREVIEW_CHARS = 600;
const WRITE_NOW =
  "\n[The time or token budget for this task is nearly used up. No more tools are available: write the complete answer now from the results above, and mark anything unchecked for review.]";
// Ends the last round's results. tool_choice "none" alone is not enough: DeepSeek still wants to read on, its call is
// dropped by the service and the reply arrives empty (12 of 12 on 2026-12-26; 0 of 12 with these words).
const LAST_ROUND =
  "\n[No more tools are available for this question. Do not request tools: write the answer now from the results above, and say what remains unconfirmed.]";
// Error bodies are untrusted and may contain private text. Inspect only a bounded structured code/type
// and test message against static limit patterns without returning or logging raw text.
async function failureCode(response) {
  let code = "";
  let message = "";
  if (response.body) {
    const reader = response.body.getReader();
    try {
      let body = "",
        bytes = 0;
      const decoder = new TextDecoder();
      while (bytes <= 8192) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > 8192) break;
        body += decoder.decode(part.value, { stream: true });
      }
      if (bytes <= 8192) {
        const parsed = JSON.parse(body);
        const error = parsed?.error;
        code = [error?.code, error?.type]
          .filter((v) => typeof v === "string")
          .join(" ");
        const rawMessage =
          typeof error?.message === "string"
            ? error.message
            : typeof parsed?.message === "string"
              ? parsed.message
              : "";
        message = rawMessage.slice(0, 500);
      }
    } catch {
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  if (response.status === 401 || response.status === 403)
    return "PROVIDER_AUTH_FAILED";
  if (
    /\b(insufficient_quota|quota_exceeded|billing_hard_limit_reached|credit_balance_exhausted)\b/.test(
      code,
    )
  )
    return "PROVIDER_QUOTA";
  if (response.status === 429) return "PROVIDER_RATE_LIMIT";
  if (response.status >= 500) return "PROVIDER_UNAVAILABLE";
  if (
    /\b(context_length_exceeded|prompt_too_long)\b/.test(code) ||
    /(?:context.{0,25}(?:length|window|limit|exceed)|(?:prompt|input|request|message).{0,25}(?:too long|too large|exceed|token limit)|maximum.{0,20}(?:context|tokens?)|too many tokens)/i.test(
      message,
    )
  )
    return "PROMPT_TOO_LONG";
  return "PROVIDER_REQUEST_FAILED";
}
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
// A picture costs the service a set number of image tokens (about 1,600 for Claude at 1,568 px, fewer for OpenAI at
// 2,048 px), not its base64 text: one phone photo is 0.7 to 1.4 million characters of it. The size checks count each
// picture as this many characters, about 1,600 tokens by the host's estimate, so a question with a photo still fits.
const IMAGE_SIZE_CHARS = 6400;
const IMAGE_STAND_IN = "i".repeat(IMAGE_SIZE_CHARS);
/** The messages as the size checks count them: text as sent, each picture as a fixed size. */
function countedMessages(messages) {
  return JSON.stringify(messages, function (key, value) {
    const picture =
      (key === "image_url" &&
        typeof value?.url === "string" &&
        value.url.startsWith("data:image/")) ||
      (key === "source" &&
        value?.type === "base64" &&
        typeof value.data === "string");
    return picture ? IMAGE_STAND_IN : value;
  });
}
function imageParts(images, protocol) {
  if (images === undefined) return [];
  if (!Array.isArray(images) || images.length > 40)
    throw new Error("INVALID_INPUT");
  return images.map((image) => {
    if (
      !IMAGE_TYPES.includes(image?.mime) ||
      typeof image.data !== "string" ||
      !image.data ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)
    )
      throw new Error("INVALID_INPUT");
    return protocol === "anthropic"
      ? {
          type: "image",
          source: { type: "base64", media_type: image.mime, data: image.data },
        }
      : {
          type: "image_url",
          image_url: { url: `data:${image.mime};base64,${image.data}` },
        };
  });
}
/** Bounded API transport shared by Desktop, the CLI and server runners. */
export function providerEndpoint(baseUrl, protocol = "openai") {
  if (!["openai", "anthropic"].includes(protocol))
    throw new Error("PROVIDER_PROTOCOL_INVALID");
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error("PROVIDER_URL_INVALID");
  }
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))
  )
    throw new Error("PROVIDER_URL_INVALID");
  url.pathname =
    url.pathname.replace(/\/$/, "") +
    (protocol === "anthropic" ? "/messages" : "/chat/completions");
  return url;
}

export function approvedProfile(profile, policy) {
  if (policy?.features?.compatibleProviders !== true)
    throw new Error("FEATURE_DISABLED");
  if (policy.network?.proxyUrl) throw new Error("PROVIDER_PROXY_UNAVAILABLE");
  const endpoint = providerEndpoint(profile.baseUrl, profile.protocol);
  const allowed = policy.providers?.compatible || [];
  if (
    !allowed.some(
      (p) =>
        p.protocol === (profile.protocol || "openai") &&
        providerEndpoint(p.baseUrl, p.protocol).href === endpoint.href,
    )
  )
    throw new Error("PROVIDER_DESTINATION_DENIED");
  return endpoint;
}

export async function compatibleRun(
  prompt,
  profile,
  context = {},
  fetcher = fetch,
) {
  if (typeof prompt !== "string") throw new Error("INVALID_INPUT");
  if (prompt.length > 400_000) throw new Error("PROMPT_TOO_LONG");
  if (
    !profile.model ||
    profile.model.length > 160 ||
    (profile.maxOutputTokens !== undefined &&
      (!Number.isSafeInteger(profile.maxOutputTokens) ||
        profile.maxOutputTokens < 1 ||
        profile.maxOutputTokens > 65536)) ||
    (profile.promptCaching !== undefined &&
      !["off", "anthropic-ephemeral"].includes(profile.promptCaching)) ||
    (profile.promptCaching === "anthropic-ephemeral" &&
      profile.protocol !== "anthropic")
  )
    throw new Error("INVALID_INPUT");
  const protocol = profile.protocol || "openai",
    endpoint = providerEndpoint(profile.baseUrl, protocol);
  let native =
    protocol === "openai" &&
    Array.isArray(context.nativeTools) &&
    context.nativeTools.length > 0;
  // One function per tool comes only with the native tool loop (context.nativeToolCall); the fence conversion offers
  // at most the generic step_tool and a few others.
  const toolLoop = typeof context.nativeToolCall === "function";
  if (
    native &&
    (context.nativeTools.length > (toolLoop ? 64 : 8) ||
      JSON.stringify(context.nativeTools).length >
        (toolLoop ? 120_000 : 20_000))
  )
    throw new Error("INVALID_INPUT");
  if (context.webSearch) throw new Error("PROVIDER_CAPABILITY_UNSUPPORTED");
  // Pictures (an image or the pages of a scanned PDF) go as standard content parts, the way the OpenAI and Anthropic
  // APIs and the services that copy them (OpenRouter, Qwen, MiniMax, Ollama, ...) take them. Whether the chosen model
  // reads them is the service's answer: a refusal comes back as VISION_UNAVAILABLE, never as a silent text-only reply.
  const images = imageParts(context.images, protocol);
  const runSignal = context.signal ?? new AbortController().signal;
  runSignal.throwIfAborted();
  const headers = {
    "content-type": "application/json",
    accept: "text/event-stream",
  };
  if (protocol === "anthropic") {
    if (!context.key) throw new Error("API_KEY_REQUIRED");
    headers["x-api-key"] = context.key;
    headers["anthropic-version"] = "2023-06-01";
  } else if (context.key) headers.authorization = "Bearer " + context.key;
  if (endpoint.hostname === "openrouter.ai") {
    headers["HTTP-Referer"] = "https://step.cmu.ac.th";
    headers["X-Title"] = "STeP Desktop";
  }
  const hasHistory =
    Array.isArray(context.messages) && context.messages.length > 0;
  const historyMessages = hasHistory
    ? context.messages
        .filter(
          (m) =>
            (m?.role === "user" || m?.role === "assistant") &&
            typeof m.content === "string" &&
            m.content.length > 0,
        )
        .map((m) => ({ role: m.role, content: m.content }))
    : [];
  let sentReasoningEffort =
    protocol === "openai" &&
    ["low", "medium", "high"].includes(context.effort);
  const anthropicThinkingBudgets = {
    low: 1024,
    medium: 4096,
    high: 8192,
    xhigh: 16384,
    max: 24576,
  };
  let sentAnthropicThinking =
    protocol === "anthropic" &&
    !images.length &&
    typeof context.effort === "string" &&
    Object.hasOwn(anthropicThinkingBudgets, context.effort);
  const thinkingBudget = sentAnthropicThinking
    ? anthropicThinkingBudgets[context.effort]
    : 0;
  const anthropicBaseMax = profile.maxOutputTokens || 8192;
  const anthropicMaxTokens = sentAnthropicThinking
    ? Math.min(64_000, Math.max(anthropicBaseMax, thinkingBudget + 4096))
    : anthropicBaseMax;
  const openRouterRouting =
    protocol === "openai" &&
    profile.providerRouting &&
    (endpoint.hostname === "openrouter.ai" ||
      (profile.preset === "openrouter" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname)))
      ? {
          // OpenRouter's ZDR filter is `zdr: true` ("only Zero Data Retention endpoints"); `data_collection: "deny"`
          // alone only avoids providers that may store data, so both are sent.
          ...(profile.providerRouting.zdrOnly
            ? { zdr: true, data_collection: "deny" }
            : {}),
          ...(profile.providerRouting.sort &&
          ["price", "throughput", "latency"].includes(
            profile.providerRouting.sort,
          )
            ? { sort: profile.providerRouting.sort }
            : {}),
        }
      : undefined;
  const routingPayload =
    openRouterRouting && Object.keys(openRouterRouting).length
      ? { provider: openRouterRouting }
      : {};
  let sentJsonFormat =
    protocol === "openai" &&
    Boolean(context.jsonSchema) &&
    endpoint.hostname === "api.openai.com";
  const anthropicUserContent = images.length
    ? [{ type: "text", text: prompt }, ...images]
    : profile.promptCaching === "anthropic-ephemeral" &&
        !historyMessages.length &&
        prompt.length >= 2048 &&
        prompt.includes("\n\n<current_message>\n")
      ? [
          {
            type: "text",
            text: prompt.slice(0, prompt.indexOf("\n\n<current_message>\n")),
            cache_control: { type: "ephemeral" },
          },
          {
            type: "text",
            text: prompt.slice(
              prompt.indexOf("\n\n<current_message>\n") + 2,
            ),
          },
        ]
      : prompt;
  const anthropicMessages = historyMessages.length
    ? [
        ...historyMessages.map((m, idx) =>
          profile.promptCaching === "anthropic-ephemeral" &&
          idx === historyMessages.length - 1
            ? {
                role: m.role,
                content: [
                  {
                    type: "text",
                    text: m.content,
                    cache_control: { type: "ephemeral" },
                  },
                ],
              }
            : m,
        ),
        { role: "user", content: anthropicUserContent },
      ]
    : [{ role: "user", content: anthropicUserContent }];
  const body =
    protocol === "anthropic"
      ? {
          model: profile.model,
          max_tokens: anthropicMaxTokens,
          stream: true,
          ...(sentAnthropicThinking
            ? { thinking: { type: "enabled", budget_tokens: thinkingBudget } }
            : {}),
          system:
            profile.promptCaching === "anthropic-ephemeral" && context.system
              ? [
                  {
                    type: "text",
                    text: context.system,
                    cache_control: { type: "ephemeral" },
                  },
                ]
              : context.system || "",
          messages: anthropicMessages,
        }
      : {
          model: profile.model,
          ...(profile.maxOutputTokens
            ? { max_tokens: profile.maxOutputTokens }
            : context.longFormTor
              ? {}
              : { max_tokens: 8192 }),
          stream: true,
          stream_options: { include_usage: true },
          ...(sentReasoningEffort ? { reasoning_effort: context.effort } : {}),
          ...(sentJsonFormat ? { response_format: { type: "json_object" } } : {}),
          ...routingPayload,
          // Native tool calling (policy nativeToolCalls): the service returns tool requests as structured calls whose
          // arguments it has already escaped, instead of JSON the model writes by hand in a step-tool fence.
          ...(native ? { tools: context.nativeTools } : {}),
          messages: [
            ...(context.system
              ? [{ role: "system", content: context.system }]
              : []),
            ...historyMessages,
            {
              role: "user",
              content: images.length
                ? [{ type: "text", text: prompt }, ...images]
                : prompt,
            },
          ],
        };
  let spent, roundUsage, roundText, firstOutputAt;
  const round = async () => {
    roundUsage = undefined;
    roundText = 0;
    firstOutputAt = undefined;
    const signal = AbortSignal.any([
      runSignal,
      AbortSignal.timeout(context.roundTimeoutMs ?? ROUND_TIMEOUT_MS),
    ]);
    let response;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        response = await fetcher(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          redirect: "error",
          signal,
        });
      } catch {
        if (signal.aborted)
          throw new Error(
            context.signal?.aborted ? "CANCELLED" : "PROVIDER_TIMEOUT",
          );
        throw new Error("PROVIDER_NETWORK_FAILED");
      }
      const rateLimits = parseRateLimitHeaders(response.headers);
      if (rateLimits.length) context.onRateLimits?.(rateLimits);
      if (response.ok) break;
      let code = await failureCode(response);
      if (
        (sentReasoningEffort ||
          sentAnthropicThinking ||
          sentJsonFormat ||
          native) &&
        attempt === 0 &&
        [400, 422].includes(response.status) &&
        code === "PROVIDER_REQUEST_FAILED"
      ) {
        if (sentReasoningEffort) {
          delete body.reasoning_effort;
          sentReasoningEffort = false;
        }
        if (sentAnthropicThinking) {
          delete body.thinking;
          body.max_tokens = anthropicBaseMax;
          sentAnthropicThinking = false;
        }
        if (sentJsonFormat) {
          delete body.response_format;
          sentJsonFormat = false;
        }
        // A service that refuses the function offer (or the request around it) is asked once more without it; the
        // model then writes step-tool fences, which the same loop reads.
        if (native && !body.messages.some((m) => m.role === "tool")) {
          delete body.tools;
          delete body.tool_choice;
          native = false;
        }
        continue;
      }
      if (
        images.length &&
        code === "PROVIDER_REQUEST_FAILED" &&
        [400, 404, 415, 422].includes(response.status)
      )
        code = "VISION_UNAVAILABLE";
      const header = response.headers.get("retry-after");
      const seconds = header === null ? NaN : Number(header);
      const wait = Number.isFinite(seconds)
        ? seconds * 1000
        : Date.parse(header || "") - Date.now();
      throw Object.assign(
        new Error(code),
        Number.isFinite(wait) && wait > 0
          ? { retryAfterMs: Math.min(wait, 120_000) }
          : {},
      );
    }
    if (
      !response.body ||
      !response.headers.get("content-type")?.includes("text/event-stream")
    ) {
      await response.body?.cancel();
      throw new Error("PROVIDER_STREAM_INVALID");
    }
    let reasoning = "",
      reasoningField;
    let text = "",
      buffer = "",
      bytes = 0,
      ended = false,
      outputTruncated = false;
    let usage,
      rawUsage = {};
    const calls = [];
    let callChars = 0;
    const reader = response.body.getReader(),
      decoder = new TextDecoder("utf-8", { fatal: true });
    const consume = (block) => {
      const data = block
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trimStart())
        .join("\n");
      if (!data) return;
      if (data === "[DONE]") {
        ended = true;
        return;
      }
      let event;
      try {
        event = JSON.parse(data);
      } catch {
        throw new Error("PROVIDER_STREAM_INVALID");
      }
      if (event.error || event.type === "error")
        throw Object.assign(new Error("PROVIDER_REQUEST_FAILED"), {
          midStream: true,
        });
      if (event.type === "message_stop") ended = true;
      if (
        (protocol === "anthropic" &&
          event.type === "message_delta" &&
          event.delta?.stop_reason === "max_tokens") ||
        (protocol === "openai" &&
          event.choices?.some((choice) => choice.finish_reason === "length"))
      )
        outputTruncated = true;
      const reported =
        protocol === "anthropic"
          ? event.type === "message_start"
            ? event.message?.usage
            : event.type === "message_delta"
              ? event.usage
              : undefined
          : event.usage;
      if (reported) {
        rawUsage = { ...rawUsage, ...reported };
        usage = providerUsage(protocol, rawUsage);
      }
      const reasoningDelta =
        protocol === "anthropic"
          ? event.type === "content_block_delta" &&
            event.delta?.type === "thinking_delta" &&
            typeof event.delta.thinking === "string"
            ? event.delta.thinking
            : ""
          : typeof event.choices?.[0]?.delta?.reasoning_content === "string"
            ? event.choices[0].delta.reasoning_content
            : typeof event.choices?.[0]?.delta?.reasoning === "string"
              ? event.choices[0].delta.reasoning
              : "";
      if (reasoningDelta) {
        firstOutputAt ??= Date.now();
        context.onReasoning?.(reasoningDelta);
        // Kept for the native tool loop: DeepSeek's thinking mode refuses the next request (400) unless the reasoning
        // of a reply with tool calls comes back in its assistant message, in the field it arrived in.
        if (protocol === "openai" && reasoning.length < 400_000) {
          reasoning += reasoningDelta;
          reasoningField ??=
            typeof event.choices?.[0]?.delta?.reasoning_content === "string"
              ? "reasoning_content"
              : "reasoning";
        }
      }
      const delta =
        protocol === "anthropic"
          ? event.type === "content_block_delta" &&
            event.delta?.type === "text_delta"
            ? event.delta.text
            : ""
          : event.choices?.[0]?.delta?.content || "";
      if (
        protocol === "anthropic" &&
        event.type === "content_block_start" &&
        event.content_block?.type === "tool_use"
      )
        throw new Error("PROVIDER_TOOL_DENIED");
      if (native)
        for (const call of event.choices?.[0]?.delta?.tool_calls || []) {
          // Several calls in one reply (parallel tool calls) are told apart by index. A service that leaves index out
          // starts each call with an id and continues it without one.
          const index = Number.isSafeInteger(call?.index)
            ? call.index
            : call?.id || !calls.length
              ? calls.length
              : calls.length - 1;
          if (index < 0 || index > 15) throw new Error("PROVIDER_OUTPUT_LIMIT");
          firstOutputAt ??= Date.now();
          calls[index] ??= { name: "", arguments: "" };
          if (typeof call.id === "string" && call.id && !calls[index].id)
            calls[index].id = call.id;
          const name = call.function?.name ?? "",
            args = call.function?.arguments ?? "";
          if (typeof name !== "string" || typeof args !== "string")
            throw new Error("PROVIDER_STREAM_INVALID");
          calls[index].name += name;
          calls[index].arguments += args;
          callChars += name.length + args.length;
          if (callChars > 1_700_000) throw new Error("PROVIDER_OUTPUT_LIMIT");
        }
      if (
        event.choices?.some(
          (c) =>
            (!native && c.delta?.tool_calls?.length) || c.delta?.function_call,
        )
      )
        throw new Error("PROVIDER_TOOL_DENIED");
      if (typeof delta !== "string") throw new Error("PROVIDER_STREAM_INVALID");
      text += delta;
      if (text.length > 200_000) throw new Error("PROVIDER_OUTPUT_LIMIT");
      if (delta) {
        firstOutputAt ??= Date.now();
        roundText += delta.length;
        context.emit?.(delta);
      }
    };
    let events = 0;
    // A connection that drops, or stays silent too long, in the middle of a reply is a cut stream.
    const read = async () => {
      let timer;
      const idle = new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("PROVIDER_STREAM_INCOMPLETE")),
          events
            ? (context.streamIdleMs ?? STREAM_IDLE_MS)
            : (context.firstEventMs ?? FIRST_EVENT_MS),
        );
      });
      try {
        return await Promise.race([
          reader.read().catch(() => {
            throw new Error("PROVIDER_STREAM_INCOMPLETE");
          }),
          idle,
        ]);
      } finally {
        clearTimeout(timer);
      }
    };
    const cancel = () => void reader.cancel().catch(() => {});
    signal.addEventListener("abort", cancel, { once: true });
    try {
      while (!ended) {
        signal.throwIfAborted();
        const chunk = await read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > STREAM_BYTES) throw new Error("PROVIDER_OUTPUT_LIMIT");
        buffer += decoder.decode(chunk.value, { stream: true });
        buffer = buffer.replace(/\r\n/g, "\n");
        if (buffer.length > 250_000) throw new Error("PROVIDER_OUTPUT_LIMIT");
        let boundary;
        while ((boundary = buffer.indexOf("\n\n")) >= 0) {
          consume(buffer.slice(0, boundary));
          events++;
          buffer = buffer.slice(boundary + 2);
          if (ended) break;
        }
      }
      if (signal.aborted)
        throw new Error(
          context.signal?.aborted ? "CANCELLED" : "PROVIDER_TIMEOUT",
        );
      if (ended && outputTruncated)
        throw Object.assign(new Error("PROVIDER_OUTPUT_LIMIT"), {
          outputTruncated: true,
        });
      if (!ended) throw new Error("PROVIDER_STREAM_INCOMPLETE");
      return { text, calls: calls.filter(Boolean), reasoning, reasoningField };
    } catch (error) {
      if (signal.aborted)
        throw new Error(
          context.signal?.aborted ? "CANCELLED" : "PROVIDER_TIMEOUT",
        );
      if (error instanceof TypeError)
        throw new Error("PROVIDER_STREAM_INVALID");
      throw error;
    } finally {
      signal.removeEventListener("abort", cancel);
      await reader.cancel().catch(() => {});
      reader.releaseLock();
      // One observation per attempt, including a stream that fails after reporting usage. Rounds of the native tool
      // loop report the sum so far: the host keeps the largest observation of one provider call.
      if (usage) context.onUsage?.(spent ? addUsage(spent, usage) : usage);
      if (usage) roundUsage = usage;
    }
  };
  // Without the loop callback each structured call becomes the same step-tool request the text protocol uses, so one
  // parser, one validator and every host gate apply. Backticks are escaped so content holding a code fence cannot end
  // the block early.
  const fences = (calls) =>
    calls
      .map((call) => {
        let request;
        try {
          const parsed = JSON.parse(call.arguments || "{}");
          request =
            call.name === "step_tool"
              ? parsed
              : {
                  tool: call.name,
                  ...(parsed && typeof parsed === "object" ? parsed : {}),
                };
          request = JSON.stringify(request);
        } catch {
          // Arguments that are not JSON stay as they came, so the loop reports the request as unreadable.
          request = call.arguments;
        }
        return (
          "\n\n```step-tool\n" + request.replace(/`/g, "\\u0060") + "\n```"
        );
      })
      .join("");
  const loop = native && toolLoop;
  if (!loop) {
    const { text, calls } = await round();
    const answer = text + fences(calls);
    if (!answer.trim()) throw new Error("PROVIDER_EMPTY_RESPONSE");
    return answer;
  }
  // Native tool loop (Hermes-style): each call runs through the host's gates now and its result goes back as a
  // role:"tool" message tied to the call's id, so the model sees its own earlier calls and words as an assistant turn
  // instead of one growing user message. The host returns the result text; the round cap ends with one reply that may
  // not call tools.
  const maxRounds = Number.isSafeInteger(context.nativeToolRounds)
    ? Math.max(1, Math.min(context.nativeToolRounds, 60))
    : 40;
  // Older results are shortened by the context budget the host works with, counted its way; without one, by characters.
  const budget = context.nativeToolBudget;
  const measure = budget ? budget.count : (text) => text.length;
  const limit = budget
    ? Math.max(
        budget.tokens * 0.9,
        measure(countedMessages(body.messages)) + budget.tokens * 0.25,
      )
    : 240_000;
  const sent = [];
  let retries = 0;
  const nextRound = async () => {
    for (;;) {
      const startedAt = Date.now();
      let reply, failure;
      try {
        reply = await round();
      } catch (error) {
        failure = error;
      }
      if (roundUsage) spent = spent ? addUsage(spent, roundUsage) : roundUsage;
      context.onRound?.({
        ms: Date.now() - startedAt,
        ...(firstOutputAt ? { ttftMs: firstOutputAt - startedAt } : {}),
        tools: reply?.calls.length ?? 0,
        ...(roundUsage ? { usage: roundUsage } : {}),
        ...(failure ? { code: failure.message } : {}),
      });
      if (reply) return reply;
      const cut =
        failure.midStream === true ||
        ["PROVIDER_STREAM_INCOMPLETE", "PROVIDER_STREAM_INVALID"].includes(
          failure.message,
        );
      // Text already shown can only be asked for again when the host can take it back.
      if (
        !cut ||
        runSignal.aborted ||
        retries >= ROUND_RETRY_DELAYS_MS.length ||
        (roundText && !context.discard)
      )
        throw failure;
      if (roundText) context.discard(roundText);
      const delay = ROUND_RETRY_DELAYS_MS[retries++];
      await pause(context.roundRetryMs ?? delay, runSignal);
    }
  };
  for (let turn = 0; ; turn++) {
    const { text, calls, reasoning, reasoningField } = await nextRound();
    if (!calls.length || body.tool_choice === "none" || !native) {
      // A service that refused the function offer (400/422) was asked again without it: its fences go to the loop.
      const answer = text + (native ? "" : fences(calls));
      if (!answer.trim()) throw new Error("PROVIDER_EMPTY_RESPONSE");
      return answer;
    }
    const ids = calls.map((call, index) =>
      typeof call.id === "string" && call.id && call.id.length <= 200
        ? call.id
        : `call_${turn}_${index}`,
    );
    body.messages.push({
      role: "assistant",
      content: text || null,
      ...(reasoning && reasoningField ? { [reasoningField]: reasoning } : {}),
      tool_calls: calls.map((call, index) => ({
        id: ids[index],
        type: "function",
        function: { name: call.name, arguments: call.arguments || "{}" },
      })),
    });
    const requests = calls.map((call) => ({
      name: call.name,
      arguments: call.arguments || "",
    }));
    // Reads the model asked for together run together, a few at a time; anything else runs alone, in order.
    for (let index = 0; index < requests.length; ) {
      if (runSignal.aborted) throw new Error("CANCELLED");
      const group = [requests[index]];
      if (context.nativeToolParallel?.(requests[index]))
        while (
          group.length < TOOLS_AT_ONCE &&
          index + group.length < requests.length &&
          context.nativeToolParallel(requests[index + group.length])
        )
          group.push(requests[index + group.length]);
      const results = await Promise.all(
        group.map((request) => context.nativeToolCall(request, runSignal)),
      );
      for (const [offset, result] of results.entries()) {
        const message = {
          role: "tool",
          tool_call_id: ids[index + offset],
          content: String(result ?? "").slice(0, 240_000),
        };
        body.messages.push(message);
        sent.push(message);
      }
      index += group.length;
    }
    // Older results shrink to a short preview once the conversation grows large; the newest round stays whole. Going
    // well below the limit keeps this rare: every change to an earlier message loses the service's prompt cache.
    let size = measure(countedMessages(body.messages));
    if (size > limit)
      for (const message of sent.slice(0, -calls.length)) {
        if (size <= limit * 0.7) break;
        if (message.content.length <= RESULT_PREVIEW_CHARS + 200) continue;
        const whole = message.content;
        message.content =
          whole.slice(0, RESULT_PREVIEW_CHARS) +
          "\n[earlier result shortened; the full text is still at hand: call read_remaining with its id]";
        size -= measure(whole) - measure(message.content);
      }
    if (countedMessages(body.messages).length > 390_000)
      throw new Error("PROMPT_TOO_LONG");
    if (text) context.emit?.("\n\n");
    if (context.nativeToolStop?.()) {
      body.tool_choice = "none";
      sent.at(-1).content += WRITE_NOW;
    } else if (turn + 1 >= maxRounds) {
      body.tool_choice = "none";
      sent.at(-1).content += LAST_ROUND;
    }
  }
}

function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(new Error("CANCELLED"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal.addEventListener("abort", stop, { once: true });
  });
}

function addUsage(a, b) {
  const sum = { ...a };
  for (const [key, value] of Object.entries(b))
    if (typeof value === "number") sum[key] = (sum[key] || 0) + value;
  return sum;
}
