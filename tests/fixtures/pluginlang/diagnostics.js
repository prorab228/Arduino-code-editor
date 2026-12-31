export function createDiagnostics() {
    return {
        checkCode(code) {
            const index = code.indexOf('BROKEN');
            if (index < 0) return { errors: [], warnings: [], infos: [] };
            const before = code.slice(0, index);
            const line = before.split('\n').length;
            const column = index - (before.lastIndexOf('\n') + 1);
            return {
                errors: [{
                    line,
                    column,
                    message: 'PluginLang: найдено BROKEN',
                    severity: 'error',
                    type: 'plugin'
                }],
                warnings: [],
                infos: []
            };
        }
    };
}
