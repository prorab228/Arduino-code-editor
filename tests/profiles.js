import {
    CodeEditor,
    getLanguageProfile,
    listLanguageProfiles,
    loadLanguage,
    loadLanguages,
    hasLanguageProfile
} from '../src/index.js';
import { checkMicroPythonSyntax } from '../src/languages/micropythonSyntax.js';

const tests = [];
const cleanups = [];
const resultsEl = document.getElementById('results');
const summaryEl = document.getElementById('summary');
const fixtures = document.getElementById('fixtures');
const state = { done: false, passed: 0, failed: 0, tests: [] };
window.__profileTestResults = state;

const test = (name, fn) => tests.push({ name, fn });
const assert = (condition, message) => {
    if (!condition) throw new Error(message || 'Условие не выполнено');
};
const equal = (actual, expected, message) => {
    if (actual !== expected) {
        throw new Error(`${message || 'Значения не равны'}: ожидалось ${JSON.stringify(expected)}, получено ${JSON.stringify(actual)}`);
    }
};
const includes = (list, value, message) => {
    if (!list.includes(value)) {
        throw new Error(`${message || 'Значение не найдено'}: ${JSON.stringify(value)} в ${JSON.stringify(list)}`);
    }
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function mount(language, value, extra = {}) {
    const host = document.createElement('div');
    fixtures.appendChild(host);
    cleanups.push(() => host.remove());

    const editor = CodeEditor.mount(host, { language, value, ...extra });
    cleanups.push(() => editor.destroy());

    const loader = editor.autocomplete?.completion?.completionProvider?.loadPromise;
    if (loader) await loader;
    await sleep(0);
    return { editor, host };
}

function completionFor(editor, code) {
    editor.setValue(code);
    editor.editor.setSelectionRange(code.length, code.length);
    editor.autocomplete.check(code, editor.editor);
    return editor.autocomplete.currentSuggestions;
}

function labels(suggestions) {
    return suggestions.map((suggestion) => suggestion.matchText);
}

function applySuggestion(editor, code, label) {
    const suggestions = completionFor(editor, code);
    const suggestion = suggestions.find((item) => item.matchText === label);
    assert(suggestion, `Нет подсказки ${label} для ${JSON.stringify(code)}`);
    editor.autocomplete.applySuggestion(suggestion, editor.autocomplete.getCurrentWord());
    return {
        value: editor.getValue(),
        caret: editor.editor.selectionStart
    };
}

function press(editor, key, options = {}) {
    const event = new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
        ...options
    });
    editor.editor.dispatchEvent(event);
    return event;
}

const VALID_MICROPYTHON = [
    'from machine import Pin',
    'import time',
    '',
    'led = Pin(2, Pin.OUT)',
    '',
    '# Комментарий: if x: скобка ( не считается кодом',
    'text = """',
    'if this is text ( [',
    '"""',
    'raw = r"\\d+"',
    'data = {"a": 1, "b": [2, 3]}',
    'items = data["b"][0:2]',
    '',
    'def blink(times, delay_ms=200):',
    '    for _ in range(times):',
    '        led.value(1)',
    '        time.sleep_ms(delay_ms)',
    '        led.value(0)',
    '        time.sleep_ms(delay_ms)',
    '',
    'blink(3)',
    ''
].join('\n');

test('Реестр: Arduino и MicroPython — явные встроенные профили', () => {
    const profiles = listLanguageProfiles();
    includes(profiles.map((profile) => profile.id), 'arduino');
    includes(profiles.map((profile) => profile.id), 'micropython');

    const arduino = getLanguageProfile('arduino');
    equal(arduino.highlightLanguage, 'arduino');
    equal(arduino.defaultIndentSize, 2);

    const microPython = getLanguageProfile('micropython');
    equal(microPython.highlightLanguage, 'python');
    equal(microPython.defaultIndentSize, 4);

    const fallback = getLanguageProfile('python');
    equal(fallback.highlightOnly, true);
    equal(fallback.createFormatter(), null);

    let missingProfileError = null;
    try {
        getLanguageProfile('profile-that-is-not-loaded');
    } catch (error) {
        missingProfileError = error;
    }
    assert(missingProfileError && /не загружен/.test(missingProfileError.message));
});

