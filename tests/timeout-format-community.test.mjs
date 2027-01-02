import assert from 'node:assert/strict';
import {test} from 'node:test';
import {defaultSettings,defaultAiRewriteSettings,extensionName} from '../src/settings/defaults.js';
import {initAppContext} from '../src/host/appContext.js';
import {buildAiRewriteTaskCheck,runAiRewriteForMessageNow,resetAiRewriteRuntimeState} from '../src/aiRewrite/runtime.js';
import {applyAcceptedRewrites} from '../src/aiRewrite/apply.js';
import {getMessageDiffMeta} from '../src/diff/messageMeta.js';
import {formatDebugDisplayEvents} from '../src/aiRewrite/debugView.js';
import {sanitizeDebugValue} from '../src/aiRewrite/debugStore.js';
import {getAiRewriteRuntimeLog,clearAiRewriteDebugLog} from '../src/aiRewrite/debug.js';
import {getAiCommunicationRecords} from '../src/aiRewrite/communicationMonitor.js';
import {requestAiRewrite,isAiRewriteRequestUnsettledError} from '../src/aiRewrite/generation.js';
import {groupRewriteItemsByPrompt} from '../src/aiRewrite/planning.js';
import {executeDeepCleanAiRequests} from '../src/deepClean/aiProcessing.js';

globalThis.document={getElementById:()=>null,querySelector:()=>null,querySelectorAll:()=>[],
    documentElement:{setAttribute(){}}};
