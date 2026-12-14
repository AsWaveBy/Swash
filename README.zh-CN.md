<div align="center">
  <img src="docs/assets/aswaveby-icon-color.svg" width="96" alt="Aswaveby 标志" />
  <h1>Swash</h1>
  <p><strong>先读懂整篇，再帮你把英语写自然。</strong></p>
  <p>给英语学习者用的补全、审阅和中文讲解工具。<a href="https://aswaveby.com/">Aswaveby</a> 出品。</p>
  <p>
    <a href="README.md">English</a>
    &nbsp;&middot;&nbsp;
    <strong>简体中文</strong>
  </p>
  <p>
    <a href="https://swash.aswaveby.com/">免费在线试用</a>
    &nbsp;&middot;&nbsp;
    <a href="#run">本地运行</a>
    &nbsp;&middot;&nbsp;
    <a href="#windows-app">Windows 桌面版</a>
    &nbsp;&middot;&nbsp;
    <a href="#origin">项目来源</a>
    &nbsp;&middot;&nbsp;
    <a href="LICENSE">MIT 协议</a>
  </p>
</div>

---

## 免费在线公测

[打开 Swash](https://swash.aswaveby.com/)，无需注册、安装或填写 API Key。粘贴英语短文，点 **批改这篇**。Swash 最多标出 **5 处**原文，逐条用中文解释，区分明确错误和可选的表达建议。每一处都可以采纳、跳过或自己改，最后点 **复制全文**。

[直接打开化学实验范文](https://swash.aswaveby.com/?example=1)，或点 **试试示例**，就能练习处理两条预设建议。可以重置范文，也可以点 **返回我的作文** 回到自己的草稿。范文不占额度，不进入作文列表和错题本。

- 在 **我的作文** 里新建、改名、切换或删除作文。用同一浏览器用户重新打开时，可以接着写上次那一篇。每篇都保留当前稿、最近一次成功批改的原稿、反馈和处理进度。
- 点 **对照原稿**，查看批改时的原文和当前稿有哪些不同。刚采纳或跳过一条建议后，只要没再改动正文，就可以撤销这一步。
- 主动把想复习的建议收藏到 **错题本**，回看原句、改法、原因和来源作文。学会了可以标记为已掌握，也可以移除。

### 篇幅和使用额度

- 正文至少要有 1 个英文单词，最多 **500 个英文单词**，同时不能超过 **6,000 个 UTF-8 字节**。超出限制时，由你决定删减哪部分。
- 每个浏览器每天可成功批改 **1 篇**，没有发现明显问题也算一次。批改失败不扣个人次数，全站还有额度时可手动重试。
- 全站每天最多调用模型 **50 次**，失败、重试和上线首日的实测调用都计入总量。个人和全站的每日额度都在北京时间 08:00（UTC 00:00）重置。编辑区会显示当天剩余额度。
- 全站另有月度额度。如果月度额度先用完，即使当天还有次数，也会暂停批改，等下个月重置后再恢复。月度额度在每月 1 日北京时间 08:00（UTC 00:00）重置。

在线公测对访客免费。暂停批改期间，仍可编辑、复制、使用范文、对照原稿和复习已保存的反馈与错题。

### 正文发给谁，草稿存在哪里

在线版的 AI 功能仅限手动批改。只有点 **批改这篇**，Swash 才会把当前作文全文通过 Cloudflare AI Gateway 交给 [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/platform/data-usage/) 处理。每次提交只发送一次，不会自动重试。输入、单词补全、切换或恢复作文、采纳建议和复习错题都在浏览器内完成。

Swash 用本站设置的短期 Cookie 和每日匿名计数来限制用量，不采集设备指纹，不把正文或批改结果存进服务端数据库。Swash 和网关都不会缓存正文或批改结果，也不会将它们写入日志。请避免提交敏感内容。

共用同一浏览器用户的人也能看到作文、反馈和错题。离开共享设备前，或看到无法保存的提示时，请先复制要保留的内容。**清空草稿** 或删除作文时，会同时移除该篇的反馈和收藏。点 **清除全部学习数据** 会移除本浏览器里的全部作文、反馈和错题。清除学习数据不会重置额度。

<a id="run"></a>

## 本地运行

[Swash 的 MIT 开源仓库](https://github.com/AsWaveBy/Swash) 包含两个版本。在线版使用 `public/` 和 `worker.js`，本地版使用仓库根目录的界面和 `server.py` 或 `desktop.py`。

没有 API Key 也能用单词补全、草稿、Finished 归档和邮箱跳转。AI 功能需要自备兼容 OpenAI 接口的模型服务。公测额度不适用于本地版，服务商可能按用量收费，限速和数据保留规则也由服务商决定。

**配置模型后，输入和停笔时，补全和自动审阅可能将你的文字发给所选服务商。** 聊天时会带上当前草稿、选中文字和最近的对话。保存模型设置后，草稿会保留，之后的提问不会附上之前的对话。`.env` 是明文文件，请妥善保管，不要提交到 Git 或贴到 Issue 里。

### Python

需要 Python 3.9 或更新版本。请在仓库根目录运行下方命令。要使用 AI 功能，请在 `.env` 中填入自己的模型服务配置。还没有这个文件的话，可以先复制一份 `.env.example` 并将副本改名为 `.env`。

```dotenv
OPENAI_API_KEY=your_own_api_key
OPENAI_BASE_URL=https://api.openai.com
OPENAI_MODEL=gpt-6-luna
OPENAI_AUTOCOMPLETE_MODEL=gpt-6-luna
OPENAI_API_STYLE=chat
```

`OPENAI_MODEL` 负责审阅、聊天和写作辅助，`OPENAI_AUTOCOMPLETE_MODEL` 负责模型补全。两者默认使用 [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna)。已填写的模型名会保留，Windows 桌面版保存的设置优先于 `.env`。如果你在 OpenAI 上指定了 `gpt-4.1-mini`，请在它于 [2027 年 1 月 14 日停用](https://developers.openai.com/api/docs/deprecations/) 前改用账户可用的模型。

服务地址末尾可以带 `/v1`，也可以省略。请把地址和对应的密钥一起写在 `.env` 里，或一起设为系统环境变量。填写账户可用的模型名。两个模型都需要支持所选接口，所有模型功能都使用这个接口，失败时不会自动切换。

| `OPENAI_API_STYLE` | 审阅、聊天和写作辅助 | 模型补全 |
| --- | --- | --- |
| `chat`（默认） | Chat Completions | 短语和整句逐段返回，单词一次返回 |
| `responses` | Responses | 各类补全都一次返回 |

审阅需要模型返回完整的 JSON，且能在原稿中找到引用的文字。回复被截断、格式无效，或所有建议都无法定位时，会提示审阅失败。

```powershell
python -m pip install -r requirements.txt
python server.py
```

打开 `http://127.0.0.1:8000`。想换端口，启动前设置环境变量 `SWASH_PORT`（PowerShell 里写 `$env:SWASH_PORT = "8080"`）。

### Docker

Compose 需要 `.env` 文件。不接模型时，可以留空。

```powershell
docker compose up -d --build
```

Compose 会读取 `.env`，在 `http://127.0.0.1:18080` 提供服务。端口用 `SWASH_DOCKER_PORT` 修改。

### 使用本地版写作

![Swash 本地版写作界面](docs/assets/demo.png)

- 选择书信、作文或消息，再选 Auto、Word、Phrase 或 Sentence 补全。短语和整句补全会使用你配置的模型。按 `Tab` 接受，按 `Esc` 忽略。
- 停笔后会自动审阅，也可以点 **Review**。Swash 会结合全文检查语法、表意、用词、重复和语气。点一条意见定位原文，再点 **Apply 修改** 采纳。
- 选中文字或把光标放在句子里，就可以润色、翻译、讲解或简化。也可以润色邮件主题、插入常用短语，或用中英文聊聊文章。
- 在 Finished 里选一篇写完的文档，可以复制一份接着改。写好的信可以带进 QQ 邮箱、163 邮箱、Gmail 或自定义写信地址。所选邮箱会收到收件人、主题和正文。选择 QQ 邮箱或 163 邮箱时，Swash 还会把整封信复制到剪贴板，方便登录跳转后粘贴。

草稿、写完的文档和自定义邮箱设置保存在当前浏览器对应地址和端口的 `localStorage` 里。共用电脑时建议分开使用不同的浏览器用户。要删除这些内容，可清除本地地址对应的网站数据。

![本地版审阅英语作文](docs/assets/demo-chinese-logic.png)

![本地版选择邮箱](docs/assets/demo-email.png)

<a id="windows-app"></a>

## Windows 桌面版

目前没有发布 Windows 安装包或便携版压缩包。要自己打包，请在 Windows 上进入仓库根目录，运行随附脚本。

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build_windows.ps1
```

产物是 `dist/Swash-Setup.exe` 和 `dist/Swash-Portable.zip`。本机没装 Inno Setup 6 时只生成便携版。桌面版把本地 Python 服务和界面打包在一起，启动时自动找一个空闲端口，在 WebView2 窗口里打开。目标电脑不用装 Python，只需要 Microsoft Edge WebView2 Runtime，Windows 10/11 一般已经自带。

API Key 不会打包进程序。在 **Model settings** 填写服务地址、API Key、模型名和接口类型。更换服务地址时，请重新填写对应的密钥。**Test connection** 只向审阅模型发送一条简短的测试消息，可能产生费用。收到回复只说明连接成功，审阅、聊天、写作辅助和补全仍需分别验证。保存的密钥用 Windows DPAPI 按当前账户加密，保存在 `%APPDATA%\Swash\config.json`。

未配置代码签名时，Windows 可能提示“未知发布者”。

<a id="origin"></a>

## 项目来源和许可

Swash 基于 [ETOLucy](https://github.com/ETOLucy) 按 MIT 协议发布的 [En-IntelliSense 历史版本 `134c9f9`](https://github.com/ETOLucy/WriteMelo/tree/134c9f9d17097f165a942c59c743c38755ab4ef3) 开发。感谢 ETOLucy 的原创工作。上游项目现已更名为 WriteMelo。Swash 没有引入这一提交之后的上游代码，包括后续 GPL-3.0 版本。

- **源码**采用 [MIT 协议](LICENSE)。分发副本或其中的实质部分时，请保留两份版权声明和许可声明。
  - Copyright (c) 2026 Hixz12
  - Copyright (c) 2026 ETOLucy
- **Figtree 字体**采用 [SIL 开放字体许可 1.1](fonts/Figtree-OFL.txt)。
- **品牌权利**单独保留。MIT 协议不授予 Swash 或 Aswaveby 名称和标志的商标权。
