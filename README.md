<div align="center">
  <img src="docs/assets/aswaveby-icon-color.svg" width="72" alt="Aswaveby mark" />
  <h1>Swash</h1>
  <p><strong>Write in English. Understand each edit in Chinese.</strong></p>
  <p>An English writing coach by <a href="https://aswaveby.com/">Aswaveby</a>. Swash reads the whole draft and explains what you can change and why.</p>
  <p>
    <a href="https://swash.aswaveby.com/?example=1"><strong>Try the sample</strong></a>
    · <a href="https://swash.aswaveby.com/">Write</a>
    · <a href="#run">Run&nbsp;locally</a>
    · <a href="README.zh-CN.md">简体中文</a>
  </p>
  <a href="https://swash.aswaveby.com/?example=1">
    <picture>
      <source media="(max-width: 540px) and (prefers-reduced-motion: reduce)" srcset="docs/assets/swash-mobile.png" />
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/swash-review.png" />
      <source media="(max-width: 540px)" srcset="docs/assets/swash-mobile.gif" />
      <img src="docs/assets/swash-review.gif" width="1060" alt="Swash explains in Chinese why didn't wrote becomes didn't write. The writer accepts the correction, skips a stylistic change and compares both drafts." />
    </picture>
  </a>
  <p><a href="https://swash.aswaveby.com/?example=1">Edit this essay</a> · No signup or quota needed · <a href="docs/assets/swash-mobile.gif">Mobile GIF</a> · <a href="docs/assets/swash-review.png">Still image</a></p>
</div>

## Which edit actually matters?

> I didn't ~~wrote~~ **write** down the time.

**Didn't** already marks the past tense, so the next verb takes its base form, **write**. That's a grammar fix. Elsewhere in the essay, Swash suggests rephrasing *For the exact time* as a conditional. That one is a matter of style.

- **Edit in context.** Select **批改这篇** (Review this essay) for up to five suggestions with Chinese explanations. Accept, skip or edit a passage yourself. You can undo the last accept or skip.
- **Compare your drafts.** Switch between essays in **我的作文** (My essays). Open **对照原稿** (Compare drafts) to see exactly what changed since the last successful review.
- **Save a tricky sentence.** Select **收藏** to keep the original, suggested edit, reason and source in **错题本** (Review cards). The sample's two built-in suggestions stay separate from your essays and cards.

## Can you fix it from memory?

*I look forward to hear from you.* Which form of the verb follows *to* here? Try rewriting the sentence before revealing the suggestion. Rate how well you remembered it to schedule another practice session or retire the card.

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/swash-practice.png" />
    <img src="docs/assets/swash-practice.gif" width="590" alt="In dark mode, the learner changes hear to hearing, checks the explanation about the preposition to and marks the card as mastered." />
  </picture>
</p>

This demo uses a fictional email. You can also [view a still image](docs/assets/swash-practice.png). Practice runs in your browser without calling a model or using your daily review.

## From first draft to final copy

| What you want to do | How Swash helps |
| --- | --- |
| Prepare for a specific audience | Choose general English, CET-4, CET-6, IELTS, academic writing, business email or everyday conversation. Choose one of three proficiency levels for the explanations. Exam modes do not provide official scores. |
| Move your work to another computer | Export a JSON backup from **我的作文** and import it in another browser. Merging keeps local practice progress and saves conflicting essay versions separately. |
| Hand in a draft or keep a review | Export Markdown or a Word-compatible RTF file. Print the current draft or the review report, or save it as a PDF from the print dialog. |
| Practice offline | Once a supported browser has saved the app files online, you can write, revisit feedback and practice offline. You can also install Swash from the browser menu. AI review requires a connection. |

## Free online beta

