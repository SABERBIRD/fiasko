# Import, export and prompt buttons

Offer paste, UTF-8 TXT and versioned JSON. Preview parsed questions, warnings, type, key and weight. Keep invalid rows editable with line numbers. Detect duplicates by normalized prompt and options, show possible matches and let the teacher decide. Apply folder, tags and weight in bulk. Commit only confirmed items. Render as plain text.

## TXT v1

Write each marker at the start of a line: # for a folder path separated by /, @ for comma-separated tags, ? for the prompt, + for a correct and - for an incorrect option, ~ alone for a written response, = left = right for a matching pair (= = right for an extra right item without a pair), > for a sequence step in the right order, and * for an optional positive weight after the prompt. Folder and tags persist until replaced. Weight resets to 1 per question. One Markdown code fence around the text is removed.

The prompts for AI ask for exactly this format, but the reader is forgiving, because teachers paste text from many places (agreed with the owner on 20 December 2026). It never rejects the whole paste:

- A space after a marker is optional, and any number of blank lines may appear anywhere.
- A new ? line starts a new question even without a blank line before it.
- A line without a marker continues the prompt. After options, it continues the last option, or starts a new question after a blank line.
- Common AI formats are understood: numbered questions ("1. …"), lettered options ("A) …", "Б. …") with a line "ANSWER: A" or "Відповідь: Б", bullets and dashes (•, –, —) as incorrect options, ✓ as a correct option, a comma as the decimal sign in a weight and Markdown bold.
- Small problems are fixed and listed as notes on the question: a repeated option is dropped, text after ~ is dropped, ~ is ignored when the question has options, an invalid weight is ignored.
- A question gets an error only when it needs the teacher: no prompt, fewer than two options without ~, or no correct option. The question is still returned so the editor can show it for fixing.

```text
# Історія України / Козацтво
@ 9 клас, Повторення
? У якому році почалося повстання під проводом Богдана Хмельницького?
* 1
- 1647
+ 1648
- 1649

? Оберіть гетьманів України.
+ Богдан Хмельницький
+ Іван Мазепа
- Ярослав Мудрий

? Поясніть дві причини повстання.
* 3
~

? Установіть відповідність між діячем і подією.
* 4
= Богдан Хмельницький = Зборівський договір
= Іван Мазепа = Полтавська битва
= Петро Дорошенко = Чигиринські походи
= Іван Виговський = Гадяцький договір
= = Переяславська рада

? Розташуйте події в хронологічній послідовності.
* 4
> Зборівський договір
> Переяславська рада
> Гадяцький договір
> Полтавська битва
```

## JSON v1 example

```json
{"version":1,"questions":[{"folder":["Історія України","Козацтво"],"tags":["9 клас"],"prompt":"Оберіть гетьманів України.","type":"multiple","weight":1,"options":[{"id":"a","text":"Іван Мазепа"},{"id":"b","text":"Богдан Хмельницький"},{"id":"c","text":"Ярослав Мудрий"}],"correct":["a","b"]}]}
```

Types are single, multiple, written, match and order. Written items use empty options and correct arrays. Match items list the left items and then the right items with "side":"right"; correct holds pairs "left id:right id". Order items list the steps in the right order; correct holds "place:step id" (1-based), for example ["1:a","2:b","3:c"]. Both earn partial points: each right pair or step in its place earns its share of the weight. Check referenced IDs, type and key cardinality. Generate new internal question IDs on import. Preserve option mapping. Reject unsupported versions with a readable error.

## Two copy buttons

Fill teacher parameters, concatenate the selected instruction and the common suffix below, then copy in one action. Teachers attach sources in their chosen chat. No automatic transfer to AI services. A fenced block encourages a copy button where supported. Provide manual selection fallback.

### Створити питання за джерелами

> Використай лише додані мною джерела. Створи для {клас} за темою «{тема}» {одна} питань з однією правильною відповіддю, {кілька} з кількома та {письмові} письмових. Категорія — {категорія}. Теги — {теги}. Перевір правильність ключів за джерелами. Якщо матеріалу бракує, попроси уточнення до генерації. Не вигадуй фактів.

