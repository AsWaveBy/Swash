// Small helpers shared by the review and account APIs.
export function json(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

// Reads a JSON body of at most `limit` bytes. Returns { data } or { code }.
export async function readJson(request, limit) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
      || !request.body || request.headers.has('content-encoding')) return { code: 'invalid' };
  if (Number(request.headers.get('content-length')) > limit) return { code: 'too_large' };
  const reader = request.body.getReader();
  const bytes = new Uint8Array(limit);
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (length + value.length > limit) {
        await reader.cancel();
        return { code: 'too_large' };
      }
      bytes.set(value, length);
      length += value.length;
    }
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
    return data && typeof data === 'object' ? { data } : { code: 'invalid' };
  } catch {
    return { code: 'invalid' };
  }
}

// Addresses in ACCOUNT_TESTERS, separated by spaces or commas.
export const isTester = (env, email) => (env.ACCOUNT_TESTERS ?? '').toLowerCase().split(/[\s,]+/).includes(email);

// One home or phone usually holds a whole IPv6 /64, so count it as one network.
export function network(ip) {
  if (!ip?.includes(':')) return ip || 'unknown';
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = ip.includes('::')
    ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, '')).join(':');
}
