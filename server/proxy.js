const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length'
])

export function extractBearer(req) {
  const auth = req.get('authorization') || ''
  const match = auth.match(/^Bearer\s+(.+)$/i)
  return match ? match[1].trim() : ''
}

export function estimateTokens(value) {
  if (!value) return 0
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return Math.ceil(text.length / 4)
}

export function pickModel(body) {
  return body && typeof body === 'object' && body.model ? String(body.model) : ''
}

// Ask the upstream to append a final usage chunk to OpenAI-style streams so the
// ledger can record REAL prompt/completion tokens instead of estimates.
// No-op for non-streaming requests and non-OpenAI paths.
export function ensureStreamUsage(requestBody, normalizedPath) {
  if (!requestBody || typeof requestBody !== 'object') return
  if (!normalizedPath.startsWith('/v1/chat/completions')) return
  if (requestBody.stream !== true) return
  requestBody.stream_options = { ...(requestBody.stream_options || {}), include_usage: true }
}

// Relative cost of each token class, normalised so an uncached input token is 1.
//
// UNVERIFIED STARTING POINT, not a measured constant. These mirror pay-as-you-go
// API list prices (Kimi K3 bills ¥20 / ¥2 / ¥100 per MTok for cache-miss input,
// cache-hit input and output — the same 1 / 0.1 / 5 shape Anthropic uses). What
// a *subscription* charges against its rolling 5h/7d window is a separate
// mechanism that the vendor does not document, and equating the two is an
// assumption we have not yet tested.
//
// What IS established is that the previous scheme — summing all four classes at
// weight 1.0 — cannot be right: across four official snapshots it implied local
// tokens per 1% of official quota ranging from 92.6k to 985k, a 10.6x spread
// that tracks cache-hit ratio rather than consumption.
//
// So treat these as a hypothesis with a known shape. The ledger stores the four
// raw counters and applies weights at read time (see billableTokens in
// store.js), which means the weights can be re-fitted against accumulated
// official readings later WITHOUT losing history. Override via the
// `tokenWeights` setting once there is enough data to measure them.
export const DEFAULT_TOKEN_WEIGHTS = {
  input: 1.0,
  cacheRead: 0.1,
  cacheCreation: 1.25,
  output: 5.0
}

export function weighTokens(
  { inputTokens = 0, cacheReadTokens = 0, cacheCreationTokens = 0, outputTokens = 0 } = {},
  weights = DEFAULT_TOKEN_WEIGHTS
) {
  const w = { ...DEFAULT_TOKEN_WEIGHTS, ...(weights || {}) }
  return Math.round(
    Number(inputTokens || 0) * w.input +
    Number(cacheReadTokens || 0) * w.cacheRead +
    Number(cacheCreationTokens || 0) * w.cacheCreation +
    Number(outputTokens || 0) * w.output
  )
}

// Extract real token usage from a non-streaming JSON response body, split by
// token class so the ledger can weigh each one.
//
// OpenAI: `prompt_tokens` INCLUDES cache hits; the hit count lives in
//   `prompt_tokens_details.cached_tokens`, so uncached = prompt - cached.
//   Nearly all Kimi coding traffic takes this path — reading only the Anthropic
//   field names here is what previously collapsed the cache split entirely.
// Anthropic: `input_tokens` EXCLUDES cache reads/creation, which arrive as
//   separate counters.
//
// `totalTokens` stays the raw unweighted sum for reporting continuity. No
// weighted figure is produced here on purpose: weights are a working hypothesis,
// so they are applied at read time against the stored counters rather than being
// frozen into each ledger row.
export function extractJsonUsage(usage) {
  if (!usage || typeof usage !== 'object') return null

  const cacheCreation = Number(usage.cache_creation_input_tokens || 0)
  let cacheRead = Number(usage.cache_read_input_tokens || 0)
  let input

  if (usage.prompt_tokens != null) {
    const details = usage.prompt_tokens_details || usage.promptTokensDetails || {}
    const cachedFromDetails = Number(details.cached_tokens ?? details.cachedTokens ?? 0)
    if (cachedFromDetails > 0) cacheRead = cachedFromDetails
    // prompt_tokens is the grand total on this dialect; carve the cached part out
    // instead of double-counting it.
    input = Math.max(0, Number(usage.prompt_tokens) - cacheRead - cacheCreation)
  } else if (usage.input_tokens != null) {
    input = Number(usage.input_tokens)
  } else {
    input = 0
  }

  const output = Number(usage.completion_tokens ?? usage.output_tokens ?? 0)
  const rawTotal = input + cacheRead + cacheCreation + output
  const total = Number(usage.total_tokens || 0) || rawTotal
  if (rawTotal <= 0 && total <= 0) return null

  return {
    inputTokens: input,
    cacheReadTokens: cacheRead,
    cacheCreationTokens: cacheCreation,
    outputTokens: output,
    totalTokens: total
  }
}

