import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { bindHostLifecycleEvents } from '../src/host/lifecycleEvents.js';
import { generationLifecycle } from '../src/host/generationLifecycle.js';
import { flushIncrementalChatSave } from '../src/chat/persistence.js';
import { markRegexDirty } from '../src/rules/state.js';
import {
    buildAiRewriteTaskCheck,
    cancelAiRewriteTask,
    getActiveAiRewriteBranchKeyForMessage,
    hasInvalidAiRewriteTarget,
    isLiveAiRewriteTargetMessage,
    markAiRewriteFinalCleanseReady,
    markAiRewriteTargetEdited,
    maybeNotifyAiRewriteReadyFromStreamingText,
    resetAiRewriteRuntimeState,
    runAiRewriteForMessageNow,
    scheduleAiRewriteForMessage,
    validateAiRewriteMessageTarget,
} from '../src/aiRewrite/runtime.js';
import { getTaskFreshnessIssue } from '../src/aiRewrite/task.js';
import { streamingRuntimeState } from '../src/host/streamingState.js';
import {
    getMessageDiffMeta, isMessageDiffReverted, migrateChatDiffMetadata, pruneChatDiffMetadata,
    setMessageDiffReverted, writeMessageDiffProgram,
} from '../src/diff/messageMeta.js';
import { recleanseDiffMessageAtIndex } from '../src/diff/events.js';
import { cleanseMessageDataAtIndex } from '../src/chat/cleanse.js';
import { deferred } from './helpers/async.mjs';
import { installProgressToasts, installReply, setupFinalization, startScheduledRewrite } from './helpers/finalization.mjs';
import { installHostEvents, installTavernHelper, makeAssistantMessage } from './helpers/host.mjs';

function setupReceipt(t) {
    const h = setupFinalization(t);
    document.querySelectorAll = () => [];
    h.msg.swipe_id = 0;
    h.msg.swipes = [h.msg.mes];
    h.settings.rules[0].subRules.push({
        enabled: true, mode: 'text', rewriteMode: 'program', targets: ['独立'], replacements: ['另行'],
    });
    markRegexDirty();
    const events = installHostEvents(t, [
        'MESSAGE_EDITED', 'MESSAGE_RECEIVED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED', 'MESSAGE_SWIPE_DELETED',
    ]);
    const saves = [];
    h.host.saveChat = async () => { saves.push(structuredClone(h.msg)); };
    bindHostLifecycleEvents();
    t.after(async () => {
        resetAiRewriteRuntimeState();
        generationLifecycle.cancelActive('test-reset');
        await flushIncrementalChatSave();
        markRegexDirty();
    });
    return {
        ...h, events, saves,
        edit: id => events.emit('MESSAGE_EDITED', id),
        receive: id => events.emit('MESSAGE_RECEIVED', id),
    };
}

async function startEarlyRequest(t, withProgress = false) {
    const h = setupReceipt(t);
    const toasts = withProgress ? installProgressToasts(t) : [];
    const response = deferred();
    const generate = t.mock.fn(() => response.promise);
    t.after(installTavernHelper(generate));
    t.after(() => response.resolve('{}'));
    await startScheduledRewrite(t, h.payload);
    assert.equal(generate.mock.callCount(), 1);
    assert.equal(h.session.requestState, 'running');
    async function reply(text) {
        response.resolve(text);
        await settle();
        assert.notEqual(h.session.requestState, 'running');
    }
    return { ...h, reply, toasts };
}

for (const event of ['MESSAGE_SWIPED', 'MESSAGE_DELETED']) {
    test(`${event} cancels only the targeted rewrite and discards a late response`, async t => {
        const h = await startEarlyRequest(t);
        h.receive(0);
        h.chat.push(makeAssistantMessage('other'));
        function change(index) {
            const msg = h.chat[index];
            if (event === 'MESSAGE_DELETED') {
                h.chat.splice(index, 1);
            } else {
                msg.swipes = [msg.mes, 'selected'];
                msg.swipe_id = 1;
                msg.mes = msg.swipes[1];
            }
            const snapshot = structuredClone(msg);
            h.events.emit(event, event === 'MESSAGE_DELETED' ? h.chat.length : index);
            return snapshot;
        }
        change(1);
        assert.equal(generationLifecycle.getActive(), h.session);
        assert.equal(h.session.requestState, 'running');
        const snapshot = change(0);
        assert.equal(generationLifecycle.getActive(), null);
        await h.reply('{"hit-1":"late"}');
        assert.equal(await flushIncrementalChatSave(), false);
        assert.deepEqual(h.msg, snapshot);
        assert.deepEqual(h.saves, []);
    });
}