[Open Swash](https://swash.aswaveby.com/) without an account, installation or API key. To use phrase and sentence completion, polishing, translation, bilingual chat and email tools, [run the local app](#run) with your own model. See also the [Windows app](#windows-app), [project origins](#origin) and [MIT license](LICENSE).

### Essay and usage limits

- Each essay must contain at least one English word. The maximum is **500 English words** and **6,000 UTF-8 bytes**. Shorten longer drafts yourself to choose what gets reviewed.
- Each browser can complete **1 review per day**, including a review that finds no issues. If a review fails, you can retry manually while capacity remains.
- The site can make up to **50 model calls per day** in total, including failed calls, retries and launch-day checks. Both daily limits reset at **00:00 UTC (08:00 Beijing time)**. The editor shows the remaining daily quota.
- A separate monthly quota applies sitewide. If it runs out, reviews pause even if daily calls remain. The monthly quota resets on the **first day of each month at 00:00 UTC (08:00 Beijing time)**.

The beta is free for visitors. While reviews are paused, you can still edit, copy, use the example, compare drafts and study saved feedback and cards.

### Where your writing goes

Manual review is the only online AI feature. When you select **批改这篇**, Swash sends the full text of your current essay, the writing context and your proficiency level once through Cloudflare AI Gateway to [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/platform/data-usage/). There are no automatic retries. Typing, word completion, switching and restoring essays, applying suggestions and studying cards stay in your browser.

Swash uses a short-lived first-party cookie and anonymous daily counters to enforce limits. It does not fingerprint your device or store essays or feedback in a server database. Swash and its gateway do not log or cache essays or feedback. Avoid submitting sensitive information.

Anyone sharing this browser profile can see your essays, feedback and cards. Copy important work before leaving a shared device or if the browser can't save changes. **清空草稿** (Clear draft) and deleting an essay also remove its feedback and cards. **清除全部学习数据** removes all essays, feedback and cards from this browser. Clearing learning data does not reset the quota. Downloaded files remain on your device. Keep backups private as they contain your writing and feedback in plain text.

<a id="run"></a>

## Run locally

The [MIT-licensed source](https://github.com/AsWaveBy/Swash) includes both versions. The online beta uses `public/` and `worker.js`. The local app uses the interface at the repository root with `server.py` or `desktop.py`.

Without an API key you can use word completion, drafts, the Finished archive and webmail handoff. For AI features, supply your own OpenAI-compatible provider. The beta quota does not cover local use. Your provider may charge for requests and sets its own rate limits and data retention terms.

**With a model configured, completion and automatic review can send your writing to that provider as you type or pause.** Chat includes your current draft, selection and recent messages. Saving model settings starts a new chat context and leaves your draft intact. Keep `.env` private. It contains plain text and should never be committed or posted in an issue.

### Python

Python 3.9 or newer is required. Run the commands below from the repository root. For AI features, copy `.env.example` to `.env` if you don’t already have one. Replace the example values with your own provider settings.

```dotenv
OPENAI_API_KEY=your_own_api_key
OPENAI_BASE_URL=https://api.openai.com
OPENAI_MODEL=gpt-6-luna
OPENAI_AUTOCOMPLETE_MODEL=gpt-6-luna
OPENAI_API_STYLE=chat
```

`OPENAI_MODEL` handles review, chat and writing tools. `OPENAI_AUTOCOMPLETE_MODEL` handles model-based completion. Both default to [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna). Explicit model names stay in effect. Windows app settings take precedence over `.env`. If you chose `gpt-4.1-mini` on OpenAI, select an available replacement before its [January 14, 2027 shutdown](https://developers.openai.com/api/docs/deprecations/).

Set your provider's base URL (with or without `/v1`) and matching key together in `.env` or together in your environment variables. Choose model IDs your account can access. Both models must support the selected API. Swash uses it for every model request, with no fallback.

| `OPENAI_API_STYLE` | Review, chat and writing tools | Model-based completion |
| --- | --- | --- |
| `chat` (default) | Chat Completions | Streams phrases and sentences. Words arrive in full. |
| `responses` | Responses | All completions arrive in full. |

Review requires a complete JSON reply with quotes that match the draft. An incomplete response, malformed review or suggestions that all fail to match will show a review error.

```powershell
python -m pip install -r requirements.txt
python server.py
```

Open `http://127.0.0.1:8000`. To use another port, set the `SWASH_PORT` environment variable before you start the server (for example `$env:SWASH_PORT = "8080"` in PowerShell).

### Docker

Compose requires a `.env` file. You can leave it empty to try Swash without a model.

```powershell
docker compose up -d --build
```

Compose reads your `.env` and serves Swash at `http://127.0.0.1:18080`. Change the port with `SWASH_DOCKER_PORT`.

### Writing in the local app

![The local Swash writing workspace](docs/assets/demo.png)

- Choose a letter, essay or message. Select Auto, Word, Phrase or Sentence completion. Phrase and sentence completion use your model. Press `Tab` to accept and `Esc` to dismiss.
- Pause for automatic review or press **Review**. Swash considers the full draft when checking grammar, clarity, wording, repetition and tone. Select an issue to locate it, then **Apply 修改** to accept.
- Select text or place the cursor in a sentence to polish, translate, explain or simplify it. You can also polish a subject line, insert a useful phrase or chat in English and Chinese.
- Reopen a Finished document as an editable copy. To send a letter, choose QQ Mail, 163 Mail, Gmail or a custom compose URL. This passes the recipient, subject and body to the chosen webmail service. For QQ Mail and 163 Mail, Swash also copies the full letter to your clipboard in case login interrupts the handoff.

Drafts, finished documents and webmail settings live in the browser’s `localStorage` for that address and port. Use separate profiles on a shared computer. Clear site data for the local address to remove these items.

![Reviewing an essay locally](docs/assets/demo-chinese-logic.png)

![Choosing a webmail provider in the local app](docs/assets/demo-email.png)

<a id="windows-app"></a>

## Windows app

There is no published Windows installer or portable ZIP. To build locally on Windows, run the included script from the repository root.

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build_windows.ps1
```

The script writes `dist/Swash-Setup.exe` and `dist/Swash-Portable.zip`. Without Inno Setup 6 it builds only the portable ZIP. The app bundles the local Python service and the interface, picks a free loopback port and opens a WebView2 window. Target computers need Microsoft Edge WebView2 Runtime, which is usually available on Windows 10 and 11. They do not need Python.

API keys are never built into the executable. In **Model settings**, enter your provider URL, API key, model names and API type. Changing the URL requires a key for that provider. **Test connection** sends a short prompt to the review model only and may incur a charge. A reply confirms connectivity. Review, chat, writing tools and autocomplete still need separate verification. Windows protects the saved key with DPAPI for the current account and stores it in `%APPDATA%\Swash\config.json`.

Unless you configure code signing, Windows may show an unknown-publisher warning.

<a id="origin"></a>

## Origin and license

Swash builds on [ETOLucy](https://github.com/ETOLucy)’s [En-IntelliSense at revision `134c9f9`](https://github.com/ETOLucy/WriteMelo/tree/134c9f9d17097f165a942c59c743c38755ab4ef3), released under MIT. Thanks to ETOLucy for the original work. The upstream project is now called WriteMelo. Swash does not include later upstream code, including the GPL-3.0 versions.

- **Source code** is licensed under [MIT](LICENSE). Retain both copyright notices and the permission notice when redistributing copies or substantial portions.
  - Copyright (c) 2026 Hixz12
  - Copyright (c) 2026 ETOLucy
- **Figtree** is distributed under the [SIL Open Font License 1.1](fonts/Figtree-OFL.txt).
- **Branding** is separate. The MIT license grants no trademark rights to the Swash or Aswaveby names or logos.
