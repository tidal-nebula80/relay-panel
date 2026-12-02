export const PROVIDERS = {
  'new-api': {
    name: 'API 账单', base: null, utc: false, primary: 'balance', costs: true, tokens: true,
    rowTitle: '最近 5 笔消费', credentialLabel: '系统访问令牌',
    credentialInfo: '填写个人设置中的数字用户 ID 和账户系统访问令牌。'
  },
  openai: {
    name: 'OpenAI', base: 'https://api.openai.com', utc: true, primary: 'cost', costs: true, tokens: true,
    rowTitle: '今日模型汇总 · 按 Token 排序', credentialLabel: 'Admin API Key',
    credentialInfo: 'OpenAI 官方组织账单，需要组织管理员 Admin API Key。'
  },
  anthropic: {
    name: 'Claude', base: 'https://api.anthropic.com', utc: true, primary: 'cost', costs: true, tokens: true,
    rowTitle: '今日模型汇总 · 按 Token 排序', credentialLabel: 'Admin / Analytics API Key',
    credentialInfo: 'Claude Console 组织使用 Admin API Key，Enterprise 组织使用有 read:analytics 权限的 Analytics API Key。个人订阅凭据不适用。'
  },
  deepseek: {
    name: 'DeepSeek', base: 'https://api.deepseek.com', utc: false, primary: 'balance', costs: false, tokens: false,
    rowTitle: '余额组成', credentialLabel: 'DeepSeek API Key',
    credentialInfo: '填写 DeepSeek 官方 API Key。此面板查询官方余额接口。'
  }
};

