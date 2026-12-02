# Relay Panel

在 iPhone 主屏幕查看 AI API 余额、当天消费和 Token 用量。

把仓库链接发给自己的 Agent，回答使用的平台和站点信息，Agent 就会生成一份完整的 JavaScript 代码。复制到 Scriptable，首次运行时在手机里连接自己的账户，即可添加个人账单小组件。手机直接请求服务商接口，凭据保存在自己的钥匙串，无需部署服务器。

<p align="center">
  <img src="docs/images/iphone-widget.png" width="440" alt="iPhone 八戒 API 大号组件，展示余额、今日费用、Token 和最近五笔消费">
</p>

图为用户提供的八戒实机示例。各渠道按官方接口能力显示对应数据，项目当前生成版的排版与截图略有差异。

- New API 中转站支持余额、今日费用、Token 和最近5笔消费。
- OpenAI 与 Claude 支持组织级费用和 Token 汇总，DeepSeek 支持余额查询。
- 支持主屏幕小组件与 App 内前台看板，提供浅色和深色外观。
- 生成代码和导入文件，凭据在每个人自己的 iPhone 中填写。

## 使用说明

### 第一步 · 让 Agent 生成代码

复制下面整段话，发给支持读取 GitHub 仓库的 Agent，例如 Codex 或其他可读取网页、文件的编程助手。

> 请下载或读取 https://github.com/tidal-nebula80/relay-panel ，并按照根目录 AGENTS.md 帮我生成 iPhone Scriptable 账单面板。先询问我使用的中转站或官方平台，只问尚未提供的信息。凭据由我在手机首次运行时填写。完成后直接给我可复制的完整 JavaScript 代码和安装步骤。

仅提供链接的聊天需要 Agent 具备网页或文件读取能力。有代码执行环境的 Agent 可使用生成器，只有文件读取能力的 Agent 可按 AGENTS.md 拼接模板。


Agent 会询问你使用的中转站或官方平台。中转站用户提供站点首页地址，再确定面板名称，随后获得一整段可复制的 JavaScript 代码。账户凭据在手机运行时填写。

### 第二步 · 在 iPhone 保存并连接账户

1. 从 App Store 安装 Scriptable，打开后点右上角 `+`。
2. 粘贴 Agent 输出的全部代码，命名并保存。
3. 运行脚本，在手机弹窗填写凭据。New API 使用个人设置中的数字用户 ID 与账户系统访问令牌。OpenAI 使用组织管理员 Admin API Key。Claude Console 组织使用 Admin API Key，Enterprise 使用有 `read:analytics` 权限的 Analytics API Key。DeepSeek 使用官方 API Key。
4. 选择“刷新并预览”，完成首次同步。

### 第三步 · 添加主屏幕小组件

1. 长按 iPhone 主屏幕空白处，进入编辑模式。
2. 点“编辑 → 添加小组件”（部分 iOS 版本显示 `+`），搜索 Scriptable。
3. 选择大号组件并添加到主屏幕。
4. 长按刚添加的组件，选“编辑小组件”，将 Script 设为刚保存的脚本。
5. 点击组件即可打开 Scriptable，手动刷新或进入实时看板。

