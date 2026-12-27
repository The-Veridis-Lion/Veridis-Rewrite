// Teaching content is independent of chat, selection inventories and request data.
export const mainSteps = [
    {
        title: '四个页面，快速上手', target: 'navigation',
        rows: [
            ['规则配置', '改什么、怎么改。选择要匹配的文字和处理方式'],
            ['AI 配置', '用哪个 AI。连接模型并调整请求参数'],
            ['改写配置', '什么时候改、改哪里。设置触发方式、范围和保护'],
            ['设置', '管理自动切换、界面显示、扩展联动与诊断记录'],
        ],
        body: '首次安装已启用默认规则集，无需配置 AI 即可使用程序替换',
    },
    {
        page: 'overview', title: '选用规则集', target: '#blai-preset-select', group: '.blai-preset-bar',
        body: '「默认规则集」可直接使用，也可以新建或导入规则集。切换时只更换规则和提示词，模型与改写范围保持不变。\n修改立即生效。切换前点「更新规则集」保留修改，或点「另存为」保存副本',
    },
    {
        page: 'overview', title: '两种改写方式', target: '#blai-program-rule-count', group: '.blai-home-metrics',
        body: '程序替换按规则直接修改文字，AI 改写会将命中片段、上下文和改写要求发给模型。',
        risk: 'AI 无法完成时可能执行程序回退，空候选可能删除命中文字',
        example: [['原文', '她的嘴角勾起了一抹笑容。'], ['程序替换', '她的嘴角勾起了笑容。'], ['AI 改写', '她笑了笑。']],
    },
    {
        page: 'overview', title: '编辑与验证规则', target: '#blai-check-ai-rules', group: '.blai-rule-status',
        body: '点开关启停规则组，点条数展开，点规则编辑。编辑后依次点「应用到规则组」「应用规则组」。\n「测试匹配」用自填文字试一条规则，「检查规则命中」检查最近一条助手回复。两者都只在本地检查，不修改消息',
    },
    {
        page: 'ai', title: '连接模型', target: '#blai-ai-test', group: '.blai-ai-section-header',
        body: '仅使用程序替换可跳过 AI 配置。在「API 连接」选择供应商并填写凭据，刷新模型列表或手填模型 ID。自定义连接还需填写 Base URL',
        risk: '「测试连接」会发送内置示例，检查响应格式，不读取聊天或规则集提示词，可能产生费用',
    },
    {
        page: 'ai', title: '参数与 API 预设', target: '#blai-ai-api-preset', group: '.blai-preset-bar',
        body: '日常改写与深度清理共用生成参数，初次使用可保留默认值。详情见「参数说明」。\n当前配置自动保存。要保留到预设中，请在切换前点「更新预设」「保存为预设」或「另存为」',
        risk: 'API 预设包含连接凭据，请勿分享',
    },
    {
        page: 'clean', title: '决定哪些内容可以改写', target: '#blai-scope-mode-protect', group: '.blai-clean-mode-cards',
        body: '「跳过标签内」保护已选标签中的文字。「仅处理标签内」只改这些文字。两种模式共用标签列表。\n在「内容保护」还可保护用户发言、人设和 AI 改写中的注释',
        example: [['跳过标签内 · 启用 status', '<content>可改写的正文</content>'], ['保留原文', '<status>状态栏</status>']],
    },
    {
        page: 'clean', title: '设置日常 AI 改写', target: '#blai-ai-enabled', group: '.blai-clean-section-header', through: 'blai-ai-auto-trigger-enabled',
        body: '「启用 AI 改写」允许调用模型。「自动触发改写」让新回复命中规则后自动处理。只想手动使用时，开启前者、关闭后者。',
        risk: '只关闭前者仍可能执行程序回退。要停用日常 AI 规则，请同时关闭两项，普通程序替换仍生效',
        hint: () => {
            const enabled = document.getElementById('blai-ai-enabled')?.checked;
            const auto = document.getElementById('blai-ai-auto-trigger-enabled')?.checked;
            if (enabled == null || auto == null) return '';
            return '当前开关 · ' + (enabled ? (auto ? '自动和手动' : '仅手动') : (auto ? '仅允许本地回退' : '日常 AI 规则已关闭'));
        },
    },
    {
        page: 'clean', title: '核对 AI 正文范围', target: '#blai-clean-body-only', group: '.blai-clean-mode-cards',
        body: '默认只改 <content> 内的命中片段。可改填实际标签，如 <game>。缺少完整正文时跳过 AI 改写。没有固定标签可选「整条消息」。\n仍遵守标签范围与内容保护。用「检查最近回复的改写范围」在本地核对',
        risk: '范围外的文字也可能作为上下文发送给模型',
    },
    {
        page: 'clean', title: '深度清理已有内容', target: '#blai-deep-clean-btn', group: '.blai-clean-danger-content',
        body: '批量改写聊天分支、角色卡、用户人设、世界书和关联数据。进入后可点指南针查看独立导览。选择与扫描不会写入内容',
        risk: '请先备份。默认「直接应用」确认后按批保存，停止不会撤销已经保存的修改',
    },
    {
        page: 'tools', title: '自动切换与插件设置', target: '#blai-tools-binding-title', group: '.blai-tools-section-header',
        rows: [
            ['自动切换', '先在「规则配置」选好规则集。依次匹配角色、酒馆对话补全预设、全局默认，均未匹配则保留当前规则集'],
            ['界面与显示', '输入框旁的 AI 改写按钮只改最近一条助手回复，不动草稿'],
            ['诊断中心', '查看运行日志、AI 请求和深度清理记录。请求可能含私人内容，分享时优先导出脱敏日志'],
        ],
        body: '本页自动保存，也可调整字号或开启 Shujuku 自动改写',
    },
    {
        page: 'tools', title: '查看改写明细', target: '#blai-diff-limit-input', group: '.blai-tools-slider-setting',
        body: '点回复旁的「改写明细」查看差异。正文与记录一致且明细仍在时可撤回改写，也可按条件手动发起 AI 改写。',
        risk: '每个聊天默认保留最近 3 条可追踪回复的明细。调小会清理范围外的明细，调大无法恢复',
        example: [['原文', '她缓缓地推开了门。'], ['程序替换', '她推开了门。'], ['可用操作', '撤回改写 · AI 改写']],
    },
    {
        title: '接下来怎么用？',
        body: '随时点顶部的指南针，可按页面重看导览',
        rows: [['程序替换', '保留默认规则集，回到聊天查看效果'],
            ['AI 改写', '连接并测试模型 → 确认正文范围 → 检查规则命中'],
            ['处理已有内容', '改写配置 → 深度清理']],
    },
];

