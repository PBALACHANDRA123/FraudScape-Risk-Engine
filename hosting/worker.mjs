import page from './index.html';
import css from './style.css';
import client from './ui.client';
import {scoreTransactions, summarise, parseBatch, BatchError, toCsv, RULES, formatCents} from './engine.mjs';
import {saveBatch, listBatches, getBatch, deleteBatch, listCases, reviewCase, stats, ensureSchema} from './store.mjs';
import {handleAuth, sessionOwner} from './auth.mjs';

const VERSION = '1.0.0';
const MAX_BODY = 65536;
const DECISIONS = new Set(['open', 'confirmed', 'dismissed']);
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'Cache-Control': 'no-store'
};
const assets = new Map([
  ['/', [page, 'text/html']],
  ['/app.js', [client, 'text/javascript']],
  ['/style.css', [css, 'text/css']]
]);
const hits = new Map();
const counters = new Map();
const durations = new Map();
const BUCKETS = [25, 50, 100, 250, 500, 1000, 2500];

const json = (value, status = 200) => Response.json(value, {status, headers: SECURITY});
const count = name => counters.set(name, (counters.get(name) || 0) + 1);

function observe(route, ms) {
  const stats = durations.get(route) || {count: 0, sum: 0, buckets: BUCKETS.map(() => 0)};
  stats.count += 1;
  stats.sum += ms;
  BUCKETS.forEach((bound, i) => { if (ms <= bound) stats.buckets[i] += 1; });
  durations.set(route, stats);
}

function limited(key, limit, windowMs) {
  const now = Date.now();
  const entry = hits.get(key);
  if (!entry || now > entry.reset) {
    hits.set(key, {count: 1, reset: now + windowMs});
    return false;
  }
  entry.count += 1;
  return entry.count > limit;
}

function requestId(header) {
  const value = typeof header === 'string' ? header.trim() : '';
  return /^[A-Za-z0-9._:-]{8,128}$/.test(value) ? value : crypto.randomUUID();
}

function log(level, event, fields = {}) {
  const line = JSON.stringify({ts: new Date().toISOString(), service: 'fraudscape', level, event, ...fields});
  (level === 'error' || level === 'warn' ? console.error : console.log)(line);
}

async function readJson(request, max = MAX_BODY) {
  const type = request.headers.get('content-type')?.split(';')[0];
  if (type !== 'application/json') throw Object.assign(new Error('Send JSON with Content-Type: application/json.'), {status: 415});
  const text = await request.text();
  if (!text) throw Object.assign(new Error('The request body is empty.'), {status: 400});
  if (text.length > max) throw Object.assign(new Error(`Requests are limited to ${Math.floor(max / 1024)} KiB.`), {status: 413});
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('The request body is not valid JSON.'), {status: 400});
  }
}

function statusFor(error) {
  if (error instanceof BatchError) return error.status || 400;
  if (Number.isInteger(error?.status)) return error.status;
  return 500;
}

function messageFor(error) {
  if (statusFor(error) >= 500) return 'Something went wrong on our side. Try again.';
  return error.message || 'Request failed.';
}

export default {
  async fetch(request, env) {
    const started = performance.now();
    const url = new URL(request.url);
    const rid = requestId(request.headers.get('x-request-id'));
    const route = label(url.pathname, request.method);
    let status = 200;
    try {
      const isHead = request.method === 'HEAD';
      const response = await handle({request: isHead ? new Request(request, {method: 'GET'}) : request, env, url, rid});
      status = response.status;
      const headers = new Headers(response.headers);
      headers.set('X-Request-Id', rid);
      return new Response(isHead ? null : response.body, {status: response.status, headers});
    } catch (error) {
      status = statusFor(error);
      log(status >= 500 ? 'error' : 'warn', 'request_failed', {requestId: rid, route, status, failure: status >= 500 ? 'internal' : 'invalid_request'});
      return new Response(JSON.stringify({error: messageFor(error), requestId: rid}), {
        status,
        headers: {...SECURITY, 'Content-Type': 'application/json; charset=utf-8', 'X-Request-Id': rid}
      });
    } finally {
      const ms = Math.round((performance.now() - started) * 100) / 100;
      count(`route:${route}:${status}`);
      count('requests');
      observe(route, ms);
      log(status >= 500 ? 'error' : 'info', 'request', {requestId: rid, method: request.method, route, status, durationMs: ms});
    }
  }
};

function label(path, method) {
  if (path === '/health') return 'GET /health';
  if (path === '/metrics') return 'GET /metrics';
  if (assets.has(path)) return 'GET asset';
  if (path === '/auth/login') return 'GET /auth/login';
  if (path === '/auth/callback') return 'GET /auth/callback';
  if (path === '/auth/logout') return 'GET /auth/logout';
  if (path === '/api/session') return 'GET /api/session';
  if (path === '/api/batches') return `${['GET', 'POST', 'DELETE'].includes(method) ? method : 'OTHER'} /api/batches`;
  if (/^\/api\/batches\/[\w-]+$/.test(path)) return `${['GET', 'POST', 'DELETE'].includes(method) ? method : 'OTHER'} /api/batches/:id`;
  if (/^\/api\/batches\/[\w-]+\/cases\/[^/]+\/review$/.test(path)) return 'POST review';
  if (path === '/api/cases') return 'GET /api/cases';
  if (path === '/api/stats') return 'GET /api/stats';
  if (path === '/api/export.csv') return 'GET /api/export.csv';
  return 'unmatched';
}

