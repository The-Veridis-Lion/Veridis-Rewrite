import { getMessageSwipeIndex } from '../chat/messageBranch.js';

// 数据库（Shujuku）单元格读写链（replay/v1 → sqlText → pinyin-pro 539KB）改为按需加载：
// 只有 includeShujuku 时才动态 import，未装数据库插件的启动不付这份体积。
// 动态 import 走 ESM 模块缓存，多次调用只加载一次。
let shujukuCellsLoader = null;
function loadShujukuCells() {
    if (!shujukuCellsLoader) {
        shujukuCellsLoader = Promise.all([
            import('../storage/deepClean/replay.js'),
            import('../storage/deepClean/v1.js'),
        ]).then(([replay, v1]) => ({
            readCurrentShujukuV2Cells: replay.readCurrentShujukuV2Cells,
            readLateShujukuV1Cells: v1.readLateShujukuV1Cells,
        }));
    }
    return shujukuCellsLoader;
}

function cloneJson(value) {
    return JSON.parse(JSON.stringify(value));
}

function isRecord(value) {
    return !!(value && typeof value === 'object' && !Array.isArray(value));
}

function requestHeaders(context) {
    return typeof context?.getRequestHeaders === 'function'
        ? context.getRequestHeaders()
        : undefined;
}

async function fetchJson(fetchImpl, context, url, body, errorMessage) {
    const response = await fetchImpl(url, {
        method: 'POST',
        headers: requestHeaders(context),
        body: JSON.stringify(body),
    });
    if (!response?.ok) throw new Error(errorMessage);
    return response.json();
}

function stringValue(value) {
    return typeof value === 'string' ? value : null;
}

function worldBookEntryDisplayName(entry) {
    return stringValue(entry?.comment)?.trim() || '';
}

function isMvuEntryTitle(title) {
    return title.startsWith('[mvu_update]')
        || title.startsWith('[initvar]')
        || title === '变量列表';
}

function isSuspectedEjsTemplate(text) {
    const source = String(text || '').trim();
    if (!source.includes('<%') || !source.includes('%>')) return false;

    const executableTags = [...source.matchAll(/<%[_-]?[=-]?([\s\S]*?)[_-]?%>/g)];
    if (executableTags.length < 2) return false;

    const executableSource = executableTags.map((match) => match[1]).join('\n');
    const executableLength = executableTags.reduce((total, match) => total + match[0].length, 0);
    const hasConditionalBranch = /\bif\s*\([^)]*(?:===|!==|==|!=|&&|\|\|)[^)]*\)\s*\{/.test(executableSource)
        && /\}\s*else(?:\s+if\s*\([^)]*\))?\s*\{/.test(executableSource);
    const hasTemplateExpression = /<%[_-]?[=-]\s*[A-Za-z_$][\w$]*(?:\s*(?:\.[A-Za-z_$][\w$]*|\[[^\]]+\]))*\s*[_-]?%>/.test(source);
    return executableLength / source.length >= 0.35 && hasConditionalBranch && hasTemplateExpression;
}

function addItem(items, kind, originalText, locator, options = {}) {
    if (typeof originalText !== 'string') return;
    const item = {
        kind,
        originalText: String(originalText),
        locator: cloneJson(locator),
        programEligible: options.programEligible === true,
        aiEligible: options.aiEligible === true,
    };
    if (typeof options.displayName === 'string') item.displayName = options.displayName;
    if (typeof options.ownerDisplayName === 'string') item.ownerDisplayName = options.ownerDisplayName;
    if (options.storageProtocol === 'v1' || options.storageProtocol === 'v2') item.storageProtocol = options.storageProtocol;
    if (options.isHidden === true) item.isHidden = true;
    if (options.isMvuEntry === true) item.protectionReason = 'mvu';
    else if (isSuspectedEjsTemplate(item.originalText)) item.protectionReason = 'ejs';
    items.push(item);
}