test('pruned revert protection follows Swipe deletion and only explicit recleanse uses the edited text', async t => {
    const { msg, chat, events, saves } = setupReceipt(t);
    msg.swipes = ['delete', '独立原文', 'other'];
    msg.swipe_id = 1;
    msg.mes = msg.swipes[1];
    writeMessageDiffProgram(msg, 'swipe:1', msg.mes, '另行原文');
    setMessageDiffReverted(msg, true);
    assert.equal(pruneChatDiffMetadata(chat, []), 0);
    msg.swipes.shift();
    msg.swipe_id = 0;
    events.emit('MESSAGE_SWIPE_DELETED', { messageId: 0, swipeId: 0, newSwipeId: 0 });
    await flushIncrementalChatSave();
    assert.deepEqual(saves, [msg]);
    assert.equal(isMessageDiffReverted(saves[0]), true);
    assert.equal(getMessageDiffMeta(msg), null);
    msg.swipe_id = 1;
    msg.mes = msg.swipes[1];
    assert.equal(isMessageDiffReverted(msg), false);
    assert.equal(recleanseDiffMessageAtIndex(0), false);
    msg.swipe_id = 0;
    msg.mes = msg.swipes[0] = '独立修改，极其认真。';
    assert.equal(cleanseMessageDataAtIndex(0), false);
    assert.equal(buildAiRewriteTaskCheck(0).reason, '目标消息已撤回改写');
    assert.equal(recleanseDiffMessageAtIndex(0), true);
    assert.deepEqual(msg.swipes, ['另行修改，极其认真。', 'other']);
    assert.equal(msg.mes, msg.swipes[0]);
    assert.equal(isMessageDiffReverted(msg), false);
    assert.equal(getMessageDiffMeta(msg).originalMes, '独立修改，极其认真。');
});

test('migrated message-wide protection covers both Swipes until a successful explicit recleanse', t => {
    const { msg, chat } = setupReceipt(t);
    msg.__blai_is_reverted = true;
    msg.swipes = [msg.mes, '独立修改'];
    assert.equal(migrateChatDiffMetadata(chat), true);
    assert.equal(isMessageDiffReverted(msg), true);
    msg.swipe_id = 1;
    msg.mes = msg.swipes[1];
    assert.equal(isMessageDiffReverted(msg), true);
    assert.equal(recleanseDiffMessageAtIndex(0), true);
    assert.equal(msg.mes, '另行修改');
    assert.equal(isMessageDiffReverted(msg), false);
    msg.swipe_id = 0;
    msg.mes = msg.swipes[0];
    assert.equal(isMessageDiffReverted(msg), false);
    assert.equal(getMessageDiffMeta(msg), null);
});

test('deleting a middle Swipe shifts the surviving Diff history and saves it once', async t => {
    const { msg, events, saves } = setupReceipt(t);
    msg.swipes = ['first', 'middle', 'last'];
    msg.swipes.forEach((text, index) => writeMessageDiffProgram(msg, `swipe:${index}`, 'original ' + text, text));
    msg.swipes.splice(1, 1);
    msg.swipe_id = 1;
    msg.mes = msg.swipes[1];
    events.emit('MESSAGE_SWIPE_DELETED', { messageId: 0, swipeId: 1, newSwipeId: 1 });
    await flushIncrementalChatSave();
    assert.equal(getMessageDiffMeta(msg, 'swipe:0').originalMes, 'original first');
    assert.equal(getMessageDiffMeta(msg).originalMes, 'original last');
    assert.equal(getMessageDiffMeta(msg, 'swipe:2'), null);
    assert.deepEqual(saves, [msg]);
});

