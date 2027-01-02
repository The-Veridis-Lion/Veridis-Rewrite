/**
 * 撤回后「重新净化」基线回归护栏。
 *
 * 守护 3.6.3 世界状态栏回退问题：首次净化冻结的快照不含宿主后续异步结算结果，
 * 撤回后重新净化若沿用旧快照，会把已结算状态栏与尾部变量块一起覆盖掉。
 * 运行：npm test（或 node --test tests/ai-recleanse-baseline.test.mjs）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { initAppContext } from '../src/host/appContext.js';
import { extensionName } from '../src/settings/defaults.js';
import { commitCurrentMessageText } from '../src/chat/messageBranch.js';
import { getMessageDiffMeta, setMessageDiffReverted, writeMessageDiffProgram } from '../src/diff/messageMeta.js';
import { applyAcceptedRewrites } from '../src/aiRewrite/apply.js';
import { buildAiRewriteTaskCheck } from '../src/aiRewrite/runtime/apply.js';

const OLD_TEXT = '他极其认真地记录。\n【⏳世界狀態欄結算中...】';
const TAIL = '\n\n<UpdateVariable>\n<JSONPatch>\n[]\n</JSONPatch>\n</UpdateVariable>\n\n<StatusPlaceHolderImpl/>';
const SETTLED_TEXT = '他极其认真地记录。\n【世界狀態欄】' + TAIL;
const EXPECTED_TEXT = '他认真地记录。\n【世界狀態欄】' + TAIL;

function setupHost(mes, meta) {
    globalThis.TavernHelper = { generateRaw() {} };
    // 写回后的宿主重渲染是异步收尾；提供最小 DOM 垫片，只让显示层安全空转。
    globalThis.document = {
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        body: null,
    };
    const msg = {
        is_user: false,
        mes,
        swipe_id: 0,
        swipes: [mes],
        extra: {},
    };
    writeMessageDiffProgram(msg, 'swipe:0', meta.originalMes, meta.programMes);
    if (meta.reverted) setMessageDiffReverted(msg, true, 'swipe:0');
    initAppContext({
        chat: [msg],
        updateMessageBlock() {},
        extension_settings: {
            [extensionName]: {
                rules: [{
                    name: '回归规则',
                    subRules: [{
                        mode: 'text',
                        rewriteMode: 'ai',
                        enabled: true,
                        targets: ['极其'],
                        replacements: [''],
                    }],
                }],
                aiRewrite: {
                    enabled: true,
                    baseUrl: 'http://localhost/test',
                    apiKey: 'test-key',
                    model: 'test-model',
                    protectXmlComments: true,
                },
            },
        },
    });
    return msg;
}

function acceptDeleteExtremely(task) {
    const accepted = new Map();
    for (const item of task.items) {
        if (item.text.includes('极其')) accepted.set(item.id, item.text.replace('极其', ''));
    }
    return applyAcceptedRewrites(task, accepted);
}

test('撤回后重新净化：以结算后的当前正文为基线，状态栏与尾部变量块保留', () => {
    const msg = setupHost(OLD_TEXT, { originalMes: OLD_TEXT, programMes: OLD_TEXT, reverted: false });
    commitCurrentMessageText(msg, SETTLED_TEXT, 'swipe:0');
    setMessageDiffReverted(msg, true, 'swipe:0');

    const { task, reason } = buildAiRewriteTaskCheck(0, { manual: true, recleanse: true });
    assert.equal(reason, '');
    assert.ok(task, '应构建重新净化任务');
    assert.equal(task.originalText, SETTLED_TEXT, '基线应为结算后正文，而非旧快照');
    assert.equal(task.recleanse, true);

    const result = acceptDeleteExtremely(task);
    assert.equal(result.committed, true);
    assert.equal(msg.mes, EXPECTED_TEXT);
    assert.equal(msg.swipes[0], EXPECTED_TEXT, '当前 swipe 应与正文一致');
    assert.ok(msg.mes.includes('【世界狀態欄】'), '已结算状态栏不得回退为结算中');
    assert.ok(msg.mes.includes('<StatusPlaceHolderImpl/>'), '尾部渲染占位符不得丢失');
    assert.equal(getMessageDiffMeta(msg, 'swipe:0').originalMes, SETTLED_TEXT, '快照基线应刷新为结算后正文');
});

test('普通手动改写：仍沿用保留原文并保留外部追加尾部', () => {
    const mes = OLD_TEXT + TAIL;
    const msg = setupHost(mes, { originalMes: OLD_TEXT, programMes: OLD_TEXT, reverted: false });

    const { task, reason } = buildAiRewriteTaskCheck(0, { manual: true });
    assert.equal(reason, '');
    assert.ok(task);
    assert.equal(task.originalText, OLD_TEXT, '普通手动改写仍以保留原文为基线');

    const result = acceptDeleteExtremely(task);
    assert.equal(result.committed, true);
    assert.equal(msg.mes, '他认真地记录。\n【⏳世界狀態欄結算中...】' + TAIL);
    assert.equal(msg.swipes[0], msg.mes);
});

test('撤回后重新净化且正文未变化：基线仍等于快照，正常写回', () => {
    const msg = setupHost(OLD_TEXT, { originalMes: OLD_TEXT, programMes: OLD_TEXT, reverted: true });

    const { task, reason } = buildAiRewriteTaskCheck(0, { manual: true, recleanse: true });
    assert.equal(reason, '');
    assert.ok(task);
    assert.equal(task.originalText, OLD_TEXT);

    const result = acceptDeleteExtremely(task);
    assert.equal(result.committed, true);
    assert.equal(msg.mes, '他认真地记录。\n【⏳世界狀態欄結算中...】');
    assert.equal(msg.swipes[0], msg.mes);
});
