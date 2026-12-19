# Import, export and prompt buttons

Offer paste, UTF-8 TXT and versioned JSON. Preview parsed questions, warnings, type, key and weight. Keep invalid rows editable with line numbers. Detect duplicates by normalized prompt and options, show possible matches and let the teacher decide. Apply folder, tags and weight in bulk. Commit only confirmed items. Render as plain text.

## TXT v1

One record per blank-line-separated block. Folder and tags persist until replaced. Weight resets to 1 per question. Each marker starts a line. Use # for a folder path separated by /, @ for comma-separated tags, ? for the prompt, + for correct and - for incorrect options, ~ alone for written response and * for optional positive decimal weight after the prompt. One line per value. Strip one surrounding Markdown code fence if present. Reject unknown markers, missing keys, repeated options, mixed written and choice syntax or empty prompts. Use JSON for multiline content.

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
```

## JSON v1 example

```json
{"version":1,"questions":[{"folder":["Історія України","Козацтво"],"tags":["9 клас"],"prompt":"Оберіть гетьманів України.","type":"multiple","weight":1,"options":[{"id":"a","text":"Іван Мазепа"},{"id":"b","text":"Богдан Хмельницький"},{"id":"c","text":"Ярослав Мудрий"}],"correct":["a","b"]}]}
```

Types are single, multiple and written. Written items use empty options and correct arrays. Check referenced IDs, type and key cardinality. Generate new internal question IDs on import. Preserve option mapping. Reject unsupported versions with a readable error.

## Two copy buttons

Fill teacher parameters, concatenate the selected instruction and the common suffix below, then copy in one action. Teachers attach sources in their chosen chat. No automatic transfer to AI services. A fenced block encourages a copy button where supported. Provide manual selection fallback.

### Створити питання за джерелами

> Використай лише додані мною джерела. Створи для {клас} за темою «{тема}» {одна} питань з однією правильною відповіддю, {кілька} з кількома та {письмові} письмових. Категорія — {категорія}. Теги — {теги}. Перевір правильність ключів за джерелами. Якщо матеріалу бракує, попроси уточнення до генерації. Не вигадуй фактів.

### Перетворити готові питання

> Переформатуй мої готові питання. Збережи формулювання, порядок, варіанти, правильні відповіді, категорії, теги й вагу. Не розв’язуй завдання самостійно. Якщо ключі відсутні для питань із вибором або є неоднозначність, спершу запитай уточнення.

### Shared suffix

> Готовий результат поверни одним блоком коду Markdown із позначкою text, без пояснень довкола. Кожне поле пиши з нового рядка. На початку вкажи # Категорія / Підкатегорія та окремо @ тег1, тег2. Починай питання з ? і пробілу. За потреби наступним рядком вкажи * 2 для ваги 2, стандартна вага 1. Перед правильним варіантом став + і пробіл, перед неправильним став - і пробіл. Для одиничного вибору один плюс, для множинного щонайменше два. Для письмового питання постав окремим рядком лише ~ без варіантів і відповіді. Між питаннями залишай порожній рядок. Не нумеруй питання й варіанти.

## Exports

Allow copying prompts only, prompts with options, teacher keys explicitly included, or the exact ordered variant received by a learner without their identity or answers. Support TXT and lossless JSON for the bank and selected questions. Default external-AI copy excludes keys, learner work and identifiers. Teacher-only results CSV must escape delimiters, quotes, newlines and spreadsheet formulas.