for (const layout of ['materialized', 'unallocated', 'pending']) {
    test(`an edit before any early request prevents automatic finalization (${layout})`, (t) => {
        const h = setupReceipt(t);
        if (layout === 'unallocated') {
            delete h.msg.swipe_id;
            delete h.msg.swipes;
        } else if (layout === 'pending') {
            h.msg.swipes.length++;
            h.msg.swipe_id = 1;
        }
        h.msg.mes = '用户独立编辑。';
        h.edit(0);
        h.receive(0);
        assert.equal(h.msg.mes, '用户独立编辑。');
        assert.equal(getMessageDiffMeta(h.msg), null);
        assert.deepEqual(h.saves, []);
    });
}

test('streaming XML readiness cannot reclaim an already edited message as a fresh source', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = setupReceipt(t);
    const counter = installReply(t);
    h.settings.aiRewrite.xmlScopeTag = 'body';
    h.msg.mes = '<body>用户极其独立。</body>';
    h.edit(0);
    streamingRuntimeState.isStreamingGeneration = true;
    t.after(() => { streamingRuntimeState.isStreamingGeneration = false; });
    maybeNotifyAiRewriteReadyFromStreamingText(0, h.msg.mes, { ...h.payload, hostCommitted: true });
    h.receive(0);
    assert.equal(h.session.requestState, 'stale');
    t.mock.timers.tick(1);
    await settle();
    assert.equal(h.session.requestState, 'stale');
    assert.equal(counter.calls, 0);
    assert.equal(h.msg.mes, '<body>用户极其独立。</body>');
    assert.deepEqual(h.saves, []);
});

test('a stale scheduled request cannot release a different Swipe to Program', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = setupReceipt(t);
    const counter = installReply(t);
    const { task } = buildAiRewriteTaskCheck(h.payload);
    assert.equal(scheduleAiRewriteForMessage(h.payload, { preparedTask: task }), true);
    h.msg.swipe_id = 1;
    h.msg.mes = '独立分支。';
    h.msg.swipes.push(h.msg.mes);
    writeMessageDiffProgram(h.msg, 'swipe:1', '分支原文', h.msg.mes);
    assert.equal(h.session.requestState, 'scheduled');
    t.mock.timers.tick(1);
    await settle();
    assert.equal(h.session.requestState, 'stale');
    h.receive(0);
    assert.equal(counter.calls, 0);
    assert.equal(h.msg.mes, '独立分支。');
    assert.equal(getMessageDiffMeta(h.msg)?.originalMes, '分支原文');
    assert.deepEqual(h.saves, []);
});

test('an edit notification without changed text preserves the pending result', async (t) => {
    const h = await startEarlyRequest(t);
    await h.reply('{"hit-1":"改写。"}');
    assert.equal(h.session.requestState, 'succeeded');
    h.edit(0);
    h.receive(0);
    assert.equal(h.msg.mes, '改写。');
    assert.equal(h.saves.length, 1);
});

test('discarding an edited automatic target leaves a separate manual request alone', async (t) => {
    const h = setupReceipt(t);
    h.chat.push(makeAssistantMessage('极其认真。'));
    const reply = deferred();
    const generate = t.mock.fn(() => reply.promise);
    t.after(installTavernHelper(generate));
    t.after(() => reply.resolve('{}'));
    const manual = runAiRewriteForMessageNow(1, { manual: true });
    await settle();
    assert.equal(generate.mock.callCount(), 1);
    h.msg.mes = '独立编辑。';
    h.edit(0);
    h.receive(0);
    reply.resolve('{"hit-1":"手动改写。"}');
    await manual;
    assert.equal(generate.mock.callCount(), 1);
    assert.equal(h.chat[1].mes, '手动改写。');
    assert.equal(h.msg.mes, '独立编辑。');
});

