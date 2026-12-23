// Reasoning tokens count toward this cap. gpt-oss used 1,049 to 2,859 on short essays.
const MAX_TOKENS = 4000;
const EFFORTS = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']);

function requestBody(messages) {
  return { messages, stream: false, response_format: { type: 'json_object' } };
}

function completion(result, fromBinding = false, maxTokens = MAX_TOKENS) {
  const choice = result?.choices?.[0];
  if (!result || result.error || result.truncated || result.incomplete_details ||
      (result.status && result.status !== 'completed') || result.usage?.completion_tokens >= maxTokens ||
      (result.finish_reason !== undefined && result.finish_reason !== 'stop') ||
      (choice?.finish_reason !== undefined && choice.finish_reason !== 'stop') ||
      choice?.message?.refusal) return { code: 'invalid_result' };

  if (!fromBinding && (!Array.isArray(result.choices) || result.choices.length !== 1 ||
      choice?.finish_reason !== 'stop' || typeof choice.message?.content !== 'string')) {
    return { code: 'invalid_result' };
  }

  // The Workers AI binding may already have decoded the JSON object.
  const raw = fromBinding ? result.response ?? choice?.message?.content : choice.message.content;
  try {
    return { data: typeof raw === 'string' ? JSON.parse(raw) : raw };
  } catch {
    return { code: 'invalid_result' };
  }
}

function workersError(error) {
  const message = typeof error === 'string' ? error : error?.message ?? error?.error?.message ?? '';
  if (/\bSpending limit exceeded\b/i.test(message)) return { code: 'budget_limit' };
  const details = [error?.code, message].join(' ');
  if (/\b3036\b/.test(details)) return { code: 'site_limit' };
  if (/\b5035\b/.test(details)) return { code: 'paused' };
  return { code: 'unavailable' };
}

// Selectable alternative for the public Worker. Only REVIEW_PROVIDER=workers-ai enables it.
export function workersAI(env) {
  if (env.REVIEW_ENABLED !== 'true' || typeof env.AI?.run !== 'function' ||
      (env.REVIEW_PROVIDER !== undefined && env.REVIEW_PROVIDER !== 'workers-ai') ||
      env.AI_GATEWAY_ID !== 'swash-public-beta' ||
      env.CLOUDFLARE_AI_MODEL !== '@cf/openai/gpt-oss-20b') return null;

  return async (messages, signal, maxTokens = MAX_TOKENS) => {
    try {
      const result = await env.AI.run(env.CLOUDFLARE_AI_MODEL, {
        ...requestBody(messages), temperature: 0.2, max_tokens: maxTokens
      }, {
        signal, gateway: { id: env.AI_GATEWAY_ID, skipCache: true, collectLog: false }
      });
      return result?.error ? workersError(result.error) : completion(result, true, maxTokens);
    } catch (error) {
      return workersError(error);
    }
  };
}

function responsesResult(result, maxTokens) {
  if (!result || result.error || result.status !== 'completed' || result.incomplete_details ||
      !Array.isArray(result.output) || result.usage?.output_tokens >= maxTokens) return { code: 'invalid_result' };
  const parts = result.output.filter(item => item?.type === 'message').flatMap(item => item.content ?? []);
  if (parts.some(part => part?.type === 'refusal')) return { code: 'invalid_result' };
  const raw = parts.filter(part => part?.type === 'output_text').map(part => part.text).join('');
  try {
    return { data: JSON.parse(raw) };
  } catch {
    return { code: 'invalid_result' };
  }
}

// A spending cap on the relay key, its user or balance is used up: stop for the UTC day, as with the
// Workers AI daily limit. Only the relay's own exact replies count, never an upstream error passed through.
// Per-minute limits, capacity and upstream errors stay plain failures.
function relayError(status, body) {
  const { type, code, message } = body?.error ?? {};
  const spent = status === 429
    ? (code === 'insufficient_quota' && message === 'API key 额度已用完') ||
      ['API_KEY_QUOTA_EXHAUSTED', 'USAGE_LIMIT_EXCEEDED'].includes(body?.code) ||
      (type === 'rate_limit_exceeded' && (/^api key (5小时|日|7天)限额已用完$/.test(message) ||
        message === 'Monthly usage quota exhausted for this platform.'))
    : status === 403 && (body?.code === 'INSUFFICIENT_BALANCE' ||
      (type === 'billing_error' && message === 'insufficient balance'));
  return { code: spent ? 'site_limit' : 'unavailable' };
}

