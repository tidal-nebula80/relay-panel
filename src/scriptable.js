const files = FileManager.local();
const directory = files.joinPath(files.libraryDirectory(), 'relay-panel');
if (!files.fileExists(directory)) files.createDirectory(directory, true);
const cachePath = files.joinPath(directory, PROFILE.id + '.json');
const credentialKey = 'relay-panel.' + PROFILE.id;
const provider = PROVIDERS[PROFILE.provider];

const theme = {
  background: Color.dynamic(new Color('#F5F8F5'), new Color('#111B16')),
  text: Color.dynamic(new Color('#16251D'), new Color('#F1F6F2')),
  secondary: Color.dynamic(new Color('#475D4E'), new Color('#B7C9BA')),
  accent: Color.dynamic(new Color('#09613F'), new Color('#7FE0AD'))
};

function readCache() {
  try { return files.fileExists(cachePath) ? JSON.parse(files.readString(cachePath)) : null; }
  catch (_) { return null; }
}

function saveCache(snapshot) {
  const temporary = cachePath + '.tmp';
  files.writeString(temporary, JSON.stringify(snapshot));
  if (files.fileExists(cachePath)) files.remove(cachePath);
  files.move(temporary, cachePath);
}

function safeError(message) {
  const error = Error(message);
  error.safeMessage = message;
  return error;
}

function network() {
  const deadline = Date.now() + (config.runsInWidget ? 8000 : 90000);
  return {
    now: Math.floor(Date.now() / 1000), widget: config.runsInWidget,
    async json(url, headers) {
      const remaining = (deadline - Date.now()) / 1000;
      if (remaining < 0.5) throw safeError('同步时间不足，请打开 App 刷新');
      const request = new Request(url);
      request.timeoutInterval = Math.min(config.runsInWidget ? 5 : 20, remaining);
      request.headers = { Accept: 'application/json', ...headers };
      request.onRedirect = () => null;
      let raw;
      try { raw = await request.loadString(); }
      catch (_) { throw safeError('网络超时或不可达'); }
      const status = request.response.statusCode;
      if (status === 401 || status === 403) throw safeError('访问被拒绝，请检查凭据与账户权限');
      if (status === 429) throw safeError('请求频率过高，等待后重试');
      if (status !== 200) throw safeError('HTTP ' + status);
      try { return JSON.parse(raw); }
      catch (_) { throw safeError('接口返回了非 JSON 内容'); }
    }
  };
}

function money(value, snapshot) {
  if (value == null || !snapshot?.currency) return '—';
  if (value > 0 && value < 0.0001) return '<' + snapshot.currency.symbol + '0.0001';
  return snapshot.currency.symbol + value.toLocaleString('en-US', {
    minimumFractionDigits: 2, maximumFractionDigits: 4
  });
}

function timestamp(seconds) {
  if (!seconds) return '尚未同步';
  const date = new Date(seconds * 1000);
  const pad = x => String(x).padStart(2, '0');
  return (date.getMonth() + 1) + '/' + date.getDate() + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
}

function display(snapshot) {
  const today = dayRange(Math.floor(Date.now() / 1000), provider.utc).key;
  const cost = snapshot?.cost?.day === today ? snapshot.cost : null;
  const tokens = snapshot?.tokens?.day === today ? snapshot.tokens : null;
  const rows = snapshot?.rows && (snapshot.rowKind !== 'models' || snapshot.rows.day === today)
    ? snapshot.rows.items : [];
  return {
    name: PROFILE.name,
    primaryLabel: provider.primary === 'cost' ? '今日费用 · USD · UTC' : '剩余金额',
    primary: money(provider.primary === 'cost' ? cost?.value : snapshot?.balance?.value, snapshot),
    cost: provider.costs ? money(cost?.value, snapshot) : '未接入',
    tokens: provider.tokens ? (tokens ? tokens.value.toLocaleString('en-US') : '待同步') : '未接入',
    rowTitle: provider.rowTitle,
    zone: snapshot?.zone || (provider.utc ? 'UTC 日期' : '手机本地日期'),
    updates: [
      provider.primary === 'balance' ? '余额 ' + timestamp(snapshot?.balance?.time) : '',
      provider.costs ? '费用 ' + timestamp(cost?.time) : '',
      provider.tokens ? 'Token ' + timestamp(tokens?.time) : ''
    ].filter(Boolean).join(' · '),
    issues: (snapshot?.issues || []).join('；'),
    rows: rows.map(row => ({
      model: row.model,
      cost: row.cost == null ? row.count + ' 次' : money(row.cost, snapshot),
      detail: snapshot.rowKind === 'balances' ? '计入总余额' :
        (row.time ? timestamp(row.time) + '  ' : '') +
          '输入 ' + row.input.toLocaleString('en-US') + ' · 输出 ' + row.output.toLocaleString('en-US')
    }))
  };
}