for (const order of ['accepted-first', 'failure-first', 'edit-first', 'receipt-before-reply']) {
    test(`a user edit blocks automatic AI and Program before Diff reset (${order})`, async (t) => {
        const h = await startEarlyRequest(t);
        writeMessageDiffProgram(h.msg, 'swipe:0', '原文', h.msg.mes);
        const previous = getMessageDiffMeta(h.msg);
        const response = '{"hit-1":"改写。"}';
        if (order === 'accepted-first' || order === 'failure-first') {
            await h.reply(order === 'accepted-first' ? response : 'invalid json');
        }
        h.msg.mes = '用户独立编辑。';
        h.edit(0);
        if (order === 'edit-first') {
            await h.reply(response);
        }
        h.receive(0);
        if (order === 'receipt-before-reply') {
            await h.reply(response);
        }
        await flushIncrementalChatSave();
        assert.equal(h.msg.mes, '用户独立编辑。');
        assert.deepEqual(h.msg.swipes, [h.msg.mes]);
        assert.deepEqual(getMessageDiffMeta(h.msg), previous);
        assert.deepEqual(h.saves, []);
    });
}

test('a mismatched final Swipe cannot clear the other branch history', async (t) => {
    const h = await startEarlyRequest(t);
    await h.reply('{"hit-1":"改写。"}');
    assert.equal(h.session.requestState, 'succeeded');
    h.msg.swipe_id = 1;
    h.msg.mes = '独立分支。';
    h.msg.swipes.push(h.msg.mes);
    writeMessageDiffProgram(h.msg, 'swipe:1', '分支原文', h.msg.mes);
    h.receive(0);
    assert.equal(getMessageDiffMeta(h.msg)?.originalMes, '分支原文');
    assert.deepEqual(h.saves, []);
});

for (const order of ['success-first', 'failure-first', 'success-last', 'failure-last', 'cancel-last']) {
    test(`a removed AI target leaves independent Program rules to run once (${order})`, async (t) => {
        const h = await startEarlyRequest(t, true);
        const final = '独立终稿。';
        const response = order.startsWith('failure') ? 'invalid json' : '{"hit-1":"改写。"}';
        if (order.endsWith('first')) {
            await h.reply(response);
        }
        h.msg.mes = final;
        h.msg.swipes[0] = final;
        h.receive(0);
        if (order.endsWith('last')) {
            assert.deepEqual(h.saves, []);
            if (order === 'cancel-last') cancelAiRewriteTask('user-terminated');
            await h.reply(response);
        }
        h.receive(0);
        await flushIncrementalChatSave();
        assert.equal(h.msg.mes, '另行终稿。');
        assert.deepEqual(h.msg.swipes, [h.msg.mes]);
        assert.deepEqual(getMessageDiffMeta(h.msg), {
            originalMes: final, programMes: h.msg.mes, aiMes: null, reverted: false,
        });
        assert.deepEqual(h.saves, [h.msg]);
        assert.equal(h.toasts[0].toast.removed, true);
    });
}

test('terminating a scheduled task after its receipt returns the final to Program', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = setupReceipt(t);
    const toasts = installProgressToasts(t);
    const counter = installReply(t);
    h.settings.aiRewrite.xmlScopeTag = 'body';
    h.msg.mes = '<body>极其认真。</body>';
    h.msg.swipes[0] = h.msg.mes;
    streamingRuntimeState.isStreamingGeneration = true;
    t.after(() => { streamingRuntimeState.isStreamingGeneration = false; });
    maybeNotifyAiRewriteReadyFromStreamingText(0, h.msg.mes, { ...h.payload, hostCommitted: true });
    h.receive(0);
    assert.equal(h.session.requestState, 'scheduled');
    toasts[0].stop();
    t.mock.timers.tick(1);
    await settle();
    await flushIncrementalChatSave();
    assert.equal(h.msg.mes, '<body>认真认真。</body>');
    assert.equal(getMessageDiffMeta(h.msg).aiMes, null);
    assert.equal(h.saves.length, 1);
    assert.equal(counter.calls, 0);
});

