// 负责角色聊天分支持久化与当前打开分支的同步。Shujuku 协议转换仍委托给现有 Shujuku 模块。

import { getSillyTavernContextSnapshot } from '../../host/context.js';
import { cloneJson, isRecord, postJson } from './io.js';

// 数据库（Shujuku）写入链（replay/v1 → sqlText → pinyin-pro 539KB）改为按需加载：
// 只有真正应用到 shujuku-cell 时才动态 import，未装数据库插件的启动不付这份体积。
// 动态 import 走 ESM 模块缓存，多次调用只加载一次；与 contentItems 的读取链共享同一模块实例。
let shujukuApplyLoader = null;
function loadShujukuApply() {
    if (!shujukuApplyLoader) {
        shujukuApplyLoader = Promise.all([
            import('../../storage/deepClean/replay.js'),
            import('../../storage/deepClean/v1.js'),
        ]).then(([replay, v1]) => ({
            applyCurrentShujukuV2CellChanges: replay.applyCurrentShujukuV2CellChanges,
            prepareLateShujukuV1Migration: v1.prepareLateShujukuV1Migration,
        }));
    }
    return shujukuApplyLoader;
}

export function currentOpenCharacterBranch(context) {
    const groupId = context?.groupId;
    if (groupId !== null && groupId !== undefined && String(groupId) !== '') return null;
    if (!Array.isArray(context?.characters)) {
        throw new Error('无法获取当前角色卡对话的上下文');
    }
    const hasCharacter = context?.characterId !== null
        && context?.characterId !== undefined
        && String(context.characterId) !== '';
    const hasChat = context?.chatId !== null
        && context?.chatId !== undefined
        && String(context.chatId) !== '';
    if (!hasCharacter && !hasChat) return null;
    if (!hasCharacter || !hasChat) {
        throw new Error('当前角色卡对话的身份信息不完整');
    }
    const characterIndex = Number(context.characterId);
    const character = Number.isInteger(characterIndex) ? context.characters[characterIndex] : null;
    if (!isRecord(character) || typeof character.avatar !== 'string' || !character.avatar) {
        throw new Error('无法获取当前角色卡对话的头像');
    }
    return { characterKey: character.avatar, chatId: String(context.chatId) };
}

function currentBranchSnapshot(context, characterKey, chatId) {
    const current = currentOpenCharacterBranch(context);
    if (!current || current.characterKey !== characterKey || current.chatId !== chatId) return null;
    if (!Array.isArray(context.chat) || !isRecord(context.chatMetadata)) {
        throw new Error(`当前对话的归属无效：${characterKey}/${chatId}`);
    }
    return [
        {
            chat_metadata: cloneJson(context.chatMetadata),
            user_name: 'unused',
            character_name: 'unused',
        },
        ...cloneJson(context.chat),
    ];
}

function syncCurrentBranchLiveShujukuChanges(characterKey, chatId, branch, shujukuMessageIndexes, options = {}) {
    const context = getSillyTavernContextSnapshot();
    const current = currentOpenCharacterBranch(context);
    if (!current || current.characterKey !== characterKey || current.chatId !== chatId) return;
    if (!Array.isArray(context.chat)) {
        throw new Error(`保存后当前对话的归属无效：${characterKey}/${chatId}`);
    }
    for (const persistedIndex of shujukuMessageIndexes) {
        const liveMessage = context.chat[persistedIndex - 1];
        const savedMessage = branch[persistedIndex];
        if (!Number.isInteger(persistedIndex) || !isRecord(liveMessage) || !isRecord(savedMessage)) {
            throw new Error(`保存后无法找到当前对话的数据库消息：${characterKey}/${chatId}/${persistedIndex}`);
        }
        if (Object.prototype.hasOwnProperty.call(savedMessage, 'TavernDB_ACU_IsolatedData')) {
            liveMessage.TavernDB_ACU_IsolatedData = cloneJson(savedMessage.TavernDB_ACU_IsolatedData);
        } else if (options.includeV1Cleanup === true) {
            delete liveMessage.TavernDB_ACU_IsolatedData;
        }
        if (Object.prototype.hasOwnProperty.call(savedMessage, 'TavernDB_ACU_Identity')
            && savedMessage.TavernDB_ACU_Identity !== undefined) {
            liveMessage.TavernDB_ACU_Identity = cloneJson(savedMessage.TavernDB_ACU_Identity);
        } else {
            delete liveMessage.TavernDB_ACU_Identity;
        }
        if (options.includeV1Cleanup !== true) continue;
        for (const field of [
            'TavernDB_ACU_IndependentData',
            'TavernDB_ACU_Data',
            'TavernDB_ACU_SummaryData',
            'TavernDB_ACU_ModifiedKeys',
            'TavernDB_ACU_UpdateGroupKeys',
        ]) {
            if (Object.prototype.hasOwnProperty.call(savedMessage, field) && savedMessage[field] !== undefined) {
                liveMessage[field] = cloneJson(savedMessage[field]);
            }
            else delete liveMessage[field];
        }
    }
}

