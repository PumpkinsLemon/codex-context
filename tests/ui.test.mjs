import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { countTextTokens, withTextTokens } from '../server/text-tokens.mjs';
import { callSummary } from '../server/store.mjs';
import { TOOLS, RESOURCE_URI } from '../server/tools.mjs';

const css = readFileSync(new URL('../web/style.css',import.meta.url),'utf8');
function luminance(hex) {
  const [r,g,b] = hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255)
    .map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);
  return .2126*r + .7152*g + .0722*b;
}
for (const selector of [':root',':root[data-theme=dark]']) {
  test('text contrast on every main surface '+selector, () => {
    const source = css.split(selector+' {')[1].split('}')[0];
    const colors = Object.fromEntries([...source.matchAll(/--([\w-]+): (#[a-f0-9]{6})/g)].map(m=>[m[1],m[2]]));
    const ratios = {};
    for (const ink of ['label','label-2','accent-text','danger','good','accent']) {
      const row = ratios[ink] = {};
      for (const surface of ['bg','bg-2','sidebar','tint','control','elevated']) {
        const [x,y] = [luminance(colors[ink]),luminance(colors[surface])].sort((a,b)=>b-a);
        const ratio = (x+.05)/(y+.05);
        row[surface] = ratio.toFixed(2);
        assert.ok(ratio >= (ink==='accent'?3:4.5),ink+' on '+surface+' contrast '+ratio);
      }
    }
    if (process.env.CONTEXT_CONTRAST_REPORT) console.table(ratios);
  });
}

test('thread entry opens a dedicated MCP App with no mandatory arguments', () => {
  const tool = TOOLS.find(t=>t.name==='context_panel');
  assert.deepEqual(tool._meta['openai/ui'].entrypoints,[{type:'thread'}]);
  assert.equal(tool._meta.ui.resourceUri,RESOURCE_URI);
  assert.deepEqual(tool.inputSchema.required,[]);
});

test('offline o200k_base ordinary text vectors and limits', () => {
  for (const [text,count] of [
    ['',0],['hello world',2],['お誕生日おめでとう',8],['antidisestablishmentarianism',6],
    ['2 + 2 = 4',7],['hello, world!',4],
  ]) assert.equal(countTextTokens(text),count,text);
  assert.equal(countTextTokens('a'.repeat(4096)),undefined);
});

test('output token measurements stay separate from recorded usage', () => {
  const call = {skills:['demo'],output:'hello world',outputCharacters:11,dedicatedSkillRead:true};
  const summary = callSummary(call);
  assert.equal(summary.outputTextTokens,2);
  assert.equal(summary.textEncoding,'o200k_base');
  assert.equal(summary.output,undefined);
  assert.equal(summary.total_tokens,undefined);
  assert.equal(withTextTokens({...call,outputTruncated:true}).outputTextTokens,undefined);
  assert.equal(withTextTokens({...call,skills:undefined}).outputTextTokens,undefined);
  assert.equal(withTextTokens({...call,outputCharacters:undefined}).outputTextTokens,undefined);
  assert.equal(call.outputTextTokens,undefined);
});
