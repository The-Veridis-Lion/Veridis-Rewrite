import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReplacementText } from '../src/rules/events/testPreviewText.js';

test('替换为空时命中原文加红色删除线，不生成空的绿色 ins', () => {
    const built = buildReplacementText('这里有一些陈词滥调需要清理', [{ start: 5, end: 9 }], 'simple', []);
    assert.equal(built.isEmptyReplacement, true);
    assert.equal(built.replacedCount, 1);
    assert.equal(built.html, '这里有一些<del class="blai-regex-replace-del">陈词滥调</del>需要清理');
    assert.ok(!built.html.includes('<ins'));
});

test('有改写时原文红删、替换词绿增', () => {
    const built = buildReplacementText('这里有一些陈词滥调', [{ start: 5, end: 9 }], 'simple', ['常用表达']);
    assert.equal(built.isEmptyReplacement, false);
    assert.equal(built.html, '这里有一些<del class="blai-regex-replace-del">陈词滥调</del><ins class="blai-regex-replace-ins">常用表达</ins>');
});

test('替换结果与原文相同时不添加删除线或新增标记', () => {
    const built = buildReplacementText('微微一笑', [{ start: 0, end: 2 }], 'simple', ['微微']);
    assert.equal(built.html, '微微一笑');
});

test('替换项数组内含空串时同样不输出空 ins', () => {
    const built = buildReplacementText('甲乙丙', [{ start: 0, end: 1 }, { start: 2, end: 3 }], 'simple', ['']);
    assert.equal(built.html, '<del class="blai-regex-replace-del">甲</del>乙<del class="blai-regex-replace-del">丙</del>');
});

test('纯删除多命中与 HTML 特殊字符转义', () => {
    const built = buildReplacementText('<a>与<b>', [
        { start: 0, end: 3 },
        { start: 4, end: 7 },
    ], 'simple', []);
    assert.equal(built.replacedCount, 2);
    assert.equal(built.html, '<del class="blai-regex-replace-del">&lt;a&gt;</del>与<del class="blai-regex-replace-del">&lt;b&gt;</del>');
});

test('正则捕获组替换仍走真实处理器', () => {
    const built = buildReplacementText('ab12', [{ start: 0, end: 4, args: ['ab', '12', 0, 'ab12'] }], 'regex', ['$2-$1']);
    assert.equal(built.html, '<del class="blai-regex-replace-del">ab12</del><ins class="blai-regex-replace-ins">12-ab</ins>');
});