function syncCurrentBranchLiveChanges(characterKey, chatId, branch, ordinaryChanges, shujukuMessageIndexes) {
    const context = getSillyTavernContextSnapshot();
    const current = currentOpenCharacterBranch(context);
    if (!current || current.characterKey !== characterKey || current.chatId !== chatId) return;
    if (!Array.isArray(context.chat)) {
        throw new Error(`保存后当前对话的归属无效：${characterKey}/${chatId}`);
    }
    for (const change of ordinaryChanges) {
        const persistedIndex = change.locator.messageIndex;
        const liveIndex = persistedIndex - 1;
        const liveMessage = context.chat[liveIndex];
        const savedMessage = branch[persistedIndex];
        if (!Number.isInteger(persistedIndex) || !isRecord(liveMessage) || !isRecord(savedMessage)) {
            throw new Error(`保存后无法找到当前对话的消息：${characterKey}/${chatId}/${persistedIndex}`);
        }
        if (change.kind === 'user-message') {
            liveMessage.mes = savedMessage.mes;
        } else if (Number.isInteger(change.locator.swipeIndex)) {
            const swipeIndex = change.locator.swipeIndex;
            if (!Array.isArray(liveMessage.swipes) || !Array.isArray(savedMessage.swipes)) {
                throw new Error(`保存后无法找到当前对话的 Swipe 归属：${characterKey}/${chatId}/${persistedIndex}/${swipeIndex}`);
            }
            liveMessage.swipes[swipeIndex] = savedMessage.swipes[swipeIndex];
            if (swipeIndex === liveMessage.swipe_id) liveMessage.mes = savedMessage.mes;
        } else {
            liveMessage.mes = savedMessage.mes;
        }
    }
    syncCurrentBranchLiveShujukuChanges(characterKey, chatId, branch, shujukuMessageIndexes);
}

function validateChatHeader(branch, characterKey, chatId) {
    if (!Array.isArray(branch) || !isRecord(branch[0]) || !isRecord(branch[0].chat_metadata)) {
        throw new Error(`对话分支头信息无效：${characterKey}/${chatId}`);
    }
}

function prepareOrdinaryChatChanges(branch, changes) {
    const actions = [];
    for (const change of changes) {
        const locator = change.locator;
        const index = locator.messageIndex;
        const message = Number.isInteger(index) ? branch[index] : null;
        // 被 /hide 宏隐藏的楼层是 is_system:true 的普通消息；深度净化仍必须处理它们。
        if (!isRecord(message)) {
            throw new Error(`对话消息定位无效：${locator.characterKey}/${locator.chatId}/${index}`);
        }
        if (change.kind === 'user-message') {
            if (message.is_user !== true || message.mes !== change.originalText) {
                throw new Error(`冻结后用户消息发生变化：${locator.characterKey}/${locator.chatId}/${index}`);
            }
            actions.push(() => { message.mes = change.reviewedText; });
            continue;
        }
        if (change.kind !== 'assistant-swipe' || message.is_user !== false) {
            throw new Error(`AI 回复 Swipe 定位无效：${locator.characterKey}/${locator.chatId}/${index}`);
        }
        if (Number.isInteger(locator.swipeIndex)) {
            if (!Array.isArray(message.swipes)
                || typeof message.swipes[locator.swipeIndex] !== 'string'
                || message.swipes[locator.swipeIndex] !== change.originalText) {
                throw new Error(`冻结后 AI 回复 Swipe 发生变化：${locator.characterKey}/${locator.chatId}/${index}/${locator.swipeIndex}`);
            }
            actions.push(() => {
                message.swipes[locator.swipeIndex] = change.reviewedText;
                if (message.swipe_id === locator.swipeIndex) message.mes = change.reviewedText;
            });
            continue;
        }
        if (locator.branch !== 'main' || message.swipes !== undefined || message.mes !== change.originalText) {
            throw new Error(`冻结后 AI 回复主分支发生变化：${locator.characterKey}/${locator.chatId}/${index}`);
        }
        actions.push(() => { message.mes = change.reviewedText; });
    }
    actions.forEach((apply) => apply());
}