test('failed deferred apply releases final ownership to the normal cleanse', async (t) => {
    const h = setupFinalization(t);
    installReply(t);
    await startScheduledRewrite(t, h.payload);
    assert.equal(generationLifecycle.getSession(h.generationId)?.requestState, 'succeeded');
    h.msg.mes = '完全不同的正文。';
    assert.equal(markAiRewriteFinalCleanseReady(h.payload), false);
});

test('a deferred commit with an unchanged target keeps final ownership and the annotation', async (t) => {
    const h = setupFinalization(t, { text: '甲极其认真。\n乙极其专注。' });
    const original = h.msg.mes;
    t.after(installTavernHelper(async () => '{"hit-1":"甲认真。","hit-2":"乙极其专注。"}'));
    await startScheduledRewrite(t, h.payload);
    assert.equal(h.session.requestState, 'succeeded');
    assert.equal(h.msg.mes, original);
    const ownsFinal = markAiRewriteFinalCleanseReady(h.payload);
    assert.equal(h.msg.mes, '甲认真。\n乙极其专注。');
    assert.equal(getMessageDiffMeta(h.msg).aiUnchanged[0].reason, 'unchanged');
    assert.equal(ownsFinal, true);
});

test('a failed early request waits for the final source before applying Program fallback', async (t) => {
    const h = setupFinalization(t);
    const original = h.msg.mes;
    t.after(installTavernHelper(async () => 'invalid json'));
    await startScheduledRewrite(t, h.payload);
    assert.equal(h.session.requestState, 'failed');
    assert.equal(h.msg.mes, original);
    assert.equal(getMessageDiffMeta(h.msg), null);
    h.msg.mes += '追加。';
    assert.equal(markAiRewriteFinalCleanseReady(h.payload), true);
    assert.equal(h.msg.mes, '他认真认真地检查桌面。追加。');
});

test('fallback that cannot apply does not claim the final commit', t => {
    const h = setupFinalization(t, {
        ai: { apiKey: '' },
        extra: [makeAssistantMessage('后面的消息。')],
    });
    assert.equal(markAiRewriteFinalCleanseReady(h.payload), false);
});

test('automatic targets become stale after a user edit', (t) => {
    const h = setupFinalization(t);
    t.after(installTavernHelper(async () => '{}'));
    const taskCheck = buildAiRewriteTaskCheck(h.payload);
    const task = taskCheck.task;
    assert.ok(task, taskCheck.reason);
    assert.equal(typeof markAiRewriteTargetEdited, 'function');
    markAiRewriteTargetEdited(0, task.branchKey);
    h.msg.mes = `${h.msg.mes} 用户改动`;
    assert.equal(getTaskFreshnessIssue(task), 'message-text-changed');
});

test('a frozen automatic target follows the message reference and original Swipe until reset', (t) => {
    const h = setupFinalization(t);
    installReply(t);
    h.msg.swipes = [h.msg.mes, h.msg.mes];
    h.msg.swipe_id = 0;
    assert.equal(isLiveAiRewriteTargetMessage(h.msg), false);
    const { task } = buildAiRewriteTaskCheck(h.payload);
    assert.equal(getActiveAiRewriteBranchKeyForMessage(h.msg), 'swipe:0');
    assert.equal(validateAiRewriteMessageTarget(h.payload).ok, true);
    markAiRewriteTargetEdited(0, 'swipe:1');
    h.msg.mes += '追加内容。';
    assert.equal(getTaskFreshnessIssue(task), '');
    h.msg.swipe_id = 1;
    assert.equal(validateAiRewriteMessageTarget(h.payload).reason, 'branch-changed');
    assert.equal(getActiveAiRewriteBranchKeyForMessage(h.msg), 'swipe:0');
    h.chat[0] = { ...h.msg };
    assert.equal(hasInvalidAiRewriteTarget(h.chat), true);
    assert.equal(isLiveAiRewriteTargetMessage(h.chat[0]), false);
    assert.equal(validateAiRewriteMessageTarget(h.payload).reason, 'message-reference-changed');
    resetAiRewriteRuntimeState();
    assert.equal(isLiveAiRewriteTargetMessage(h.msg), false);
    assert.equal(hasInvalidAiRewriteTarget(h.chat), false);
});
