import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initAppContext } from '../src/host/appContext.js';
import { extensionName, defaultSettings, defaultAiRewriteSettings } from '../src/settings/defaults.js';
import { buildAiRewriteTaskCheck, runAiRewriteForMessageNow, resetAiRewriteRuntimeState, requestManualAiRewriteForMessage } from '../src/aiRewrite/runtime.js';
import { applyAcceptedRewrites, applyProgramFallbackRewrites } from '../src/aiRewrite/apply.js';
import { collectAiMatches, buildRewriteItems, collectAiScopeSegments, getAiScopeRequestText } from '../src/aiRewrite/matching.js';
import { collectEditableRanges } from '../src/aiRewrite/matching/compile.js';
import { buildScopeScanText, collectScopeRanges, renderPromptPure } from '../src/aiRewrite/planning.js';
import { collectVariableUpdateRanges, omitVariableUpdates } from '../src/text/variableUpdates.js';
import { collectNonBodyRanges, stripNonBody } from '../src/text/nonBody.js';
import { computeRevertedText } from '../src/diff/revertMerge.js';
import { writeMessageDiffProgram, writeMessageDiffAiStage, getMessageDiffMeta, setMessageDiffReverted } from '../src/diff/messageMeta.js';
import { getMessageDiffBranchKey, commitCurrentMessageText } from '../src/chat/messageBranch.js';
import { recleanseDiffMessageAtIndex } from '../src/diff/events/core.js';
import { aiRewriteState } from '../src/aiRewrite/state.js';
import { generationLifecycle } from '../src/host/generationLifecycle.js';
import { getCurrentChatIdentity } from '../src/host/context.js';

const oldBody='他极其认真地记录。\n【⏳世界狀態欄結算中...】';
const updatedBody='他极其认真地记录。\n【世界狀態欄】';
const reportedVariable='<UpdateVariable>\n<JSONPatch>\n[]\n</JSONPatch>\n</UpdateVariable>';
const hostTail='\n\n'+reportedVariable+'\n\n<StatusPlaceHolderImpl/>';
const reportedThink='<think>请检查 <UpdateVariable>，随后输出 <UpdateVariable>。</think>';
const reportedText=reportedThink+'\n他极其认真地记录。\n'+reportedVariable+'\n<StatusPlaceHolderImpl/>';
const rewritten=text=>text.replace('极其','');
globalThis.document={getElementById:()=>null,querySelector:()=>null,querySelectorAll:()=>[],documentElement:{setAttribute(){}}};
globalThis.CultivationRuleRouter={};

