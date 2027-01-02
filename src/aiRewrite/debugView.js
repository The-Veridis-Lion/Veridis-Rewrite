import { formatLocalLogTime } from './logTime.js';
/**
 * AI 改写诊断的显示层：时间线排版、连续事件合并与面板就地刷新。
 * 中文标签表与字段格式化见 debugViewFormat.js。
 */
import { debugLogLimit } from './debugStore.js';
import { debugStageDisplayLabels, eventDisplayFields, hasDisplayValue, formatDebugDisplayFields, localizeValue } from './debugViewFormat.js';
const debugClockFormatter = new Intl.DateTimeFormat('en-GB', {
    hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const debugDateFormatter = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric', month: '2-digit', day: '2-digit',
});

function formatTimeZonePart(formatter, isoTime, type) {
    const date = new Date(String(isoTime || ''));
    if (Number.isNaN(date.getTime())) return '';
    return formatter.formatToParts(date).find(part => part.type === type)?.value || '';
}

function formatClockLabel(isoTime) {
    const date = new Date(String(isoTime || ''));
    if (Number.isNaN(date.getTime())) return String(isoTime || '');
    return ['hour', 'minute', 'second'].map(type => formatTimeZonePart(debugClockFormatter, isoTime, type)).join(':');
}

function formatDateLabel(isoTime) {
    const date = new Date(String(isoTime || ''));
    if (Number.isNaN(date.getTime())) return '';
    return ['year', 'month', 'day'].map(type => formatTimeZonePart(debugDateFormatter, isoTime, type)).join('-');
}

// 只有一条"消息序号"的事件不必重复这一项，正文里已经说清了。
const redundantSingleFields = new Set(['index', 'messageId']);

function formatDebugDisplayEvent(event) {
    const details = event?.details && typeof event.details === 'object' ? event.details : {};
    const stage = String(event?.stage || '');
    let fields = eventDisplayFields(stage, details).filter(field => hasDisplayValue(details, field));
    if (fields.length === 1 && redundantSingleFields.has(fields[0])) fields = [];
    const stageLabel = debugStageDisplayLabels[stage] || `未归类事件（${stage}）`;
    const heading = `${formatLocalLogTime(event?.time)}｜${stageLabel}`;
    const fieldLines = formatDebugDisplayFields(details, fields).map(line => `    ${line}`);
    return fieldLines.length > 0 ? [heading, ...fieldLines].join('\n') : heading;
}

const quietTriggerReasons = new Set(['dry-run', 'background-generation', 'no-active-generation']);

// 判一件事是不是"空转"：宿主起了生成、消息到了、但没有进入改写流程。
// 这类事件一次对话里会刷十几条，整段合并成一行摘要，不逐条铺开。
function isQuietDebugEvent(event) {
    const stage = String(event?.stage || '');
    const details = event?.details && typeof event.details === 'object' ? event.details : {};
    if (stage === 'generation-start-ignored') return quietTriggerReasons.has(String(details.reason || ''));
    if (stage === 'payload-rejected') return String(details.reason || '') === 'no-active-generation';
    if (stage === 'message-received-observed') return !String(details.generationId || '');
    return false;
}

const quietClusterGapMs = 30_000;