test('Структурная диагностика MicroPython не путает код со строками и комментариями', () => {
    equal(checkMicroPythonSyntax(VALID_MICROPYTHON).errors.length, 0);
    equal(checkMicroPythonSyntax('# if x\nname = "if x"\n').errors.length, 0);
    equal(checkMicroPythonSyntax('if (\n    x and y\n):\n    pass\n').errors.length, 0);

    const invalid = checkMicroPythonSyntax('if True\n    print((1)\n');
    equal(invalid.errors.length, 2);
    assert(invalid.errors.some((issue) => issue.line === 1 && /двоеточие/.test(issue.message)));
    assert(invalid.errors.some((issue) => issue.line === 2 && /Незакрытая скобка/.test(issue.message)));
    assert(checkMicroPythonSyntax('name = "broken\n').errors.some((issue) => /Незакрытая строка/.test(issue.message)));
    assert(checkMicroPythonSyntax('text = """broken\n').errors.some((issue) => /тройная строка/.test(issue.message)));
});

test('MicroPython: профиль, подсветка и отсутствие Arduino-ошибок', async () => {
    const { editor } = await mount('micropython', VALID_MICROPYTHON);
    equal(editor.language, 'micropython');
    equal(editor.languageProfile.id, 'micropython');
    equal(editor.highlightLanguage, 'python');
    equal(editor.indentSize, 4);
    equal(editor.tabManager.constructor.name, 'IndentationEditingStrategy');
    equal(editor.formatter, null);
    assert(editor.preview.querySelector('.hljs-keyword'), 'Нет подсветки ключевых слов');
    equal(
        editor.multiCursor.getExtraIndent({
            textBeforeCursor: 'if ready:',
            linePrefix: 'if ready:',
            indentString: editor.multiCursor.indentString
        }),
        '    '
    );
    equal(
        editor.multiCursor.getExtraIndent({
            textBeforeCursor: 'print("x:")',
            linePrefix: 'print("x:")',
            indentString: editor.multiCursor.indentString
        }),
        ''
    );
    editor.setValue('if ready:');
    equal(editor.multiCursor._enterText(9), '\n    ');
    editor.setValue(VALID_MICROPYTHON);

    editor.forceErrorCheck();
    equal(editor.errorHighlighter.currentIssues.length, 0, 'Корректный MicroPython не должен иметь встроенных ошибок');
    const names = editor.autocomplete.providers.map((provider) => provider.constructor.name);
    assert(!names.includes('CoreArduinoProvider'));
    assert(!names.includes('UserCodeProvider'));
    assert(!names.includes('EnhancedDynamicLibraryProvider'));

    const formatButton = editor.wrapper.querySelector('[data-action="format"]');
    equal(formatButton.disabled, true);
    equal(editor.format(), false);
    equal(editor.getValue(), VALID_MICROPYTHON);
});

test('MicroPython: встроенная диагностика показывает найденные ошибки и снимает их', async () => {
    const { editor } = await mount('micropython', 'if True\n    print((1)\n');
    editor.forceErrorCheck();
    const messages = editor.errorHighlighter.currentIssues.map((issue) => issue.message);
    assert(messages.some((message) => /двоеточие/.test(message)));
    assert(messages.some((message) => /Незакрытая скобка/.test(message)));

    editor.setValue(VALID_MICROPYTHON);
    editor.forceErrorCheck();
    equal(editor.errorHighlighter.currentIssues.length, 0);
});

test('MicroPython: контекстные подсказки модулей, импорта и пользовательского кода', async () => {
    const { editor } = await mount('micropython', '');

    includes(labels(completionFor(editor, 'pri')), 'print');
    includes(labels(completionFor(editor, 'import mac')), 'machine');
    includes(labels(completionFor(editor, 'import ')), 'machine');
    includes(labels(completionFor(editor, 'from mac')), 'machine');
    includes(labels(completionFor(editor, 'from machine import P')), 'Pin');
    includes(labels(completionFor(editor, 'from time import sle')), 'sleep_ms');
    includes(labels(completionFor(editor, 'from machine import ')), 'I2C');

    const dot = completionFor(editor, 'from machine import Pin\nled = Pin(2, Pin.OUT)\nled.');
    includes(labels(dot), 'value');
    includes(labels(completionFor(editor, 'machine.')), 'Pin');
    includes(labels(completionFor(editor, 'Pin.')), 'OUT');

    includes(labels(completionFor(editor, 'def measure_value(sensor):\n    return sensor\n\nmeas')), 'measure_value');
    const led = completionFor(editor, 'def read_led():\n    led = Pin(2, Pin.OUT)\n    return led\n\nled.');
    includes(labels(led), 'value');
    equal(completionFor(editor, '# def fake_name():').length, 0);
});