function settingsFor(scopeTagMode='protect',scope=true){
    const settings=structuredClone(defaultSettings);
    return Object.assign(settings,{logLevel:0,diffTrackedMessageLimit:20,scopeTagMode,scopeTags:scope?[
        {startTag:'<think>',enabled:true},{startTag:'<UpdateVariable>',enabled:true}]:[],
        rules:[{name:'Synthetic',enabled:true,subRules:[{enabled:true,mode:'text',rewriteMode:'ai',targets:['极其'],replacements:[''],aiPromptTemplate:'remove target only'}]}],
        aiRewrite:{...defaultAiRewriteSettings,enabled:true,xmlScopeTag:'',protectXmlComments:true,
            baseUrl:'https://fixture.invalid/v1',apiKey:'fixture-key',model:'fixture-model',maxRetries:0}});
}
function harness(kind='string', current=updatedBody+hostTail, original=oldBody, program=oldBody){
    resetAiRewriteRuntimeState();
    const settings=settingsFor(), msg={is_user:false,mes:current,extra:{variables:{hp:3}},swipe_id:1};
    if(kind==='main')delete msg.swipe_id;
    else {
        msg.swipes=['alternate branch',kind==='object'?{mes:current,custom:'untouched'}:current];
        msg.swipe_info=[{extra:{variables:{hp:99}}},{extra:structuredClone(msg.extra)}];
        writeMessageDiffProgram(msg,'swipe:0','other origin','other program');
    }
    const key=getMessageDiffBranchKey(msg), neighbor={is_user:false,mes:'neighbor'};
    writeMessageDiffAiStage(msg,key,original,program,program,[{start:1,end:2,reason:'unchanged'}]);
    const chat=[neighbor,msg];let saves=0;
    const host={chat,chatId:'fixture',getRequestHeaders:()=>({'Content-Type':'application/json'}),updateMessageBlock(){}};
    initAppContext({chat,extension_settings:{[extensionName]:settings},saveSettingsDebounced(){},
        saveChat:async()=>{saves++},getSillyTavernContext:()=>host});
    const undo=()=>{
        const meta=getMessageDiffMeta(msg,key);
        const current=computeRevertedText(msg.mes,meta.programMes,meta.originalMes);
        assert.equal(commitCurrentMessageText(msg,current,key).ok,true);
        assert.equal(setMessageDiffReverted(msg,true,key),true);
        return current;
    };
    const build=options=>{
        const check=buildAiRewriteTaskCheck(1,{manual:true,...options});
        assert.ok(check.task,check.reason);return check.task;
    };
    const reply=task=>new Map(task.items.map(item=>[item.id,rewritten(item.text)]));
    const meta=()=>getMessageDiffMeta(msg,key);
    const assertUntouched=()=>{
        assert.equal(neighbor.mes,'neighbor');
        assert.deepEqual(msg.extra,{variables:{hp:3}});
        if(kind!=='main'){
            assert.equal(msg.swipes[0],'alternate branch');
            assert.deepEqual(msg.swipe_info[0],{extra:{variables:{hp:99}}});
            assert.deepEqual(msg.swipe_info[1].extra,msg.extra);
            assert.deepEqual(getMessageDiffMeta(msg,'swipe:0'),{originalMes:'other origin',programMes:'other program',aiMes:null,reverted:false});
            if(kind==='object')assert.equal(msg.swipes[1].custom,'untouched');
            assert.equal(typeof msg.swipes[1]==='string'?msg.swipes[1]:msg.swipes[1].mes,msg.mes);
        }
    };
    return {settings,msg,chat,key,undo,build,reply,meta,assertUntouched,saves:()=>saves};
}

test('exact 3.7.0 report: first malformed thought references do not consume the visible rule hit',()=>{
    const settings=settingsFor();
    const projected=buildScopeScanText(reportedText,settings.aiRewrite), realStart=reportedText.lastIndexOf('<UpdateVariable>');
    assert.deepEqual(projected.variableRanges,[{start:realStart,end:realStart+reportedVariable.length}]);
    assert.equal(projected.scanText.length,reportedText.length);
    assert.equal(projected.scanText.slice(0,reportedThink.length),reportedThink);
    const ranges=collectScopeRanges(projected.scanText,settings);
    assert.equal(ranges[0].end,reportedThink.length);
    assert.equal(ranges[0].unclosed,undefined);
    const matches=collectAiMatches(reportedText,settings,settings.aiRewrite);
    assert.equal(matches.length,1);
    assert.equal(matches[0].start,reportedText.indexOf('极其'));
    const items=buildRewriteItems(reportedText,matches,settings,settings.aiRewrite);
    assert.equal(items.length,1);
    assert.equal(items[0].text,'他极其认真地记录。');
});

test('exact report: actual undo and manual AI recleanse retain current settlement and appended host tail',()=>{
    const h=harness();assert.equal(h.undo(),updatedBody+hostTail);
    const before=structuredClone(h.chat);
    const task=h.build({recleanse:true});
    assert.equal(task.originalText,updatedBody+hostTail);
    assert.deepEqual(h.chat,before);
    assert.equal(applyAcceptedRewrites(task,h.reply(task)).committed,true);
    assert.equal(h.msg.mes,rewritten(updatedBody)+hostTail);
    assert.equal(h.meta().originalMes,updatedBody+hostTail);assert.equal(h.meta().reverted,false);
    h.assertUntouched();
});

