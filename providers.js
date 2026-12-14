// gpt-oss reasoning tokens count toward this cap. Short essays have used 1,049 to 2,859.
const MAX_TOKENS = 4000;

function requestBody(messages) {
  return { messages, stream: false, response_format: { type: 'json_object' } };
}

function completion(result, fromBinding = false) {
  const choice = result?.choices?.[0];
  if (!result || result.error || result.truncated || result.incomplete_details ||
      (result.status && result.status !== 'completed') || result.usage?.completion_tokens >= MAX_TOKENS ||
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

// This is the only provider wired into the public Worker. Never fall back to another provider.
export function workersAI(env) {
  if (env.REVIEW_ENABLED !== 'true' || typeof env.AI?.run !== 'function' ||
      (env.REVIEW_PROVIDER !== undefined && env.REVIEW_PROVIDER !== 'workers-ai') ||
      env.AI_GATEWAY_ID !== 'swash-public-beta' ||
      env.CLOUDFLARE_AI_MODEL !== '@cf/openai/gpt-oss-20b') return null;

  return async (messages, signal) => {
    try {
      const result = await env.AI.run(env.CLOUDFLARE_AI_MODEL, {
        ...requestBody(messages), temperature: 0.2, max_tokens: MAX_TOKENS
      }, {
        signal, gateway: { id: env.AI_GATEWAY_ID, skipCache: true, collectLog: false }
      });
      return result?.error ? workersError(result.error) : completion(result, true);
    } catch (error) {
      return workersError(error);
    }
  };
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