[在 App Store 下载 Scriptable](https://apps.apple.com/app/scriptable/id1405459188)

<details>
<summary>查看 Scriptable 粘贴代码的界面</summary>

<p align="center">
  <img src="docs/images/scriptable-editor.png" width="360" alt="iPhone Scriptable 编辑器中粘贴账单脚本的界面">
</p>

图为八戒脚本的安装示例。由 Agent 生成的脚本同样在这个编辑器中粘贴、保存和运行。

</details>

运行脚本可选择“实时看板 · 每30秒”，保持 App 在前台即可定期请求。主屏幕组件向 iOS 申请刷新，实际时机由系统决定，可能间隔几分钟或更久。锁屏和后台运行不能保证30秒刷新。

生成器同时产出 `.js` 和 `.scriptable` 导入文件。iPhone 通过代码复制安装时，使用 `.js` 的内容。

## 显示内容

| 平台 | 余额 | 当日费用 | 当日 Token | 明细 |
| --- | --- | --- | --- | --- |
| New API 中转站，包括八戒 | 账户余额 | 消费日志金额汇总 | 输入与输出之和 | 最近5笔时间、模型、输入输出、金额 |
| OpenAI 官方组织 | 接口未提供 | 组织 Costs 汇总，USD | Completions Usage 输入与输出之和 | 今日模型汇总及调用次数 |
| Claude 官方组织 | 当前适配未提供 | Analytics Cost 汇总，USD | Analytics Usage 官方 total_tokens，含缓存 | 今日模型汇总及调用次数 |
| DeepSeek 官方 | 可用总余额及赠送、充值组成 | 当前适配未提供 | 当前适配未提供 | 余额组成 |

New API 的今日按手机本地日期统计，金额使用站点公开配置换算。OpenAI 官方按 UTC 日期统计，Token 范围以 Completions Usage 为准，Costs 可包含其他产品费用。官方模型列表按 Token 用量排序，组织报表可能延迟。

OpenAI 的余额和逐笔扣费在本项目使用的官方公开接口中没有对应数据，OpenAI 和 Claude 面板主数字显示今日费用。Gemini 和其他官方平台、中转后端需要单独适配。Gemini 的接入需进一步核对 Google Cloud 账单数据源与授权，当前生成器尚未提供对应适配器。

Claude 使用当前官方 Usage and Cost Analytics API，费用以美分字符串返回，面板换算为美元。输入 Token 包含缓存读取和创建，直接采用官方 total_tokens 避免重复相加。按 UTC 日期查询，官方数据通常4小时内更新，也可能延迟至24小时，刷新面板无法消除上游报表延迟。适配器使用 beta 头 `analytics-usage-cost-2026-08-24` 与版本 `2026-10-21`，后续接口变化需同步维护。

DeepSeek 官方余额接口返回 CNY 或 USD，若同时返回两种货币，当前版本优先显示 CNY 并保持单币种。面板以 total_balance 为主数字，赠送和充值余额分别展示。费用、Token、逐笔消费尚未接入，面板会标注可用范围。

## 在电脑上生成

需要 Node.js 20 或以上版本，无第三方运行依赖。

```sh
node scripts/generate.mjs --provider new-api --url https://bajie-api.com --name "八戒账单" --output .private/八戒账单.js
node scripts/generate.mjs --provider openai --name "OpenAI账单" --output .private/OpenAI账单.js
node scripts/generate.mjs --provider anthropic --name "Claude账单" --output .private/Claude账单.js
node scripts/generate.mjs --provider deepseek --name "DeepSeek余额" --output .private/DeepSeek余额.js
npm test
npm run check
```

`examples/` 提供四种渠道的完整示例。给其他站点生成时使用其首页地址，例如 `https://example.com`。子目录部署可填写真实子目录。地址末尾的 `/v1` 属于模型调用接口，应使用站点首页。

每一份公开配置生成稳定账户标识，支持多个站点或多个面板名称并存。使用同一站点的多个账户时，为每份面板设置不同名称。

## 数据与凭据

手机直接连接配置的服务，无需部署服务器。密钥保存在 Scriptable Keychain，账单缓存位于 Scriptable 本地 Library。生成器只接受平台、地址、名称和输出路径，代码与仓库均不包含用户凭据。分享生成文件前可以检查顶部 `PROFILE`，其中只有公开配置。

OpenAI 与 Claude 的组织报表凭据权限高于普通调用 Key，应由组织所有者自行决定是否配置到个人设备。Claude 的个人订阅登录凭据不适用于此报表，Console 个人账户需具备组织权限。项目不收集密钥或账单，不使用额外分析服务。HTTPS 跳转默认拒绝，以免将认证头带到其他域名。

## 缓存和超时

每项数据单独保留成功时间。余额、费用、Token、最近记录允许分别更新，一项失败会保留该项缓存，并标记部分缓存。跨天后隐藏旧的今日费用、Token 和官方模型汇总。

桌面组件优先提交本地缓存，再尝试短请求。New API 在组件中最多读取一页今日明细，超过100笔时保留上次完整 Token 合计，请在 App 内同步完整统计。费用由站点汇总接口单独更新。前台扫描当天全部分页，每次重新核对完整账单，以覆盖延迟落库的日志。相应时段无结果的成功响应才记为0，失败不会伪造为0。

## 开发

`src/providers.mjs` 包含配置验证和平台适配器，`src/scriptable.js` 包含手机运行时，`scripts/generate.mjs` 生成单文件。为新平台增加适配器时，用官方文档确定认证、货币单位、时区、分页和字段含义，并为实际边界添加测试。

本项目已验证生成脚本语法和模拟接口行为。iOS 的显示布局、后台调度、前台 WebView 计时与真实账户接口仍需在目标手机验收。

## 接口参考

- [New API 日志路由](https://github.com/QuantumNous/new-api/blob/main/router/api-router.go)
- [New API 日志控制器](https://github.com/QuantumNous/new-api/blob/main/controller/log.go)
- [OpenAI 官方 OpenAPI 定义](https://github.com/openai/openai-openapi/blob/master/openapi.yaml)
- [Claude Usage and Cost Analytics API](https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api)
- [DeepSeek 查询余额](https://api-docs.deepseek.com/api/get-user-balance)
- [Scriptable](https://scriptable.app/)

MIT License。
