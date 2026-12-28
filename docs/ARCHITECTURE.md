# Swash 网页架构

## 页面与模块

- `public/index.html` 和 `public/app.js` 是入口。页面直接使用原生 ES 模块，静态 HTML 默认采用英文基准与 `https://aswaveby.com/` 链接；`index.html` 在首绘前按网址参数、已存偏好、浏览器语言确定界面语言，中文态在 `html.starting` 揭幕前按需加载 `zh.js` 无闪烁替换文案与链接，样式和 `app.js` 就绪前只显示启动提示，12 秒未完成给出重试与返回官网入口。写作、空白态测试短文、稿件恢复、内联标题重命名、建议定位高亮、已跳过建议恢复/重新采纳与批改操作在首屏就绪（公测版不含静态单词补全）。文库、导入导出、试练、挑战、错题本、报告、比较与反馈首次使用时加载，失败可重试。
- `example.js` 和 `trial.js` 只处理临时内容。`prompts.js` 是每日挑战的双语题库，每题有固定题号。`challenge.js` 按本地日选题，新建时把原题写入标题，并在本机库给作文附题号 `promptId`。`prompts.js` 的 `localizedTitle()` 只在题号和原题都对得上时按界面语言显示译题，编辑器、列表、错题本和单稿导出共用。改名即去掉题号，导出只改展示副本，备份不含题号。
- `schedule.js` 判定复习状态，入口统一安排最近一次到期刷新。`notebook.js` 展开后每页显示 10 条，`documents.js` 每页显示 8 篇。关闭时清理列表和临时节点。`practice.js` 每次展示一道题，与原稿对照共用 `diff.js`，超过 30,000 字符或 400 万个表格单元格时仅显示文本。
- `categories.js` 从中文讲解粗分问题。`report.js` 打开时各遍历一次作文与收藏。跨篇提示要求同一规则涉及多篇作文和多次批改。
- `feedback.js` 只接收用户选择的通用原因。公测服务对访客只有额度查询和用户手动提交的批改接口。

## 批改服务

- `worker.js` 用 Durable Object `ReviewQuota` 计数，只通过 `providers.js` 的 `reviewProvider(env)` 取批改函数。`REVIEW_PROVIDER` 为 `openai-compatible` 时用 `openaiCompatible()`，为 `workers-ai` 时用 `workersAI()`。值缺失、未知或该路径配置不全时返回 null，接口按 `paused` 停用，不换别家。Durable Object 先确认提供方可用再预扣次数。限额有四层：每个浏览器每天成功 1 篇，同一网络每天提交 30 次（`ip_limit`），全站每分钟 60 次（`slow_down`），全站每天总量保险（`site_limit`，变量 `DAILY_CALL_CEILING`，默认 1000，最多 2000，只防意外超支，不作为用户额度展示）。网络按 IPv4 地址或 IPv6 /64 区分，只存加了当日随机值的 SHA-256 前 96 位，随当日记录删除。`siteRemaining` 最多返回 50，因为 1.4.4 及更早的页面会拒绝更大的值。`test_quota.mjs` 覆盖这些规则。
- `openaiCompatible()` 调用 OpenAI 兼容的 Responses 接口。地址和 key 来自加密变量 `REVIEW_API_URL`、`REVIEW_API_KEY`，只接受 https，跳转视为失败。模型和推理档来自 `REVIEW_MODEL`、`REVIEW_REASONING`。请求带 `store: false` 和 JSON 模式，系统提示作为 developer 消息放进 input。未完成、拒答或非 JSON 为 `invalid_result`。`relayError()` 只把转发服务自身的额度用尽回复映射为 `site_limit`，其余失败为 `unavailable`。`workersAI()` 经专用 AI Gateway 调用 Workers AI。两条路径共用 `MAX_TOKENS`，推理 token 也计入。
- `review.js` 按场景、水平和讲解语言组装指令，每次批改只发一次请求，35 秒超时，不自动重试。每条须在原文唯一定位，重叠的丢弃。结果超过 5 条、未标完成或全部无法定位为 `invalid_result`。中文讲解让模型分 `kind`、`rule`、`reason`、`contrast` 字段返回，校验后合并成一条 `message`。改过去式和补冠词必须带中文对照，任一条不合格整次作废。对外和保存的格式始终是每条一个不超过 500 字符的 `message`。失败都不扣浏览器的成功次数。
- `chatCompletions()` 的 OpenAI、DeepSeek、千问配置只供本地注入验证，不接 Worker。

## 账号