test('MicroPython: подсказки не появляются в строках и не предлагают Arduino API', async () => {
    const { editor } = await mount('micropython', '');
    equal(completionFor(editor, 'print("pri').length, 0);
    equal(completionFor(editor, '# pri').length, 0);
    assert(!labels(completionFor(editor, 'pin')).includes('pinMode'));
    assert(!labels(completionFor(editor, 'Serial.')).includes('.begin'));
    const includeSuggestions = completionFor(editor, '#include <');
    assert(!includeSuggestions.some((suggestion) => suggestion.type === 'include'));
});

test('MicroPython: подсказка корректно заменяет набранный фрагмент', async () => {
    const { editor } = await mount('micropython', '');

    let applied = applySuggestion(editor, 'pri', 'print');
    equal(applied.value, 'print()');
    equal(applied.caret, 6);

    applied = applySuggestion(editor, 'import mac', 'machine');
    equal(applied.value, 'import machine');

    applied = applySuggestion(editor, 'import ', 'machine');
    equal(applied.value, 'import machine');

    applied = applySuggestion(editor, 'from machine import P', 'Pin');
    equal(applied.value, 'from machine import Pin');

    applied = applySuggestion(editor, 'from machine import ', 'Pin');
    equal(applied.value, 'from machine import Pin');

    const ledCode = 'from machine import Pin\nled = Pin(2, Pin.OUT)\nled.';
    applied = applySuggestion(editor, ledCode, 'value');
    equal(applied.value, `${ledCode}value()`);
    equal(applied.caret, applied.value.length - 1);
});

test('MicroPython: пользовательские customCompletions остаются доступны', async () => {
    const { editor } = await mount('micropython', '', {
        customCompletions: [{
            label: 'led_on',
            detail: 'Пользовательская подсказка хоста',
            insertText: 'led.on()'
        }]
    });
    includes(labels(completionFor(editor, 'led_')), 'led_on');
    const applied = applySuggestion(editor, 'led_', 'led_on');
    equal(applied.value, 'led.on()');
});

test('MicroPython: свои сниппеты, без Arduino-шаблонов', async () => {
    const { editor } = await mount('micropython', '');
    const snippets = editor.autocomplete.completion.completionProvider.snippets;
    const prefixes = snippets.map((snippet) => snippet.prefix);
    for (const prefix of ['def', 'class', 'if', 'for', 'while', 'try', 'pin']) {
        includes(prefixes, prefix);
    }
    assert(!prefixes.includes('setup'));
    assert(!prefixes.includes('serial'));

    editor.setValue('for');
    editor.editor.setSelectionRange(3, 3);
    editor.autocomplete.check('for', editor.editor);
    press(editor, 'Tab');
    equal(editor.getValue(), 'for item in iterable:\n    ');
});

test('MicroPython: Enter после двоеточия, Tab, Shift+Tab и скобки', async () => {
    const { editor } = await mount('micropython', '');

    editor.setValue('if ready:');
    editor.editor.setSelectionRange(9, 9);
    press(editor, 'Enter');
    equal(editor.getValue(), 'if ready:\n    ');

    editor.setValue('if ready: # комментарий');
    const commentLength = editor.getValue().length;
    editor.editor.setSelectionRange(commentLength, commentLength);
    press(editor, 'Enter');
    equal(editor.getValue(), 'if ready: # комментарий\n    ');

    editor.setValue('x');
    editor.editor.setSelectionRange(1, 1);
    press(editor, 'Tab');
    equal(editor.getValue(), 'x    ');

    editor.setValue('    a\n    b');
    editor.editor.setSelectionRange(0, editor.getValue().length);
    press(editor, 'Tab', { shiftKey: true });
    equal(editor.getValue(), 'a\nb');

    editor.setValue('');
    editor.editor.value = '(';
    editor.editor.setSelectionRange(1, 1);
    editor.editor.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        data: '(',
        inputType: 'insertText'
    }));
    equal(editor.getValue(), '()');
    equal(editor.editor.selectionStart, 1);

    editor.setValue('');
    editor.editor.value = '`';
    editor.editor.setSelectionRange(1, 1);
    editor.editor.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        data: '`',
        inputType: 'insertText'
    }));
    equal(editor.getValue(), '`', 'В Python обратные кавычки не должны автозакрываться');

    editor.setValue('');
    editor.editor.value = '"';
    editor.editor.setSelectionRange(1, 1);
    editor.editor.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        data: '"',
        inputType: 'insertText'
    }));
    equal(editor.getValue(), '"', 'Кавычка не должна мешать вводу тройной строки');
});