globalThis.fetch=()=>assert.fail('unexpected external API fetch');
function harness(text,extra={}){
    resetAiRewriteRuntimeState();clearAiRewriteDebugLog();
    const settings=structuredClone(defaultSettings);
    Object.assign(settings,{logLevel:0,diffTrackedMessageLimit:20,scopeTagMode:'protect',scopeTags:[],
        rules:[{name:'Synthetic',enabled:true,subRules:[
            {enabled:true,mode:'text',rewriteMode:'ai',targets:['极其'],replacements:[''],aiPromptTemplate:'Remove excess intensity; preserve meaning.'},
        ]}],aiRewrite:{...defaultAiRewriteSettings,enabled:true,provider:'custom',xmlScopeTag:'',
            baseUrl:'https://fixture.invalid/v1',apiKey:'fixture-key',model:'fixture-model',
            timeoutMs:1000,maxRetries:2,maxItemsPerRequest:1,...extra}});
    const neighbor={is_user:false,mes:'独立旧楼 [保留]。'},msg={is_user:false,mes:text,extra:{fixture:true}};
    const chat=[neighbor,msg];
    const host={chat,chatId:'synthetic',getRequestHeaders:()=>({}),updateMessageBlock(){}};
    initAppContext({chat,extension_settings:{[extensionName]:settings},saveSettingsDebounced(){},
        saveChat:async()=>{},getSillyTavernContext:()=>host});
    const build=()=>{
        const result=buildAiRewriteTaskCheck(1,{manual:true});
        assert.ok(result.task,result.reason);return result.task;
    };
    return {settings,msg,chat,build};
}
const responseFor=config=>{
    const prompt=config.ordered_prompts[0].content;
    const entries=[...prompt.matchAll(/<rewrite_target id="([^"]+)"[^>]*>([\s\S]*?)<\/rewrite_target>/g)];
    return JSON.stringify(Object.fromEntries(entries.map(m=>[m[1],m[2].replaceAll('极其','')])));
};
test('actual runtime stops waiting for unacknowledged timed-out helper, never retries uncertain billed batch or reapplies late result',async()=>{
    delete globalThis.CultivationRuleRouter;
    const h=harness('他极其认真地记录。\n她极其认真地检查。');
    let calls=0,late,stops=[];
    globalThis.TavernHelper={
        generateRaw:config=>{calls++;if(calls===1)return Promise.resolve(responseFor(config));
            return new Promise(resolve=>{late=()=>resolve(responseFor(config));});},
        stopGenerationById:id=>stops.push(id),
    };
    const start=Date.now();
    const outcome=await runAiRewriteForMessageNow(1,{manual:true});
    assert.ok(Date.now()-start<2200);
    assert.equal(calls,2);
    assert.equal(stops.length,1);
    assert.ok(outcome?.partial);
    assert.match(outcome.partial.reason,/尚无法确认/);
    assert.equal(h.msg.mes,'他认真地记录。\n她极其认真地检查。');
    const error=getAiRewriteRuntimeLog().find(item=>item.stage==='request-error');
    assert.equal(error.details.failureCode,'timeout-unsettled');
    assert.equal(error.details.timeoutMs,1000);
    assert.ok(error.details.elapsedMs>=1000);
    assert.equal(getAiRewriteRuntimeLog().some(item=>item.stage==='retry'),false);
    const recordCount=getAiCommunicationRecords().length;
    late();await new Promise(r=>setTimeout(r,20));
    assert.equal(getAiCommunicationRecords().length,recordCount);
    assert.equal(h.msg.mes,'他认真地记录。\n她极其认真地检查。');
    assert.equal(h.chat[0].mes,'独立旧楼 [保留]。');
});
test('settled timeout still follows explicit retry budget and does not repeat completed batches',async()=>{
    const h=harness('他极其认真地记录。\n她极其认真地检查。',{maxRetries:1});
    let calls=0,settle,stops=0;
    globalThis.TavernHelper={
        generateRaw:config=>{calls++;if(calls===2)return new Promise(resolve=>{settle=()=>resolve(responseFor(config));});
            return Promise.resolve(responseFor(config));},
        stopGenerationById:()=>{stops++;settle();},
    };
    await runAiRewriteForMessageNow(1,{manual:true});
    assert.equal(calls,3);assert.equal(stops,1);
    assert.equal(h.msg.mes,'他认真地记录。\n她认真地检查。');
    assert.equal(getAiRewriteRuntimeLog().filter(item=>item.stage==='retry').length,1);
    assert.equal(getAiRewriteRuntimeLog().filter(item=>item.stage==='request-group-skip').length,1);
    assert.equal(getAiRewriteRuntimeLog().find(item=>item.stage==='request-error').details.failureCode,'timeout');
});
test('request communication never reports a late cancelled result as success; normal settlement unchanged',async()=>{
    let pending,stoppedId;
    globalThis.TavernHelper={generateRaw:()=>new Promise(resolve=>{pending=resolve;}),
        stopGenerationById:id=>{stoppedId=id;}};
    const settings={...defaultAiRewriteSettings,provider:'custom',baseUrl:'https://fixture.invalid/v1',apiKey:'fixture-key',model:'fixture'};
    const controller=new AbortController();
    const work=requestAiRewrite('fixture',settings,controller.signal);
    controller.abort('timeout');
    await assert.rejects(work,error=>isAiRewriteRequestUnsettledError(error));
    assert.match(stoppedId,/^veridis-ai-rewrite-/);
    const failure=getAiCommunicationRecords()[0];
    assert.equal(failure.status,'failed');
    assert.equal(failure.error.name,'AiRewriteRequestUnsettledError');
    pending('{}');await new Promise(r=>setTimeout(r,10));
    assert.equal(getAiCommunicationRecords()[0],failure);
    globalThis.TavernHelper={generateRaw:async()=> '{}'};
    assert.equal(await requestAiRewrite('fixture',settings),'{}');
});
test('real grouping and diagnostic display explain screenshot: 30 targets, 20-ID preview, 120 seconds, three maximum attempts',()=>{
    assert.equal(defaultAiRewriteSettings.timeoutMs,120000);
    assert.equal(defaultAiRewriteSettings.maxItemsPerRequest,20);
    assert.equal(defaultAiRewriteSettings.maxRetries,2);
    const items=Array.from({length:30},(_,i)=>({id:'hit-'+(i+1)}));
    const groups=groupRewriteItemsByPrompt(items,{...defaultAiRewriteSettings,maxItemsPerRequest:30});
    assert.equal(groups.length,1);assert.equal(groups[0].items.length,30);
    const details=sanitizeDebugValue({attempt:1,maxAttempts:3,group:groups[0].key,
        groupItemCount:30,groupItemIds:items.map(i=>i.id),timeoutMs:120000});
    assert.equal(details.groupItemIds.length,20);
    const display=formatDebugDisplayEvents([{time:'2026-12-30T11:12:50Z',stage:'request-group',details}]);
    for(const match of [/最多请求次数（含首次）：3/,/批次：batch-1/,/本批目标总数：30/,/hit-1、hit-2/,/仅显示前 20 项，共 30 项/,/120 秒（120000 ms）/])
        assert.match(display,match);
    assert.doesNotMatch(display,/未登记字段/);
    const error=formatDebugDisplayEvents([{time:'2026-12-30T11:14:50Z',stage:'request-error',
        details:{attempt:1,group:'batch-1',groupItemCount:30,elapsedMs:120005,timeoutMs:120000,failureCode:'timeout',reason:'请求超时'}}]);
    assert.match(error,/120.005 秒/);
    assert.match(error,/请求超时/);
    assert.doesNotMatch(error,/未登记字段/);
});
test('real apply keeps bracket/punctuation outside the authorized sentence; punctuation inside target is part of rewrite contract',()=>{
    const prefix='独立标签 [A]。\n',target='他极其认真地记录。',tail='\n独立标签 [B]。';
    const h=harness(prefix+target+tail),task=h.build();
    assert.equal(task.items.length,1);
    assert.equal(task.items[0].text,target);
    const result=applyAcceptedRewrites(task,new Map([[task.items[0].id,'他认真地记录！']]));
    assert.equal(result.committed,true,result.reason);
    assert.equal(h.msg.mes,prefix+'他认真地记录！'+tail);
    assert.equal(getMessageDiffMeta(h.msg,'main').aiMes,h.msg.mes);
    const inside='他极其认真地检查 [档案]。';
    const h2=harness(prefix+inside+tail),task2=h2.build();
    assert.equal(task2.items[0].text,inside);
    const result2=applyAcceptedRewrites(task2,new Map([[task2.items[0].id,'他认真地检查 [档案)。']]));
    assert.equal(result2.committed,true,result2.reason);
    assert.equal(h2.msg.mes,prefix+'他认真地检查 [档案)。'+tail);
});

