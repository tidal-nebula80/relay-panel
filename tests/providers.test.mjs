import test from 'node:test';
import assert from 'node:assert/strict';
import { dayRange, fetchNewApi, fetchOpenAi, normalizeConfig } from '../src/providers.mjs';

const now = Date.UTC(2026, 11, 1, 12) / 1000;
const profile = normalizeConfig({ provider: 'new-api', base: 'https://example.com', name: '账单' });
const secret = { userId: '123', token: 'test-fixture' };
const row = { model_name: 'test-model', created_at: now - 60, prompt_tokens: 7, completion_tokens: 3, quota: 100 };
const data = value => ({ success: true, data: value });

function newApiIo(options = {}) {
  const calls = [];
  return {
    now, widget: options.widget ?? false, calls,
    async json(url, headers) {
      const request = new URL(url);
      calls.push(request);
      if (request.pathname === '/api/status') return data({
        quota_per_unit: 500000, quota_display_type: 'CNY', usd_exchange_rate: 7
      });
      assert.equal(headers.Authorization, 'Bearer test-fixture');
      assert.equal(headers['New-Api-User'], '123');
      if (request.pathname === '/api/user/self') return data({ id: 123, quota: 1000000 });
      if (request.pathname.endsWith('/stat')) {
        if (options.statFailure) throw Object.assign(Error(), { safeMessage: 'HTTP 429' });
        return data({ quota: (options.total || 123) * 100 });
      }
      const page = Number(request.searchParams.get('p'));
      const size = Number(request.searchParams.get('page_size'));
      if (!request.searchParams.has('start_timestamp')) {
        return data({ items: [row], total: 1, page, page_size: size });
      }
      if (options.secondPageFailure && page === 2) throw Error('timeout');
      const total = options.total ?? 123;
      const count = Math.min(size, Math.max(0, total - (page - 1) * size));
      return data({ items: Array.from({ length: count }, () => ({ ...row })), total, page, page_size: size });
    }
  };
}

test('config validates HTTPS and rejects embedded credentials, queries and model API paths', () => {
  for (const base of ['http://example.com', 'https://key@example.com', 'https://example.com?token=x', 'https://example.com/v1', 'https://example.com/#fragment']) {
    assert.throws(() => normalizeConfig({ provider: 'new-api', base }));
  }
  assert.equal(normalizeConfig({ provider: 'new-api', base: 'https://example.com/panel/' }).base, 'https://example.com/panel');
  assert.equal(normalizeConfig({ provider: 'openai' }).base, 'https://api.openai.com');
  assert.throws(() => normalizeConfig({ provider: 'unknown' }));
});

test('New API scans all foreground pages and converts all monetary fields', async () => {
  const io = newApiIo();
  const result = await fetchNewApi(profile, secret, null, io);
  assert.equal(result.balance.value, 14);
  assert(Math.abs(result.cost.value - 0.1722) < 1e-10);
  assert.equal(result.tokens.value, 1230);
  assert.equal(result.rows.items[0].cost, 0.0014);
  assert.equal(result.issues.length, 0);
  assert(io.calls.some(url => url.searchParams.get('p') === '2'));
});

test('widget keeps previous complete tokens if today needs several pages', async () => {
  const previous = await fetchNewApi(profile, secret, null, newApiIo());
  const io = newApiIo({ widget: true, total: 200 });
  const result = await fetchNewApi(profile, secret, previous, io);
  assert.equal(result.tokens.value, 1230);
  assert(result.issues.some(issue => issue.startsWith('今日 Token')));
  assert.equal(io.calls.length, 4);
  assert(!io.calls.some(url => Number(url.searchParams.get('p')) > 1));
  assert(Math.abs(result.cost.value - 0.28) < 1e-10);
});

test('failed later pages preserve full previous totals and retain successful balance', async () => {
  const previous = await fetchNewApi(profile, secret, null, newApiIo());
  const io = newApiIo({ secondPageFailure: true, statFailure: true });
  const result = await fetchNewApi(profile, secret, previous, io);
  assert.equal(result.tokens.value, previous.tokens.value);
  assert.equal(result.cost.time, previous.cost.time);
  assert.equal(result.balance.value, 14);
  assert.equal(result.issues.length, 2);
});

test('late-arriving records are included by rescanning the entire day', async () => {
  const previous = await fetchNewApi(profile, secret, null, newApiIo({ total: 2 }));
  const result = await fetchNewApi(profile, secret, previous, newApiIo({ total: 3 }));
  assert.equal(result.tokens.value, 30);
});

test('empty successful token response is zero and currency failure is not fabricated as zero', async () => {
  const result = await fetchNewApi(profile, secret, null, newApiIo({ total: 0 }));
  assert.equal(result.tokens.value, 0);
  const failed = await fetchNewApi(profile, secret, null, { now, json: async () => { throw Error('timeout'); } });
  assert.equal(failed.balance, undefined);
  assert.equal(failed.currency, undefined);
  assert.equal(failed.issues.length, 1);
});

test('OpenAI sums Costs and input/output tokens, keeps cached input included once', async () => {
  const calls = [];
  const result = await fetchOpenAi(normalizeConfig({ provider: 'openai' }), secret, null, {
    now, widget: false,
    async json(url, headers) {
      const u = new URL(url); calls.push(u);
      assert.equal(headers.Authorization, 'Bearer test-fixture');
      assert.equal(u.searchParams.get('start_time'), String(Date.UTC(2026, 11, 1) / 1000));
      const results = u.pathname.endsWith('/costs')
        ? [{ amount: { value: 1.25, currency: 'usd' } }, { amount: { value: 0.5, currency: 'usd' } }]
        : [{ model: 'test', input_tokens: 100, input_cached_tokens: 70, output_tokens: 20, num_model_requests: 3 }];
      return { data: [{ start_time: now - 3600, results }], has_more: false, next_page: null };
    }
  });
  assert.equal(result.cost.value, 1.75);
  assert.equal(result.tokens.value, 120);
  assert.equal(result.balance, null);
  assert.equal(result.rows.items[0].cost, null);
  assert.equal(result.rowKind, 'models');
  assert.equal(calls.length, 2);
});

test('OpenAI follows cursors and tolerates a failed Costs endpoint', async () => {
  let pages = 0;
  const result = await fetchOpenAi(normalizeConfig({ provider: 'openai' }), secret, null, {
    now, widget: false,
    async json(url) {
      if (url.includes('/costs')) throw Object.assign(Error(), { safeMessage: '访问被拒绝' });
      pages++;
      return {
        data: [{ results: [{ model: 'test', input_tokens: 1, output_tokens: 1, num_model_requests: 1 }] }],
        has_more: pages === 1, next_page: pages === 1 ? 'page-two' : null
      };
    }
  });
  assert.equal(result.tokens.value, 4);
  assert.equal(result.rows.items[0].count, 2);
  assert.equal(result.cost, undefined);
  assert.equal(result.issues.length, 1);
});

test('local and UTC day ranges use their documented date boundaries', () => {
  assert.equal(dayRange(now, true).start, Date.UTC(2026, 11, 1) / 1000);
  const date = new Date(now * 1000);
  assert.equal(dayRange(now, false).start, new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() / 1000);
});
