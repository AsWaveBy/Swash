# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- English learners who draft letters, emails, school essays and short messages, and who want to understand each correction instead of having the whole text rewritten.
- The current version is built for Chinese-speaking learners: explanations are in Chinese and the webmail handoff covers QQ Mail and 163 Mail. Supporting learners with other first languages is a possible future direction, not a current feature.
- Hixz12 builds Swash for personal use first. Anyone may use it, adapt it or send pull requests.

## Product Purpose

Swash reads the whole draft to infer what the writer means, then helps them say it in natural English. It combines word, phrase and sentence completion with contextual review, exact issue highlighting, Chinese explanations and one-click repairs that keep the writer's own voice. Success means the learner finishes a piece they can send and understands why each change was made.

## Positioning

Most tools correct sentences one at a time or rewrite the whole text. Swash infers the intent of the whole draft first and passes it into every completion and review, so suggestions fit the argument the learner is making. The local app runs on the learner's own OpenAI-compatible model. A free online beta offers whole-essay review without an account or key. Drafts stay in the browser in both.

## Operating Context

- Learners write in a three-column workspace: documents and writing settings on the left, the draft in the middle and the coach (review, polish, chat) on the right.
- Formats: letter or email, school essay and message.
- Finished letters move into QQ Mail, 163 Mail, Gmail or a custom webmail compose URL with recipient, subject and body.
- The full app runs in a desktop browser through the local Python server, or as a Windows app in a WebView2 window.
- The free online beta at https://swash.aswaveby.com/ is a single essay editor served by a Cloudflare Worker (`public/`, `worker.js`, `review.js`). Learners paste an essay, select 批改这篇, then accept, skip, edit or copy up to five suggestions. A built-in chemistry lab example runs in the browser and never uses quota. The EdgeOne proxy routes are retired and return 410.

## Capabilities and Constraints

- Features match the original project, except that switching format or starting a new draft never silently replaces the learner's own text, and Writing flow reports the latest review result: local word completion; model-powered phrase and sentence completion; whole-draft intent inference; automatic and manual review; exact highlighting with Chinese explanations and one-click replacement; polish, translate, explain and simplify; bilingual chat; drafts and a Finished archive; webmail handoff.
- The local app has no bundled model or shared API key. Without a key it still opens and offers local word completion, drafts and email handoff. The beta quota never covers local use.
- The online beta is free and offers manual review only, with no online completion, polish or chat. Each review sends the whole essay once, with no automatic retries, to Cloudflare Workers AI (`@cf/openai/gpt-oss-20b`) through a dedicated AI Gateway with logging and caching off. Limits: 500 English words and 6,000 UTF-8 bytes per essay, up to 5 suggestions, 1 successful review per browser per UTC day, at most 50 model calls per day sitewide including failures, and a sitewide monthly spend cap. Whichever runs out first pauses reviews until 00:00 UTC on the next day or month. Failed, truncated or unlocatable results never count as a clean review and do not use the browser's review.
- Drafts, finished documents and webmail settings live only in the browser's `localStorage`. There is no server-side account or draft database. The online beta keeps only a first-party cookie and anonymous daily counters, and never stores or logs essays or feedback.
- The Windows app stores the API key with Windows DPAPI under `%APPDATA%\Swash\config.json`.
- Origin: Swash is an adaptation of ETOLucy's En-IntelliSense at revision `134c9f9d17097f165a942c59c743c38755ab4ef3`, released under the MIT license. The upstream project is now called WriteMelo and its current version uses GPL-3.0. Code from upstream after that revision must not be merged into Swash.
- The source is public under the MIT license. Brand assets are not covered by the code license.
- Undecided: Windows code signing and any paid tier.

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

Text contrast at least 4.5:1 in light and dark themes. Visible keyboard focus on every interactive element. Keyboard shortcuts (`Tab` to accept, `Esc` to dismiss) stay intact.