function runOptions() {
    const ai = document.querySelector('[data-deep-clean-option="processingMode"]:checked')?.value === 'program-ai';
    const direct = !ai && document.querySelector('[data-deep-clean-option="programApplyPolicy"]:checked')?.value === 'direct';
    return { ai, direct };
}

function modeHint() {
    const { ai, direct } = runOptions();
    if (ai) {
        const batch = document.getElementById('blai-deep-clean-batch-size')?.selectedOptions?.[0]?.textContent;
        const scope = document.getElementById('blai-deep-clean-scope-hint')?.textContent;
        return [
            '程序 + AI · 按需调用模型，逐批审核。单次 AI 请求规模默认「稳定」，「跟随 AI 配置」沿用单次改写目标上限。',
            '聊天消息改写范围默认「仅正文标签内」，也可选「整条消息」。',
            batch && '当前档位 · ' + batch,
            scope || '沿用日常标签，未指定时用 <content>。标签外文字也可能作为上下文发送',
        ].filter(Boolean).join('\n');
    }
    return '仅程序 · 不调用 AI。命中 AI 规则时使用程序回退候选。\n' + (direct
        ? '当前为「直接应用」，确认扫描结果后跳过审核，按批保存'
        : '当前为「审核后应用」，每批处理后可调整结果，确认后才保存');
}

function scanHint() {
    const { ai, direct } = runOptions();
    const action = direct ? '开始处理并保存' : '开始处理并审核';
    return '「开始扫描」只在本地匹配，不请求 AI 或写入内容。有命中时，核对「规则命中明细」后再点「' + action + '」。'
        + (ai ? '缺少正文标签时可「返回调整范围」。' : '')
        + '\n同一项命中多次只计一项。字数按命中项的完整原文统计，并非实际修改量';
}

export const deepCleanSteps = [
    {
        title: '选择处理方式', body: '首次使用建议先备份，再选「审核后应用」试一批',
        rows: [['仅程序 · 直接应用（默认）', '不调用 AI，确认扫描结果后直接按批保存'],
            ['仅程序 · 审核后应用', '不调用 AI，先检查结果再保存'],
            ['程序 + AI', '按需请求模型，逐批审核后保存']],
        risk: '中途停止不会撤销已保存的内容',
    },
    {
        title: '选择资源', target: '.blai-deep-clean-resource-tabs',
        body: '分别勾选角色卡、聊天分支、用户人设和世界书。选角色卡不会自动选中聊天，只改聊天请直接勾选分支。\n内嵌世界书随角色卡处理，关联 Shujuku 数据随聊天分支处理。扫描前核对各类数量',
    },
    {
        title: '确认本次运行设置', target: '[data-deep-clean-option="presetName"]', group: '.blai-deep-clean-option',
        body: '运行设置仅用于本次深度清理，不改变日常改写配置。\n深度清理规则集只使用已保存的规则和提示词。如有未保存的修改，请先在「规则配置」中保存',
    },
    {
        title: '当前处理模式', target: '[data-deep-clean-option="processingMode"]', group: '.blai-deep-clean-option',
        hint: modeHint,
    },
    {
        title: '核对扫描结果', target: '#blai-deep-clean-scan', hint: scanHint,
        risk: '空回退候选在本地替换时会删除命中文字。AI 失败或内容过长也可能触发回退',
        example: [['已扫描内容', '120 项'], ['命中规则的内容', '36 项'], ['命中内容总字数', '18,520 字符']],
    },
    {
        title: '审核本批修改', review: true,
        body: '审核模式下，在「对照编辑」点击划线文字改选，也可手动编辑。「保存预览」包含你的修改。切换视图或翻页都不会保存。\n本项保留原文、重新采用改写结果可在手机「更多操作」中找到。保存本批修改会处理整批，存在未查看项时需要再次确认',
    },
    {
        title: '确认保存结果',
        body: '先看保存统计，再查 AI 处理明细。即使 AI 改写失败，程序回退或手动修改仍可能保存成功。',
        risk: '停止或中断时，「未确认」表示没有保存回执。请先核对实际内容，避免重复应用',
        example: [['已保存 28 项', '修改已确认写入'], ['保持原文 6 项', '没有变化或选择了原文'], ['需复核 2 项', '保存遇到问题，请检查对应内容']],
    },
];