// Incremental SSE parser for streaming responses. Kimi coding traffic is almost
// entirely SSE; without this the ledger only records estimated input tokens and
// zero output, which corrupts the quota inference denominator.
//
// Captures, in priority order:
//   1. OpenAI final-chunk `usage` (requires include_usage — see ensureStreamUsage)
//   2. Anthropic `message_start` (input, incl. cache tokens) / `message_delta` (output, cumulative)
//   3. Streamed completion text length -> chars/4 fallback output estimate
export function createSseUsageParser() {
  let buffer = ''
  let promptTokens = null
  let cacheReadTokens = 0
  let cacheCreationTokens = 0
  let completionTokens = null
  let totalTokens = null
  let completionChars = 0
  let errorCode = ''

  const handlePayload = (payload) => {
    let parsed
    try { parsed = JSON.parse(payload) } catch { return }

    if (parsed.error) {
      errorCode = parsed.error.code || parsed.error.type || parsed.error.message || errorCode
    }

    // OpenAI: final chunk with usage (choices empty). Last write wins.
    const usage = extractJsonUsage(parsed.usage)
    if (usage) {
      if (parsed.usage.prompt_tokens != null || parsed.usage.input_tokens != null) {
        promptTokens = usage.inputTokens
        cacheReadTokens = usage.cacheReadTokens
        cacheCreationTokens = usage.cacheCreationTokens
      }
      if (parsed.usage.completion_tokens != null || parsed.usage.output_tokens != null) completionTokens = usage.outputTokens
      if (parsed.usage.total_tokens != null) totalTokens = usage.totalTokens
    }

    // Anthropic: message_start carries input usage (incl. cache), message_delta
    // carries cumulative output_tokens.
    if (parsed.type === 'message_start') {
      const startUsage = extractJsonUsage(parsed.message && parsed.message.usage)
      if (startUsage) {
        promptTokens = startUsage.inputTokens
        cacheReadTokens = startUsage.cacheReadTokens
        cacheCreationTokens = startUsage.cacheCreationTokens
      }
    }
    if (parsed.type === 'message_delta' && parsed.usage && parsed.usage.output_tokens != null) {
      completionTokens = Math.max(completionTokens || 0, Number(parsed.usage.output_tokens))
    }

    // Completion text length for the fallback estimate.
    if (Array.isArray(parsed.choices)) {
      for (const choice of parsed.choices) {
        const content = choice && choice.delta && choice.delta.content
        if (typeof content === 'string') completionChars += content.length
      }
    }
    if (parsed.type === 'content_block_delta' && parsed.delta && parsed.delta.type === 'text_delta' && typeof parsed.delta.text === 'string') {
      completionChars += parsed.delta.text.length
    }
  }

  return {
    feed(chunk) {
      buffer += Buffer.from(chunk).toString('utf8')
      let idx
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).trim()
        buffer = buffer.slice(idx + 1)
        if (!line.startsWith('data:')) continue
        const payload = line.slice(5).trim()
        if (!payload || payload === '[DONE]') continue
        handlePayload(payload)
      }
    },
    // Returns null when the stream carried no usage and no completion text
    // (e.g. an upstream error frame), so callers can fall back cleanly.
    result() {
      if (promptTokens == null && completionTokens == null && completionChars === 0) {
        return { usage: null, errorCode }
      }
      const output = completionTokens != null ? completionTokens : Math.ceil(completionChars / 4)
      const rawTotal = (promptTokens || 0) + cacheReadTokens + cacheCreationTokens + output
      const usage = {
        inputTokens: promptTokens,
        cacheReadTokens,
        cacheCreationTokens,
        outputTokens: output,
        totalTokens: totalTokens != null ? totalTokens : (promptTokens != null ? rawTotal : null),
        outputEstimated: completionTokens == null && completionChars > 0
      }
      return { usage, errorCode }
    }
  }
}