export async function applyBranchUnit(fetchImpl, context, characterKey, chatId, changes) {
    const liveBranch = currentBranchSnapshot(getSillyTavernContextSnapshot(), characterKey, chatId);
    const branch = liveBranch || await postJson(
        fetchImpl,
        context,
        '/api/chats/get',
        { avatar_url: characterKey, file_name: chatId },
        `深度清理 Chat Branch read failed for ${characterKey}/${chatId}`,
    );
    validateChatHeader(branch, characterKey, chatId);
    const ordinary = changes.filter((change) => change.kind !== 'shujuku-cell');
    const shujuku = changes.filter((change) => change.kind === 'shujuku-cell');
    const v1Shujuku = shujuku.filter((change) => change.storageProtocol === 'v1');
    // 保持原有调用节奏：即便 shujuku 为空，下游 applyCurrentShujukuV2CellChanges 仍照常调用。
    // 动态 import 走 ESM 缓存，这里只是把静态启动依赖挪到首次 apply 时按需取。
    const { applyCurrentShujukuV2CellChanges, prepareLateShujukuV1Migration } = await loadShujukuApply();
    if (v1Shujuku.length > 0) {
        const validationBranch = cloneJson(branch);
        prepareOrdinaryChatChanges(validationBranch, ordinary);
        await applyCurrentShujukuV2CellChanges(
            validationBranch,
            shujuku.filter((change) => change.storageProtocol !== 'v1'),
        );

        const migrationBranch = cloneJson(branch);
        const migration = await prepareLateShujukuV1Migration(migrationBranch, v1Shujuku, {
            chatId,
            context,
        });
        const migrationResult = await postJson(
            fetchImpl,
            context,
            '/api/chats/save',
            { avatar_url: characterKey, file_name: chatId, chat: migrationBranch, force: false },
            `深度清理 数据库 V1 migration save failed for ${characterKey}/${chatId}`,
        );
        if (migrationResult?.ok !== true) {
            throw new Error(`数据库 V1 迁移未确认保存：${characterKey}/${chatId}`);
        }
        if (liveBranch) {
            syncCurrentBranchLiveShujukuChanges(
                characterKey,
                chatId,
                migrationBranch,
                migration.changedMessageIndexes,
                { includeV1Cleanup: true },
            );
        }

        const migratedBranch = await postJson(
            fetchImpl,
            context,
            '/api/chats/get',
            { avatar_url: characterKey, file_name: chatId },
            `深度清理 migrated Chat Branch reload failed for ${characterKey}/${chatId}`,
        );
        validateChatHeader(migratedBranch, characterKey, chatId);
        prepareOrdinaryChatChanges(migratedBranch, ordinary);
        const shujukuMessageIndexes = await applyCurrentShujukuV2CellChanges(migratedBranch, shujuku);
        const mutationResult = await postJson(
            fetchImpl,
            context,
            '/api/chats/save',
            { avatar_url: characterKey, file_name: chatId, chat: migratedBranch, force: false },
            `深度清理 Chat Branch save failed for ${characterKey}/${chatId}`,
        );
        if (mutationResult?.ok !== true) {
            throw new Error(`对话分支未确认保存：${characterKey}/${chatId}`);
        }
        if (liveBranch) syncCurrentBranchLiveChanges(characterKey, chatId, migratedBranch, ordinary, shujukuMessageIndexes);
        return;
    }
    prepareOrdinaryChatChanges(branch, ordinary);
    const shujukuMessageIndexes = await applyCurrentShujukuV2CellChanges(branch, shujuku);
    const result = await postJson(
        fetchImpl,
        context,
        '/api/chats/save',
        { avatar_url: characterKey, file_name: chatId, chat: branch, force: false },
        `深度清理 Chat Branch save failed for ${characterKey}/${chatId}`,
    );
    if (result?.ok !== true) throw new Error(`对话分支未确认保存：${characterKey}/${chatId}`);
    if (liveBranch) syncCurrentBranchLiveChanges(characterKey, chatId, branch, ordinary, shujukuMessageIndexes);
}
