import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const src='apps/web/src/app/maths-pyqs/';
const input=process.env.BANK_SOURCE || 'apps/web/public';
const out=process.argv[2];
mkdirSync(out,{recursive:true});
const load=p=>JSON.parse(readFileSync(p,'utf8'));
const code=stripTypeScriptTypes(readFileSync(src+'topic-index.ts','utf8')).replace(/import changes from .*?;/,'const changes='+JSON.stringify(load(src+'topic-moves.json'))+';');
const {correctTopics}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const index={},catalog={};
const slug=s=>s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
let max=0,total=0;
function pack(route,data){
  assert(!index[route],route);
  const bytes=gzipSync(JSON.stringify(data),{level:6});
  max=Math.max(max,bytes.length); total+=bytes.length;
  const hash=createHash('sha256').update(bytes).digest('hex');
  index[route]=hash;
  writeFileSync(out+'/'+hash+'.json.gz',bytes);
}
for(const board of ['ssc','railway']){
  const raw=load(input+'/maths-pyqs/'+board+'.json');
  const d=correctTopics(raw,board);
  const summary=({name,total,questions})=>({name,total,questions});
  catalog[board]={examTree:d.examTree.map(e=>({...summary(e),years:e.years.map(y=>({year:y.year}))})),topicTree:d.topicTree.map(t=>({...summary(t),exams:t.exams.map(summary)}))};
  for(const mode of ['topic','exam']){
    const covered=new Set();
    for(const root of mode==='topic'?d.topicTree:d.examTree){
      const questions={};
      for(const e of root.exams || [root]) for(const y of e.years) for(const m of y.mocks) for(const id of m.ids){
        assert(d.questions[id],id); questions[id]=d.questions[id]; covered.add(id);
      }
      pack(board+'/'+mode+'/'+slug(root.name),{examTree:mode==='exam'?[root]:[],topicTree:mode==='topic'?[root]:[],questions});
    }
    assert.equal(covered.size,Object.keys(raw.questions).length);
    console.log(board,mode,covered.size,Object.keys(raw.questions).length);
  }
}
let count=0;
for(const cat of ['vocabulary','grammar','comprehension']){
  const d=load(input+'/english-pyqs/'+cat+'.json');
  for(const sub of d.subs){
    count+=[sub,...(sub.parts||[])].reduce((n,p)=>n+p.questions.length,0);
    pack('english/'+cat+'/'+sub.id,{...d,subs:[sub]});
  }
}
assert.equal(count,load('apps/web/public/english-pyqs/manifest.json').total);
const mb=load(input+'/maths-best-pyqs/ssc-best.json');
const mbChapters=mb.chapters||[];
pack('ssc/best/index',{title:mb.title,subtitle:mb.subtitle,chapters:mbChapters.map(c=>({name:c.name,slug:c.slug,tests:c.tests.length,questions:c.tests.reduce((n,t)=>n+t.ids.length,0)}))});
let mbQ=0,mbT=0;
for(const c of mbChapters){
  const questions={};
  const tests=c.tests.map(t=>{const ids=t.ids.filter(id=>mb.questions[id]);for(const id of ids)questions[id]=mb.questions[id];mbQ+=ids.length;return{id:t.id,name:t.name,sub:t.sub||'',count:ids.length,ids};});
  mbT+=tests.length;
  pack('ssc/best/'+c.slug,{name:c.name,slug:c.slug,tests,questions});
}
console.log('Best',mbT,'tests',mbQ,'questions');
console.log('English',count,'packs',Object.keys(index).length,'max',max,'total',total);
assert(max<4000000);
writeFileSync(out+'/banks.json',JSON.stringify(index));
writeFileSync(out+'/maths-catalog.json',JSON.stringify(catalog));
