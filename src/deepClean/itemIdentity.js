// Shared position labels only. Never retain an item, its locator object or its body in a receipt.
const characterFields = {
    'character-description': '描述',
    'character-personality': '性格',
    'character-first-message': '首条消息',
};

function chatIdentity(item) {
    const locator = item.locator || {};
    if (item.kind === 'assistant-swipe' || item.kind === 'user-message') {
        const tail = item.kind === 'user-message' ? ' · 用户'
            : (Number.isInteger(locator.swipeIndex) ? ` · Swipe ${locator.swipeIndex + 1}` : '');
        return { heading: locator.chatId || '分支', icon: 'comments', text: `消息 ${Number(locator.messageIndex) + 1}${tail}` };
    }
    if (item.kind === 'shujuku-cell') {
        const heading = item.storageProtocol === 'v1' ? 'Shujuku V1' : 'Shujuku V2';
        return { heading, icon: 'database', text: `${locator.sheetKey || '表'} · 行 ${locator.rowId ?? ''} · ${locator.columnKey || '单元格'}` };
    }
}

export function deepCleanBatchIdentity(item) {
    return chatIdentity(item) ?? { text: resourceIdentity(item) };
}

function resourceIdentity(item) {
    const locator = item.locator || {};
    const { name, position } = deepCleanReceiptIdentity(item);
    if (item.kind === 'persona-description') return name;
    if (item.kind === 'embedded-world-book-entry') {
        const owner = String(item.ownerDisplayName || locator.characterKey || '').trim();
        return `角色 · ${owner} · 内嵌世界书 · ${item.displayName?.trim() || '世界书条目'}`;
    }
    if (item.kind === 'external-world-book-entry') return `${name} · ${item.displayName?.trim() || '世界书条目'}`;
    return name ? `${name} · ${position}` : position;
}

export function deepCleanReceiptIdentity(item = {}) {
    const { kind, locator = {} } = item;
    const { characterKey, chatId, worldBookKey, personaKey } = locator;
    const chat = chatIdentity(item);
    if (chat) {
        const { heading, text } = chat;
        const position = kind === 'shujuku-cell'
            ? [heading, locator.isolationKey, text].filter(Boolean).join(' · ') : text;
        return { key: JSON.stringify(['chat', characterKey, chatId]), name: `聊天分支 · ${characterKey} · ${chatId}`, position };
    }
    if (kind === 'persona-description') {
        return { key: 'persona:' + personaKey, name: `User 设定 · ${personaKey || '描述'}`, position: '人设描述' };
    }
    const entryName = item.displayName?.trim() || '世界书条目';
    if (kind === 'external-world-book-entry') {
        return { key: 'book:' + worldBookKey, name: `世界书 · ${worldBookKey || '世界书'}`, position: `${entryName} #${locator.entryKey}` };
    }
    if (kind === 'embedded-world-book-entry' || kind?.startsWith('character-')) {
        const position = kind === 'embedded-world-book-entry' ? `内嵌世界书 · ${entryName} #${locator.entryId}`
            : kind === 'character-alternate-greeting' ? `备选开场白 ${Number(locator.alternateGreetingIndex) + 1}` : characterFields[kind];
        return { key: 'character:' + characterKey, name: characterKey ? `角色 · ${characterKey}` : '角色', position };
    }
    return { key: 'other', name: '', position: '内容项' };
}