function formatQuietCluster(cluster) {
    const first = cluster[0];
    const last = cluster[cluster.length - 1];
    const startClock = formatClockLabel(first?.time);
    const endClock = formatClockLabel(last?.time);
    const span = cluster.length > 1 && startClock !== endClock ? `${startClock}–${endClock}` : startClock;
    const counts = new Map();
    for (const event of cluster) {
        const stage = String(event?.stage || '');
        const stageLabel = debugStageDisplayLabels[stage] || `未归类事件（${stage}）`;
        counts.set(stageLabel, (counts.get(stageLabel) || 0) + 1);
    }
    const breakdown = [...counts.entries()].map(([label, count]) => (count > 1 ? `${label}×${count}` : label)).join('、');
    // 取簇里出现最多的那条原因，避免落在没有原因字段的"收到消息"上。
    const reasonCounts = new Map();
    for (const event of cluster) {
        const reason = String(event?.details?.reason || '');
        if (quietTriggerReasons.has(reason)) reasonCounts.set(reason, (reasonCounts.get(reason) || 0) + 1);
    }
    const topReason = [...reasonCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const reasonLabel = topReason ? localizeValue(topReason, 'reason') : '没有进入改写流程';
    return `⋮ ${span}｜合并事件（${cluster.length} 条）\n    说明：${reasonLabel}\n    合并：${breakdown}`;
}

// 顶栏与正文用同一个上限取数，条数才和看得到的内容一致。
export function countDebugDisplayEvents(events) {
    return (Array.isArray(events) ? events : []).slice(-debugLogLimit).length;
}

// 日期正序（默认）或倒序：倒序时日期分组与组内条目一起翻转，
// 保证「最近发生的在最上面」读起来仍然连贯。
let debugDisplayOrder = 'asc';

export function setDebugDisplayOrder(order) {
    debugDisplayOrder = order === 'desc' ? 'desc' : 'asc';
    return debugDisplayOrder;
}

// 按日期切成若干段，每段带上该日期的事件条数（合并行按它代表的真实条数计）。
function buildDebugDateSections(list) {
    const sections = [];
    let section = null;
    let quietCluster = [];
    let previousTime = 0;

    const flushQuietCluster = () => {
        if (quietCluster.length === 0) return;
        section.blocks.push(formatQuietCluster(quietCluster));
        section.count += quietCluster.length;
        quietCluster = [];
    };

    for (const event of list) {
        const date = formatDateLabel(event?.time);
        const time = new Date(String(event?.time || '')).getTime();
        const gap = Number.isFinite(previousTime) && previousTime > 0 ? time - previousTime : 0;
        if (Number.isFinite(time)) previousTime = time;

        const dateChanged = !section || section.date !== date;
        if (dateChanged || gap > quietClusterGapMs) flushQuietCluster();
        if (dateChanged) {
            section = { date, count: 0, blocks: [] };
            sections.push(section);
        }

        if (isQuietDebugEvent(event)) {
            quietCluster.push(event);
            continue;
        }
        flushQuietCluster();
        section.blocks.push(formatDebugDisplayEvent(event));
        section.count += 1;
    }
    flushQuietCluster();
    return sections;
}

// Derive groups from existing lifecycle IDs; never change the stored events.
export function groupDebugDisplayEvents(events) {
    const groups = [];
    const latest = new Map();
    let previous = null;
    let pending = [];
    let manual = null;
    const make = (id, chatId = '') => {
        const group = { id, chatId, events: [], order: 0 };
        groups.push(group);
        return group;
    };
    let other = null;
    let ignored = null;
    const addOther = (items) => {
        if (!items.length) return;
        other ||= make('');
        other.events.push(...items);
    };
    for (const event of Array.isArray(events) ? events : []) {
        const d = event.details || {};
        const id = d.generationId;
        if (event.stage === 'generation-start-ignored') {
            if (event.details?.dryRun === true || event.details?.reason === 'dry-run') {
                ignored ||= make('');
                ignored.label = '试运行已忽略';
                ignored.events.push(event);
            } else addOther([event]);
            continue;
        }
        if (!id) {
            if (event.stage === 'task-built' || event.stage === 'run-start' && !manual) {
                addOther(pending); pending = [];
                manual = make('手动改写', d.chatId || '');
                previous = manual;
            }
            if (manual) {
                manual.events.push(event);
                if (['run-success', 'run-cancelled', 'run-error', 'task-cancelled'].includes(event.stage)) manual = null;
            } else pending.push(event);
            continue;
        }
        manual = null;
        let group = latest.get(id);
        // IDs restart after page reload; a creation boundary must start a new group.
        if (!group || event.stage === 'generation-created' || d.chatId && group.chatId && d.chatId !== group.chatId) {
            group = make(id, d.chatId || '');
            latest.set(id, group);
        }
        if (d.chatId) group.chatId = d.chatId;
        for (const item of pending) {
            const start = item.stage === 'generation-start-observed' && event.stage === 'generation-created';
            const sameChat = !item.details?.chatId || item.details.chatId === group.chatId;
            if (sameChat && (previous === group || start)) group.events.push(item);
            else addOther([item]);
        }
        pending = [];
        group.events.push(event);
        previous = group;
    }
    addOther(pending);
    const positions = new Map((events || []).map((event, index) => [event, index]));
    return groups.filter(group => group.events.length).map(group => {
        group.events.sort((a, b) => positions.get(a) - positions.get(b));
        const first = group.events[0];
        const last = group.events.at(-1);
        return {
            title: `${group.id ? `改写记录 · ${group.id}` : (group.label || '历史记录缺少归属信息')} · ${formatLocalLogTime(first.time)}`,
            text: group.events.map(event => `[${event.stage}] ${formatDebugDisplayEvent(event)}`).join('\n\n'),
            order: positions.get(last),
        };
    }).sort((a, b) => b.order - a.order);
}

export function formatDebugDisplayEvents(events) {
    const list = (Array.isArray(events) ? events : []).slice(-debugLogLimit);
    if (list.length === 0) return '暂无运行事件。';

    const sections = buildDebugDateSections(list);
    const descending = debugDisplayOrder === 'desc';
    const orderedSections = descending ? [...sections].reverse() : sections;
    const lines = [];
    for (const section of orderedSections) {
        if (lines.length > 0) lines.push('');
        lines.push(`══════ ${section.date} · ${section.count} 条记录 ══════`);
        lines.push(...(descending ? [...section.blocks].reverse() : section.blocks));
    }
    return lines.join('\n');
}

export function refreshMountedDebugDisplay(events) {
    try {
        const element = document?.getElementById?.('blai-ai-debug-log');
        const workspace = element?.closest?.('#blai-feedback-workspace');
        const page = workspace?.closest?.('.page-panel[data-page="feedback"]');
        if (page?.classList?.contains('active')
            && workspace?.dataset?.feedbackView === 'runtime-log') {
            const list = Array.isArray(events) ? events.slice(-debugLogLimit) : [];
            element.textContent = formatDebugDisplayEvents(list);
            // 顶栏的事件条数跟正文同一份数据，就地更新，不重绘整个视图。
            const counter = document?.getElementById?.('blai-feedback-log-count');
            if (counter) counter.textContent = String(list.length);
        }
    } catch {
        // 忽略 DOM 缺失或不可用；运行时/存储日志仍然可用。
    }
}

