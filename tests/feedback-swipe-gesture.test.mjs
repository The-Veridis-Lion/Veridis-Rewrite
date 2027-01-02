import test from 'node:test';
import assert from 'node:assert/strict';
import {
    FEEDBACK_SWIPE_EXCLUDE,
    FEEDBACK_SWIPE_VIEWS,
    computeSwipeOffset,
    resolveSwipeAxis,
    shouldCommitSwipe,
} from '../src/feedback/swipeGesture.js';

test('内容区 <pre> 不再被一刀切排除，真实交互控件仍被排除', () => {
    assert.ok(!FEEDBACK_SWIPE_EXCLUDE.includes('pre'));
    assert.ok(!/(?:^|,\s*)table(?:\s*,|$)/.test(FEEDBACK_SWIPE_EXCLUDE));
    assert.ok(FEEDBACK_SWIPE_EXCLUDE.includes('input'));
    assert.ok(FEEDBACK_SWIPE_EXCLUDE.includes('button'));
    assert.ok(FEEDBACK_SWIPE_EXCLUDE.includes('#blai-feedback-rail'));
});

test('水平主导才锁横向，纵向滚动交还浏览器', () => {
    assert.equal(resolveSwipeAxis(-60, 12), 'horizontal');
    assert.equal(resolveSwipeAxis(60, 12), 'horizontal');
    assert.equal(resolveSwipeAxis(-12, 60), 'vertical');
    assert.equal(resolveSwipeAxis(-4, 4), null);
});

test('原生横向滚动仍有余量时让位给原生滚动', () => {
    assert.equal(resolveSwipeAxis(-60, 10, null, true), 'vertical');
    assert.equal(resolveSwipeAxis(-60, 10, 'horizontal', true), 'vertical');
    assert.equal(resolveSwipeAxis(-60, 10, 'horizontal', false), 'horizontal');
});

test('边界页加阻力，中间页按阻尼跟手且不超过上限', () => {
    assert.equal(computeSwipeOffset(100, 0), 100 * 0.35);
    assert.equal(computeSwipeOffset(-100, 3), -100 * 0.35);
    assert.equal(computeSwipeOffset(100, 1), 85);
    assert.equal(computeSwipeOffset(-500, 1), -96);
});

test('位移达阈值或快甩切页，短距离慢拖回弹，边界页不切', () => {
    assert.equal(shouldCommitSwipe(-60, 200, 0), 1);
    assert.equal(shouldCommitSwipe(60, 200, 1), -1);
    assert.equal(shouldCommitSwipe(-25, 40, 0), 1); // 0.625 px/ms 快甩
    assert.equal(shouldCommitSwipe(-25, 200, 0), 0); // 0.125 px/ms 回弹
    assert.equal(shouldCommitSwipe(60, 200, 0), 0); // 首页不能往右切
    assert.equal(shouldCommitSwipe(-60, 200, FEEDBACK_SWIPE_VIEWS.length - 1), 0);
});