test('complete MVU with quoted think/closer in JSON, escaped quotes, and attribute delimiters preserves exact UTF-16 span',()=>{
    const block='<UpdateVariable note="literal > <think>"><JSONPatch>'+JSON.stringify([
        {op:'replace',path:'/x',value:'极其 <think> "escaped" </UpdateVariable> / </thinking> &lt;think&gt;'},
    ])+'</JSONPatch></UpdateVariable>';
    const prefix='前文😀\r\n',suffix='\r\n他极其认真地记录。';
    const source=prefix+block+suffix, expected=[{start:prefix.length,end:prefix.length+block.length}];
    assert.deepEqual(collectVariableUpdateRanges(source),expected);
    assert.equal(omitVariableUpdates(source),prefix+suffix);
    assert.deepEqual(collectNonBodyRanges(source),expected);
    assert.equal(stripNonBody(source),prefix+suffix);
    const settings=settingsFor();
    const {scanText}=buildScopeScanText(source,settings.aiRewrite);
    assert.equal(scanText.length,source.length);
    assert.equal(scanText.slice(-suffix.length),suffix);
    const hits=collectAiMatches(source,settings,settings.aiRewrite);
    assert.equal(hits.length,1);
    assert.equal(hits[0].start,source.lastIndexOf('极其'));
    const editable=collectEditableRanges(source,settings,settings.aiRewrite);
    assert.ok(editable.every(range=>range.end<=expected[0].start||range.start>=expected[0].end));
    const items=buildRewriteItems(source,hits,settings,settings.aiRewrite);
    assert.equal(items.length,1);
    assert.equal(items[0].text,'他极其认真地记录。');
    const prompt=renderPromptPure(source,items,settings,settings.aiRewrite,'{{annotatedSource}}');
    assert.ok(prompt.includes('他极其认真地记录。'));
    assert.ok(!prompt.includes('/x'));assert.ok(!prompt.includes('literal >'));
});

test('same-domain nesting, incomplete older openings, self-closed nodes, and tag name boundaries',()=>{
    const inner='<UpdateVariable><JSONPatch>["<think>"]</JSONPatch></UpdateVariable>';
    const outer='<UpdateVariable>'+inner+'</UpdateVariable>';
    const self='<UPDATEVARIABLE />';
    const text='x'+outer+'y'+self+'z';
    assert.deepEqual(collectVariableUpdateRanges(text),[
        {start:1,end:1+outer.length},{start:2+outer.length,end:2+outer.length+self.length},
    ]);
    const old='<UpdateVariable> literal and prose ';
    assert.deepEqual(collectVariableUpdateRanges(old+inner),[{start:old.length,end:old.length+inner.length}]);
    assert.equal(omitVariableUpdates(old+inner),old);
    assert.deepEqual(collectVariableUpdateRanges('<UpdateVariable-extra>not a block</UpdateVariable-extra>'),[]);
    assert.deepEqual(collectVariableUpdateRanges('<UpdateVariable malformed=<X>>not a block</UpdateVariable>'),[]);
    assert.deepEqual(collectVariableUpdateRanges('<other title="<UpdateVariable>">literal</UpdateVariable>'),[]);
    assert.deepEqual(collectVariableUpdateRanges('<!-- <UpdateVariable>not actual</UpdateVariable> -->'),[]);
});