// OpenAI-compatible Responses API, configured in the Worker (URL and key as secrets).
// Every region is treated alike. One request, no retries, and no fallback to another provider.
export function openaiCompatible(env) {
  const { REVIEW_API_URL: base, REVIEW_API_KEY: key, REVIEW_MODEL: model } = env;
  const effort = typeof env.REVIEW_REASONING === 'string' ? env.REVIEW_REASONING.trim() : '';
  if (env.REVIEW_ENABLED !== 'true' || env.REVIEW_PROVIDER !== 'openai-compatible' ||
      typeof base !== 'string' || typeof key !== 'string' || !key.trim() ||
      typeof model !== 'string' || !model.trim() || !EFFORTS.has(effort)) return null;
  let url;
  try {
    // Accept the API base (…/v1, as in client configs) or the full …/responses endpoint.
    const root = base.trim().replace(/\/+$/, '');
    url = new URL(root.endsWith('/responses') ? root : root + '/responses');
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;

  return async (messages, signal, maxTokens = MAX_TOKENS) => {
    // Workers only supports "follow" or "manual". A redirect is not ok and the key never follows it.
    const response = await fetch(url.href, {
      method: 'POST', signal, redirect: 'manual', cache: 'no-store',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key.trim() },
      body: JSON.stringify({
        model: model.trim(), store: false, stream: false,
        // The relay only honors JSON mode when the input messages mention JSON, so instructions go in as a developer message.
        input: messages.map(({ role, content }) => ({ role: role === 'system' ? 'developer' : role, content })),
        reasoning: { effort }, text: { format: { type: 'json_object' } }, max_output_tokens: maxTokens
      })
    });
    if (!response.ok) return relayError(response.status, await response.json().catch(() => null));
    try {
      return responsesResult(await response.json(), maxTokens);
    } catch {
      return { code: 'invalid_result' };
    }
  };
}

// The Worker's single entry point. Missing or unknown configuration disables reviews.
export function reviewProvider(env) {
  if (env.REVIEW_PROVIDER === 'openai-compatible') return openaiCompatible(env);
  if (env.REVIEW_PROVIDER === 'workers-ai') return workersAI(env);
  return null;
}

// Paid reviews use the same service until PAID_REVIEW_API_URL and PAID_REVIEW_API_KEY are both set.
// Setting only one of them stops paid reviews, so a key never goes to the wrong service.
export function paidProvider(env) {
  const { PAID_REVIEW_API_URL: url, PAID_REVIEW_API_KEY: key } = env;
  return reviewProvider({
    ...env,
    ...((url || key) && { REVIEW_PROVIDER: 'openai-compatible', REVIEW_API_URL: url, REVIEW_API_KEY: key }),
    REVIEW_MODEL: env.PAID_REVIEW_MODEL ?? env.REVIEW_MODEL,
    REVIEW_REASONING: env.PAID_REVIEW_REASONING ?? env.REVIEW_REASONING
  });
}

// Server-only profiles. No Worker binding, automatic fetch, or client-supplied URL.
const chatProfiles = new Map([
  ['openai', {
    url: 'https://api.openai.com/v1/chat/completions',
    options: { max_completion_tokens: MAX_TOKENS, store: false }
  }],
  ['deepseek', {
    url: 'https://api.deepseek.com/chat/completions',
    options: { max_tokens: MAX_TOKENS, thinking: { type: 'disabled' } }
  }],
  ['qwen', {
    url: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions',
    options: { max_tokens: MAX_TOKENS, enable_thinking: false }
  }]
]);

// Only for local injection until coverage, processing terms and a spending limit are approved.
// The caller supplies a trusted service country. Missing or unknown locations always fail closed.
export function chatCompletions(config, country, send) {
  const { enabled, provider, model, apiKey, allowedCountries, deniedCountries = [] } = config ?? {};
  const profile = chatProfiles.get(provider);
  if (enabled !== true || !profile || typeof send !== 'function' ||
      typeof model !== 'string' || !model.trim() || typeof apiKey !== 'string' || !apiKey.trim() ||
      typeof country !== 'string' || !/^[A-Z]{2}$/.test(country) || country === 'XX' || country === 'ZZ' ||
      !Array.isArray(allowedCountries) || !allowedCountries.includes(country) ||
      !Array.isArray(deniedCountries) || deniedCountries.includes(country)) return null;

  return async (messages, signal) => {
    const response = await send(profile.url, {
      method: 'POST', signal, redirect: 'error', cache: 'no-store',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({ ...requestBody(messages), model, ...profile.options })
    });
    if (!response.ok) return { code: 'unavailable' };
    try {
      return completion(await response.json());
    } catch {
      return { code: 'invalid_result' };
    }
  };
}
