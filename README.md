<div align="center">
  <img src="docs/assets/aswaveby-icon-color.svg" width="96" alt="Aswaveby mark" />
  <h1>Swash</h1>
  <p><strong>Reads the whole draft first, then helps you say it in natural English.</strong></p>
  <p>Completion, review and Chinese explanations for English learners. A project by <a href="https://github.com/Hixz12-ASW">Aswaveby</a>.</p>
  <p>
    <strong>English</strong>
    &nbsp;&middot;&nbsp;
    <a href="README.zh-CN.md">简体中文</a>
  </p>
  <p>
    <a href="#run">Run locally</a>
    &nbsp;&middot;&nbsp;
    <a href="#windows-app">Windows app</a>
    &nbsp;&middot;&nbsp;
    <a href="#origin">Origin</a>
    &nbsp;&middot;&nbsp;
    <a href="LICENSE">MIT license</a>
  </p>
</div>

---

Swash infers what you mean from the whole draft before it suggests the next word. It brings word, phrase and sentence completion together with contextual review, exact issue highlighting, Chinese explanations and one-click repairs. It fixes your writing without replacing your voice.

The current version is built for Chinese-speaking learners. Explanations are in Chinese, and finished emails can go straight to QQ Mail or 163 Mail.

## Demo

![The Swash writing workspace](docs/assets/demo.png)

### From Chinese-style English to natural writing

The learner writes an essay with Chinese logic. Swash infers the argument, marks the exact problems in the text, explains each one in Chinese and offers a natural replacement. The rest of the essay stays as written.

![Swash reviewing an essay written with Chinese logic](docs/assets/demo-chinese-logic.png)

### Finish in your webmail

A finished letter carries its recipient, subject and body into QQ Mail, 163 Mail, Gmail or a custom compose URL. For QQ Mail and 163 Mail, Swash also copies the whole email in case the login page drops the parameters.

![Choosing a webmail provider for a finished email](docs/assets/demo-email.png)

## Features

- Local word completion, plus phrase and sentence completion from your model.
- Whole-draft intent inference that feeds every later completion.
- Automatic and manual review for grammar, clarity, wording, repetition and tone.
- Exact issue highlighting with a Chinese explanation and one-click replacement.
- Polish for the subject line or selected text, with three level-appropriate options.
- Translate, explain, simplify and chat about your writing in both languages.
- Useful phrases replace the selection or the current sentence instead of adding duplicate text.
- Letter, essay and message formats, saved in your browser.
- Webmail handoff to QQ Mail, 163 Mail, Gmail or a custom compose URL.
- A Finished archive; reopen any item as an editable copy.

## AI model, cost and privacy

Swash ships without a language model, a shared API key or free AI credit. AI completion, review, polish and chat use an OpenAI-compatible provider that you configure yourself. Fees, rate limits, data retention and privacy terms come from that provider.

Without an API key, Swash still opens. Local word completion, drafts, the Finished archive and webmail handoff all work. The coach shows `Add API key for AI` until a model is configured.

Drafts, finished documents and webmail settings stay in your browser's `localStorage`. There are no server-side accounts and no draft database. Different devices, browsers and browser profiles cannot see each other's drafts. People who share one browser profile also share its data, so use separate profiles on a shared computer.

AI actions send the relevant text to the provider you chose. Swash does not store those requests, and API responses use `Cache-Control: no-store`. Check your provider's terms before you process sensitive writing. A `.env` file is plain text: keep it private, never commit it and never paste an API key into an issue.

<a id="run"></a>

## Configure and run

Python 3.9 or newer is required. Copy `.env.example` to `.env` and fill in your own provider:

```dotenv
OPENAI_API_KEY=your_own_api_key
OPENAI_BASE_URL=https://api.openai.com
OPENAI_MODEL=gpt-4.1-mini
OPENAI_AUTOCOMPLETE_MODEL=gpt-4.1-mini
OPENAI_API_STYLE=chat
```

