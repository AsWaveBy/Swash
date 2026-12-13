<div align="center">
  <img src="docs/assets/aswaveby-icon-color.svg" width="96" alt="Aswaveby 标志" />
  <h1>Swash</h1>
  <p><strong>先读懂整篇，再帮你把英语写自然。</strong></p>
  <p>给英语学习者用的补全、审阅和中文讲解工具。<a href="https://github.com/Hixz12-ASW">Aswaveby</a> 出品。</p>
  <p>
    <a href="README.md">English</a>
    &nbsp;&middot;&nbsp;
    <strong>简体中文</strong>
  </p>
  <p>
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

Swash 会先看完整篇草稿，弄明白你想说什么，再给下一步建议。单词、短语、整句补全，上下文审阅，原文精确标错，中文讲解，一键修改，都在一个写作界面里。它帮你改，但不替你重写。

现在这一版是给中文母语的学习者做的：讲解用中文，写好的邮件可以直接带进 QQ 邮箱和 163 邮箱。

## 效果

![Swash 写作界面](docs/assets/demo.png)

### 从中式英语到自然表达

学习者按中文思路写了一篇作文。Swash 推断出文章想表达的观点，在原文里标出具体问题，用中文说明原因，并给出更自然的写法。其余部分保持原样。

![Swash 审阅一篇按中文思路写的作文](docs/assets/demo-chinese-logic.png)

### 写完直接进邮箱

写完的信可以选 QQ 邮箱、163 邮箱、Gmail 或自定义写信地址，收件人、主题和正文会一起带过去。QQ 邮箱和 163 邮箱还会顺手复制整封邮件，万一登录跳转把内容弄丢了，直接粘贴就行。

![选择邮箱，带入写好的邮件](docs/assets/demo-email.png)

## 功能

- 本地单词补全；短语和整句补全由你自己的模型完成。
- 根据整篇草稿推断写作意图，后面的补全都会参考它。
- 停笔后自动审阅，也可以手动点 Review；覆盖语法、清晰度、用词、重复和语气。
- 在原文里精确标出问题，附中文原因和替换建议，一键改好。
- 标题和选中文字的润色，每次给出三个符合你水平的选项。
- 翻译、讲解、简化，还能用中英文聊你的文章。
- 点 Useful phrases 会替换选中内容或光标所在的句子，不会重复追加。
- 支持书信/邮件、作文、消息三种格式，草稿存在浏览器里。
- 写完的信可以带进 QQ 邮箱、163 邮箱、Gmail 或自定义写信地址。
- 写完的文档放在 Finished 列表里，随时可以复制一份接着改。

## AI 模型、费用和隐私

Swash 不自带语言模型、共享 API Key 或免费额度。AI 补全、审阅、润色和聊天要用你自己配置的 OpenAI 兼容服务，费用、限速、数据保留和隐私条款都以那家服务为准。

没有 API Key 也能打开。本地单词补全、草稿、Finished 列表和邮件跳转都能用，右侧会显示 `Add API key for AI`，配好模型后 AI 功能才会开启。

草稿、写完的文档和自定义邮箱设置只存在当前浏览器的 `localStorage` 里，没有服务端账户，也没有草稿数据库。不同设备、浏览器、浏览器用户之间互相看不到。几个人共用一个浏览器用户时，数据也是共用的，所以共用电脑时请各用各的浏览器用户。

使用 AI 功能时，相关文字会发给你选的模型服务。Swash 不保存这些请求，接口响应带 `Cache-Control: no-store`。处理敏感内容前，先看看服务商的隐私条款。`.env` 是明文文件：自己保管好，不要提交到 Git，也不要把 API Key 贴到 Issue 里。

<a id="run"></a>

## 配置和运行

需要 Python 3.9 或更新版本。把 `.env.example` 复制成 `.env`，填上你自己的模型服务：

```dotenv
OPENAI_API_KEY=your_own_api_key
OPENAI_BASE_URL=https://api.openai.com
OPENAI_MODEL=gpt-4.1-mini
OPENAI_AUTOCOMPLETE_MODEL=gpt-4.1-mini
OPENAI_API_STYLE=chat
```

`OPENAI_MODEL` 负责讲解和审阅，`OPENAI_AUTOCOMPLETE_MODEL` 可以换成更快的模型来做补全。模型名要填服务商实际支持的。