export function normalizeConfig(input) {
  if (!Object.hasOwn(PROVIDERS, input.provider)) throw Error('请选择支持的平台 ' + Object.keys(PROVIDERS).join('、'));
  const provider = PROVIDERS[input.provider];
  const name = String(input.name || provider.name).trim();
  if (!name || name.length > 40) throw Error('名称需为 1–40 个字符');
  let base = provider.base || String(input.base || '').trim();
  if (!/^https:\/\/[^\s/?#@:]+(?::\d+)?(?:\/[^\s?#]*)?$/i.test(base)) {
    throw Error('请填写 HTTPS 站点首页地址');
  }
  base = base.replace(/\/+$/, '');
  if (/\/v1$/i.test(base)) throw Error('请使用站点首页地址，去掉末尾 /v1');
  return { provider: input.provider, name, base };
}

export function dayRange(now, utc) {
  const date = new Date(now * 1000);
  const start = utc
    ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 1000
    : new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() / 1000;
  return { start, end: now, key: String(start) };
}

function finite(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('接口字段格式不兼容');
  return value;
}

function newApiData(body) {
  if (body.success !== true || body.data == null) throw Error('接口拒绝请求，请检查账户权限');
  return body.data;
}

function moneyConfig(status, now) {
  const unit = finite(status.quota_per_unit);
  const mode = status.quota_display_type;
  let symbol, factor;
  if (mode === 'CNY') { symbol = '¥'; factor = finite(status.usd_exchange_rate) / unit; }
  else if (mode === 'USD') { symbol = '$'; factor = 1 / unit; }
  else if (mode === 'CUSTOM') {
    symbol = String(status.custom_currency_symbol || '');
    factor = finite(status.custom_currency_exchange_rate) / unit;
  } else throw Error('站点使用非货币额度显示');
  if (!symbol || unit <= 0 || !Number.isFinite(factor) || factor <= 0) throw Error('站点金额换算配置异常');
  return { symbol, factor, time: now };
}

function logPage(body, page) {
  const data = newApiData(body);
  if (!Array.isArray(data.items) || data.page !== page || !(data.page_size > 0) || finite(data.total) < 0) {
    throw Error('消费明细分页格式不兼容');
  }
  return data;
}

function logRecord(raw, factor) {
  return {
    time: finite(raw.created_at), model: String(raw.model_name || '未知模型'),
    input: finite(raw.prompt_tokens), output: finite(raw.completion_tokens),
    cost: finite(raw.quota) * factor
  };
}

async function stage(snapshot, name, work) {
  try { await work(); }
  catch (error) { snapshot.issues.push(name + ' · ' + (error.safeMessage || '未更新，请稍后重试')); }
}

export async function fetchNewApi(config, secret, previous, io) {
  const range = dayRange(io.now, false);
  const snapshot = {
    ...previous, provider: 'new-api', title: config.name,
    day: range.key, zone: '手机本地日期', checkedAt: io.now, issues: [], rowKind: 'requests'
  };
  const headers = { Authorization: 'Bearer ' + secret.token, 'New-Api-User': secret.userId };
  const get = path => io.json(config.base + path, headers);
  await stage(snapshot, '金额换算', async () => {
    if (!snapshot.currency || io.now - snapshot.currency.time > 86400) {
      snapshot.currency = moneyConfig(newApiData(await io.json(config.base + '/api/status', {})), io.now);
    }
  });
  if (!snapshot.currency) return snapshot;
  const factor = snapshot.currency.factor;
  const query = '&start_timestamp=' + range.start + '&end_timestamp=' + (range.end - 1);
  await Promise.all([
    stage(snapshot, '余额', async () => {
      const profile = newApiData(await get('/api/user/self'));
      if (profile.id != null && String(profile.id) !== secret.userId) throw Error('账户不匹配');
      snapshot.balance = { value: finite(profile.quota) * factor, time: io.now };
    }),
    stage(snapshot, '今日费用', async () => {
      const data = newApiData(await get('/api/log/self/stat?type=2' + query));
      snapshot.cost = { value: finite(data.quota) * factor, time: io.now, day: range.key };
    }),
    stage(snapshot, '最近消费', async () => {
      const data = logPage(await get('/api/log/self?type=2&p=1&page_size=5&end_timestamp=' + (range.end - 1)), 1);
      snapshot.rows = { items: data.items.slice(0, 5).map(x => logRecord(x, factor)), time: io.now };
    }),
    stage(snapshot, '今日 Token', async () => {
      let total = 0, count = 0, pageNumber = 1;
      for (;;) {
        const page = logPage(await get('/api/log/self?type=2&p=' + pageNumber + '&page_size=100' + query), pageNumber);
        for (const raw of page.items) {
          const item = logRecord(raw, factor);
          if (item.time < range.start || item.time >= range.end) throw Error('明细时段不匹配');
          total += item.input + item.output;
          count++;
        }
        if (count >= page.total) break;
        if (!page.items.length || io.widget) throw Error('请在 App 中同步完整统计');
        pageNumber++;
      }
      snapshot.tokens = { value: total, time: io.now, day: range.key };
    })
  ]);
  return snapshot;
}

async function reportPages(path, headers, io) {
  const all = [];
  const seen = new Set();
  let cursor = '';
  for (;;) {
    const body = await io.json(path + (cursor ? '&page=' + encodeURIComponent(cursor) : ''), headers);
    if (!Array.isArray(body.data)) throw Error('官方账单格式不兼容');
    all.push(...body.data);
    if (body.has_more === false) break;
    if (body.has_more !== true || typeof body.next_page !== 'string' || !body.next_page || seen.has(body.next_page)) {
      throw Error('官方账单分页格式不兼容');
    }
    if (io.widget) throw Error('请在 App 中同步完整统计');
    cursor = body.next_page;
    seen.add(cursor);
  }
  return all;
}

async function openAiBuckets(path, headers, io) {
  const buckets = await reportPages(path, headers, io);
  if (buckets.some(bucket => !Array.isArray(bucket.results))) throw Error('官方账单分桶格式不兼容');
  return buckets;
}

export async function fetchOpenAi(config, secret, previous, io) {
  const range = dayRange(io.now, true);
  const snapshot = {
    ...previous, provider: 'openai', title: config.name, day: range.key,
    zone: 'UTC 日期 · 官方数据可能延迟', checkedAt: io.now, issues: [],
    currency: { symbol: '$', factor: 1, time: io.now }, rowKind: 'models', balance: null
  };
  const headers = { Authorization: 'Bearer ' + secret.token };
  const query = '?start_time=' + range.start + '&end_time=' + range.end + '&bucket_width=1d&limit=1';
  await Promise.all([
    stage(snapshot, '今日费用', async () => {
      const buckets = await openAiBuckets('https://api.openai.com/v1/organization/costs' + query, headers, io);
      let value = 0;
      for (const bucket of buckets) for (const item of bucket.results) {
        if (item.amount?.currency !== 'usd') throw Error('官方返回非美元费用');
        value += finite(item.amount.value);
      }
      snapshot.cost = { value, time: io.now, day: range.key };
    }),
    stage(snapshot, '今日 Token', async () => {
      const buckets = await openAiBuckets('https://api.openai.com/v1/organization/usage/completions' + query + '&group_by=model', headers, io);
      const models = new Map();
      let tokens = 0;
      for (const bucket of buckets) for (const item of bucket.results) {
        const input = finite(item.input_tokens), output = finite(item.output_tokens);
        tokens += input + output;
        const name = String(item.model || '未分类模型');
        const current = models.get(name) || { model: name, input: 0, output: 0, count: 0, cost: null, time: null };
        current.input += input;
        current.output += output;
        current.count += finite(item.num_model_requests);
        models.set(name, current);
      }
      snapshot.tokens = { value: tokens, time: io.now, day: range.key };
      snapshot.rows = {
        items: [...models.values()].sort((a, b) => (b.input + b.output) - (a.input + a.output)).slice(0, 5),
        time: io.now, day: range.key
      };
    })
  ]);
  return snapshot;
}

export async function fetchSnapshot(config, secret, previous, io) {
  switch (config.provider) {
    case 'openai': return fetchOpenAi(config, secret, previous, io);
    case 'anthropic': return fetchAnthropic(config, secret, previous, io);
    case 'deepseek': return fetchDeepSeek(config, secret, previous, io);
    case 'new-api': return fetchNewApi(config, secret, previous, io);
    default: throw Error('平台尚未支持');
  }
}

function decimal(value) {
  if (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(value)) throw Error('金额字段格式不兼容');
  return finite(Number(value));
}

export async function fetchDeepSeek(config, secret, previous, io) {
  const snapshot = {
    ...previous, provider: 'deepseek', title: config.name, checkedAt: io.now,
    zone: '官方余额 · 含赠送和充值余额', issues: [], rowKind: 'balances', cost: null, tokens: null
  };
  await stage(snapshot, '余额', async () => {
    const body = await io.json('https://api.deepseek.com/user/balance', { Authorization: 'Bearer ' + secret.token });
    if (!Array.isArray(body.balance_infos) || typeof body.is_available !== 'boolean') throw Error('余额接口格式不兼容');
    const balance = body.balance_infos.find(item => item.currency === 'CNY') || body.balance_infos.find(item => item.currency === 'USD');
    if (!balance) throw Error('未找到支持的货币余额');
    const total = decimal(balance.total_balance);
    const granted = decimal(balance.granted_balance);
    const toppedUp = decimal(balance.topped_up_balance);
    snapshot.currency = { symbol: balance.currency === 'CNY' ? '¥' : '$', factor: 1, time: io.now };
    snapshot.balance = { value: total, time: io.now };
    snapshot.available = body.is_available;
    snapshot.rows = { time: io.now, items: [
      { model: '赠送余额', cost: granted }, { model: '充值余额', cost: toppedUp }
    ] };
  });
  return snapshot;
}

export async function fetchAnthropic(config, secret, previous, io) {
  const range = dayRange(io.now, true);
  const snapshot = {
    ...previous, provider: 'anthropic', title: config.name, day: range.key,
    zone: 'UTC 日期 · 官方数据可延迟4–24小时', checkedAt: io.now, issues: [],
    currency: { symbol: '$', factor: 1, time: io.now }, rowKind: 'models', balance: null
  };
  const headers = {
    'x-api-key': secret.token, 'anthropic-version': '2026-10-21',
    'anthropic-beta': 'analytics-usage-cost-2026-08-24'
  };
  const iso = seconds => encodeURIComponent(new Date(seconds * 1000).toISOString());
  const query = '?starting_at=' + iso(range.start) + '&ending_at=' + iso(range.end) + '&limit=1000';
  await Promise.all([
    stage(snapshot, '今日费用', async () => {
      const rows = await reportPages('https://api.anthropic.com/v1/organizations/analytics/cost' + query, headers, io);
      let total = 0;
      for (const row of rows) {
        if (row.cost?.currency !== 'USD') throw Error('官方返回非美元费用');
        total += decimal(row.cost.amount) / 100;
      }
      snapshot.cost = { value: total, time: io.now, day: range.key };
    }),
    stage(snapshot, '今日 Token', async () => {
      const rows = await reportPages('https://api.anthropic.com/v1/organizations/analytics/usage' + query + '&group_by%5B%5D=model', headers, io);
      let tokens = 0;
      const models = new Map();
      for (const row of rows) {
        const usage = row.usage;
        const output = finite(usage.output_tokens);
        const total = finite(usage.total_tokens);
        if (total < output) throw Error('官方 Token 字段不一致');
        // The reported total already includes cache reads and cache creation.
        const input = total - output;
        tokens += total;
        const model = String(row.group?.model || '未分类用量');
        const current = models.get(model) || { model, input: 0, output: 0, count: 0, cost: null, time: null };
        current.input += input;
        current.output += output;
        current.count += finite(usage.requests);
        models.set(model, current);
      }
      snapshot.tokens = { value: tokens, time: io.now, day: range.key };
      snapshot.rows = {
        items: [...models.values()].sort((a, b) => (b.input + b.output) - (a.input + a.output)).slice(0, 5),
        time: io.now, day: range.key
      };
    })
  ]);
  return snapshot;
}