- `account.js` 处理 `/api/account*`，`http.js` 是两组接口共用的读取和限额工具。数据在 D1（绑定 `DB`，表结构见 `migrations/`），验证码邮件用 Cloudflare Email Service（绑定 `EMAIL`，发件人 `login@swash.aswaveby.com`）。
- 开关是变量 `ACCOUNTS`：`on` 对所有人开放；`testers` 只接受加密变量 `ACCOUNT_TESTERS` 里的邮箱；其他值、缺少绑定或 `ACCOUNT_SECRET` 不足 32 位时关闭。未开放时页面不显示登录按钮，网址加 `#login` 才显示。
- 登录：6 位验证码，10 分钟有效，错 5 次作废，只能用一次。验证码存为用 `ACCOUNT_SECRET` 计算的 HMAC，登录凭证是 256 位随机数，只存 SHA-256，90 天有效，放在 `__Host-` 开头、脚本读不到的 Cookie 里。更换 `ACCOUNT_SECRET` 只会让还没用的验证码失效。
- 限额：同一邮箱 1 分钟 1 封、每小时 5 封，每天输错 50 次；同一网络每天发 20 封、尝试 60 次；全站每天 500 封。计数的键是带密钥的哈希，不含邮箱和 IP，当天结束后清除。先占名额再发信，并发请求只发一封，发送失败时验证码作废。
- 写操作只接受本站来源的 JSON 请求。后续功能一律用 `currentUser()` 取当前用户。删除账号要再输一次邮箱，会同时删掉登录记录和验证码。
- `test_account.mjs` 用真实 SQLite（`test_d1.mjs`）覆盖以上规则。

## 付费批改

- `paid.js` 处理 `/api/reviews`：`POST` 开始，`GET` 查进度或取结果，`DELETE` 确认已收到。只认登录用户，免费批改仍走 `ReviewQuota`，互不影响。
- 批改在 Durable Object `PaidReview` 的定时任务里跑，每个账号一个，关页面、断网、锁屏都不中断。被打断会从没完成的部分继续，最多启动 3 次。原文和结果只存在这个对象里：失败立即删原文，成功后页面确认收到就删，没人取的 1 小时后删。
- `fullreview.js` 按约 750 词切段（优先段落末尾，其次句末），并行批改，每段最多 8 处；另通读全文一次，给最多 3 条 `structure`、`flow`、`tone` 建议。每一步最多试 2 次。单条讲解不合格只丢那一条，整步失败则整次失败。3,000 词最多 4 段、32 处，低于作文库的 40 处上限。
- `credits.js` 是次数账本，表在 `migrations/0002_credits.sql`。`grants` 是每次购买或每个计费周期给的次数，`spends` 每行是一次占用，剩余次数总是现算。开始时在一个事务里占用，成功保留，失败删除；15 分钟没结束的自动退回。1,500 词以内 1 次，超过 2 次，可跨来源扣。先扣 Pro 当期，再扣最早到期的批改包。同一账号同时只跑一篇，24 小时最多 60 次（含失败）。
- `paidProvider()` 默认沿用免费版的服务。`PAID_REVIEW_API_URL` 和 `PAID_REVIEW_API_KEY` 都填了才切换，只填一个就停用，避免 key 发错地方。`PAID_REVIEW_MODEL`、`PAID_REVIEW_REASONING` 可单独改。
- 页面：有剩余次数时上限变为 3,000 词，短文可改用当天的免费批改。重新打开页面会自动接着取结果。`test_paid.mjs` 覆盖切段、账本、重启、退回和权限。

## 跨设备同步

- 只给有 Pro 的账号，每个浏览器默认关闭，由用户开启。浏览器始终先存本机，再同步。相关模块只在账号有 Pro（或结束不到 30 天）时加载。
- 同步单位是「一篇作文加它的错题」，存在 D1 的 `bundles`，每篇有版本号 `rev`。`libraries` 每个账号一行，`seq` 递增，`epoch` 标识这份云端副本。
- 顺序是先取、再合并、后上传。服务端（`sync.js`）不合并，只拒绝基于旧版本的上传。合并在 `public/merge.js`：只有一边改过就用那一边；正文两边都改过就两份都留，正在编辑的那份变成新作文；复习进度取更靠前的；一边删除、另一边修改，保留修改。
- 防丢稿：只有用户明确删除的作文才会通知云端，本机数据意外丢失时重新取回；旧标签页发现本机作文已被改过就停止同步；上传成功但没收到回复时，凭 `sent` 记录认出自己的上传，不产生副本；合并期间如果又打了字，就重新计算。
- 删除的作文云端留 30 天，可恢复。Pro 结束后云端只读，30 天后删除。每天的定时任务（`cleanUp`）负责这些清理，也清过期的验证码、登录和计数。`DELETE /api/sync` 立即删除全部云端副本并更换 `epoch`，其他设备发现后会关闭同步。
- 单篇上限 512 KB，每个账号 30 MB。超出的只留在本机，并在账号窗口提示。
- `GET /api/account/export` 导出账号、次数、批改记录、付款记录和云端作文。
- `test_sync.mjs` 除固定场景外，让三台设备随机写作、删除、断网、丢回复和中途崩溃，最后要求完全一致且不丢一个词。参数依次是种子、轮数、步数，例如 `node test_sync.mjs 7 90 100`。

