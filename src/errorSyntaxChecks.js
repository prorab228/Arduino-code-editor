// Синтаксические проверки ErrorChecker.
import { maskCommentsInLine } from './codeText.js';

export const syntaxCheckMethods = {


    checkSyntaxErrors(code) {
        const lines = code.split('\n');
        const commentState = { inMultiLineComment: false };
        let inString = false;
        let quoteChar = null;
        let braceStack = [];
        let parenStack = [];
        let bracketStack = [];

        for (let i = 0; i < lines.length; i++) {
            // Комментарии маскируем, но сохраняем позиции символов:
            // скобки и точки с запятой внутри них не должны давать ложных ошибок.
            const line = maskCommentsInLine(lines[i], commentState);
            const lineNumber = i + 1;
            const trimmedLine = line.trim();

            // Пропускаем пустые строки
            if (trimmedLine === '') continue;

            // Проверка строк
            for (let j = 0; j < line.length; j++) {
                const char = line[j];
                const prevChar = j > 0 ? line[j-1] : '';

                if (inString) {
                    if (char === quoteChar && prevChar !== '\\') {
                        inString = false;
                        quoteChar = null;
                    }
                    continue;
                }

                if (char === '"' || char === "'") {
                    inString = true;
                    quoteChar = char;
                    continue;
                }

                // Проверка скобок
                switch (char) {
                    case '{':
                        braceStack.push({ line: lineNumber, column: j });
                        break;
                    case '}':
                        if (braceStack.length === 0) {
                            this.errors.push({
                                line: lineNumber,
                                column: j,
                                message: 'Лишняя закрывающая фигурная скобка',
                                severity: 'error',
                                type: 'syntax'
                            });
                        } else {
                            braceStack.pop();
                        }
                        break;
                    case '(':
                        parenStack.push({ line: lineNumber, column: j });
                        break;
                    case ')':
                        if (parenStack.length === 0) {
                            this.errors.push({
                                line: lineNumber,
                                column: j,
                                message: 'Лишняя закрывающая круглая скобка',
                                severity: 'error',
                                type: 'syntax'
                            });
                        } else {
                            parenStack.pop();
                        }
                        break;
                    case '[':
                        bracketStack.push({ line: lineNumber, column: j });
                        break;
                    case ']':
                        if (bracketStack.length === 0) {
                            this.errors.push({
                                line: lineNumber,
                                column: j,
                                message: 'Лишняя закрывающая квадратная скобка',
                                severity: 'error',
                                type: 'syntax'
                            });
                        } else {
                            bracketStack.pop();
                        }
                        break;
                }
            }

            // Проверка точки с запятой
            if (!inString) {
                const isConditionWithoutBody = /^(if|for|while|switch)\s*\([^)]*\)\s*$/.test(trimmedLine);
                if (!isConditionWithoutBody) {
                    this.checkSemicolon(line, lineNumber);
                }
            }

            // Проверка директив препроцессора
            this.checkPreprocessorDirectives(trimmedLine, lineNumber);
        }

        // Проверка незакрытых скобок
        braceStack.forEach(brace => {
            this.errors.push({
                line: brace.line,
                column: brace.column,
                message: 'Незакрытая фигурная скобка',
                severity: 'error',
                type: 'syntax'
            });
        });

        parenStack.forEach(paren => {
            this.errors.push({
                line: paren.line,
                column: paren.column,
                message: 'Незакрытая круглая скобка',
                severity: 'error',
                type: 'syntax'
            });
        });

        bracketStack.forEach(bracket => {
            this.errors.push({
                line: bracket.line,
                column: bracket.column,
                message: 'Незакрытая квадратная скобка',
                severity: 'error',
                type: 'syntax'
            });
        });

        // Проверка незакрытых строк и комментариев
        if (inString) {
            this.errors.push({
                line: lines.length,
                column: 0,
                message: 'Незакрытая строка',
                severity: 'error',
                type: 'syntax'
            });
        }

        if (commentState.inMultiLineComment) {
            this.errors.push({
                line: lines.length,
                column: 0,
                message: 'Незакрытый многострочный комментарий',
                severity: 'warning',
                type: 'syntax'
            });
        }
    },


    checkSemicolon(line, lineNumber) {
        const trimmedLine = line.trim();
        const indent = line.length - line.trimStart().length;

        // Паттерны, где точка с запятой не требуется
        const noSemicolonPatterns = [
            /^#/,                          // директивы препроцессора
            /^{/,                           // открывающая фигурная скобка
            /^}$/,                          // закрывающая фигурная скобка
            /^\/\//,                        // комментарии
            /^\/\*/,                        // начало многострочного комментария
            /\*\/$/,                        // конец многострочного комментария

            // Ключевые слова без тела в одной строке
            /^if\s*\([^)]*\)\s*$/,          // if с условием (без тела в той же строке)
            /^for\s*\([^)]*\)\s*$/,         // for с условием
            /^while\s*\([^)]*\)\s*$/,       // while с условием
            /^switch\s*\([^)]*\)\s*$/,      // switch с условием

            // Ключевые слова без условий
            /^(else|do|case|default)\b\s*$/,
            /^{.*}$/                        // блоки кода в одной строке
        ];

        // Паттерны, где точка с запятой ТРЕБУЕТСЯ (если её нет - ошибка)
        const requiresSemicolonPatterns = [
            // Объявления переменных с присваиванием
            /^(int|float|double|bool|char|String|byte|long|unsigned|const|static)\s+\w+\s*=\s*[^;]*$/,
            // Объявления переменных без присваивания
            /^(int|float|double|bool|char|String|byte|long|unsigned|const|static)\s+\w+\s*;?$/,
            // Присваивания (не в условиях)
            /^(?!if|for|while|switch)(\w+)\s*=\s*[^;]*$/,
            // Вызовы функций
            /^\w+\([^)]*\)$/,
            // return, break, continue
            /^return\b[^;]*$/,
            /^break\b\s*$/,
            /^continue\b\s*$/,
            // Пустая инструкция
            /^;\s*$/
        ];

        // ИСКЛЮЧЕНИЯ: строки, которые должны игнорироваться полностью
        // 1. Объявления функций (с возвращаемым типом)
        const isFunctionDeclaration = /^(void|int|float|double|bool|char|String|byte|long|unsigned)\s+\w+\s*\([^)]*\)\s*\{/.test(trimmedLine);
        // 2. Уже заканчивается точкой с запятой и является корректным объявлением
        const isVariableDeclarationWithSemicolon = /^(int|float|double|bool|char|String|byte|long|unsigned|const|static)\s+\w+\s*(=\s*[^;]+)?;\s*$/.test(trimmedLine);

        // Если это объявление переменной с точкой с запятой - это корректно, не выдаем предупреждения
        if (isVariableDeclarationWithSemicolon) {
            return;
        }

        // Если это объявление функции - не проверяем точку с запятой
        if (isFunctionDeclaration) {
            return;
        }

        // Проверяем, является ли строка условием без тела
        const isConditionalStatement = /^(if|for|while|switch)\s*\([^)]*\)\s*$/.test(trimmedLine);

        // Если это условие без тела - точка с запятой не требуется
        if (isConditionalStatement) {
            // Но проверяем, нет ли лишней точки с запятой
            if (trimmedLine.endsWith(';')) {
                this.warnings.push({
                    line: lineNumber,
                    column: indent + trimmedLine.length - 1,
                    message: 'Лишняя точка с запятой после условия',
                    severity: 'warning',
                    type: 'style'
                });
            }
            return; // Выходим из проверки
        }

        // Исключаем строки, которые заканчиваются закрывающей скобкой блока
        if (trimmedLine.endsWith('}')) {
            return;
        }

        // Исключаем директивы препроцессора
        if (trimmedLine.startsWith('#')) {
            return;
        }

        // Исключаем объявления классов, структур, enum
        if (/^(class|struct|enum)\b/.test(trimmedLine)) {
            return;
        }

        // Проверяем, нужна ли точка с запятой
        const shouldHaveSemicolon = requiresSemicolonPatterns.some(pattern =>
            pattern.test(trimmedLine) && !trimmedLine.endsWith(';')
        );

        const shouldNotHaveSemicolon = noSemicolonPatterns.some(pattern =>
            pattern.test(trimmedLine) && trimmedLine.endsWith(';')
        );

        // Если это присваивание в условии (например, в for), то не требуем точку с запятой
        const isAssignmentInLoopInitialization = /^for\s*\(.*=.*;/.test(trimmedLine);
        if (isAssignmentInLoopInitialization) {
            return;
        }

        if (shouldHaveSemicolon && !trimmedLine.endsWith('{') && !trimmedLine.endsWith('}')) {
            this.errors.push({
                line: lineNumber,
                column: indent + trimmedLine.length,
                message: 'Отсутствует точка с запятой',
                severity: 'error',
                type: 'syntax'
            });
        }

        if (shouldNotHaveSemicolon && trimmedLine.endsWith(';')) {
            this.warnings.push({
                line: lineNumber,
                column: indent + trimmedLine.length - 1,
                message: 'Лишняя точка с запятой',
                severity: 'warning',
                type: 'style'
            });
        }
    },


    checkPreprocessorDirectives(line, lineNumber) {
        if (line.startsWith('#')) {
            const validDirectives = [
                'include', 'define', 'ifdef', 'ifndef', 'if', 'else',
                'elif', 'endif', 'error', 'warning', 'pragma'
            ];

            const directiveMatch = line.match(/^#\s*(\w+)/);
            if (directiveMatch) {
                const directive = directiveMatch[1].toLowerCase();
                if (!validDirectives.includes(directive)) {
                    this.errors.push({
                        line: lineNumber,
                        column: 0,
                        message: `Неизвестная директива препроцессора: #${directive}`,
                        severity: 'error',
                        type: 'syntax'
                    });
                }
            }

            // Проверка #include
            if (line.startsWith('#include')) {
                const includeMatch = line.match(/#include\s+[<"]([^>"]+)[>"]/);
                if (!includeMatch) {
                    this.errors.push({
                        line: lineNumber,
                        column: 0,
                        message: 'Неправильный формат директивы #include',
                        severity: 'error',
                        type: 'syntax'
                    });
                }
            }
        }
    },
};
