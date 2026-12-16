// Смысловые, стилевые и Arduino-специфичные проверки ErrorChecker.
import { maskCommentsInLine } from './codeText.js';

export const analysisCheckMethods = {


    checkCommonMistakes(code) {
        const lines = code.split('\n');
        const commentState = { inMultiLineComment: false };

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const maskedLine = maskCommentsInLine(line, commentState);
            const lineNumber = i + 1;
            const trimmedLine = maskedLine.trim();
            const indent = line.length - line.trimStart().length;

            // Пропускаем комментарии и пустые строки
            if (trimmedLine === '') {
                continue;
            }

            // Комментарии уже замаскированы, позиции символов сохранены.
            const lineWithoutComments = trimmedLine;
            if (!lineWithoutComments) continue;

            // 1. Проверка на присваивание в условии if (только внутри if)
            if (lineWithoutComments.startsWith('if')) {
                const ifMatch = lineWithoutComments.match(/if\s*\(([^)]*)\)/);
                if (ifMatch) {
                    const condition = ifMatch[1];
                    // Проверяем наличие одиночного = (присваивание) в условии
                    // Но игнорируем случаи с ==, !=, <=, >=
                    const assignmentMatches = this.findAssignmentInCondition(condition);
                    assignmentMatches.forEach(match => {
                        this.warnings.push({
                            line: lineNumber,
                            column: indent + lineWithoutComments.indexOf('(') + match.pos + 1,
                            message: 'Возможно, в условии if используется присваивание (=) вместо сравнения (==)',
                            severity: 'warning',
                            type: 'logic'
                        });
                    });
                }
            }

            // 2. Проверка на присваивание в условии while (только внутри while)
            if (lineWithoutComments.startsWith('while')) {
                const whileMatch = lineWithoutComments.match(/while\s*\(([^)]*)\)/);
                if (whileMatch) {
                    const condition = whileMatch[1];
                    const assignmentMatches = this.findAssignmentInCondition(condition);
                    assignmentMatches.forEach(match => {
                        this.warnings.push({
                            line: lineNumber,
                            column: indent + lineWithoutComments.indexOf('(') + match.pos + 1,
                            message: 'Возможно, в условии while используется присваивание (=) вместо сравнения (==)',
                            severity: 'warning',
                            type: 'logic'
                        });
                    });
                }
            }

            // 3. ОСОБАЯ ОБРАБОТКА ДЛЯ FOR: проверяем только условие (вторую часть)
            if (lineWithoutComments.startsWith('for')) {
                const forMatch = lineWithoutComments.match(/for\s*\(([^)]*)\)/);
                if (forMatch) {
                    const forParts = forMatch[1].split(';');
                    if (forParts.length >= 2) {
                        const initialization = forParts[0].trim();
                        const condition = forParts[1].trim();
                        const increment = forParts[2] ? forParts[2].trim() : '';

                        // Проверяем только условие (вторую часть)
                        if (condition && condition !== '') {
                            const assignmentMatches = this.findAssignmentInCondition(condition);
                            assignmentMatches.forEach(match => {
                                // Считаем позицию с учетом инициализации
                                const conditionStart = forMatch[1].indexOf(condition);
                                const positionInLine = indent + lineWithoutComments.indexOf('(') +
                                                      forMatch[1].indexOf(condition) +
                                                      match.pos + 1;
                                this.warnings.push({
                                    line: lineNumber,
                                    column: positionInLine,
                                    message: 'Возможно, в условии цикла for используется присваивание (=) вместо сравнения (==)',
                                    severity: 'warning',
                                    type: 'logic'
                                });
                            });
                        }
                    }
                }
            }

            // 4. Проверка на неиспользуемые переменные (базовая)
            const variableDeclarations = lineWithoutComments.match(/(int|float|double|bool|boolean|char|String|byte|long|unsigned)\s+(\w+)\s*[;=]/);
            if (variableDeclarations && !lineWithoutComments.includes('const')) {
                const varName = variableDeclarations[2];

                // Игнорируем стандартные имена переменных
                const ignoredNames = ['rs', 'en', 'd4', 'd5', 'd6', 'd7', 'pin', 'led', 'button',
                                      'i', 'j', 'k', 'x', 'y', 'z', 'temp', 'val', 'counter'];

                if (!ignoredNames.includes(varName)) {
                    const varUsage = new RegExp(`\\b${varName}\\b`, 'g');
                    const usageCount = (code.match(varUsage) || []).length;

                    // Если переменная используется только в объявлении (1 раз)
                    if (usageCount === 1) {
                        this.warnings.push({
                            line: lineNumber,
                            column: indent + lineWithoutComments.indexOf(varName),
                            message: `Переменная '${varName}' объявлена, но не используется`,
                            severity: 'warning',
                            type: 'unused'
                        });
                    }
                }
            }

