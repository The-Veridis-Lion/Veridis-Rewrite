import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initAppContext } from '../src/host/appContext.js';
import { extensionName } from '../src/settings/defaults.js';
import { getLatestAssistantMessageIndices, getLatestTrackableDiffIndices, getRetainedDiffIndices, shouldShowDiffEntry } from '../src/diff/tracking.js';
import { getMessageDiffMeta, pruneChatDiffMetadata, writeMessageDiffProgram } from '../src/diff/messageMeta.js';
import { buildRuleSearchResults, buildRuleSearchView } from '../src/rules/view/search.js';
import { cancelDeepCleanReviewComparisons, resolveDeepCleanReviewedText, setDeepCleanReviewBlockText, setDeepCleanReviewEqualText, waitForDeepCleanReviewEdits } from '../src/deepClean/review.js';
import { deriveDeepCleanCompletionSummary } from '../src/deepClean/lifecycle/selection.js';
import { getTextDiffOperations } from '../src/diff/textDiff.js';

test('占位回复不挤掉上一条记录，其他 Swipe 保留，完成后恢复原上限', () => {
    const chat = [{ mes: '早' }, { mes: '改后' }, { is_user: true, mes: '用户' }];
    const settings = { diffTrackedMessageLimit: 1 };
    initAppContext({ chat, extension_settings: { [extensionName]: settings } });
    assert.deepEqual(getLatestTrackableDiffIndices(), [1]);
    writeMessageDiffProgram(chat[1], 'message', '原稿', '改后');
    const pending = { mes: '...', swipe_id: 1, swipes: ['其他分支', '...'] };
    chat.push(pending);
    writeMessageDiffProgram(pending, 'swipe:0', '其他原稿', '其他分支');
    for (const placeholder of ['...', '', '  ... ']) {
        pending.mes = placeholder;
        assert.deepEqual(getLatestAssistantMessageIndices(chat, 1), [3]);
        assert.deepEqual(getLatestTrackableDiffIndices(), [1]);
        assert.deepEqual(getRetainedDiffIndices(), [1, 3]);
        assert.equal(shouldShowDiffEntry(3), false);
        assert.equal(pruneChatDiffMetadata(chat, getRetainedDiffIndices()), -1);
        assert.equal(getMessageDiffMeta(chat[1], 'message').originalMes, '原稿');
    }
    pending.mes = '完成';
    assert.deepEqual(getLatestTrackableDiffIndices(), [3]);
    assert.equal(pruneChatDiffMetadata(chat, getRetainedDiffIndices()), 1);
    assert.equal(getMessageDiffMeta(pending, 'swipe:0').originalMes, '其他原稿');
    settings.enableVisualDiff = false;
    assert.equal(shouldShowDiffEntry(3), false);
});

test('命中分组名只投影一张分组卡，按原下标定位单条改写要求和原有字段', () => {
    const rules = [{ name: '<雨巷>', enabled: false, subRules: [
        { targets: ['光'], replacements: ['亮'], remark: '注释' },
        { targets: ['巷子'], rewriteMode: 'ai', aiPromptTemplate: 'KeepCase' },
    ] }];
    initAppContext({ extension_settings: { [extensionName]: { rules } } });
    const view = buildRuleSearchView('雨巷');
    assert.equal(view.groupCards.length, 1);
    assert.equal(view.groupCards[0].ruleIndex, 0);
    assert.equal(view.groupCards[0].count, 2);
    assert.equal(view.groupCards[0].previews.length, 2);
    assert.equal(view.groupCards[0].groupName, '&lt;<mark class="blai-search-mark">雨巷</mark>&gt;');
    assert.equal(view.itemHits.length, 0);
    assert.deepEqual(buildRuleSearchResults('keepcase').map(item => [item.key, item.isEnabled]), [['0:1', false]]);
    for (const query of ['光', '亮', '注释']) assert.equal(buildRuleSearchResults(query)[0].key, '0:0');
    assert.deepEqual(buildRuleSearchResults(' '), []);
});

function reviewFixture(t) {
    const messages = [];
    const original = globalThis.Worker;
    globalThis.Worker = class {
        postMessage({ pairs }) {
            messages.push(pairs);
            queueMicrotask(() => this.onmessage?.({ data: {
                result: pairs.map(({oldText, newText}) => getTextDiffOperations(oldText, newText)),
            } }));
        }
        terminate() {}
    };
    t.after(() => {
        if (original === undefined) delete globalThis.Worker;
        else globalThis.Worker = original;
    });
    const session = { reviewItems: [{ itemIndex: 0, blocks: [
        { type: 'equal', runs: [{ text: '正文', source: 'original' }] },
        { type: 'diff', active: 'new', oldRuns: [{ text: '旧', source: 'baseline' }], newRuns: [{ text: '新', source: 'baseline' }] },
    ] }] };
    return { messages, session };
}

test('连续输入按块合并，立即应用会等待原文区和改写段全部完成', async t => {
    const { session, messages } = reviewFixture(t);
    const edits = ['新一', '新二', '新三'].map(text => setDeepCleanReviewBlockText(session, 0, 1, text));
    edits.push(setDeepCleanReviewEqualText(session, 0, 0, '正文改'));
    assert.equal(messages.length, 0);
    await waitForDeepCleanReviewEdits(session);
    await Promise.all(edits);
    assert.equal(messages.length, 2);
    assert.equal(resolveDeepCleanReviewedText(session, 0), '正文改新三');
});

test('停止、恢复原值均不启动无用比较，过期输入不能回写', async t => {
    const { messages, session } = reviewFixture(t);
    const edit = setDeepCleanReviewBlockText(session, 0, 1, '不应保存');
    cancelDeepCleanReviewComparisons(session);
    await edit;
    const reset = setDeepCleanReviewBlockText(session, 0, 1, '新');
    await waitForDeepCleanReviewEdits(session);
    await reset;
    assert.equal(messages.length, 0);
    assert.equal(resolveDeepCleanReviewedText(session, 0), '正文新');
});

test('写入失败与 AI 未处理分别计数，旧诊断仍按内容项去重', () => {
    const summary = deriveDeepCleanCompletionSummary({
        run: { input: { processingMode: 'program-ai', chats: [], characterKeys: [] },
            scanResult: { affectedItemIndexes: [0, 1, 2], affectedItemCount: 3, scannedItemCount: 3 } },
        applyResults: [{ unitResults: [{ status: 'failed', itemIndexes: [0] }, {status: 'applied', itemIndexes: [1]}] }],
        processedRuns: [{ aiRequestPlan: {requests: [{}], oversizedItemIndexes: []}, aiFailedRequestIndexes: [0], aiFailedItemIndexes: [2] }],
    });
    assert.equal(summary.failedItemCount, 2);
    assert.equal(summary.writeFailedItemCount, 1);
    assert.equal(summary.aiFailedOriginalItemCount, 1);
    assert.equal(summary.appliedItemCount, 1);
});