function addText(parent, text, size, bold = false, secondary = false) {
  const label = parent.addText(text);
  label.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  label.textColor = secondary ? theme.secondary : theme.text;
  label.lineLimit = 1;
  label.minimumScaleFactor = 0.65;
  return label;
}

function widget(snapshot, message = '') {
  const w = new ListWidget();
  w.backgroundColor = theme.background;
  w.setPadding(13, 15, 13, 15);
  // This requests a refresh. iOS determines the actual schedule.
  w.refreshAfterDate = new Date(Date.now() + 30000);
  w.url = URLScheme.forRunningScript();
  addText(w, PROFILE.name, 13, true).textColor = theme.accent;
  if (!snapshot) {
    w.addSpacer();
    const note = addText(w, message || '点此打开 Scriptable，连接账户', 14);
    note.lineLimit = 5;
    w.addSpacer();
    return w;
  }
  const d = display(snapshot);
  const small = config.widgetFamily === 'small';
  w.addSpacer();
  addText(w, d.primaryLabel, 11, false, true);
  addText(w, d.primary, small ? 25 : 30, true);
  w.addSpacer(7);
  if (provider.costs) addText(w, '今日费用  ' + d.cost, 12);
  if (provider.tokens) addText(w, '今日 Token  ' + d.tokens, 12);
  if (PROFILE.provider === 'deepseek') addText(w, snapshot.available === false ? '余额不足，暂不可调用' : '含赠送和充值余额', 12, false, true);
  w.addSpacer();
  if (!small && config.widgetFamily !== 'medium') {
    addText(w, d.rowTitle, 12, true).textColor = theme.accent;
    w.addSpacer(4);
    if (!d.rows.length) addText(w, '暂无可显示记录', 12, false, true);
    for (const row of d.rows) {
      const line = w.addStack();
      addText(line, row.model, 12, true);
      line.addSpacer();
      addText(line, row.cost, 12, true);
      addText(w, row.detail, 10, false, true);
      w.addSpacer(3);
    }
  }
  const time = provider.primary === 'cost' ? snapshot.cost?.time : snapshot.balance?.time;
  addText(w, (message || d.issues ? '部分缓存 · ' : '更新 ') + timestamp(time), 10, false, true);
  return w;
}

async function notice(message) {
  const a = new Alert();
  a.title = PROFILE.name;
  a.message = message;
  a.addAction('知道了');
  await a.presentAlert();
}

async function connect() {
  const a = new Alert();
  a.title = '连接 ' + PROFILE.name;
  a.message = PROFILE.base + '\n' + provider.credentialInfo + '凭据保存在本机钥匙串。';
  if (PROFILE.provider === 'new-api') a.addTextField('用户 ID');
  a.addSecureTextField(provider.credentialLabel);
  a.addAction('连接');
  a.addCancelAction('取消');
  if (await a.presentAlert() < 0) return null;
  const userId = PROFILE.provider === 'new-api' ? a.textFieldValue(0).trim() : '';
  const token = a.textFieldValue(PROFILE.provider === 'new-api' ? 1 : 0).trim().replace(/^Bearer\s+/i, '');
  if (!token || (PROFILE.provider === 'new-api' && (!/^\d+$/.test(userId) || token.startsWith('sk-')))) {
    throw Error('请检查凭据格式。中转站需要账户系统访问令牌。');
  }
  const secret = { userId, token };
  const snapshot = await fetchSnapshot(PROFILE, secret, null, network());
  if (provider.primary === 'balance' ? !snapshot.balance : !snapshot.cost && !snapshot.tokens) {
    throw Error(snapshot.issues.join('\n') || '账户连接失败');
  }
  Keychain.set(credentialKey, JSON.stringify(secret));
  saveCache(snapshot);
  return secret;
}

