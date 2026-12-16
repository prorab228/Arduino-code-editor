# Редактор кода КонтрКОД

Самостоятельный редактор Arduino-кода: подсветка синтаксиса, нумерация строк,
автозакрытие скобок, автодополнение, проверка ошибок, навигация по ним,
включаемые ошибки/нижняя строка и внешняя подсветка строки.
Не зависит от `appContext`, `Dialog`, `platform` и конкретных `id` элементов.

![Анимированное превью редактора кода](CodeEditorPreview.gif)

## Состав

```text
index.html                   автономная демонстрация
CodeEditorPreview.gif        анимированное превью редактора
demo.css                     стили демонстрационной страницы
code-editor.css              стили редактора и его тёмная/светлая темы
LICENSE                      MIT
src/
    index.js                 публичные экспорты
    codeEditor.js            CodeEditor и CodeEditor.mount()
    autocompleteManager.js   подсказки, включая библиотеки Arduino
    autoBracketHandler.js    автозакрытие скобок
    coreArduinoProvider.js   подсказки по API Arduino
    userCodeProvider.js      подсказки по коду пользователя
    EnhancedDynamicLibraryProvider.js
    libraryParser.js         сканирование библиотек через адаптер хоста
    ErrorChecker.js          проверки кода
    ErrorHighlighter.js      маркеры, подсказки и статусная строка
    errorSyntaxChecks.js
    errorAnalysisChecks.js
    tabManager.js
    codeText.js
  vendor/highlight/          highlight.js 11.7.0 и грамматика Arduino
```

## Быстрое подключение

Подключите стили, highlight.js и создайте редактор в контейнере:

```html
<link rel="stylesheet" href="code-editor.css">
<script src="vendor/highlight/highlight.min.js"></script>
<script src="vendor/highlight/arduino.min.js"></script>

<div id="editorHost"></div>

<script type="module">
    import { CodeEditor } from './src/index.js';

    const editor = CodeEditor.mount(document.getElementById('editorHost'), {
        value: 'void setup() {\n  pinMode(13, OUTPUT);\n}\n'
    });
</script>
```

Если библиотека лежит в `kontrLibs/code-editor`, к этим путям добавляется
префикс `kontrLibs/code-editor/`.

`CodeEditor.mount()` сам создаёт `textarea`, слой подсветки, номера строк и
статусную строку и сразу инициализирует редактор. Высота контейнера
`#editorHost` задаётся стилями хоста.

Если разметка уже есть, передайте элементы напрямую:

```js
import { CodeEditor } from './src/index.js';

const editor = new CodeEditor({
    editor: document.getElementById('codeEditor'),       // textarea
    preview: document.getElementById('codeEditorPreview'),
    statusBar: document.getElementById('error-status-bar')
});

editor.init();
editor.setValue('void setup() {}');
```

## Основные опции

| Опция | Назначение |
| --- | --- |
| `value` / `initialValue` | Начальный текст. |
| `editor`, `preview`, `statusBar` | Готовые DOM-элементы. `statusBar: false` не создаёт статусную строку. |
| `showErrors` | Показывать маркеры и подсказки ошибок. По умолчанию `true`. |
| `showStatusBar` | Показывать нижнюю строку. По умолчанию `true`. |
| `language` | Язык highlight.js, по умолчанию `arduino`. |
| `highlight(code, language)` | Собственная функция подсветки вместо глобального `hljs`. |
| `alert(html, title)` | Диалог для справки по ошибкам. Если не задан, используется `alert()`. |
| `platform`, `capabilities` | Адаптер платформы хоста для сканирования библиотек Arduino. Необязательно. |
| `resolveProjectPath()` | Путь проекта для поиска библиотек. Необязательно. |
| `autoBrackets` | `false` отключает автозакрытие скобок. |

## API

- `init()` — инициализация; повторный вызов безопасен.
- `setValue(code)`, `getValue()` — работа с текстом.
- `refresh()` — пересчитать подсветку, номера строк и проверки.
- `focus()` — передать фокус в редактор.
- `forceErrorCheck()`, `clearErrors()` — управление проверкой ошибок.
- `setShowErrors(visible)` — включить/выключить маркеры и подсказки ошибок.
- `setShowStatusBar(visible)` — включить/выключить нижнюю строку.
- `setHighlightedLine(line, { reveal = true })` — подсветить строку извне.
- `clearHighlightedLine()`, `getHighlightedLine()` — снять/получить подсветку строки.
- `showErrorHelp()` — показать справку по навигации.
- `destroy()` — снять обработчики и удалить созданные библиотекой элементы.
- `CodeEditor.mount(container, options)` — создать редактор вместе с разметкой.
- `AutoBracketHandler` экспортируется отдельно, если нужно использовать
  автозакрытие скобок без редактора.

