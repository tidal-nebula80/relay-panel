import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generate } from '../scripts/generate.mjs';
import vm from 'node:vm';

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

test('generator produces standalone syntax-valid scripts and matching import files', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'relay-panel-'));
  try {
    for (const provider of ['new-api', 'openai', 'anthropic', 'deepseek']) {
      const { source } = await generate({ provider, base: 'https://example.com', name: '用户账单' }, join(temporary, provider + '.js'));
      new AsyncFunction(source);
      assert(!/^import |^export /m.test(source));
      const exported = JSON.parse(await readFile(join(temporary, provider + '.scriptable'), 'utf8'));
      assert.equal(exported.script, source);
      assert.equal(exported.name, '用户账单');
      assert(source.includes('Keychain.set(credentialKey'));
      assert(!source.includes('test-fixture'));
    }
  } finally { await rm(temporary, { recursive: true, force: true }); }
});

test('generated display hides previous-day totals while retaining timestamped balance', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'relay-panel-'));
  try {
    const { source } = await generate({ provider: 'new-api', base: 'https://example.com' }, join(temporary, 'panel.js'));
    class Color { static dynamic(a) { return a; } }
    const files = { libraryDirectory: () => '/local', joinPath: (a, b) => a + '/' + b, fileExists: () => true };
    const load = new AsyncFunction('FileManager', 'Color', source.split('try { await main(); }')[0] + '\nreturn { display };');
    const { display } = await load({ local: () => files }, Color);
    const d = display({
      currency: { symbol: '$' }, balance: { value: 3, time: 100 },
      cost: { value: 9, time: 100, day: 'old' }, tokens: { value: 900, time: 100, day: 'old' },
      rows: { items: [] }, rowKind: 'requests', issues: []
    });
    assert.equal(d.cost, '—');
    assert.equal(d.tokens, '待同步');
    assert.equal(d.primary, '$3.00');
  } finally { await rm(temporary, { recursive: true, force: true }); }
});

test('foreground dashboard requests refresh through the 30-second bridge and exits on dismissal', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'relay-panel-'));
  try {
    const { source } = await generate({ provider: 'new-api', base: 'https://example.com' }, join(temporary, 'panel.js'));
    let timers = 0, saves = 0, requests = 0, close;
    const files = {
      libraryDirectory: () => '/local', joinPath: (a, b) => a + '/' + b,
      fileExists: () => true, remove: () => {}, move: () => {},
      writeString: () => { saves++; }
    };
    class Color { static dynamic(a) { return a; } }
    const button = {};
    const context = vm.createContext({
      document: { getElementById: () => button }, clearTimeout: () => {},
      setTimeout(callback, interval) {
        assert.equal(interval, 30000);
        timers++;
        if (timers === 1) queueMicrotask(callback);
        else queueMicrotask(close);
        return timers;
      },
      render: () => {}
    });
    class WebView {
      async loadHTML() {}
      present() { return new Promise(resolve => { close = resolve; }); }
      async evaluateJavaScript(code, callback) {
        if (callback) return new Promise(resolve => {
          context.completion = resolve;
          vm.runInContext(code, context);
        });
        vm.runInContext(code, context);
      }
    }
    class Request {
      constructor(url) { this.url = url; this.response = { statusCode: 200 }; }
      async loadString() {
        requests++;
        let data;
        if (this.url.endsWith('/api/user/self')) data = { id: 123, quota: 500000 };
        else if (this.url.includes('/stat?')) data = { quota: 0 };
        else {
          const url = new URL(this.url);
          data = { total: 0, page: 1, page_size: Number(url.searchParams.get('page_size')), items: [] };
        }
        return JSON.stringify({ success: true, data });
      }
    }
    const load = new AsyncFunction('FileManager', 'Color', 'WebView', 'Request', 'config',
      source.split('try { await main(); }')[0] + '\nreturn { dashboard };');
    const { dashboard } = await load({ local: () => files }, Color, WebView, Request, { runsInWidget: false });
    await dashboard({ userId: '123', token: 'test-fixture' }, {
      currency: { symbol: '¥', factor: 1 / 500000, time: Date.now() / 1000 },
      rows: { items: [] }, issues: []
    });
    assert.equal(timers, 2);
    assert.equal(requests, 4);
    assert.equal(saves, 1);
  } finally { await rm(temporary, { recursive: true, force: true }); }
});

test('new official providers use their own credential prompts and display capabilities', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'relay-panel-'));
  try {
    for (const provider of ['anthropic', 'deepseek']) {
      const { source } = await generate({ provider }, join(temporary, provider + '.js'));
      class Color { static dynamic(a) { return a; } }
      const files = { libraryDirectory: () => '/local', joinPath: (a, b) => a + '/' + b, fileExists: () => true };
      const today = new Date();
      const utcDay = String(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) / 1000);
      const load = new AsyncFunction('FileManager', 'Color', source.split('try { await main(); }')[0] + '\nreturn { display, provider };');
      const runtime = await load({ local: () => files }, Color);
      const snapshot = provider === 'deepseek' ? {
        currency: { symbol: '¥' }, balance: { value: 10, time: 100 }, rowKind: 'balances',
        rows: { items: [{ model: '赠送余额', cost: 3 }] }, issues: []
      } : {
        currency: { symbol: '$' }, cost: { value: 1, day: utcDay }, tokens: { value: 123, day: utcDay },
        rowKind: 'models', rows: { day: utcDay, items: [{ model: 'Claude', input: 100, output: 23, count: 1, cost: null }] }, issues: []
      };
      const d = runtime.display(snapshot);
      assert.equal(d.primary, provider === 'deepseek' ? '¥10.00' : '$1.00');
      assert.equal(d.tokens, provider === 'deepseek' ? '未接入' : '123');
      assert.equal(d.rows[0].detail, provider === 'deepseek' ? '计入总余额' : '输入 100 · 输出 23');
      assert.equal(runtime.provider.credentialLabel, provider === 'deepseek' ? 'DeepSeek API Key' : 'Admin / Analytics API Key');
    }
  } finally { await rm(temporary, { recursive: true, force: true }); }
});