```powershell
python -m pip install -r requirements.txt
python server.py
```

打开 `http://127.0.0.1:8000`。想换端口，启动前设置环境变量 `SWASH_PORT`（PowerShell 里写 `$env:SWASH_PORT = "8080"`）。

### Docker

```powershell
docker compose up -d --build
```

Compose 会读取 `.env`，在 `http://127.0.0.1:18080` 提供服务。端口用 `SWASH_DOCKER_PORT` 修改。

## 使用方法

- 选择 Auto、Word、Phrase 或 Sentence 补全；按 `Tab` 接受，按 `Esc` 忽略。
- 停笔片刻会自动审阅，也可以点 **Review**。
- 点一条审阅意见会选中原文，再点 **Apply 修改** 直接替换。
- 用 Polish、Explain、Simplify 前先选中文字；没选时默认用光标所在的句子。
- 点 Useful phrases 会替换选中内容或当前句子。

<a id="windows-app"></a>

## Windows 桌面版

还没有发布安装包，可以从源码自己打包：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build_windows.ps1
```

产物是 `dist/Swash-Setup.exe` 和 `dist/Swash-Portable.zip`。本机没装 Inno Setup 6 时只生成便携版。桌面版把本地 Python 服务和界面打包在一起，启动时自动找一个空闲端口，在 WebView2 窗口里打开。目标电脑不用装 Python，只需要 Microsoft Edge WebView2 Runtime，Windows 10/11 一般已经自带。

API Key 不会打包进程序。第一次启动会打开 Model settings，填服务地址、API Key、模型名和接口类型，保存前可以先测试连接。API Key 用 Windows DPAPI 按当前账户加密，保存在 `%APPDATA%\Swash\config.json`。

目前没有代码签名，Windows 可能提示"未知发布者"或 SmartScreen 警告。以后有了证书，设置 `WINDOWS_CERTIFICATE_PATH`、`WINDOWS_CERTIFICATE_PASSWORD`（可选 `WINDOWS_TIMESTAMP_URL`）后再运行同一个打包命令即可。推送 `v*` 标签会触发 GitHub Actions 自动发布，它读取仓库 Secret `WINDOWS_CERTIFICATE_BASE64` 和 `WINDOWS_CERTIFICATE_PASSWORD`。

## 部署

### Cloudflare Workers

一个 Worker 同时提供界面和接口。默认用 Cloudflare Workers AI，不需要外部 Key，用的是你自己 Cloudflare 账户的额度。想改用 OpenAI 兼容服务，就加上 Worker Secret：

```powershell
npx wrangler login
npx wrangler deploy

# 可选：外部兼容模型服务
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put OPENAI_BASE_URL
```

### EdgeOne Pages

在 EdgeOne Pages 里导入本仓库，生产分支选 `main`，构建命令留空。`edgeone.json` 会发布 `public/`，并部署 `node-functions/` 里的函数，把 `/api/*` 转发到你的 Cloudflare Worker。记得把环境变量 `API_UPSTREAM` 设成你的 Worker 的 HTTPS 地址。EdgeOne 里不保存任何模型 Key。

## 测试

```powershell
python -m unittest discover -p "test_*.py"
npm test
```

<a id="origin"></a>

## 项目来源

Swash 二开自 [ETOLucy](https://github.com/ETOLucy) 的 [En-IntelliSense](https://github.com/ETOLucy/WriteMelo/tree/134c9f9d17097f165a942c59c743c38755ab4ef3)，起点是 MIT 协议下的 `134c9f9` 版本。感谢 ETOLucy 的原创工作。

- Swash 改了名字、视觉风格和文档，另外修了两处：切换格式或新建草稿时不会再悄悄覆盖你写的内容；Writing flow 改为反映最近一次审阅结果，不再只按字数打分。其余功能和那个版本一致。
- 原项目现在改名叫 WriteMelo，新版本用的是 GPL-3.0。Swash 没有使用 `134c9f9` 之后的任何上游代码。
- 原作者的版权声明完整保留在 [LICENSE](LICENSE) 里。

## 开源协议

[MIT](LICENSE)。Copyright (c) 2026 Hixz12，Copyright (c) 2026 ETOLucy。