async function dashboard(secret, initial) {
  const view = new WebView();
  const render = data => view.evaluateJavaScript('render(' + JSON.stringify(display(data)) + ')');
  await view.loadHTML(`<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1">
  <style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px 20px;
    font: 15px -apple-system, sans-serif;
    background: #f5f8f5;
    color: #16251d;
  }
  h1 { font-size: 38px; margin: 6px 0 24px; font-variant-numeric: tabular-nums; }
  h2 { font-size: 15px; color: #09613f; }
  p, small { font-size: 12px; color: #475d4e; line-height: 1.6; }
  .stats { display: flex; gap: 32px; margin-bottom: 24px; }
  .stats strong { font-size: 22px; display: block; }
  .row { padding: 12px 0; border-bottom: 1px solid #becdc2; }
  .line { display: flex; gap: 12px; justify-content: space-between; font-weight: 600; }
  .model { overflow-wrap: anywhere; }
  button {
    width: 100%;
    min-height: 44px;
    background: #09613f;
    color: white;
    border: 0;
    border-radius: 12px;
    font-size: 16px;
    margin-top: 18px;
  }
  @media (prefers-color-scheme: dark) {
    body { background: #111b16; color: #f1f6f2; }
    h2 { color: #7fe0ad; }
    p, small { color: #b7c9ba; }
    .row { border-color: #415748; }
  }
  </style><h2 id="name"></h2><p id="primaryLabel"></p><h1 id="primary">—</h1>
  <div class="stats"><div><small>今日费用</small><strong id="cost">—</strong></div><div><small>今日 Token</small><strong id="tokens">—</strong></div></div>
  <h2 id="rowTitle"></h2><div id="rows"></div><p id="zone"></p><p id="updates"></p><p id="issues"></p>
  <button id="refresh">立即刷新</button><p>前台看板每30秒请求一次。锁屏或切到后台后，iOS可能暂停更新。</p>
  <script>
  function render(data) {
    for (const id of ['name', 'primaryLabel', 'primary', 'cost', 'tokens', 'rowTitle', 'zone', 'updates', 'issues']) {
      document.getElementById(id).textContent = data[id];
    }
    const rows = document.getElementById('rows');
    rows.replaceChildren();
    if (!data.rows.length) rows.textContent = '暂无可显示记录';
    for (const item of data.rows) {
      const row = document.createElement('div');
      row.className = 'row';
      const line = document.createElement('div');
      line.className = 'line';
      for (const field of ['model', 'cost']) {
        const cell = document.createElement('span');
        cell.className = field;
        cell.textContent = item[field];
        line.appendChild(cell);
      }
      const detail = document.createElement('small');
      detail.textContent = item.detail;
      row.append(line, detail);
      rows.appendChild(row);
    }
  }
  </script></html>`);
  if (initial) await render(initial);
  let closed = false, snapshot = initial;
  const presentation = view.present(false).then(() => { closed = true; return 'closed'; });
  try {
    while (!closed) {
      const event = await Promise.race([
        presentation,
        view.evaluateJavaScript(`(() => {
          let fired = false;
          const button = document.getElementById('refresh');
          button.disabled = false;
          const fire = () => {
            if(fired) return;
            fired = true;
            clearTimeout(timer);
            button.onclick = null;
            button.disabled = true;
            completion('refresh');
          };
          const timer = setTimeout(fire, 30000);
          button.onclick = fire;
        })()`, true)
      ]);
      if (closed || event === 'closed') break;
      snapshot = await fetchSnapshot(PROFILE, secret, snapshot, network());
      saveCache(snapshot);
      if (!closed) await render(snapshot);
    }
  } catch (error) {
    if (!closed) { await notice('实时看板已停止，请重新运行脚本。'); await presentation; }
  }
}

async function main() {
  let secret = Keychain.contains(credentialKey) ? JSON.parse(Keychain.get(credentialKey)) : null;
  let snapshot = readCache();
  if (config.runsInWidget) {
    Script.setWidget(widget(snapshot));
    if (secret) {
      snapshot = await fetchSnapshot(PROFILE, secret, snapshot, network());
      saveCache(snapshot);
      Script.setWidget(widget(snapshot));
    }
    return;
  }
  let action = 0;
  if (secret) {
    const a = new Alert();
    a.title = PROFILE.name;
    a.addAction('刷新并预览');
    a.addAction('实时看板 · 每30秒');
    a.addAction('重新连接账户');
    a.addCancelAction('取消');
    action = await a.presentSheet();
    if (action < 0) return;
  }
  if (!secret || action === 2) { secret = await connect(); if (!secret) return; snapshot = readCache(); }
  snapshot = await fetchSnapshot(PROFILE, secret, snapshot, network());
  saveCache(snapshot);
  if (action === 1) { await dashboard(secret, snapshot); return; }
  Script.setWidget(widget(snapshot));
  if (snapshot.issues.length) await notice(snapshot.issues.join('\n'));
  await widget(snapshot).presentLarge();
}

try { await main(); }
catch (error) {
  Script.setWidget(widget(readCache(), '同步失败'));
  if (config.runsInApp) await notice(error.safeMessage || error.message || '运行失败，请重试');
}
Script.complete();