test('reasoning tag attributes, nested reasoning, and suffixed tags do not pair stale thought references with later blocks',()=>{
    const real='<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>';
    const examples=[
        '<think data-info="literal > <UpdateVariable>"> cites <UpdateVariable></think>',
        '<thinking><think> cites <UpdateVariable></think> and cites <UpdateVariable></thinking>',
        '<think-nyae> cites <UpdateVariable></think-nyae>',
        '<think> cites <UpdateVariable></think> dangling </UpdateVariable>',
        '<think> cites <UpdateVariable></think> and literal <UpdateVariable>',
        '<think> cites <UpdateVariable></think>\n<other title="<UpdateVariable>">text</other>',
    ];
    for(const prefix of examples){
        const text=prefix+'\nstory\n'+real;
        assert.deepEqual(collectVariableUpdateRanges(text),[{start:text.lastIndexOf('<UpdateVariable>'),end:text.length}],prefix);
        assert.equal(omitVariableUpdates(text),prefix+'\nstory\n');
    }
    const nested='<UpdateVariable>outer<think>inner <UpdateVariable></think>end</UpdateVariable>';
    assert.deepEqual(collectVariableUpdateRanges(nested),[{start:0,end:nested.length}]);
});
test('invalid raw JSON newline does not consume a later real variable block or quoted markup',()=>{
    const later='<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>';
    const preceding='<think>look <UpdateVariable><JSONPatch>["bad\n</think>\nprose\n';
    const text=preceding+later;
    assert.deepEqual(collectVariableUpdateRanges(text),[{start:preceding.length,end:text.length}]);
});
test('body projection does not invent a thought delimiter by joining around removed machine data',()=>{
    const source='Before <'+reportedVariable+'think>literal prose must stay.';
    const expected='Before <think>literal prose must stay.';
    assert.equal(omitVariableUpdates(source),expected);
    assert.equal(stripNonBody(source),expected);
    assert.deepEqual(collectNonBodyRanges(source),[{start:'Before <'.length,end:'Before <'.length+reportedVariable.length}]);
});

test('variable data is excluded from AI matches/editable spans even when the scope setting is disabled or cleanse-inside',()=>{
    const block='<UpdateVariable><JSONPatch>["极其"]</JSONPatch></UpdateVariable>';
    const body='他极其认真地记录。';
    const source=body+'\n'+block+'\n'+body;
    const plain=settingsFor('protect',false);
    const hits=collectAiMatches(source,plain,plain.aiRewrite);
    assert.equal(hits.length,2);
    assert.deepEqual(hits.map(hit=>source.slice(hit.start,hit.end)),['极其','极其']);
    assert.ok(!collectEditableRanges(source,plain,plain.aiRewrite).some(range=>range.start<source.indexOf(block)+block.length&&range.end>source.indexOf(block)));
    const inside=settingsFor('cleanse-inside',false);
    inside.scopeTags=[{startTag:'<body>',enabled:true}];
    const wrapped='<body>'+source+'</body>';
    const selected=collectAiMatches(wrapped,inside,inside.aiRewrite);
    assert.equal(selected.length,2);
    assert.equal(buildRewriteItems(wrapped,selected,inside,inside.aiRewrite).length,2);
    const onlyVariable=settingsFor('cleanse-inside',false);
    onlyVariable.scopeTags=[{startTag:'<UpdateVariable>',enabled:true}];
    assert.deepEqual(collectAiMatches(source,onlyVariable,onlyVariable.aiRewrite),[]);
});

