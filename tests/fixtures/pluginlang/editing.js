export function createEditing({ indentSize }) {
    return {
        handleEnterKey(editor) {
            const start = editor.selectionStart;
            const before = editor.value.slice(0, start);
            if (!before.endsWith(':')) return false;
            const indent = ' '.repeat(indentSize);
            editor.value = `${before}\n${indent}${editor.value.slice(editor.selectionEnd)}`;
            editor.selectionStart = editor.selectionEnd = start + 1 + indent.length;
            return true;
        },
        handleSelectionTab() {
            return false;
        }
    };
}