//            // 5. Проверка на присваивание константе (без const)
//            const constPattern = /([a-zA-Z_]\w*)\s*=\s*([^;]+);/;
//            const constMatch = lineWithoutComments.match(constPattern);
//            if (constMatch && !lineWithoutComments.includes('const')) {
//                const leftSide = constMatch[1];
//                const rightSide = constMatch[2];
//
//                // Проверяем, является ли правая часть числовой константой или строкой
//                const isConstant = /^\s*(\d+|'.'|".*"|true|false|NULL|null)\s*$/.test(rightSide);
//                if (isConstant) {
//                    this.infos.push({
//                        line: lineNumber,
//                        column: lineWithoutComments.indexOf(leftSide),
//                        message: `Переменная '${leftSide}' инициализируется константой. Рассмотрите использование 'const'`,
//                        severity: 'info',
//                        type: 'style'
//                    });
//                }
//            }
        }
    },


    // Новый вспомогательный метод для поиска присваиваний в условиях
    findAssignmentInCondition(condition) {
        const matches = [];
        let depth = 0; // для учета вложенных скобок
        let inString = false;
        let stringChar = null;
        let escaped = false;

        for (let i = 0; i < condition.length; i++) {
            const char = condition[i];

            // Обработка escape-символов в строках
            if (escaped) {
                escaped = false;
                continue;
            }

            if (char === '\\') {
                escaped = true;
                continue;
            }

            // Учет строковых литералов
            if (!inString && (char === '"' || char === "'")) {
                inString = true;
                stringChar = char;
                continue;
            } else if (inString && char === stringChar) {
                inString = false;
                stringChar = null;
                continue;
            }

            if (inString) continue;

            // Учет скобок
            if (char === '(') depth++;
            else if (char === ')') depth--;

            // Ищем одиночное = (присваивание) только на верхнем уровне скобок
            if (depth === 0 && char === '=') {
                // Проверяем, не является ли это частью оператора сравнения
                const prevChar = i > 0 ? condition[i - 1] : '';
                const nextChar = i < condition.length - 1 ? condition[i + 1] : '';

                const isComparison = (prevChar === '=' || prevChar === '!' ||
                                     prevChar === '<' || prevChar === '>') ||
                                     (nextChar === '=');

                const isCompound = (prevChar === '+' || prevChar === '-' ||
                                   prevChar === '*' || prevChar === '/' ||
                                   prevChar === '%' || prevChar === '&' ||
                                   prevChar === '|' || prevChar === '^' ||
                                   prevChar === '>' || prevChar === '<');

                if (!isComparison && !isCompound) {
                    // Проверяем, что это не часть логического оператора (==, !=, <=, >=)
                    const context = condition.substring(Math.max(0, i - 2), Math.min(condition.length, i + 3));
                    if (!/==|!=|<=|>=/.test(context)) {
                        matches.push({
                            pos: i,
                            char: char
                        });
                    }
                }
            }
        }

        return matches;
    },




    checkStyleIssues(code) {
        const lines = code.split('\n');

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const lineNumber = i + 1;

            // Проверка длины строки
            if (line.length > 100) { // Увеличил лимит до 100 символов
                this.warnings.push({
                    line: lineNumber,
                    column: 100,
                    message: 'Строка слишком длинная (больше 100 символов)',
                    severity: 'warning',
                    type: 'style'
                });
            }

            // Проверка табов вместо пробелов
            if (line.includes('\t')) {
                this.warnings.push({
                    line: lineNumber,
                    column: line.indexOf('\t'),
                    message: 'Используются табы вместо пробелов',
                    severity: 'warning',
                    type: 'style'
                });
            }

            // Проверка лишних пробелов в конце строки
            if (line.endsWith(' ') && line.trim() !== '') {
                this.warnings.push({
                    line: lineNumber,
                    column: line.length - 1,
                    message: 'Лишние пробелы в конце строки',
                    severity: 'warning',
                    type: 'style'
                });
            }

            // Проверка отступов
            const expectedIndent = this.calculateExpectedIndent(lines, i);
            const actualIndent = line.match(/^(\s*)/)[1].length;

            if (actualIndent !== expectedIndent && line.trim() !== '') {
                // Игнорируем небольшие расхождения
                if (Math.abs(actualIndent - expectedIndent) > 2) {
                    this.warnings.push({
                        line: lineNumber,
                        column: 0,
                        message: `Неправильный отступ: ожидается ${expectedIndent}, найдено ${actualIndent}`,
                        severity: 'warning',
                        type: 'style'
                    });
                }
            }
        }
    },


    calculateExpectedIndent(lines, currentLineIndex) {
        let indentLevel = 0;
        const commentState = { inMultiLineComment: false };

        for (let i = 0; i < currentLineIndex; i++) {
            const line = maskCommentsInLine(lines[i], commentState).trim();

            if (line.endsWith('{') || line.endsWith('(') || line.endsWith('[')) {
                indentLevel++;
            }

            if (line.startsWith('}') || line.startsWith(')') || line.startsWith(']')) {
                indentLevel = Math.max(0, indentLevel - 1);
            }
        }

        // Закрывающая скобка текущей строки выравнивается по открывающей,
        // поэтому её отступ на уровень меньше, чем у тела блока.
        const currentTrimmed = maskCommentsInLine(lines[currentLineIndex] || '', commentState).trim();
        if (currentTrimmed.startsWith('}') || currentTrimmed.startsWith(')') || currentTrimmed.startsWith(']')) {
            indentLevel = Math.max(0, indentLevel - 1);
        }

        return indentLevel * 2; // 2 пробела на уровень отступа
    },


    checkArduinoSpecific(code) {
        const lines = code.split('\n');

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const lineNumber = i + 1;
            const trimmedLine = line.trim();
            const indent = line.length - line.trimStart().length;

            // Проверка на использование setup() и loop()
//            if (trimmedLine.includes('setup()') && !trimmedLine.includes('void setup()')) {
//                this.infos.push({
//                    line: lineNumber,
//                    column: trimmedLine.indexOf('setup()'),
//                    message: 'Функция setup() должна быть объявлена как void setup()',
//                    severity: 'info',
//                    type: 'arduino'
//                });
//            }
//
//            if (trimmedLine.includes('loop()') && !trimmedLine.includes('void loop()')) {
//                this.infos.push({
//                    line: lineNumber,
//                    column: trimmedLine.indexOf('loop()'),
//                    message: 'Функция loop() должна быть объявлена как void loop()',
//                    severity: 'info',
//                    type: 'arduino'
//                });
//            }

            // Проверка на использование pinMode в setup
            if (trimmedLine.includes('pinMode') && !this.isInSetupFunction(lines, i)) {
                // Это рекомендация, а не предупреждение: кладём в infos,
                // чтобы счётчики в статус-баре и цвета номеров строк совпадали.
                this.infos.push({
                    line: lineNumber,
                    column: indent + trimmedLine.indexOf('pinMode'),
                    message: 'pinMode() рекомендуется вызывать в функции setup()',
                    severity: 'info',
                    type: 'arduino'
                });
            }

            // Проверка на использование delay в loop
            if (trimmedLine.includes('delay(') && this.isInLoopFunction(lines, i)) {
                this.infos.push({
                    line: lineNumber,
                    column: indent + trimmedLine.indexOf('delay'),
                    message: 'Использование delay() в loop() может блокировать выполнение кода',
                    severity: 'info',
                    type: 'arduino'
                });
            }
        }
    },


    isInSetupFunction(lines, currentLineIndex) {
        return this.isInFunction(lines, currentLineIndex, 'setup');
    },


    isInLoopFunction(lines, currentLineIndex) {
        return this.isInFunction(lines, currentLineIndex, 'loop');
    },


    isInFunction(lines, currentLineIndex, functionName) {
        let inFunction = false;
        let braceCount = 0;

        for (let i = 0; i <= currentLineIndex; i++) {
            const line = lines[i].trim();

            if (line === `void ${functionName}() {`) {
                inFunction = true;
                braceCount = 1;
                continue;
            }

            if (inFunction) {
                if (line.includes('{')) braceCount++;
                if (line.includes('}')) braceCount--;

                if (braceCount === 0) {
                    inFunction = false;
                }
            }
        }

        return inFunction;
    },
};