for(const kind of ['main','string','object']){
    test(kind+' recleanse via manual shortcut/fallback preserves branch and host data',()=>{
        const h=harness(kind);h.undo();
        const task=h.build(); // manual shortcut automatically recognizes reverted state
        assert.equal(task.recleanse,true);
        assert.equal(task.rebaseFromCurrentText,true);
        assert.equal(task.originalText,updatedBody+hostTail);
        assert.equal(applyProgramFallbackRewrites(task).committed,true);
        assert.equal(h.msg.mes,rewritten(updatedBody)+hostTail);
        h.assertUntouched();
    });
}
test('clean recleanse keeps retained original; regular repeat preserves proven suffix outside stages',()=>{
    const clean=harness('string',oldBody);
    clean.undo();const task=clean.build({recleanse:true});
    assert.equal(task.rebaseFromCurrentText,false);
    assert.equal(task.originalText,oldBody);
    assert.equal(applyAcceptedRewrites(task,clean.reply(task)).committed,true);
    assert.equal(clean.meta().originalMes,oldBody);
    const normal=harness('string',oldBody+hostTail);
    const repeat=normal.build();
    assert.equal(repeat.recleanse,false);
    assert.equal(repeat.originalText,oldBody);
    assert.equal(applyAcceptedRewrites(repeat,normal.reply(repeat)).committed,true);
    assert.equal(normal.msg.mes,rewritten(oldBody)+hostTail);
    assert.equal(normal.meta().programMes,rewritten(oldBody));
});
test('manual edited body without current hits cannot resurrect stale prior original',()=>{
    const h=harness('string',updatedBody.replace('极其','')+hostTail);
    const reverted=h.undo();
    assert.ok(!reverted.includes('极其'));
    const before=structuredClone(h.chat);
    assert.equal(buildAiRewriteTaskCheck(1,{manual:true,recleanse:true}).task,null);
    assert.deepEqual(h.chat,before);
});
test('AI final cleanup cannot modify complete MVU data through a non-AI rule when scopes are disabled',()=>{
    const variable='<UpdateVariable><JSONPatch>["极其","machine"]</JSONPatch></UpdateVariable>';
    const body='他极其认真地记录。\n'+variable;
    const h=harness('object',body,body,body);
    h.settings.scopeTags=[];
    h.settings.rules[0].subRules.push({enabled:true,mode:'text',rewriteMode:'program',targets:['machine'],replacements:['edited']});
    const task=h.build();
    assert.equal(task.items.length,1);
    assert.equal(applyAcceptedRewrites(task,h.reply(task)).committed,true);
    assert.equal(h.msg.mes,rewritten(body));h.assertUntouched();
});

function fakeReply(options){
    const prompt=JSON.parse(options.body).messages[0].content;
    assert.ok(!prompt.includes('<JSONPatch>'));
    const hits=[...prompt.matchAll(/<rewrite_target id="([^"]+)"[^>]*>([\s\S]*?)<\/rewrite_target>/g)];
    const content=JSON.stringify(Object.fromEntries(hits.map(match=>[match[1],[
        {before:match[2],occurrence:0,after:rewritten(match[2])},
    ]])));
    return {ok:true,status:200,json:async()=>({choices:[{message:{content}}]})};
}
async function waitUntil(condition){
    for(let i=0;i<200;i++){if(condition())return;await new Promise(resolve=>setTimeout(resolve,5))}
    assert.fail('mock request did not settle');
}
test('actual diff recleanse button entry dispatches one mock request and writes back current body',async()=>{
    const h=harness('object',reportedThink+'\n'+updatedBody+hostTail,reportedThink+'\n'+oldBody,reportedThink+'\n'+oldBody);
    assert.equal(h.undo(),reportedThink+'\n'+updatedBody+hostTail);
    let requests=0;globalThis.fetch=async (_url,options)=>{requests++;return fakeReply(options)};
    assert.equal(recleanseDiffMessageAtIndex(1),true);
    await waitUntil(()=>requests===1&&!aiRewriteState.runningTask&&!h.meta().reverted);
    assert.equal(requests,1);
    assert.equal(h.msg.mes,reportedThink+'\n'+rewritten(updatedBody)+hostTail);
    assert.equal(h.meta().originalMes,reportedThink+'\n'+updatedBody+hostTail);
    h.assertUntouched();
});
for(const [name,mutate] of [
    ['current body',h=>{h.msg.mes+='\nlate edit';commitCurrentMessageText(h.msg,h.msg.mes,h.key)}],
    ['current branch',h=>{h.msg.swipe_id=0;h.msg.mes=h.msg.swipes[0]}],
    ['canonical stage',h=>writeMessageDiffProgram(h.msg,h.key,'new origin','new result')],
    ['in-place annotation',h=>{h.msg.__blai_diff_branch_meta[h.key].aiUnchanged[0].reason='boundary-risk'}],
    ['revert state',h=>setMessageDiffReverted(h.msg,false,h.key)],
    ['replacement object',h=>{h.chat[1]=structuredClone(h.msg)}],
]) test('asynchronous recleanse refuses concurrent '+name+' mutation',async()=>{
    const h=harness('object');h.undo();
    let release, started, settled, requests=0;
    const dispatched=new Promise(resolve=>started=resolve), done=new Promise(resolve=>settled=resolve);
    globalThis.fetch=(_url,options)=>new Promise(resolve=>{requests++;release=()=>resolve(fakeReply(options));started()});
    assert.equal(requestManualAiRewriteForMessage(1,{recleanse:true,onSettled:settled}),true);
    await dispatched;
    mutate(h);
    const before=structuredClone(h.chat);
    release();await done;
    assert.equal(requests,1);
    assert.deepEqual(h.chat,before);
});