for (const streamingEnabled of [false, true]) {
    test(`helper detail uses only final text, preserves preset, stream=${streamingEnabled}`, async () => {
        const h = harness('他极其认真地记录。', { streamingEnabled });
        const before = structuredClone(h.settings.aiRewrite);
        const requests = [];
        globalThis.TavernHelper = { generateRaw(config) {
            requests.push(config);
            const text = responseFor(config);
            return { reasoning: 'PRIVATE_THOUGHT', content: streamingEnabled ? text : [
                { type: 'reasoning', text: 'PRIVATE_THOUGHT' },
                { type: 'text', text: text.slice(0, 6) }, { type: 'output_text', text: text.slice(6) },
            ] };
        } };
        await runAiRewriteForMessageNow(1, { manual: true });
        assert.equal(h.msg.mes, '他认真地记录。');
        assert.equal(requests.length, 1);
        assert.equal(requests[0].should_stream, streamingEnabled);
        assert.equal(requests[0].should_return_reasoning, true);
        assert.deepEqual(requests[0].custom_api.custom_include_body.response_format, { type: 'json_object' });
        assert.equal(getAiCommunicationRecords()[0].response, responseFor(requests[0]));
        assert.deepEqual(h.settings.aiRewrite, before);
    });
}

test('empty, tool-only, reasoning-only and malformed replies never repeat a paid group or clear text', async () => {
    const original = '他极其认真地记录。';
    for (const reply of ['', null, '   ', { content: '', reasoning: '{"hit-1":"PRIVATE_THOUGHT"}' },
        { content: [{ type: 'thinking', text: '{"hit-1":""}' }] },
        { content: '', tool_calls: [{ function: { arguments: '{"hit-1":""}' } }] },
        { content: '{"hit-1":""}', tool_calls: [{ id: 'pending' }] },
        { content: 'no JSON' }, { content: '{"wrong-id":""}' }, { error: 'PRIVATE_THOUGHT', content: '{"hit-1":""}' }]) {
        const h = harness(original, { maxRetries: 2 });
        let calls = 0;
        globalThis.TavernHelper = { generateRaw() { calls++; return reply; } };
        await runAiRewriteForMessageNow(1, { manual: true });
        assert.equal(calls, 1);
        assert.equal(h.msg.mes, original);
        assert.equal(getAiRewriteRuntimeLog().some(e => e.stage === 'retry'), false);
        const record = getAiCommunicationRecords()[0];
        if (!reply?.content || typeof reply.content !== 'string' || reply.tool_calls) assert.equal(record.status, 'failed');
        assert.doesNotMatch(JSON.stringify(record), /PRIVATE_THOUGHT|pending/);
    }
});