`OPENAI_MODEL` handles tutoring and review. `OPENAI_AUTOCOMPLETE_MODEL` can be a faster model for inline completion. Use model names your provider supports.

```powershell
python -m pip install -r requirements.txt
python server.py
```

Open `http://127.0.0.1:8000`. To use another port, set the `SWASH_PORT` environment variable before you start the server (for example `$env:SWASH_PORT = "8080"` in PowerShell).

### Docker

```powershell
docker compose up -d --build
```

Compose reads your `.env` and serves Swash at `http://127.0.0.1:18080`. Change the port with `SWASH_DOCKER_PORT`.

## How to use

- Choose Auto, Word, Phrase or Sentence completion. Press `Tab` to accept and `Esc` to dismiss.
- Pause after typing to start a review, or press **Review**.
- Click a review item to select its source text, then press **Apply 修改** to replace it.
- Select text, or place the cursor in a sentence, before you use Polish, Explain or Simplify.
- A Useful phrase replaces the selection or the current sentence.

<a id="windows-app"></a>

## Windows app

No installer has been released yet. To build one from source:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build_windows.ps1
```

The script writes `dist/Swash-Setup.exe` and `dist/Swash-Portable.zip`. Without Inno Setup 6 it builds only the portable ZIP. The app bundles the local Python service and the interface, picks a free loopback port and opens a WebView2 window. Target computers need Microsoft Edge WebView2 Runtime, which current Windows 10 and 11 already include. They do not need Python.

API keys are never built into the executable. On first launch, Model settings asks for the provider URL, API key, model names and API type, and tests the connection before saving. The key is protected for the current Windows account with DPAPI and stored in `%APPDATA%\Swash\config.json`.

The build is unsigned for now, so Windows may show an unknown-publisher or SmartScreen warning. To sign it later, set `WINDOWS_CERTIFICATE_PATH`, `WINDOWS_CERTIFICATE_PASSWORD` and optionally `WINDOWS_TIMESTAMP_URL` before running the build. Pushing a `v*` tag runs the GitHub Actions release, which reads the `WINDOWS_CERTIFICATE_BASE64` and `WINDOWS_CERTIFICATE_PASSWORD` secrets.

## Deploy

### Cloudflare Workers

One Worker serves the interface and the API. It uses Cloudflare Workers AI by default, so it runs without an external key and draws on your own Cloudflare quota. To use an OpenAI-compatible provider instead, add Worker secrets.

```powershell
npx wrangler login
npx wrangler deploy

# Optional external provider
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put OPENAI_BASE_URL
```

### EdgeOne Pages

Import this repository into EdgeOne Pages, use `main` as the production branch and leave the build command empty. `edgeone.json` publishes `public/` and deploys the functions in `node-functions/`, which forward `/api/*` to your Cloudflare Worker. Set the `API_UPSTREAM` environment variable to your Worker's HTTPS URL. No model key is stored in EdgeOne.

## Test

```powershell
python -m unittest discover -p "test_*.py"
npm test
```

<a id="origin"></a>

## Origin

Swash is an adaptation of [En-IntelliSense](https://github.com/ETOLucy/WriteMelo/tree/134c9f9d17097f165a942c59c743c38755ab4ef3) by [ETOLucy](https://github.com/ETOLucy). It starts from revision `134c9f9`, which was released under the MIT license. Thanks to ETOLucy for the original work.

- Swash changes the name, the visual identity and the documentation, and fixes two behaviors: switching format or starting a new draft no longer silently replaces your writing, and Writing flow now reflects the latest review instead of the word count. Everything else works as in that revision.
- The upstream project is now called WriteMelo, and its current version uses GPL-3.0. Swash contains no upstream code from after revision `134c9f9`.
- The original copyright notice is kept in [LICENSE](LICENSE).

## License

[MIT](LICENSE). Copyright (c) 2026 Hixz12 and Copyright (c) 2026 ETOLucy.