## 付款

- 沙盒还是正式环境由 `PADDLE_API_KEY` 决定：`pdl_sdbx_` 走沙盒，`pdl_live_` 走正式环境（`paddle.js` 的 `SANDBOX` 和 `LIVE`）。`PADDLE_CLIENT_TOKEN` 必须来自同一边（`test_` 或 `live_`），混用等于没有配置。价格编号看不出属于哪边，换环境时要一起换。
- 测试跑在单独的 Worker `swash-sandbox` 上，配置是 `wrangler.sandbox.jsonc`，数据库和密钥都是独立的，测试订单不会进真实账号。它的批改用 Workers AI，免费批改每天最多 20 次。沙盒通知不要指向线上服务。
- 购买需要登录。正式环境同时设置 `ACCOUNTS=on` 和 `CHECKOUT=on` 时，所有登录账号可订阅 Pro（每月 6.99 美元，40 次）或买批改包（一次 9.90 美元，30 次，12 个月有效）。两种价格均以美元结账，按所在地含税或另计税。`CHECKOUT=off` 仅停新购和恢复未付款订单，保留登录、已购权益、付款通知和售后。
- Worker 使用加密变量 `PADDLE_API_KEY` 和 `PADDLE_WEBHOOK_SECRET`，以及普通变量 `PADDLE_CLIENT_TOKEN`、`PADDLE_PRICE_PRO`、`PADDLE_PRICE_PACK`。`CHECKOUT=testers` 仅向 `ACCOUNT_TESTERS` 开放。沙盒可测两款，正式内测只允许批改包，还需有效的 `PADDLE_INTERNAL_DISCOUNT_ID` 和匹配的全额折扣码。公开购买隐藏折扣入口且不接受已有折扣的未付单。
- 官网链接形如 `/?lang=zh&checkout=1#buy-pro` 或 `/?lang=en&checkout=1#buy-pack`。额外参数绕过只识别语言和范文参数的旧离线缓存。进入链接只会提示登录和选中套餐，点击购买后才创建订单。公开模式查询账号和请求结账都需要新版页面的 `X-Swash-Checkout: public` 标记，避免仍显示零元测试说明的旧页面下单。
- `billing.js` 处理 `/api/billing/*`。订单由服务端创建，页面改不了价格和归属。每个账号每种商品最多一个未付订单，两个标签页不会付两次。`/order` 只读数据库，页面据此显示「正在确认」或「已到账」。`/portal` 跳到对方的客户门户，取消、换卡和收据都在那里，关闭购买后仍可用。
- 带 `_ptxn` 的付款链接会在加载 Paddle.js 之前移除订单参数。登录后，`/checkout` 核对本人未付订单、可购买商品、价格、数量和已有折扣，通过后才用交易编号打开弹窗。无效链接不会新建订单。Worker 的密钥需要 `transaction.write` 创建交易，重开未付订单还需要 `transaction.read`。
- Paddle 返回 401 或 403 时，`/checkout` 返回 503 和 `checkout_auth`。先核对正式 Worker 的加密变量 `PADDLE_API_KEY` 是否随 Paddle 密钥一起更新。只改本机环境变量或发布时保留现有变量，都不会替换已撤销的密钥。排障日志只记录处理阶段、HTTP 状态和站内错误码。前端分别提示脚本加载、初始化和打开弹窗失败。
- `/webhook` 先核对来源 IP（`cf-connecting-ip`），再验签。名单从对应环境的 `/ips` 获取，不写在代码里，一小时更新一次。遇到名单外的地址会重新获取，最多每分钟一次，仍不在名单里就回 403。获取失败时沿用上一份，从来没有拿到过就回 503，等对方重发。
- 验签用收到的原始字节，时间差超过 60 秒拒绝。全部写入成功才回 200，否则等对方重发。处理的七种事件见 `ledger.js` 的 `EVENTS`。
- `ledger.js` 把事件写成账本（`payments`、`subscriptions`、`adjustments`、`billing_events`）和次数（`grants`），表在 `migrations/0004_billing.sql`。归属只看下单时写入的 `user_id`，不看付款邮箱。先按事件去重，再靠 `grants` 的唯一约束保证每笔付款、每个订阅周期只发一次。`version` 是微秒级事件时间，旧消息不覆盖新消息，已取消的订阅不会复活。
- 商品、数量、币种和金额与 `PRODUCTS` 不符，或者找不到归属时，不发次数，记入 `billing_issues` 并发邮件给 hello@aswaveby.com。原因修好后可以在后台重发同一条事件。
- 零元订单只接受正式环境的指定全额折扣，限白名单账号通过服务端预建的内部批改包订单。税前小计可能因含税定价而低于 990 美分，折扣须抵完税前小计，税额、总额和最终应付均为零。核实 `transaction.completed` 后发 30 次，有效期 12 个月。仅有弹窗成功回调不会发放。异常零元单需要人工核对，重发通知不能代替预建订单。
- 全额退款申请会停用该笔付款对应的权益，驳回时恢复尚未过期的部分。拒付同样停用，并在 `users.disputed_at` 标记账号。已批准的退款及拒付净额覆盖最近一期 Pro 实付金额时请求立即取消续费。付款、订阅和退款可以乱序到达，在同一事务里比较更新前后的状态，仅首次满足条件时请求取消。取消失败记 `cancel_failed` 并通知人工处理。
- Pro 付款已发放、订阅通知尚未到达时，`currentPlan` 返回 `pending`，禁止重复订阅或删号。订阅还会续费时也不能删号。
- 续费失败不发新次数，上期未用次数到期失效。`PAST_DUE_DAYS`（0 到 30，默认 7）从未付周期开始计算同步宽限，多次重试不顺延，提前取消会缩短宽限。Paddle 最长重试 30 天，未恢复则取消订阅。`proPeriods` 为访问和清理提供同一个权益截止时间，截止后云端副本只读保留 30 天。
- 批改次数和来源编号保留至账号删除。付款账本独立保留，不含邮箱。`dropOld` 每日清理满 3 年的付款、调整和通知记录。订阅从取消时算起，待核查问题从解决时算起。
- 每日核对（`checkEvents`，和清理共用定时任务）：取最近 7 天的事件列表，跳过最近 1 小时，数据库里没有的按收到通知一样处理，再发邮件说明补了哪些。读不懂的事件记为 `event_failed`，核对本身失败记为 `check_failed`，都只提醒一次。API key 需要 `notification.read` 权限。
- 沙盒订单和测试账号的订单都标 `internal = 1`，统计收入和客户数时排除。
- 页面加载结账脚本时，把账号对应的 Paddle 客户编号（`ctm_`）作为 `pwCustomer` 传入，供 Paddle Retain 识别，还没买过就传空对象。脚本只在购买或打开付款链接时加载，所以 Retain 的站内提示只会出现在这些时候。
- `node scripts/paddle_setup.mjs` 按 `PRODUCTS` 创建或找回两个商品，只打印价格编号。`test_billing.mjs` 覆盖以上规则，并用打乱顺序、重复投递的事件反复核对结果。

