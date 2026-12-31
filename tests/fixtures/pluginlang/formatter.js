export function createFormatter() {
    return {
        format(code) {
            return `${String(code).replace(/\s+$/, '')}\n`;
        }
    };
}