test('Tab без выделения добавляет отступ и не выделяет строку в Arduino и MicroPython', async () => {
    for (const language of ['arduino', 'micropython']) {
        const { editor } = await mount(language, '');
        const indent = ' '.repeat(editor.indentSize);

        editor.setValue('int x = 1;');
        editor.editor.setSelectionRange(3, 3);
        press(editor, 'Tab');
        equal(editor.getValue(), `int${indent} x = 1;`, `${language}: Tab должен вставить отступ в позицию каретки`);
        equal(editor.editor.selectionStart, 3 + indent.length);
        equal(editor.editor.selectionEnd, 3 + indent.length, `${language}: Tab не должен создавать выделение`);

        editor.setValue('a\nb\nc');
        editor.editor.setSelectionRange(0, 3);
        press(editor, 'Tab');
        equal(editor.getValue(), `${indent}a\n${indent}b\nc`);
        assert(
            editor.editor.selectionStart < editor.editor.selectionEnd,
            `${language}: выделенные строки должны оставаться выделенными после Tab`
        );
    }
});

test('MicroPython: внешние ошибки работают независимо от встроенной проверки', async () => {
    const { editor } = await mount('micropython', VALID_MICROPYTHON);
    editor.forceErrorCheck();
    equal(editor.errorHighlighter.currentIssues.length, 0);

    const accepted = editor.setExternalErrors([
        { line: 4, column: 6, message: 'NameError: name led is not defined', severity: 'error' }
    ], { source: 'micropython-runner', type: 'runtime' });
    equal(accepted, 1);
    assert(editor.errorHighlighter.currentIssues.some((issue) =>
        issue.message.includes('NameError')
    ));
    editor.clearExternalErrors('micropython-runner');
    equal(editor.errorHighlighter.currentIssues.length, 0);
});

test('Резервный профиль: только подсветка, без C++-форматтера и Arduino-проверок', async () => {
    const { editor } = await mount('python', 'def f():\n    return "x"\n');
    equal(editor.languageProfile.highlightOnly, true);
    equal(editor.formatter, null);
    assert(editor.preview.querySelector('.hljs-keyword'));
    editor.forceErrorCheck();
    equal(editor.errorHighlighter.currentIssues.length, 0);
    assert(!editor.autocomplete.providers.some((provider) => provider.constructor.name === 'CoreArduinoProvider'));
    equal(editor.format(), false);
});

test('Новый язык подключается только файлами JSON, без правок ядра', async () => {
    equal(hasLanguageProfile('minilang'), false);
    const loaded = await loadLanguages(new URL('./fixtures/index.json', import.meta.url));
    assert(loaded.some((profile) => profile.id === 'minilang'));
    equal(hasLanguageProfile('minilang'), true);

    const { editor } = await mount('minilang', 'let answer = 42\n');
    equal(editor.languageProfile.id, 'minilang');
    equal(editor.highlightLanguage, 'javascript');
    equal(editor.indentSize, 2);
    equal(editor.formatter, null);
    assert(editor.preview.querySelector('.hljs-keyword'), 'MiniLang должен подсвечиваться грамматикой javascript');
    includes(editor.autocomplete.providers.map((provider) => provider.constructor.name), 'CatalogCompletionProvider');

    includes(labels(completionFor(editor, 'le')), 'let');
    includes(labels(completionFor(editor, 'log')), 'log');
    includes(labels(completionFor(editor, 'math.')), 'sqrt');
    includes(labels(completionFor(editor, 'math.')), 'pi');

    let applied = applySuggestion(editor, 'log', 'log');
    equal(applied.value, 'log()');
    equal(applied.caret, 4);

    editor.setValue('fn');
    editor.editor.setSelectionRange(2, 2);
    editor.autocomplete.check('fn', editor.editor);
    press(editor, 'Tab');
    assert(editor.getValue().startsWith('func name(args) {'), 'Сниппет из файла языка должен работать');

    editor.setValue('@@@ not valid for a real compiler');
    editor.forceErrorCheck();
    equal(editor.errorHighlighter.currentIssues.length, 0);
    equal(editor.format(), false);
    equal(editor.wrapper.querySelector('[data-action="format"]').disabled, true);
});

