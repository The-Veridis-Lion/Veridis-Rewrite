// 通过 SillyTavern 设置负责 Persona 描述的持久化，以及保存后的实时 Persona 同步。

import { getDeepCleanHostOwnershipSnapshot, getSillyTavernContextSnapshot } from '../../host/context.js';
import { cloneJson, isRecord, postJson } from './io.js';

export async function applyPersonaUnit(fetchImpl, context, changes) {
    const response = await postJson(
        fetchImpl,
        context,
        '/api/settings/get',
        {},
        'Deep Clean Persona settings read failed',
    );
    if (typeof response?.settings !== 'string') throw new Error('人设设置响应中没有配置数据');
    let settings;
    try {
        settings = JSON.parse(response.settings);
    } catch {
        throw new Error('人设设置数据无效');
    }
    const powerUser = settings?.power_user;
    const descriptions = powerUser?.persona_descriptions;
    if (!isRecord(settings) || !isRecord(powerUser) || !isRecord(descriptions)) {
        throw new Error('人设设置的归属无效');
    }
    const livePowerUser = getSillyTavernContextSnapshot()?.powerUserSettings;
    if (!isRecord(livePowerUser) || !isRecord(livePowerUser.persona_descriptions)) {
        throw new Error('无法获取当前人设的归属');
    }

    for (const change of changes) {
        const personaKey = change.locator.personaKey;
        const descriptor = descriptions[personaKey];
        if (!isRecord(descriptor) || descriptor.description !== change.originalText) {
            throw new Error(`冻结后人设发生变化：${personaKey}`);
        }
        descriptor.description = change.reviewedText;
        if (settings.user_avatar === personaKey) powerUser.persona_description = change.reviewedText;
    }

    const saved = await postJson(
        fetchImpl,
        context,
        '/api/settings/save',
        settings,
        'Deep Clean Persona settings save failed',
    );
    if (saved?.result !== 'ok') throw new Error('人设设置未确认保存');

    const currentPersonaIdentity = getDeepCleanHostOwnershipSnapshot().currentPersonaIdentity;
    for (const change of changes) {
        const personaKey = change.locator.personaKey;
        const liveDescriptor = livePowerUser.persona_descriptions[personaKey];
        if (isRecord(liveDescriptor)) liveDescriptor.description = change.reviewedText;
        else livePowerUser.persona_descriptions[personaKey] = cloneJson(descriptions[personaKey]);
        if (currentPersonaIdentity === personaKey) livePowerUser.persona_description = change.reviewedText;
    }
}