### Перетворити готові питання

> Переформатуй мої готові питання. Збережи формулювання, порядок, варіанти, правильні відповіді, категорії, теги й вагу. Не розв’язуй завдання самостійно. Якщо ключі відсутні для питань із вибором або є неоднозначність, спершу запитай уточнення.

### Shared suffix

> Готовий результат поверни одним блоком коду Markdown із позначкою text, без пояснень довкола. Кожне поле пиши з нового рядка. На початку вкажи # Категорія / Підкатегорія та окремо @ тег1, тег2. Починай питання з ? і пробілу. За потреби наступним рядком вкажи * 2 для ваги 2, стандартна вага 1. Перед правильним варіантом став + і пробіл, перед неправильним став - і пробіл. Для одиничного вибору один плюс, для множинного щонайменше два. Для письмового питання постав окремим рядком лише ~ без варіантів і відповіді. Для питання на відповідність пиши кожну пару окремим рядком: = ліворуч = праворуч; зайвий варіант праворуч без пари пиши як = = варіант. Для питання на послідовність пиши кожен крок окремим рядком з > у правильному порядку. Між питаннями залишай порожній рядок. Не нумеруй питання й варіанти.

## Exports

Allow copying prompts only, prompts with options, teacher keys explicitly included, or the exact ordered variant received by a learner without their identity or answers. Support TXT and lossless JSON for the bank and selected questions. Default external-AI copy excludes keys, learner work and identifiers. Teacher-only results CSV must escape delimiters, quotes, newlines and spreadsheet formulas.

## Local 0.2 behavior

TXT without a folder starts in Без категорії. A bare @ clears inherited tags. The preview reports source lines and allows corrections in the original text. Changing the source or bulk fields invalidates the preview. Duplicate checks normalize Unicode, case and whitespace and ignore option order. Matching questions remain selectable. JSON preserves multiline content, option IDs and keys. TXT uses fresh positional option IDs. Use JSON for folder names containing a slash, tags containing commas, multiline values or weights requiring exponential notation.

The build reads the two quoted instructions and shared suffix above directly into the teacher UI. Clipboard failure leaves the text selected for manual copying. Ordered preview copies omit keys. Actual learner variants and results exports depend on later classroom and dashboard milestones.

## Results CSV (0.5)

Результати exports the selected run as UTF-8 CSV with a byte order mark, comma separators and CRLF records. Every field is quoted with embedded quotes doubled. Potential spreadsheet formula prefixes are neutralized with a leading apostrophe. Rows include the learner, state, attempt number, counts, earned and possible points, assessed weight, percentage, scale, recommendation and optional teacher grade. Active attempts have empty score columns. The file contains personal results. Keep it in teacher-controlled storage. Answer content, keys, browser codes and tokens are excluded.

## JSON v2 with images

Text-only selections keep the v1 JSON and TXT formats. For illustrated selections use JSON with numeric version 2, the questions array and an assets object. Add media and alt strings to each illustrated prompt or option. The media value is the lowercase SHA-256 hex digest of the UTF-8 bytes of the canonical padded Base64 string. The matching assets entry maps that digest to the string without a data URL prefix. Repeated uses share one entry and may have different descriptions. External URLs are unsupported.

Use the editor to prepare PNGs. The server checks the digest, PNG signature, chunk checksums and scanline bounds. It accepts non-interlaced 8-bit RGB or RGBA up to 1600 × 1600 and 256 KiB per file. Preview validates before confirmation. Only referenced images from confirmed rows are stored. Split large imports into batches of at most 64 images, 1,800,000 UTF-8 bytes of normalized record data and 8,388,608 UTF-16 units per request including JSON escaping. The exporter leaves room for request overhead. Clipboard text includes descriptions in brackets. TXT download is unavailable for illustrated selections.
