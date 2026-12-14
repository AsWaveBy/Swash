// The beta is same-origin only. Never forward drafts from an old EdgeOne deployment.
export function proxyApiRequest() {
  return Response.json({ code: 'paused', enabled: false }, {
    status: 410, headers: { 'cache-control': 'no-store' }
  });
}