test('Плагины из JSON-манифеста подключают диагностику, форматтер и правила ввода', async () => {
    equal(hasLanguageProfile('pluginlang'), false);
    const profile = await loadLanguage(new URL('./fixtures/pluginlang/language.json', import.meta.url));
    equal(profile.id, 'pluginlang');
    equal(hasLanguageProfile('pluginlang'), true);

    const { editor } = await mount('pluginlang', 'BROKEN\n');
    editor.forceErrorCheck();
    assert(editor.errorHighlighter.currentIssues.some((issue) =>
        issue.message === 'PluginLang: найдено BROKEN'
    ), 'Диагностика из module-плагина не сработала');

    editor.setValue('plugin:');
    editor.editor.setSelectionRange(7, 7);
    press(editor, 'Enter');
    equal(editor.getValue(), 'plugin:\n  ', 'Правило Enter должно прийти из editing-плагина');

    editor.setValue('abc');
    equal(editor.format(), true, 'Форматтер из module-плагина должен быть использован');
    equal(editor.getValue(), 'abc\n');
    equal(editor.wrapper.querySelector('[data-action="format"]').disabled, false);
});

test('CodeEditor.mountAsync загружает манифест и монтирует редактор', async () => {
    const host = document.createElement('div');
    fixtures.appendChild(host);
    cleanups.push(() => host.remove());
    const editor = await CodeEditor.mountAsync(host, {
        languageUrl: new URL('./fixtures/minilang/language.json', import.meta.url),
        value: 'let asyncValue = 1\n'
    });
    cleanups.push(() => editor.destroy());
    equal(editor.languageProfile.id, 'minilang');
    equal(editor.getValue(), 'let asyncValue = 1\n');
    includes(labels(completionFor(editor, 'le')), 'let');
});

test('Arduino: прежние провайдеры, сниппет, форматтер и проверка ошибок', async () => {
    const { editor } = await mount('arduino', 'void setup() {}\nvoid loop() {}\n');
    equal(editor.languageProfile.id, 'arduino');
    equal(editor.indentSize, 2);
    equal(editor.tabManager.constructor.name, 'TabManager');
    equal(editor.formatter.constructor.name, 'CodeFormatter');
    equal(
        editor.multiCursor.getExtraIndent({
            linePrefix: 'if (ready) {',
            indentString: editor.multiCursor.indentString
        }),
        '  '
    );
    editor.setValue('if (ready) {');
    equal(editor.multiCursor._enterText(12), '\n  ');

    const providerNames = editor.autocomplete.providers.map((provider) => provider.constructor.name);
    for (const name of ['CoreArduinoProvider', 'UserCodeProvider', 'CompletionProvider']) {
        includes(providerNames, name);
    }
    includes(labels(completionFor(editor, 'pin')), 'pinMode');
    includes(labels(completionFor(editor, 'Serial.')), '.begin');
    equal(completionFor(editor, 'pri').length, 0);

    editor.setValue('setup');
    editor.editor.setSelectionRange(5, 5);
    editor.autocomplete.check('setup', editor.editor);
    press(editor, 'Tab');
    assert(editor.getValue().startsWith('void setup() {'));

    editor.setValue('void setup(){int x=1;}');
    equal(editor.format(), true);
    assert(editor.getValue().includes('void setup() {'));
    equal(editor.wrapper.querySelector('[data-action="format"]').disabled, false);

    editor.setValue('void loop() {\n  int x = 1\n}\n');
    editor.forceErrorCheck();
    assert(editor.errorHighlighter.currentIssues.length > 0, 'Arduino-проверка должна по-прежнему работать');
});

test('Подсказка закрывается при pointerdown вне окна, но не при клике по самой подсказке', async () => {
    const { editor } = await mount('micropython', '');
    const showSuggestions = () => {
        editor.setValue('pri');
        editor.editor.setSelectionRange(3, 3);
        editor.autocomplete.check('pri', editor.editor);
        assert(editor.autocomplete.isVisible, 'Окно подсказок не открылось');
    };
    const pointerDownOn = (target) => target.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        pointerType: 'mouse'
    }));

    showSuggestions();
    pointerDownOn(editor.editor);
    equal(editor.autocomplete.isVisible, false, 'Клик в другое место textarea должен закрывать подсказку');
    equal(editor.autocomplete.container.hidden, true);

    showSuggestions();
    pointerDownOn(document.body);
    equal(editor.autocomplete.isVisible, false, 'Клик вне редактора должен закрывать подсказку');

    showSuggestions();
    const item = editor.autocomplete.container.querySelector('.autocomplete-item');
    pointerDownOn(item);
    equal(editor.autocomplete.isVisible, true, 'Pointerdown по подсказке не должен закрывать её до выбора');
    item.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    equal(editor.getValue(), 'print()');
    equal(editor.autocomplete.isVisible, false);
});