## Ошибки и нижняя строка

Обе настройки можно задать при создании и менять во время работы:

```js
const editor = CodeEditor.mount(host, {
    showErrors: true,
    showStatusBar: true
});

editor.setShowErrors(false);     // скрыть маркеры и подсказки ошибок
editor.setShowStatusBar(false);  // скрыть нижнюю строку
```

`showErrors` управляет маркерами и всплывающими подсказками. Подсчёт ошибок
для нижней строки продолжает работать, если она видима. `showStatusBar`
скрывает только нижнюю строку. Если `statusBar: false`, элемента строки нет
вообще, и `setShowStatusBar(true)` не сможет его вернуть.

## Подсветка строки извне

Для симулятора и других хостов доступна внешняя подсветка строки (нумерация с 1):

```js
editor.setHighlightedLine(12);              // подсветить и прокрутить к строке
editor.setHighlightedLine(12, { reveal: false }); // только подсветить
editor.clearHighlightedLine();
```

Метод возвращает `false`, если строка меньше 1 или больше числа строк в коде.
Подсветка сохраняется до `clearHighlightedLine()`, `setValue()` или изменения
текста через API. При редактировании текста вызывающий код должен сам снять
или обновить строку — так симулятор может сбрасывать подсветку исполняемой
строки при правке кода.

Для этой подсветки используются:
- слой `.code-editor-active-line` в области кода;
- класс `.line-number.active-line` в нумерации;
- переменные `--code-highlight-bg` и `--code-highlight-border`.

## Темы и платформа

CSS использует переменные `--code-bg`, `--code-text`, `--border-primary`,
`--bg-surface` и другие переменные хоста, подставляя значения по умолчанию.
Светлая тема включается классом `.light-theme` на `body` или любом предке
`.code-editor-wrapper`. Статическое оформление целиком находится в CSS;
скрипты задают только динамическую геометрию (позиции маркеров, подсказок и
подсветки строки) через CSS-переменные.

Для подсказок по установленным библиотекам Arduino передайте адаптер платформы:

```js
const editor = new CodeEditor({
    editor,
    platform,
    capabilities,
    resolveProjectPath: () => app.projectPath
});
```

Адаптер должен уметь `platform.invoke('get-libraries-path')`,
`platform.invoke('scan-libraries', path)` и
`platform.invoke('parse-library', { libraryName, librariesPath })` при
`capabilities.libraryScan === true`. Без адаптера редактор работает, но
подсказки ограничены встроенным API Arduino и кодом пользователя.

## Демонстрация

Откройте `index.html` через любой статический сервер из корня библиотеки.
В составе КонтрКОД также работает основной dev-server:

```bash
npm run dev
# открыть http://127.0.0.1:5500/kontrLibs/code-editor/
```

В демонстрации подключаются только файлы библиотеки, без модулей приложения.
На странице есть переключатели ошибок и нижней строки, а также ручная подсветка
заданной строки.

## Интеграция в КонтрКОД

Основной редактор создаёт `CodeEditor` в `js/boot.js` и передаёт ему элементы
из `index.html`, адаптер `js/platform/index.js` и `Dialog.alert` как обработчик
справки. UI-контроллер работает с экземпляром через `app.codeEditor`.

Для будущей интеграции в симулятор достаточно скопировать папку
`kontrLibs/code-editor/` (вместе с `vendor/highlight/`) и использовать
`CodeEditor.mount()` в контейнере модального окна. Если симулятор запускается
собственным dev-server с корнем `simulator/`, библиотека должна находиться
внутри этого корня либо сервер должен отдавать путь `../kontrLibs`.

## Лицензия и сторонние компоненты

Код библиотеки распространяется по лицензии MIT — текст в [LICENSE](LICENSE).
В `vendor/highlight/` включён highlight.js 11.7.0 под BSD-3-Clause; текст
лицензии — `vendor/highlight/LICENSE`.
