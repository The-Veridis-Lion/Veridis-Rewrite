// Complete variable-processor payloads are message data, never AI prose.
// Pair tokens within their own reasoning context; prose may mention an
// opening tag, and JSON values or tag attributes may contain literal tags.
const tagHead=/<\/?([\p{L}\p{N}_:][\p{L}\p{N}\p{M}_.:~-]*)(?=[\s/>])/uy;
const attributeName=/[^\s=<>/"']+/uy;
const reasoningName=/^think(?:ing)?[a-z0-9_-]*$/i;

function quotedEnd(source,start,jsonString=false){
    const quote=source[start];
    for(let index=start+1;index<source.length;index++){
        if(jsonString&&(/[\r\n]/u.test(source[index])||
            source[index]==='\\'&&/[\r\n]/u.test(source[index+1]??'')))return -1;
        if(source[index]==='\\'){index++;continue}
        if(source[index]===quote)return index+1;
    }
    return -1;
}

// Recognize an actual tag delimiter, not a prefix such as <UpdateVariableX>
// or a '>' character occurring inside its quoted attribute value.
function readTag(source,start){
    tagHead.lastIndex=start;
    const head=tagHead.exec(source);
    if(!head)return null;
    const name=head[1].toLowerCase(),closing=source[start+1]==='/';
    let index=tagHead.lastIndex;
    const whitespace=()=>{while(index<source.length&&/\s/u.test(source[index]))index++};
    if(closing){
        whitespace();
        return source[index]==='>'?{name,closing,start,end:index+1}:null;
    }
    while(index<source.length){
        const previous=index;
        whitespace();
        if(source[index]==='>')return{name,closing,start,end:index+1};
        if(source.startsWith('/>',index))return{name,closing,start,end:index+2,selfClosing:true};
        if(index===previous)return null; // Attribute must follow whitespace.
        attributeName.lastIndex=index;
        if(!attributeName.exec(source))return null;
        index=attributeName.lastIndex;
        const afterName=index;
        whitespace();
        if(source[index]!=='='){index=afterName;continue}
        index++;whitespace();
        if(source[index]==='"'||source[index]==="'"){
            index=quotedEnd(source,index);
            if(index<0)return null;
        }else{
            const valueStart=index;
            while(index<source.length&&!/[\s<>/="'`]/u.test(source[index]))index++;
            if(index===valueStart)return null;
        }
    }
    return null;
}

export function collectVariableUpdateRanges(text){
    const source=String(text??'');
    if(!source.toLowerCase().includes('<updatevariable'))return[];
    const scopes=[{name:'',variables:[]}],ranges=[];
    // The stack is per reasoning domain. A literal unclosed <UpdateVariable>
    // in reasoning cannot pair with a real block closing in the next domain.
    for(let index=0;index<source.length;){
        const scope=scopes.at(-1),variable=scope.variables.at(-1);
        const ch=source[index];
        if(variable){
            // JSONPatch and direct JSON payloads can contain strings such as
            // "<think>" or "</UpdateVariable>". Ignore only balanced JSON
            // strings in data context; an unclosed quote must not consume EOF.
            if(ch==='"'&&(variable.patchDepth>0||variable.brackets>0)){
                const end=quotedEnd(source,index,true);
                if(end>0){index=end;continue}
            }
            if(ch==='{'||ch==='[')variable.brackets++;
            else if((ch==='}'||ch===']')&&variable.brackets>0)variable.brackets--;
        }
        if(ch!=='<'){index++;continue}
        if(source.startsWith('<!--',index)){
            const end=source.indexOf('-->',index+4);
            if(end>=0){index=end+3;continue}
        }
        if(source.startsWith('<![CDATA[',index)){
            const end=source.indexOf(']]>',index+9);
            if(end>=0){index=end+3;continue}
        }
        const token=readTag(source,index);
        if(!token){index++;continue}
        index=token.end;
        if(reasoningName.test(token.name)){
            if(token.selfClosing)continue;
            if(!token.closing)scopes.push({name:token.name,variables:[]});
            else{
                // Match the corresponding thought type (including custom
                // think-x forms). Unmatched starts in the closed scope die.
                let owner=scopes.length-1;
                while(owner>0&&scopes[owner].name!==token.name)owner--;
                if(owner>0)scopes.length=owner;
                else scope.variables.length=0; // orphan closing boundary
            }
        }else if(token.name==='updatevariable'){
            if(token.selfClosing)ranges.push({start:token.start,end:token.end});
            else if(!token.closing)scope.variables.push({start:token.start,patchDepth:0,brackets:0});
            else if(variable)ranges.push({start:scope.variables.pop().start,end:token.end});
        }else if(token.name==='jsonpatch'&&variable&&!token.selfClosing){
            if(token.closing)variable.patchDepth=Math.max(0,variable.patchDepth-1);
            else variable.patchDepth++;
        }
    }
    // Keep a fully closed nested block even when an older opening is malformed.
    // When a real outer block closes, it covers its nested ranges exactly once.
    const result=[];
    for(const range of ranges.sort((a,b)=>a.start-b.start||b.end-a.end)){
        const previous=result.at(-1);
        if(previous&&range.start<previous.end)previous.end=Math.max(previous.end,range.end);
        else result.push(range);
    }
    return result;
}

export function omitVariableUpdates(text){
    const source=String(text??'');
    let cursor=0,output='';
    for(const range of collectVariableUpdateRanges(source)){
        output+=source.slice(cursor,range.start);
        cursor=range.end;
    }
    return output+source.slice(cursor);
}
