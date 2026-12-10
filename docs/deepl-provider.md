# DeepL in LoopCAT

DeepL provides segment translation and batch pretranslation in LoopCAT Desktop. It uses DeepL's translation API, rather than a chat-completion API.

## Set up

1. Obtain a key from a **DeepL API Free or API Pro** account. A normal DeepL translator subscription is not an API subscription.
2. Open LoopCAT's AI provider settings and select **DeepL API Free** or **DeepL API Pro** to match the key's account. Free keys end in `:fx`.
3. Enter the API key. The presets select `https://api-free.deepl.com` or `https://api.deepl.com` respectively; LoopCAT does not switch hosts silently.
4. Choose a translation mode and the project's source and target languages, then use **Test connection**.

The connection test requests `/v2/usage`; it checks access without sending text for translation or consuming translation characters. Successful access does not guarantee remaining quota or that a later translation request will succeed.

DeepL requires the desktop application because its API rejects direct browser requests. LoopCAT sends requests through its desktop transport. Saved credentials use protected storage when available; a key can also be used for the current session.

## Translation settings and scope

- `latency_optimized` (default): favors response speed.
- `quality_optimized`: favors translation quality.
- `prefer_quality_optimized`: accepted as a legacy value; DeepL currently treats it like `quality_optimized`.

These are translation modes, not downloadable model names. Generic English (`EN`) defaults to US English; generic Portuguese (`PT`) defaults to European Portuguese. Choose an explicit supported variant, such as `EN-GB`, `PT-BR`, `FR-CA`, or `ZH-HANT`, when needed. Source autodetection omits the API's `source_lang` field.

When nearby context is enabled, LoopCAT includes up to four nearby source segments as DeepL context. Context is not translated or counted as translated characters, but still contributes to the request size. Detected protected tags and placeholders are encoded for XML handling and restored after translation; damaged or missing placeholders cause the result to be rejected.

This integration supports translation only. AI review, arbitrary prompts, temperature, chat-based editing commands, and LoopCAT glossary or translation-memory integration are not DeepL translation settings. It does not create DeepL glossaries or upload translation memories. A separate DeepL Write integration is not included.

## Troubleshooting

- **Missing key:** enter a DeepL API key before testing or translating.
- **Authorization rejected (403):** check the key, Free/Pro preset, and the key's endpoint permissions.
- **Quota exceeded (456):** check the account allowance, cost-control settings, and key-specific limits. Repeating the request does not resolve an exhausted quota.
- **Request too large (413):** reduce the source segment or context. DeepL limits requests to 128 KiB, measured as UTF-8 bytes.
- **Rate limit or temporary service error (429/529/5xx):** wait before retrying.
- **Browser restriction:** use LoopCAT Desktop. Changing browser security settings is not required.

Regional enterprise endpoints, document translation, glossary management, and DeepL Write are outside this integration's scope.

## API references

Requirements checked against DeepL's official documentation on 10 December 2026:

- [Access and authentication](https://developers.deepl.com/docs/getting-started/auth): account endpoints and `DeepL-Auth-Key` authorization.
- [Translate text](https://developers.deepl.com/api-reference/translate/request-translation): JSON request fields, context, and translation responses.
- [Check usage and limits](https://developers.deepl.com/api-reference/usage-and-quota/check-usage-and-limits): connection-check endpoint.
- [Understanding model types](https://developers.deepl.com/docs/translate/understanding-model-types): current mode behavior.
- [Official Node SDK language types](https://github.com/DeepL/deepl-node/blob/main/src/types.ts): language variants and generic English/Portuguese defaults.
- [Translating XML](https://developers.deepl.com/docs/translate/translating-xml) and [placeholder tags](https://developers.deepl.com/docs/learning-how-tos/examples-and-guides/placeholder-tags): protecting markup and placeholders.
- [CORS requests](https://developers.deepl.com/docs/best-practices/cors-requests): desktop/backend transport requirement.
- [Usage limits](https://developers.deepl.com/docs/resources/usage-limits) and [error handling](https://developers.deepl.com/docs/best-practices/error-handling): request limits and status codes.