async function readCharacterItems(items, characterKey, fetchImpl, context, shouldStop, options = {}) {
    const character = await fetchJson(
        fetchImpl,
        context,
        '/api/characters/get',
        { avatar_url: characterKey },
        `深度清理 Character read failed for ${characterKey}`,
    );
    if (shouldStop?.()) return false;
    const data = character?.data;
    if (!isRecord(data)) throw new Error(`角色卡数据无效：${characterKey}`);
    // 深度净化限定为当前角色世界书加当前聊天；角色卡正文不在范围内。
    if (options.includeCharacterText !== false) {
        addItem(items, 'character-description', stringValue(data.description), {
            characterKey,
            field: 'data.description',
        }, { programEligible: true, aiEligible: true });
        addItem(items, 'character-personality', stringValue(data.personality), {
            characterKey,
            field: 'data.personality',
        }, { programEligible: true, aiEligible: true });
        addItem(items, 'character-first-message', stringValue(data.first_mes), {
            characterKey,
            field: 'data.first_mes',
        }, { programEligible: true, aiEligible: true });

        const greetings = Array.isArray(data.alternate_greetings) ? data.alternate_greetings : [];
        greetings.forEach((greeting, alternateGreetingIndex) => {
            addItem(items, 'character-alternate-greeting', stringValue(greeting), {
                characterKey,
                alternateGreetingIndex,
            }, { programEligible: true, aiEligible: true });
        });
    }

    // 内嵌世界书没有独立勾选项，其去留跟随「是否勾选了世界书资源」。
    // 只勾聊天记录时 worldBookKeys 为空，此时不能把角色卡内嵌世界书偷渡进扫描范围。
    const entries = options.includeEmbeddedWorldBook === true && Array.isArray(data.character_book?.entries)
        ? data.character_book.entries
        : [];
    const entryIdCounts = entries.reduce((counts, entry) => {
        if (Number.isInteger(entry?.id)) counts.set(entry.id, (counts.get(entry.id) || 0) + 1);
        return counts;
    }, new Map());
    entries.forEach((entry, entryIndex) => {
        if (typeof entry?.content !== 'string') return;
        if (!Number.isInteger(entry.id) || entryIdCounts.get(entry.id) !== 1) {
            throw new Error(`内置世界书条目没有唯一稳定标识：${characterKey}/${entryIndex}`);
        }
        addItem(items, 'embedded-world-book-entry', stringValue(entry?.content), {
            characterKey,
            entryId: entry.id,
            entryIndex,
        }, {
            programEligible: true,
            aiEligible: true,
            displayName: worldBookEntryDisplayName(entry),
            ownerDisplayName: stringValue(data.name)?.trim() || characterKey,
            isMvuEntry: isMvuEntryTitle(worldBookEntryDisplayName(entry)),
        });
    });
    return true;
}

function readChatMessageItems(items, characterKey, chatId, chat, options = {}) {
    const includeHidden = options.includeHidden !== false;
    chat.forEach((message, messageIndex) => {
        // SillyTavern 会把被 /hide 隐藏的楼层标记为 is_system:true。
        // 默认仍处理它们；勾选「清理被隐藏的楼层」关闭时跳过。
        if (!isRecord(message)) return;
        if (message.is_user !== true && message.is_user !== false) return;
        const isHidden = message.is_system === true;
        if (isHidden && !includeHidden) return;
        if (message.is_user === true) {
            addItem(items, 'user-message', stringValue(message.mes), {
                characterKey,
                chatId,
                messageIndex,
            }, { programEligible: true, aiEligible: true, isHidden });
            return;
        }
        if (!Array.isArray(message.swipes)) {
            addItem(items, 'assistant-swipe', stringValue(message.mes), {
                characterKey,
                chatId,
                messageIndex,
                branch: 'main',
            }, { programEligible: true, aiEligible: true, isHidden });
            return;
        }
        const selectedSwipeIndex = getMessageSwipeIndex(message);
        message.swipes.forEach((swipe, swipeIndex) => {
            const text = typeof swipe === 'string' ? swipe : stringValue(swipe?.mes);
            addItem(items, 'assistant-swipe', text, {
                characterKey,
                chatId,
                messageIndex,
                swipeIndex,
            }, {
                programEligible: true,
                aiEligible: swipeIndex === selectedSwipeIndex,
                isHidden,
            });
        });
    });
}

async function readChatItems(items, chatSelection, fetchImpl, context, shouldStop, options = {}) {
    const chat = await fetchJson(
        fetchImpl,
        context,
        '/api/chats/get',
        { avatar_url: chatSelection.characterKey, file_name: chatSelection.chatId },
        `深度清理 Chat read failed for ${chatSelection.chatId}`,
    );
    if (shouldStop?.()) return false;
    if (!Array.isArray(chat)) throw new Error(`对话数据无效：${chatSelection.chatId}`);
    readChatMessageItems(items, chatSelection.characterKey, chatSelection.chatId, chat, options);
    if (shouldStop?.()) return false;
    if (options.includeShujuku !== true) return true;
    const { readCurrentShujukuV2Cells, readLateShujukuV1Cells } = await loadShujukuCells();
    const v2Cells = await readCurrentShujukuV2Cells(chat);
    const v1Cells = await readLateShujukuV1Cells(chat, { chatId: chatSelection.chatId, context });
    if (shouldStop?.()) return false;
    [
        ...v2Cells.map((cell) => ({ ...cell, storageProtocol: 'v2' })),
        ...v1Cells.map((cell) => ({ ...cell, storageProtocol: 'v1' })),
    ].forEach((cell) => {
        addItem(items, 'shujuku-cell', cell.originalText, {
            characterKey: chatSelection.characterKey,
            chatId: chatSelection.chatId,
            isolationKey: cell.isolationKey,
            sheetKey: cell.sheetKey,
            rowId: cell.rowId,
            columnKey: cell.columnKey,
        }, { programEligible: true, aiEligible: true, storageProtocol: cell.storageProtocol });
    });
    return true;
}