test('Нижний край подсветки совпадает с textarea при хвостовых переводах строк и полосах прокрутки', async () => {
    const longLine = `int value = ${'1 + '.repeat(150)}1;`;
    const code = [
        'void setup() {',
        ...Array.from({ length: 50 }, (_, index) => `  int line${index} = ${index};`),
        `  ${longLine}`,
        '}',
        '',
        ''
    ].join('\n');
    const { editor } = await mount('arduino', code);
    await sleep(30);

    const textarea = editor.editor;
    const preview = editor.preview;
    assert(textarea.scrollHeight > textarea.clientHeight, 'Нужна вертикальная прокрутка');
    assert(textarea.scrollWidth > textarea.clientWidth, 'Нужна горизонтальная прокрутка');

    equal(preview.clientHeight, textarea.clientHeight, 'Viewport подсветки должен исключать горизонтальную полосу textarea');
    equal(preview.clientWidth, textarea.clientWidth, 'Viewport подсветки должен исключать вертикальную полосу textarea');

    textarea.scrollTop = textarea.scrollHeight;
    textarea.scrollLeft = textarea.scrollWidth;
    // В фоновой вкладке Chrome может отложить нативный scroll-событие,
    // поэтому проверяем сам обработчик детерминированным событием.
    textarea.dispatchEvent(new Event('scroll'));
    await sleep(50);
    equal(textarea.scrollTop, textarea.scrollHeight - textarea.clientHeight, 'Textarea должна доходить до самого низа');
    equal(preview.scrollTop, textarea.scrollTop, 'На нижнем крае подсветка не должна откатывать прокрутку');
    equal(preview.scrollLeft, textarea.scrollLeft, 'На правом крае прокрутка подсветки должна совпадать с textarea');

    editor.setValue('short');
    await sleep(30);
    equal(preview.clientHeight, textarea.clientHeight);
    equal(preview.clientWidth, textarea.clientWidth);
    equal(preview.scrollTop, textarea.scrollTop);
});

test('Два редактора с разными профилями работают одновременно и независимо', async () => {
    const arduino = await mount('arduino', 'void loop() {}');
    const microPython = await mount('micropython', 'print("ok")');
    try {
        equal(arduino.editor.languageProfile.id, 'arduino');
        equal(microPython.editor.languageProfile.id, 'micropython');
        equal(arduino.editor.getValue(), 'void loop() {}');
        equal(microPython.editor.getValue(), 'print("ok")');
        includes(labels(completionFor(arduino.editor, 'pin')), 'pinMode');
        equal(microPython.editor.getValue(), 'print("ok")');
        includes(labels(completionFor(microPython.editor, 'pri')), 'print');
        assert(!labels(completionFor(arduino.editor, 'pin')).includes('print'));
        assert(!labels(completionFor(microPython.editor, 'pin')).includes('pinMode'));
        equal(microPython.editor.getValue(), 'pin');
    } finally {
        for (const entry of [microPython, arduino]) {
            entry.editor.destroy();
            entry.host.remove();
        }
        cleanups.splice(cleanups.length - 4, 4);
    }
});

for (const { name, fn } of tests) {
    const item = document.createElement('li');
    item.className = 'running';
    item.textContent = `${name} — выполняется…`;
    resultsEl.appendChild(item);
    const cleanupStart = cleanups.length;
    const started = performance.now();
    try {
        await fn();
        state.passed++;
        item.className = 'pass';
        item.textContent = `✓ ${name} (${Math.round(performance.now() - started)} мс)`;
        state.tests.push({ name, ok: true });
    } catch (error) {
        state.failed++;
        item.className = 'fail';
        item.textContent = `✗ ${name}`;
        const details = document.createElement('pre');
        details.textContent = error?.stack || String(error);
        item.appendChild(details);
        state.tests.push({ name, ok: false, error: error?.message || String(error) });
    } finally {
        while (cleanups.length > cleanupStart) {
            try {
                cleanups.pop()();
            } catch (_cleanupError) {
                // Уборка не должна маскировать результат проверки.
            }
        }
    }
}

state.done = true;
summaryEl.className = state.failed === 0 ? 'ok' : 'bad';
summaryEl.textContent = state.failed === 0
    ? `Все проверки пройдены: ${state.passed}`
    : `Пройдено ${state.passed}, не пройдено ${state.failed}`;