async function handle({request, env, url, rid}) {
  const path = url.pathname;
  const authResponse = await handleAuth({request, env, url, path});
  if (authResponse) return authResponse;

  if (request.method === 'GET' && assets.has(path)) {
    const [body, type] = assets.get(path);
    return new Response(body, {headers: {...SECURITY, 'Content-Type': `${type}; charset=utf-8`}});
  }

  if (request.method === 'GET' && path === '/health') {
    let db = true;
    let latency = 0;
    const started = performance.now();
    try {
      db = (await env.DB.prepare('SELECT 1 AS ok').first())?.ok === 1;
    } catch {
      db = false;
    }
    latency = Math.round((performance.now() - started) * 100) / 100;
    return json({ok: db, service: 'fraudscape', version: VERSION, db, dbLatencyMs: latency, rules: RULES.map(rule => rule.id)}, db ? 200 : 503);
  }

  if (request.method === 'GET' && path === '/metrics') {
    const lines = ['# TYPE fraudscape_requests_total counter'];
    for (const [key, value] of counters) lines.push(`fraudscape_requests_total{route="${key}"} ${value}`);
    lines.push('# TYPE fraudscape_request_duration_milliseconds histogram');
    for (const [route, stats] of durations) {
      const name = 'fraudscape_request_duration_milliseconds';
      BUCKETS.forEach((bound, i) => lines.push(`${name}_bucket{route="${route}",le="${bound}"} ${stats.buckets[i]}`));
      lines.push(`${name}_bucket{route="${route}",le="+Inf"} ${stats.count}`,
        `${name}_sum{route="${route}"} ${stats.sum.toFixed(2)}`,
        `${name}_count{route="${route}"} ${stats.count}`);
    }
    return new Response(lines.join('\n') + '\n', {headers: {...SECURITY, 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8'}});
  }

  if (!path.startsWith('/api/')) return json({error: 'Unknown route.', requestId: rid}, 404);

  const owner = await sessionOwner(request, env);
  if (path === '/api/session' && request.method === 'GET') {
    return json({
      signedIn: Boolean(owner),
      authMode: owner ? 'google' : 'none',
      email: owner,
      loginUrl: '/auth/login',
      logoutUrl: '/auth/logout'
    });
  }
  if (!owner) {
    count('unauthenticated');
    return json({error: 'Sign in to use FraudScape.', requestId: rid}, 401);
  }
  if (limited(`owner:${owner}`, 120, 60000)) {
    count('rate_limited');
    return json({error: 'That is a lot of requests. Give it a minute.', requestId: rid}, 429);
  }

  if (path === '/api/batches' && request.method === 'POST') {
    const body = await readJson(request);
    const rows = parseBatch(body);
    const scored = scoreTransactions(rows);
    const summary = summarise(scored);
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    await saveBatch(env.DB, owner, {id, createdAt, rows: scored, summary});
    count('batch_scored');
    return json({
      batch: {
        id,
        created_at: createdAt,
        transactions: summary.transactions,
        accounts: summary.accounts,
        flagged: summary.flagged_accounts,
        highest_score: summary.highest_score,
        total_cents: summary.total_cents
      },
      cases: summary.cases
    }, 201);
  }

  if (path === '/api/batches' && request.method === 'GET') {
    return json(await listBatches(env.DB, owner, {
      cursor: url.searchParams.get('cursor') || null,
      limit: url.searchParams.get('limit') || undefined
    }));
  }

  if (path === '/api/cases' && request.method === 'GET') {
    const decision = url.searchParams.get('decision');
    return json({cases: await listCases(env.DB, owner, {decision: DECISIONS.has(decision) ? decision : null})});
  }

  if (path === '/api/stats' && request.method === 'GET') return json(await stats(env.DB, owner));

  if (path === '/api/export.csv' && request.method === 'GET') {
    const all = await listCases(env.DB, owner, {limit: 200});
    count('export_csv');
    return new Response(toCsv(all, 'all'), {
      headers: {...SECURITY, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="fraudscape-cases.csv"'}
    });
  }

  const review = /^\/api\/batches\/([\w-]+)\/cases\/([^/]+)\/review$/.exec(path);
  if (review && request.method === 'POST') {
    const body = await readJson(request, 4096);
    const decision = String(body?.decision || '');
    if (!DECISIONS.has(decision)) throw new BatchError('Decision must be open, confirmed or dismissed.', 'invalid_decision');
    const updated = await reviewCase(env.DB, owner, review[1], decodeURIComponent(review[2]), {decision, note: body?.note});
    if (!updated) return json({error: 'That case is not in your account.', requestId: rid}, 404);
    count(`review_${decision}`);
    return json(updated);
  }

  const single = /^\/api\/batches\/([\w-]+)$/.exec(path);
  if (single) {
    const id = single[1];
    if (request.method === 'GET') {
      const detail = await getBatch(env.DB, owner, id);
      if (!detail) return json({error: 'That batch is not in your account.', requestId: rid}, 404);
      return json({...detail, rules: RULES});
    }
    if (request.method === 'DELETE') {
      const deleted = await deleteBatch(env.DB, owner, id);
      count(deleted ? 'batch_deleted' : 'batch_delete_missing');
      if (!deleted) return json({error: 'That batch is not in your account.', requestId: rid}, 404);
      return json({deleted: true});
    }
    return json({error: 'Method not allowed.', requestId: rid}, 405);
  }

  return json({error: 'Unknown route.', requestId: rid}, 404);
}

export {ensureSchema, formatCents};
