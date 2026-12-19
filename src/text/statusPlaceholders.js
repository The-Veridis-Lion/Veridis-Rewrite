// MVU（mvu 提示词模板）注入的状态占位符：消息数据，不是正文，也不是用户手改。
// 生成完毕后宿主把它写进 mes，若参与对比或手改计数就会冒出一条「删掉为空」的手改项。
// 与变量更新块、原生思维链一样，属于「非正文载荷」；区间映射回原文，不影响撤回定位。

const MVU_STATUS_PLACEHOLDER_LITERAL = '<StatusPlaceHolderImpl/>';

// 提示词模板常在占位符上方塞空行做分隔；这些空行与占位符一样是注入数据，不是正文。
// 只删字面量会把空行留在净化对比弹窗底部，被样式包成一条空行。区间因此向左扩到
// 吞掉紧邻的空白行序列（含行内空白与 CRLF/LF），但不吞非空正文：
//   "正文\n\n<PH/>" → 剔除 "\n\n<PH/>"；"正文<PH/>" → 只剔除 "<PH/>"。
// 兼容紧贴正文（同行 / 独占一行无空行）与带空行两种注入形态。
const LEADING_BLANK_LINES_PATTERN = /(?:[^\S\r\n]*\r?\n)+[^\S\r\n]*$/;

export function collectStatusPlaceholderRanges(text) {
    const source = String(text ?? '');
    const ranges = [];
    let literalStart = source.indexOf(MVU_STATUS_PLACEHOLDER_LITERAL);
    while (literalStart >= 0) {
        const literalEnd = literalStart + MVU_STATUS_PLACEHOLDER_LITERAL.length;
        const blankLines = LEADING_BLANK_LINES_PATTERN.exec(source.slice(0, literalStart));
        const start = blankLines ? literalStart - blankLines[0].length : literalStart;
        ranges.push({ start, end: literalEnd });
        literalStart = source.indexOf(MVU_STATUS_PLACEHOLDER_LITERAL, literalEnd);
    }
    return ranges;
}

// 字符串投影与区间投影同源：都从 collectStatusPlaceholderRanges 派生，
// 手改计数与净化对比用同一把尺子，避免一个算空行、一个不算的错位。
export function omitStatusPlaceholders(text) {
    const source = String(text ?? '');
    const ranges = collectStatusPlaceholderRanges(source);
    if (ranges.length === 0) return source;
    let result = '';
    let cursor = 0;
    for (const range of ranges) {
        result += source.slice(cursor, range.start);
        cursor = range.end;
    }
    return result + source.slice(cursor);
}