## 保存与离线

- `essay.js` 校验本机库，`library.js` 在同源锁内检查冲突和写后读回。输入时只替换上一次完整校验后定位到的当前作文，重新校验这篇作文，并核对整串写入结果。其他改动使用整库校验。新增长期字段时同步检查 `backup.js` 的导入白名单和来源校验。每次免费批改最多返回 5 处（`limits.js` 的 `MAX_ISSUES`），已保存的批改最多可读 40 处，并可带 `overview` 整体建议（`essay.js`，1.4.6 起）。1.4.5 及更早的页面遇到超过 5 处会锁住整个作文库，写入更长结果前先确认旧缓存已换掉。`test_library.mjs` 覆盖这些规则。
- `sw.js` 预缓存静态白名单（含 `zh.js`），缓存版本为 `revision`（当前 `1.4.21`）。预缓存不执行按需模块。改过的模块列入 `revised`，只在请求带 `?v=<revision>` 时由缓存提供；未改的模块只认无参数或 `?v=1.4`，回滚后的旧页面不会混用新模块。更新资源时同步调整 `revision`、`revised` 和页面里的版本参数（`index.html` 的 importmap 含 `i18n.js`、`limits.js`、`essay.js`、`actions.js`，入口及各模块的 import），并用旧版已安装的浏览器检查首次打开新链接。接口响应、个人记录与 GitHub 演示图片不进缓存。

## 快速检查

在仓库根目录用 PowerShell 逐个检查公测脚本。

```powershell
Get-ChildItem -Path 'public/*.js' -File | ForEach-Object {
  node --check $_.FullName
  if ($LASTEXITCODE -ne 0) { throw $_.Name }
}
```

用独立浏览器和虚构数据比较空库、单篇和 100 篇加 500 卡。关闭预缓存干扰，固定窗口尺寸、预热和回收条件，分别记录脚本字节、JS 堆、渲染进程工作集、节点和输入响应。另行启用离线服务检查升级及断网重开。