// ---------------------------------------------------------------------------
// Moonshot Flavored JSON Schema (MFJS) sanitizer
//
// Kimi/Moonshot's `/v1/chat/completions` validates `tools[].function.parameters`
// (and Anthropic `input_schema`) against MFJS — a strict JSON Schema *subset*
// enforced by their "Walle" validator. Standard schemas that other providers
// accept can be rejected with HTTP 400. This normalizes a schema tree into an
// MFJS-compatible form. It is intentionally OPT-IN (Kimi-specific) — the relay
// is provider-neutral, so callers gate this behind a setting.
//
// Spec: github.com/MoonshotAI/walle/blob/main/docs/mfjs-spec.zh.md
//
// Design (faithful to the spec, not to guessed behavior):
//   1. A bare boolean in a *schema slot* -> object. (But NOT for the
//      additionalProperties/additionalItems keywords, where MFJS explicitly
//      allows Union[bool, Schema].)
//   3. `type` may not sit on the parent of anyOf/oneOf — push it into branches.
//   2. Infer a missing `type` only from strong signals (conservative): MFJS
//      does NOT require type on every node (e.g. `{enum:[...]}` is valid), so we
//      never coerce a signal-less node to object.
//   4. $ref/$defs are natively supported — do NOT inline. Only normalize the
//      *format*: definitions -> $defs and rewrite ref paths accordingly.
//   6. Unknown keywords pass through untouched (they don't 400, per spec).
//
// Guarantee: for an already-MFJS-valid schema this is a byte-for-byte no-op
// (keys preserved in original order, nothing added).
// ---------------------------------------------------------------------------

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function mfjsWarn(message, detail) {
  try {
    console.warn(`[mfjs] ${message}${detail !== undefined ? ` ${JSON.stringify(detail)}` : ''}`)
  } catch {
    console.warn(`[mfjs] ${message}`)
  }
}

// Rule 1: a bare boolean occupying a schema slot -> equivalent object schema.
function booleanSchemaToObject(bool) {
  return bool
    ? { type: 'object', additionalProperties: true }
    : { type: 'object', additionalProperties: false, properties: {} }
}

// Rule 2 (conservative): infer `type` only from unambiguous structural signals.
// Returns a type string, or null when there is no strong signal (leave as-is).
// Deliberately does NOT infer from `enum`: MFJS treats a bare `{enum:[...]}` as
// valid (its own spec example omits `type`), and enum already constrains the
// value — adding `type` would only rewrite a spec-legal schema.
function inferType(node) {
  if (isPlainObject(node.properties) || isPlainObject(node.patternProperties)) return 'object'
  if (Object.prototype.hasOwnProperty.call(node, 'items')) return 'array'
  return null
}

// Recurse into every child that is itself a schema (or collection of schemas),
// preserving key order and the exact key set so valid schemas stay byte-identical.
function sanitizeChildren(node, depth) {
  const out = {}
  for (const [key, value] of Object.entries(node)) {
    if ((key === 'properties' || key === 'patternProperties' || key === '$defs' || key === 'definitions') && isPlainObject(value)) {
      const cleaned = {}
      for (const [k, v] of Object.entries(value)) cleaned[k] = sanitizeNode(v, depth + 1)
      out[key] = cleaned
    } else if ((key === 'anyOf' || key === 'oneOf' || key === 'allOf') && Array.isArray(value)) {
      out[key] = value.map((v) => sanitizeNode(v, depth + 1))
    } else if (key === 'items') {
      // MFJS items is a single schema; some clients send a tuple array.
      out[key] = Array.isArray(value) ? value.map((v) => sanitizeNode(v, depth + 1)) : sanitizeNode(value, depth + 1)
    } else if (key === 'contains' || key === 'not' || key === 'if' || key === 'then' || key === 'else' || key === 'propertyNames') {
      out[key] = sanitizeNode(value, depth + 1)
    } else if (key === 'additionalProperties' || key === 'additionalItems') {
      // Union[bool, Schema]: booleans are legal MFJS here — keep them verbatim;
      // only recurse when it is a nested schema object.
      out[key] = isPlainObject(value) ? sanitizeNode(value, depth + 1) : value
    } else {
      // Rule 6: unknown / metadata / validation keywords pass through untouched.
      out[key] = value
    }
  }
  return out
}

function sanitizeNode(node, depth) {
  // Rule 1: bare boolean schema slot.
  if (typeof node === 'boolean') return booleanSchemaToObject(node)
  if (!isPlainObject(node)) return node
  if (depth > 200) {
    mfjsWarn('max schema depth exceeded; leaving subtree as-is')
    return node
  }

  let work = node

  // Rule 4: normalize $ref format only (never inline — MFJS supports $ref/$defs).
  if (typeof work.$ref === 'string' && work.$ref.startsWith('#/definitions/')) {
    work = { ...work, $ref: work.$ref.replace('#/definitions/', '#/$defs/') }
  }

  // Rule 5 (optional): collapse a single-element allOf into the parent. allOf is
  // not an MFJS keyword, so unwrapping the common one-element case is safer than
  // leaving it. Parent keys win on conflict.
  if (Array.isArray(work.allOf) && work.allOf.length === 1 && isPlainObject(work.allOf[0])) {
    const { allOf, ...rest } = work
    work = { ...allOf[0], ...rest }
  }

  // Recurse into children first.
  let out = sanitizeChildren(work, depth)

  // Rule 3: `type` must not sit alongside anyOf/oneOf — push it into branches.
  for (const combinator of ['anyOf', 'oneOf']) {
    if (Object.prototype.hasOwnProperty.call(out, 'type') && Array.isArray(out[combinator])) {
      const pushedType = out.type
      const { type, ...rest } = out
      out = rest
      out[combinator] = out[combinator].map((branch) => {
        if (isPlainObject(branch) && !Object.prototype.hasOwnProperty.call(branch, 'type')) {
          // Only give the branch the parent type if it has no stronger signal
          // of its own (e.g. a branch that is `{$ref}` or `{enum}` stays as-is).
          if (branch.$ref || Array.isArray(branch.enum) || branch.anyOf || branch.oneOf) return branch
          return { type: pushedType, ...branch }
        }
        return branch
      })
    }
  }

  // Rule 2 (conservative): fill a missing `type` only from a strong signal.
  if (!Object.prototype.hasOwnProperty.call(out, 'type') &&
      !out.anyOf && !out.oneOf && !out.allOf && typeof out.$ref !== 'string') {
    const inferred = inferType(out)
    if (inferred) out = { type: inferred, ...out }
  }

  return out
}

