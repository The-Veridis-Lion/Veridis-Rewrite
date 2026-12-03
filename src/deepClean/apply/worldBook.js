// 负责外部世界书条目的持久化与世界书信息缓存同步。

import { getAppContext } from '../../host/appContext.js';
import { isRecord, postJson } from './io.js';
import { syncEmbeddedWorldBookEntries } from './character.js';

export async function applyWorldBookUnit(fetchImpl, context, worldBookKey, changes) {
    const setWorldInfoCache = getAppContext().setWorldInfoCache;
    if (typeof setWorldInfoCache !== 'function') throw new Error('无法获取世界书缓存的归属');
    const worldBook = await postJson(
        fetchImpl,
        context,
        '/api/worldinfo/get',
        { name: worldBookKey },
        `Deep Clean World Book read failed for ${worldBookKey}`,
    );
    if (!isRecord(worldBook) || !isRecord(worldBook.entries)) {
        throw new Error(`世界书数据无效：${worldBookKey}`);
    }
    for (const change of changes) {
        const entry = worldBook.entries[change.locator.entryKey];
        if (!isRecord(entry) || entry.content !== change.originalText) {
            throw new Error(`冻结后世界书条目发生变化：${worldBookKey}/${change.locator.entryKey}`);
        }
        entry.content = change.reviewedText;
    }
    const saved = await postJson(
        fetchImpl,
        context,
        '/api/worldinfo/edit',
        { name: worldBookKey, data: worldBook },
        `Deep Clean World Book save failed for ${worldBookKey}`,
    );
    if (saved?.ok !== true) throw new Error(`世界书未确认保存：${worldBookKey}`);
    setWorldInfoCache(worldBookKey, worldBook);
    await syncEmbeddedWorldBookEntries(fetchImpl, context, worldBookKey, worldBook.entries);
}