test('helper output_text stays subject to target checks and a changed swipe is never overwritten', async () => {
    const h = harness('他极其认真地记录。');
    globalThis.TavernHelper = { generateRaw: config => ({ output_text: responseFor(config) }) };
    await runAiRewriteForMessageNow(1, { manual: true });
    assert.equal(h.msg.mes, '他认真地记录。');
    const s = harness('她极其认真地检查。');
    Object.assign(s.msg, { swipe_id: 0, swipes: [s.msg.mes, '另一分支。'] });
    const before = structuredClone(s.msg.swipes);
    globalThis.TavernHelper = { generateRaw(config) {
        s.msg.swipe_id = 1;
        s.msg.mes = s.msg.swipes[1];
        return { content: responseFor(config) };
    } };
    await runAiRewriteForMessageNow(1, { manual: true });
    assert.deepEqual(s.msg.swipes, before);
    assert.equal(s.msg.mes, '另一分支。');
});

test('VT custom proxy keeps JSON visible to observers and stops after one empty reply', async () => {
    const oldFetch = globalThis.fetch;
    const oldMarker = globalThis.__TAURITAVERN__;
    globalThis.__TAURITAVERN__ = {};
    const h = harness('他极其认真地记录。', { maxRetries: 2 });
    const sent = [];
    globalThis.fetch = async (_url, init) => {
        sent.push(JSON.parse(init.body));
        return Response.json({ choices: [{ message: { content: '', reasoning_content: 'PRIVATE_THOUGHT' } }] });
    };
    try {
        await runAiRewriteForMessageNow(1, { manual: true });
        assert.equal(sent.length, 1);
        assert.equal(sent[0].type, 'quiet');
        assert.deepEqual(sent[0].response_format, { type: 'json_object' });
        assert.deepEqual(JSON.parse(sent[0].custom_include_body).response_format, sent[0].response_format);
        assert.equal(h.msg.mes, '他极其认真地记录。');
        assert.equal(getAiCommunicationRecords()[0].status, 'failed');
        assert.doesNotMatch(JSON.stringify(getAiCommunicationRecords()[0]), /PRIVATE_THOUGHT/);
    } finally {
        globalThis.fetch = oldFetch;
        globalThis.__TAURITAVERN__ = oldMarker;
    }
});

test('Deep Clean accepts helper text blocks, honors exclusions and rejects tool-only replies', async () => {
    const { settings } = harness('原文。', { excludedParameters: 'response_format' });
    const run = {
        input: { preset: { aiRewrite: {} }, aiConnection: settings.aiRewrite, processingSemantics: {} },
        contentItems: [], programProposedResults: [],
        aiRequestPlan: { requests: [{ requestItems: [{
            itemIndex: 0, requestSource: '原文。', sourceSegments: [{ start: 0, end: 3 }],
            rewriteItems: [{ id: 'item-0-hit-1', text: '原文', start: 0, end: 2, segmentIndex: 0, relativeStart: 0, matches: [] }],
        }] }] },
    };
    const requests = [];
    globalThis.TavernHelper = { generateRaw(config) {
        requests.push(config);
        return requests.length === 1 ? { content: [{ type: 'text', text: '{"item-0-hit-1":"新文"}' }] }
            : { content: '', tool_calls: [{ function: { arguments: '{"item-0-hit-1":""}' } }] };
    } };
    const ok = await executeDeepCleanAiRequests(run);
    assert.deepEqual(ok.aiProposedResults, [{ itemIndex: 0, aiCandidate: '新文。' }]);
    const failed = await executeDeepCleanAiRequests(run);
    assert.deepEqual(failed.aiFailedItemIndexes, [0]);
    assert.deepEqual(failed.aiProposedResults, []);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].custom_api.custom_include_body.response_format, undefined);
    assert.equal(requests[0].json_schema, undefined);
});
