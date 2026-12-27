// Keep the open rows and keyboard focus when a new diagnostic arrives.
import { formatLocalLogTime } from '../aiRewrite/logTime.js';
import { safeHtml } from '../ui/html.js';

const lists = new WeakMap();
const tones = {
    info: 'fa-circle-info',
    warn: 'fa-triangle-exclamation blai-diagnostics-warning',
    error: 'fa-circle-exclamation blai-diagnostics-error',
    success: 'fa-circle-check blai-diagnostics-success',
};

const chevron = '<i class="fas fa-chevron-down" aria-hidden="true"></i>';

function createDisclosure(parent, tag = 'div') {
    const doc = parent.ownerDocument;
    const row = doc.createElement('details');
    row.className = tag === 'pre' ? 'blai-diagnostics-text' : 'blai-diagnostics-entry';
    row.append(doc.createElement('summary'), doc.createElement(tag));
    return row;
}

// Keep private text out of the DOM until its own disclosure is open.
export function appendDiagnosticText(parent, title, read) {
    const row = createDisclosure(parent, 'pre');
    const [summary, pre] = row.children;
    summary.innerHTML = `<span>${safeHtml(title)}</span>${chevron}`;
    pre.tabIndex = 0;
    row.ontoggle = () => { pre.textContent = row.open ? read() : ''; };
    parent.append(row);
}

export function appendDiagnosticNote(parent, text) {
    if (!text) return;
    const note = parent.ownerDocument.createElement('p');
    note.textContent = text;
    parent.append(note);
}

function updateRow(row, { time, tone, status, title, brief, detail }) {
    const [heading, body] = row.children;
    const stamp = formatLocalLogTime(time);
    const clock = stamp.slice(5, 19) || '时间未记录';
    const summary = String(brief || '').split(' · ').map(part => '<span>' + safeHtml(part) + '</span>').join(' ');
    const html = `<time title="${safeHtml(stamp)}">${safeHtml(clock)}</time>
        <span class="blai-diagnostics-status"><i class="fas ${tones[tone]}" aria-hidden="true"></i>${safeHtml(status)}</span>
        ${title ? `<strong>${safeHtml(title)}</strong>` : ''}
        <span class="blai-diagnostics-brief">${summary}</span>${chevron}`;
    if (heading.innerHTML !== html) heading.innerHTML = html;
    row.ontoggle = () => {
        if (row.open) {
            if (!body.children.length) detail(body);
        } else {
            lists.delete(body);
            body.replaceChildren();
        }
    };
    // Only live task lists need updating. Immutable single-event details are already mounted.
    if (row.open && lists.has(body)) detail(body);
}

export function renderDiagnosticList(output, records, describe, emptyText, keyFor = record => record) {
    const previous = lists.get(output);
    if (!records.length) {
        lists.delete(output);
        output.textContent = emptyText;
        return;
    }
    if (!previous) output.textContent = '';
    const current = new Map();
    for (const record of records) {
        const key = keyFor(record);
        const row = previous?.get(key) || createDisclosure(output);
        // Immutable events and requests keep their open details. Only task summaries change.
        if (!previous?.has(key) || key !== record) updateRow(row, describe(record));
        current.set(key, row);
    }
    previous?.forEach((row, key) => {
        if (!current.has(key)) row.remove();
    });
    let index = 0;
    for (const row of current.values()) {
        const before = output.children[index++];
        if (row === before) continue;
        if (row.parentNode === output && output.moveBefore) output.moveBefore(row, before || null);
        else output.insertBefore(row, before || null);
    }
    lists.set(output, current);
}

export function setDiagnosticCount(documentRef, id, count, actions) {
    const total = documentRef.getElementById(id);
    if (total) total.textContent = String(count);
    for (const action of actions) {
        const button = documentRef.getElementById(action);
        if (button) button.disabled = count === 0;
    }
}