// Normalize `definitions` -> `$defs` at the schema root (MFJS requires $defs,
// and $defs must live at the root). Only touches the root wrapper key; nested
// ref paths are rewritten per-node in sanitizeNode.
function hoistDefs(root) {
  if (!isPlainObject(root)) return root
  if (isPlainObject(root.definitions) && !Object.prototype.hasOwnProperty.call(root, '$defs')) {
    const { definitions, ...rest } = root
    return { ...rest, $defs: definitions }
  }
  return root
}

export function sanitizeSchema(schema) {
  if (typeof schema === 'boolean') return booleanSchemaToObject(schema)
  if (!isPlainObject(schema) && !Array.isArray(schema)) return schema
  return sanitizeNode(hoistDefs(schema), 0)
}

function sanitizeContentValue(value) {
  if (Array.isArray(value)) return value.map(sanitizeContentBlock)
  return value
}

function sanitizeContentBlock(block) {
  if (!block || typeof block !== 'object' || Array.isArray(block)) return block

  if (block.type === 'tool_reference') {
    const toolName = typeof block.tool_name === 'string' ? block.tool_name : 'deferred tool'
    return {
      type: 'text',
      text: `Tool reference available: ${toolName}`
    }
  }

  const next = { ...block }
  if (Object.prototype.hasOwnProperty.call(next, 'content')) {
    next.content = sanitizeContentValue(next.content)
  }
  return next
}

export function sanitizeMessages(messages) {
  if (!Array.isArray(messages)) return messages
  return messages.map((message) => {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return message
    if (!Object.prototype.hasOwnProperty.call(message, 'content')) return message
    return {
      ...message,
      content: sanitizeContentValue(message.content)
    }
  })
}

export function upstreamUrl(baseUrl, req) {
  // Some clients (Anthropic SDK with base URL ending in /v1) send /v1/v1/messages.
  // Normalize both /v1/messages and /v1/v1/messages to the same upstream path.
  const stripped = req.path.replace(/^(\/v1)+\/?/, '')
  const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''
  return `${baseUrl.replace(/\/+$/, '')}/${stripped}${query}`
}

export function buildForwardHeaders(req, upstreamKey) {
  const headers = {}
  for (const [name, value] of Object.entries(req.headers)) {
    const lower = name.toLowerCase()
    if (HOP_BY_HOP.has(lower)) continue
    if (lower === 'authorization') continue
    // Do not forward the client's Accept-Encoding. We want the upstream to
    // return an uncompressed response so we can safely pipe it through without
    // the Content-Encoding header and body getting out of sync.
    if (lower === 'accept-encoding') continue
    if (Array.isArray(value)) headers[name] = value.join(', ')
    else if (value != null) headers[name] = String(value)
  }
  headers.authorization = `Bearer ${upstreamKey}`
  headers['accept-encoding'] = 'identity'
  if (req.headers['user-agent']) {
    headers['user-agent'] = String(req.headers['user-agent'])
  }
  return headers
}

export async function pipeUpstreamResponse(upstreamResponse, res, onChunk) {
  res.status(upstreamResponse.status)
  upstreamResponse.headers.forEach((value, name) => {
    const lower = name.toLowerCase()
    // We request identity encoding from the upstream, but some gateways still
    // send a stale Content-Encoding header. Never forward it: the body we pipe
    // to the client is always uncompressed.
    if (lower === 'content-encoding') return
    if (!HOP_BY_HOP.has(lower)) res.setHeader(name, value)
  })
  if (!upstreamResponse.body) {
    res.end()
    return
  }
  const reader = upstreamResponse.body.getReader()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      onChunk(value)
      res.write(value)
    }
    res.end()
  } catch (error) {
    res.end()
    throw error
  }
}