function readPersonaItems(items, personaKeys, context) {
    const descriptions = context?.powerUserSettings?.persona_descriptions;
    personaKeys.forEach((personaKey) => {
        addItem(items, 'persona-description', stringValue(descriptions?.[personaKey]?.description), {
            personaKey,
        }, { programEligible: true, aiEligible: true });
    });
}

async function readWorldBookItems(items, worldBookKeys, context, options = {}) {
    if (typeof context?.loadWorldInfo !== 'function') throw new Error('无法读取世界书');
    for (const worldBookKey of worldBookKeys) {
        if (options.shouldStop?.()) return false;
        const worldBook = await context.loadWorldInfo(worldBookKey);
        if (options.shouldStop?.()) return false;
        if (!isRecord(worldBook) || !isRecord(worldBook.entries)) {
            throw new Error(`读取世界书失败：${worldBookKey}`);
        }
        Object.entries(worldBook.entries).forEach(([entryKey, entry]) => {
            addItem(items, 'external-world-book-entry', stringValue(entry?.content), {
                worldBookKey,
                entryKey,
            }, {
                programEligible: true,
                aiEligible: true,
                displayName: worldBookEntryDisplayName(entry),
                isMvuEntry: isMvuEntryTitle(worldBookEntryDisplayName(entry)),
            });
        });
        options.onRead?.();
    }
    return true;
}

/** 角色卡绑定的外部世界书键；绑定关系来自酒馆角色卡 extensions.world。 */
function boundWorldBookKeyForCharacter(context, characterKey) {
    const characters = Array.isArray(context?.characters) ? context.characters : [];
    const character = characters.find((item) => item?.avatar === characterKey);
    const key = character?.data?.extensions?.world;
    return typeof key === 'string' && key ? key : '';
}

/**
 * 角色卡内嵌世界书与绑定的外部世界书常是同一份内容的两处副本。
 * 绑定世界书被选中时，内嵌整份都不参与扫描与写入，避免重复命中；
 * 执行后由 apply/character.js 把绑定世界书的结果覆盖回同名内嵌条目。
 * 未选中绑定世界书时仍按原样扫描内嵌副本，不改变既有行为。
 */
function dedupeBoundEmbeddedEntries(items, input, context) {
    const selected = Array.isArray(input?.worldBookKeys) ? new Set(input.worldBookKeys) : new Set();
    if (selected.size === 0) return 0;
    const kept = [];
    let skipped = 0;
    for (const item of items) {
        const boundKey = item?.kind === 'embedded-world-book-entry'
            ? boundWorldBookKeyForCharacter(context, item.locator?.characterKey)
            : '';
        if (boundKey && selected.has(boundKey)) {
            skipped += 1;
            continue;
        }
        kept.push(item);
    }
    if (skipped > 0) {
        items.length = 0;
        items.push(...kept);
    }
    return skipped;
}

export async function readDeepCleanContentItems(frozenInput, options = {}) {
    const context = options.context;
    const fetchImpl = options.fetchImpl;
    if (typeof fetchImpl !== 'function') throw new Error('当前环境无法读取清理内容');
    const items = [];
    const total = frozenInput.characterKeys.length
        + frozenInput.chats.length
        + frozenInput.personaKeys.length
        + frozenInput.worldBookKeys.length;
    let current = 0;
    const reportProgress = () => options.onProgress?.({ current, total });
    for (const characterKey of frozenInput.characterKeys) {
        if (options.shouldStop?.()) return items;
        if (!await readCharacterItems(items, characterKey, fetchImpl, context, options.shouldStop, {
            includeCharacterText: frozenInput.includeCharacterText !== false,
            // 内嵌世界书与绑定的外部世界书属于同一勾选维度：没勾任何世界书就不读内嵌副本，
            // 勾选了世界书时仍照常读取，再由 dedupeBoundEmbeddedEntries 处理重复。
            includeEmbeddedWorldBook: Array.isArray(frozenInput.worldBookKeys) && frozenInput.worldBookKeys.length > 0,
        })) return items;
        current++;
        reportProgress();
    }
    for (const chatSelection of frozenInput.chats) {
        if (options.shouldStop?.()) return items;
        if (!await readChatItems(items, chatSelection, fetchImpl, context, options.shouldStop, {
            includeShujuku: frozenInput.includeShujuku === true,
            includeHidden: frozenInput.includeHidden !== false,
        })) return items;
        current++;
        reportProgress();
    }
    for (const personaKey of frozenInput.personaKeys) {
        if (options.shouldStop?.()) return items;
        readPersonaItems(items, [personaKey], context);
        current++;
        reportProgress();
    }
    if (options.shouldStop?.()) return items;
    await readWorldBookItems(items, frozenInput.worldBookKeys, context, {
        shouldStop: options.shouldStop,
        onRead: () => {
            current++;
            reportProgress();
        },
    });
    items.deduplicatedEmbeddedCount = dedupeBoundEmbeddedEntries(items, frozenInput, context);
    return items;
}
