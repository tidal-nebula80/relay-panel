import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchSnapshot, normalizeConfig } from '../src/providers.mjs';

const now = Date.UTC(2026, 11, 1, 12) / 1000;
const secret = { token: 'test-fixture' };

function balance(currency, total, granted = '0.00', toppedUp = total) {
  return { currency, total_balance: total, granted_balance: granted, topped_up_balance: toppedUp };
}

test('DeepSeek selects CNY without adding USD and accepts a zero insufficient balance', async () => {
  const config = normalizeConfig({ provider: 'deepseek', base: 'https://other.invalid' });
  assert.equal(config.base, 'https://api.deepseek.com');
  const snapshot = await fetchSnapshot(config, secret, null, {
    now, widget: false,
    async json(url, headers) {
      assert.equal(url, 'https://api.deepseek.com/user/balance');
      assert.equal(headers.Authorization, 'Bearer test-fixture');
      return { is_available: false, balance_infos: [balance('USD', '12.30'), balance('CNY', '0.00')] };
    }
  });
  assert.equal(snapshot.balance.value, 0);
  assert.equal(snapshot.currency.symbol, '¥');
  assert.equal(snapshot.available, false);
  assert.equal(snapshot.cost, null);
  assert.equal(snapshot.tokens, null);
});

test('DeepSeek uses USD when it is the only balance and preserves decimal strings', async () => {
  const snapshot = await fetchSnapshot(normalizeConfig({ provider: 'deepseek' }), secret, null, {
    now, widget: true,
    async json() { return { is_available: true, balance_infos: [balance('USD', '3.75', '1.25', '2.50')] }; }
  });
  assert.equal(snapshot.balance.value, 3.75);
  assert.equal(snapshot.currency.symbol, '$');
  assert.deepEqual(snapshot.rows.items.map(item => item.cost), [1.25, 2.5]);
});

test('DeepSeek malformed amounts preserve previous currency and successful balance', async () => {
  const previous = { currency: { symbol: '$' }, balance: { value: 7, time: now - 60 } };
  const snapshot = await fetchSnapshot(normalizeConfig({ provider: 'deepseek' }), secret, previous, {
    now, async json() { return { is_available: true, balance_infos: [balance('CNY', '', '0', '2')] }; }
  });
  assert.equal(snapshot.balance.value, 7);
  assert.equal(snapshot.currency.symbol, '$');
  assert.equal(snapshot.issues.length, 1);
});

function anthropicIo(options = {}) {
  const calls = [];
  return {
    now, widget: options.widget ?? false, calls,
    async json(url, headers) {
      const request = new URL(url);
      calls.push(request);
      assert.equal(request.origin, 'https://api.anthropic.com');
      assert.equal(headers['x-api-key'], 'test-fixture');
      assert.equal(headers['anthropic-version'], '2026-10-21');
      assert.equal(headers['anthropic-beta'], 'analytics-usage-cost-2026-08-24');
      assert.equal(headers.Authorization, undefined);
      assert.equal(request.searchParams.get('starting_at'), '2026-12-01T00:00:00.000Z');
      assert.equal(request.searchParams.get('ending_at'), '2026-12-01T12:00:00.000Z');
      if (request.pathname.endsWith('/cost')) {
        if (options.costFailure) throw Object.assign(Error(), { safeMessage: '访问被拒绝' });
        return { data: [{ cost: { amount: '123.450000', currency: options.currency || 'USD' } }], has_more: false, next_page: null };
      }
      assert.equal(request.searchParams.get('group_by[]'), 'model');
      const pageTwo = request.searchParams.has('page');
      return {
        data: [{ group: { model: 'claude-test' }, usage: {
          uncached_input_tokens: 100, cache_creation: { ephemeral_5m_input_tokens: 20, ephemeral_1h_input_tokens: 10 },
          cache_read_input_tokens: 300, output_tokens: 50, total_tokens: 480, requests: 2
        } }],
        has_more: Boolean(options.pagination && !pageTwo),
        next_page: options.pagination && !pageTwo ? 'page-2' : null
      };
    }
  };
}

test('Claude converts cents to USD and counts cached tokens once', async () => {
  const snapshot = await fetchSnapshot(normalizeConfig({ provider: 'anthropic' }), secret, null, anthropicIo());
  assert.equal(snapshot.cost.value, 1.2345);
  assert.equal(snapshot.tokens.value, 480);
  assert.equal(snapshot.rows.items[0].input, 430);
  assert.equal(snapshot.rows.items[0].output, 50);
  assert.equal(snapshot.rows.items[0].count, 2);
  assert.equal(snapshot.balance, null);
  assert.deepEqual(snapshot.issues, []);
});

test('Claude aggregates all pages and keeps usage available if cost permission fails', async () => {
  const snapshot = await fetchSnapshot(normalizeConfig({ provider: 'anthropic' }), secret, null, anthropicIo({ pagination: true, costFailure: true }));
  assert.equal(snapshot.tokens.value, 960);
  assert.equal(snapshot.rows.items[0].input, 860);
  assert.equal(snapshot.rows.items[0].count, 4);
  assert.equal(snapshot.cost, undefined);
  assert.equal(snapshot.issues.length, 1);
});

test('Claude widget preserves full cached totals when more pages are required', async () => {
  const previous = { tokens: { value: 5000, time: now - 60, day: 'old' } };
  const snapshot = await fetchSnapshot(normalizeConfig({ provider: 'anthropic' }), secret, previous, anthropicIo({ pagination: true, widget: true }));
  assert.equal(snapshot.tokens.value, 5000);
  assert.equal(snapshot.tokens.time, now - 60);
  assert.equal(snapshot.issues.length, 1);
});

test('Claude does not interpret unsupported currencies as USD', async () => {
  const snapshot = await fetchSnapshot(normalizeConfig({ provider: 'anthropic' }), secret, null, anthropicIo({ currency: 'CNY' }));
  assert.equal(snapshot.cost, undefined);
  assert.equal(snapshot.tokens.value, 480);
  assert.equal(snapshot.issues.length, 1);
});