test('automatic generation retains frozen identity, current appended host tail, and existing branch semantics',()=>{
    const body='他极其认真地记录。';
    const h=harness('object',body,body,body);
    delete h.msg.__blai_diff_branch_meta;
    h.settings.aiRewrite.autoTriggerEnabled=true;
    const chatId=getCurrentChatIdentity();
    const session=generationLifecycle.startGeneration({chatId,chat:h.chat,mode:'normal'});
    try{
        assert.equal(generationLifecycle.bindMessage(1,{chatId,chat:h.chat,generationId:session.generationId}).ok,true);
        const result=buildAiRewriteTaskCheck({index:1,automatic:true,chatId,generationId:session.generationId,snapshotText:body});
        assert.ok(result.task,result.reason);
        assert.equal(result.task.automatic,true);
        assert.equal(result.task.rebaseFromCurrentText,false);
        assert.equal(result.task.originalText,body);
        assert.equal(commitCurrentMessageText(h.msg,body+hostTail,h.key).ok,true);
        const write=applyAcceptedRewrites(result.task,h.reply(result.task));
        assert.equal(write.committed,true,write.reason);
        assert.equal(h.msg.mes,rewritten(body)+hostTail);
        assert.equal(h.msg.swipes[1].mes,h.msg.mes);
        assert.equal(h.meta().originalMes,body+hostTail);
    }finally{generationLifecycle.cancelActive('fixture-cleanup')}
});
test('automatic item revalidation refuses an unchanged hit moved inside a complete variable block at the same offset',()=>{
    const open='<UpdateVariable>',close='</UpdateVariable>',body='他极其认真地记录。';
    const snapshot=' '.repeat(open.length)+body;
    const h=harness('object',snapshot,snapshot,snapshot);
    delete h.msg.__blai_diff_branch_meta;h.settings.aiRewrite.autoTriggerEnabled=true;
    const chatId=getCurrentChatIdentity(),session=generationLifecycle.startGeneration({chatId,chat:h.chat,mode:'normal'});
    try{
        assert.equal(generationLifecycle.bindMessage(1,{chatId,chat:h.chat,generationId:session.generationId}).ok,true);
        const result=buildAiRewriteTaskCheck({index:1,automatic:true,chatId,generationId:session.generationId,snapshotText:snapshot});
        assert.ok(result.task,result.reason);
        assert.equal(result.task.items[0].start,open.length);
        assert.equal(commitCurrentMessageText(h.msg,open+body+close,h.key).ok,true);
        const before=structuredClone(h.chat);
        assert.equal(applyAcceptedRewrites(result.task,h.reply(result.task)).reason,'item-locate-failed');
        assert.deepEqual(h.chat,before);
    }finally{generationLifecycle.cancelActive('fixture-cleanup')}
});
