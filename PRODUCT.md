# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- English learners who draft letters, emails, school essays and short messages, and who want to understand each correction instead of having the whole text rewritten.
- Swash started with Chinese-speaking learners. The public web editor supports English and Simplified Chinese for its interface and explanations. The local app retains Chinese review explanations and its existing webmail tools.
- Hixz12 builds Swash for personal use first. Anyone may use it, adapt it or send pull requests.

## Product Purpose

Swash reads the whole draft to infer what the writer means, then helps them say it in natural English. It combines word, phrase and sentence completion with contextual review, exact issue highlighting, explanations and one-click repairs that keep the writer's own voice. Success means the learner finishes a piece they can send and understands why each change was made.

## Positioning

Most tools correct sentences one at a time or rewrite the whole text. Swash infers the intent of the whole draft first and passes it into every completion and review, so suggestions fit the argument the learner is making. The local app runs on the learner's own OpenAI-compatible model. The web app offers a free daily whole-essay review without an account or key, plus optional paid plans for longer essays and cloud sync. Drafts stay in the browser by default in both.

## Operating Context

- Learners write in a three-column workspace: documents and writing settings on the left, the draft in the middle and the coach (review, polish, chat) on the right.
- Formats: letter or email, school essay and message.
- Finished letters move into QQ Mail, 163 Mail, Gmail or a custom webmail compose URL with recipient, subject and body.
- The full app runs in a desktop browser through the local Python server, or as a Windows app in a WebView2 window.
- The web app at https://swash.aswaveby.com/ is a two-column editor. The coach follows the editor on phones. The theme follows the system until the learner chooses one.
- The interface defaults to English in static HTML and uses the browser language on first direct access (Chinese for zh locales, switching cleanly before first paint via `zh.js`, English otherwise). Links with `?lang=zh` or `?lang=en` set the interface for that visit. The globe switches the interface, and the Explanations selector independently controls the next review. The browser remembers explicit choices. Only the sample updates past explanations on the fly. Personal drafts and saved cards keep their original contents.
- Learners can edit [a chemistry essay](https://swash.aswaveby.com/?example=1) or [practice the same rule](https://swash.aswaveby.com/?example=1&practice=1) on a fresh sentence without using quota. In a blank personal draft, learners can also load a short test draft to try a live AI review directly. Leaving the sample exercise discards the answer and returns the learner to their own writing.
- 每日挑战 offers three writing prompts with suggested lengths, one per level, based on the device's local date. Starting a challenge creates a new essay with the prompt as its title and keeps the learner's writing settings. That title follows the interface language until the learner renames the essay. Titles the learner wrote and essays from older versions or backups stay as saved.
- 我的作文 lists essays by recent edits and reopens the last active essay; the workspace header also offers a direct `+ New essay` button and inline click-to-rename on the essay title. Each essay keeps the most recent successful review, its original text, suggested edits and progress. Clicking an open suggestion card smoothly scrolls to and highlights the matching passage in the editor. Writers can undo their last decision until another edit or reload, restore or re-accept skipped suggestions, compare versions and save individual suggestions in 错题本 for practice. Clearing or deleting an essay removes its feedback and saved items. 清除全部学习数据 clears all essays and practice items without resetting usage limits.
- In the web app, learners can choose the writing context and proficiency level per essay. Both choices guide the next manual review. The contexts are kinds of writing (general, argumentative essay, short academic essay, academic, business email, conversation), not exams, and reviews never produce scores. Each explanation states the rule and the condition in the draft that makes it apply, and adds a specific difference from Chinese only when one exists. Optional wording is marked as a suggestion, not an error. On narrow screens, a ready banner lets learners jump to returned feedback when auto-scroll is skipped.
- 错题本 shows the number of cards due. Learners can filter by review status, suggestion type and approximate category. They rewrite a passage before seeing the suggested edit, highlighted differences and explanation. Several answers can be valid. Ratings schedule another attempt in ten minutes or after one, three and seven days. Mastered cards leave the queue. Practice answers are transient.
- 学习报告 counts nonempty essays, current word totals, card status and common saved errors on this device. Optional wording suggestions are counted separately. The report is generated on demand.
- A learner can flag a suggestion, preview a generic reason, copy it or open an email draft. Swash includes no essay or review content. The learner decides whether to send the email.
- The web app exports and merges plain-text JSON backups. It preserves local progress for matching cards and keeps conflicting essay versions separately. Export individual drafts as Markdown or RTF (prioritizing Calibri with Chinese fallback in English UI), or print a draft or review report.
- On supported browsers the installed service worker caches only the static web app. Writing, practice, import and export work offline after the first successful installation. Reconnecting refreshes the allowance without submitting an essay.

## Capabilities and Constraints

- Features match the original project, except that switching format or starting a new draft never silently replaces the learner's own text, and Writing flow reports the latest review result: local word completion; model-powered phrase and sentence completion; whole-draft intent inference; automatic and manual review; exact highlighting with Chinese explanations and one-click replacement; polish, translate, explain and simplify; bilingual chat; drafts and a Finished archive; webmail handoff.
- The local app has no bundled model or shared API key. Without a key it still opens and offers local word completion, drafts and email handoff. The web app's free quota and paid credits never cover local use.
- On the web app, the free tier offers manual review only, with no word completion, polish or chat. Swash submits each free review once, with no automatic retries, sending the whole essay, context, proficiency level and explanation language to OpenAI (`gpt-6.2-sol`, low reasoning effort) through a backend service operated by Aswaveby LLC. A configuration change can switch reviews back to Cloudflare Workers AI. Reviews never fall back to another provider after a failure. Free limits: 500 English words and 6,000 UTF-8 bytes per essay, up to 5 suggestions, 1 successful review per browser per UTC day, at most 30 submissions per network per UTC day including failures, 60 per minute sitewide, an internal daily safety ceiling that the interface does not present as an allowance (`DAILY_CALL_CEILING`, default 1,000), plus a spending cap. The daily limits reset at 00:00 UTC. The spending cap has no fixed reset date. The interface shows reset times in the device’s time zone. Once the browser's review for the day is used, the quota area offers the sample, 错题本, an export of the current draft and an entry to Pro and the Review Pack. Failed, truncated or unlocatable results never count as a clean review and do not use the browser's review.
- Drafts, feedback and saved suggestions live in the current browser profile by default. People sharing that profile can see them. If the browser cannot safely save or another tab has changed the library, copy your writing before leaving. The free review service uses a first-party cookie and anonymous daily counters, and stores no essays or feedback in its database. Paid reviews store the draft and feedback temporarily in a Durable Object until the page confirms receipt or one hour after completion. With Pro cloud sync enabled, essays, feedback and practice cards are also stored in the learner's account. The backend's usage records contain no essay text. An error record may keep a small part of what came back, possibly including part of the feedback, until it is deleted periodically.
- The local app uses the selected API for all model functions. Chat Completions streams phrase and sentence completion. Responses returns the full result. A successful connection check only confirms a reply from the review model. See the [configuration guide](README.md#run).
- The Windows app stores the API key with Windows DPAPI under `%APPDATA%\Swash\config.json`.
- Origin: Swash is an adaptation of ETOLucy's En-IntelliSense at revision `134c9f9d17097f165a942c59c743c38755ab4ef3`, released under the MIT license. The upstream project is now called WriteMelo and its current version uses GPL-3.0. Code from upstream after that revision must not be merged into Swash.
- The source is public under the MIT license (`Copyright (c) 2026 ASWAVEBY LLC`, retaining `Copyright (c) 2026 ETOLucy`). Brand assets are not covered by the code license.
- Paid plans: Swash Pro is USD 6.99 a month for 40 review credits per billing period and optional cloud sync across devices. The Review Pack is USD 9.90 once for 30 review credits, valid for 12 months. Both are sold publicly through Paddle (merchant of record), cover essays of up to 3,000 words (1 credit up to 1,500 words, 2 credits for 1,501–3,000), run in the background and add whole-draft notes on structure, flow and tone (`gpt-6.2-sol`, medium reasoning effort). Purchases include a 14-day full refund policy. Windows code signing is undecided.

## Brand Commitments

- Product name is "Swash", always this spelling and case. It is a project by Aswaveby, the independent studio run by Hixz12.
- Swash uses the Aswaveby identity: the provided Aswaveby logo files (never redrawn), the Aswaveby color palette and the Figtree typeface. The studio design system lives in the Aswaveby homepage project.
- Voice: calm, plain, confident. Short sentences. No hype, no emoji.
- Chinese copy is written as natural spoken Chinese, not translated word for word from the English.
- The original project and author are credited in the README and LICENSE.

## Evidence on Hand

- Aswaveby logo, icon and color files, plus the Figtree font (OFL).
- Screenshots in the README must show Swash itself, never the original En-IntelliSense interface.
- No user counts, testimonials, benchmarks or releases exist yet. Never invent them.

## Product Principles

1. Understand the whole draft before suggesting anything.
2. Explain every correction so the learner improves, not just the text.
3. Keep the learner's own voice; repair, don't rewrite.
4. The learner owns the drafts. In the local app the learner also owns the model and the key.

## Accessibility & Inclusion

Text contrast at least 4.5:1 in light and dark themes. Visible keyboard focus on every interactive element. In the local app, completion keyboard shortcuts (`Tab` to accept, `Esc` to dismiss) stay intact.
