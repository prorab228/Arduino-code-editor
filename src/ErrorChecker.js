// ErrorChecker.js — фасад проверок Arduino-кода.
import { syntaxCheckMethods } from './errorSyntaxChecks.js';
import { analysisCheckMethods } from './errorAnalysisChecks.js';

export class ErrorChecker {

    constructor() {
        this.errors = [];
        this.warnings = [];
        this.infos = [];
    }

    checkCode(code) {
        this.errors = [];
        this.warnings = [];
        this.infos = [];

        this.checkSyntaxErrors(code);
        this.checkCommonMistakes(code);
        this.checkStyleIssues(code);
        this.checkArduinoSpecific(code);

        return {
            errors: this.errors,
            warnings: this.warnings,
            infos: this.infos
        };
    }

    // Метод для быстрой проверки без детального анализа
    quickCheck(code) {
        const lines = code.split('\n');
        const issues = [];

        // Быстрая проверка незакрытых скобок
        let openBraces = 0;
        let openParens = 0;
        let openBrackets = 0;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];

            for (let j = 0; j < line.length; j++) {
                const char = line[j];

                switch (char) {
                    case '{': openBraces++; break;
                    case '}': openBraces--; break;
                    case '(': openParens++; break;
                    case ')': openParens--; break;
                    case '[': openBrackets++; break;
                    case ']': openBrackets--; break;
                }
            }

            // Проверка точки с запятой в конце строк
            const trimmedLine = line.trim();
            if (trimmedLine &&
                !trimmedLine.endsWith(';') &&
                !trimmedLine.endsWith('{') &&
                !trimmedLine.endsWith('}') &&
                !trimmedLine.startsWith('#') &&
                !trimmedLine.startsWith('//') &&
                !trimmedLine.startsWith('/*') &&
                !trimmedLine.includes(' if ') &&
                !trimmedLine.includes(' for ') &&
                !trimmedLine.includes(' while ') &&
                !trimmedLine.includes(' void ') &&
                !trimmedLine.startsWith('else') &&
                !trimmedLine.startsWith('const')) { // Игнорируем объявления констант

                issues.push({
                    line: i + 1,
                    column: trimmedLine.length,
                    message: 'Возможно, отсутствует точка с запятой',
                    severity: 'warning',
                    type: 'quick'
                });
            }
        }

        if (openBraces > 0) {
            issues.push({
                line: lines.length,
                column: 0,
                message: 'Незакрытые фигурные скобки',
                severity: 'error',
                type: 'quick'
            });
        }

        if (openParens > 0) {
            issues.push({
                line: lines.length,
                column: 0,
                message: 'Незакрытые круглые скобки',
                severity: 'error',
                type: 'quick'
            });
        }

        if (openBrackets > 0) {
            issues.push({
                line: lines.length,
                column: 0,
                message: 'Незакрытые квадратные скобки',
                severity: 'error',
                type: 'quick'
            });
        }

        return issues;
    }
}

Object.assign(ErrorChecker.prototype, syntaxCheckMethods, analysisCheckMethods);

