"""Offline, incremental build of the private question search snapshot."""
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
from concurrent.futures import ThreadPoolExecutor
from collections import Counter
from functools import lru_cache
from itertools import islice

from check_strg import client
from search_banks import maths_chapter, question_routes
from search_resources import index_material
from app.services import search_fts
from app.services.builder_matcher import question_has_diagram
from app.services.question_finder import _clean, _TOKEN, _terms

store = client("https://s3.us-east-1.strg.net", "us-east-1", "STRG_ACCESS_KEY_ID", "STRG_SECRET_ACCESS_KEY")
prefix = 'private/'
files = {o['Key'][len(prefix):]:o['ETag'] for page in store.get_paginator('list_objects_v2').paginate(
    Bucket='studyplanner', Prefix=prefix) for o in page.get('Contents', [])}
sha = lambda b: hashlib.sha256(b).hexdigest()
def encode(x):
    return json.dumps(x,ensure_ascii=False,separators=(',',':')).encode()

def get(k):
    return store.get_object(Bucket='studyplanner', Key=prefix+k, IfMatch=files[k])['Body'].read()

def read(k):
    data=get(k)
    return json.loads(gzip.decompress(data) if k.endswith('.gz') else data)

def put(k,data):
    if k in files and k != 'search/current.json':
        return
    args=dict(Bucket='studyplanner',Key=prefix+k)
    store.put_object(**args,Body=data,Metadata={'origin':'production'},ContentType='application/gzip' if k.endswith('.gz') else 'application/json')
    if store.get_object(**args)['Body'].read()!=data:
        raise RuntimeError('Readback failed')

tmp=Path(os.environ['RUNNER_TEMP'])/'builder.sqlite'
previous={}
if 'search/current.json' in files:
    previous=read('search/current.json')
    if previous['schema']==1:
        data=get(previous['key'])
        assert sha(data)==previous['digest']
        tmp.write_bytes(gzip.decompress(data))
        del data
db=sqlite3.connect(tmp)
db.executescript("""
CREATE TABLE IF NOT EXISTS sources(id TEXT PRIMARY KEY, revision TEXT, meta TEXT);
CREATE TABLE IF NOT EXISTS questions(src TEXT, sec TEXT,lid TEXT,uid TEXT,pack TEXT,subject TEXT,topic TEXT,
  exam TEXT,yr TEXT,stem TEXT,terms TEXT,diagram INTEGER,fp TEXT,pattern TEXT);
CREATE INDEX IF NOT EXISTS src_idx ON questions(src);
""")
material_counts,material_changed=index_material(db,files,read)
known=dict(db.execute('SELECT id,revision FROM sources'))
stats=Counter()
seen=set()
uploads=[]
pool=ThreadPoolExecutor(6)
def text(x):
    return ' '.join(str(x.get(l) or '') for l in ['en','hi']) if isinstance(x,dict) else str(x or '')

def options(q):
    # Index every visible option equally, never an answer key or private solution.
    terms=set()
    for i in range(1,6):
        terms.update(_terms(_TOKEN.findall(_clean(text(q.get("option_"+str(i)))))))
    return {x for x in terms if len(x)>1 and x[0].isalpha()}


def write_source(tid,rev,meta,items):
    seen.add(tid)
    if known.get(tid)==rev:
        stats['unchanged']+=1
        return
    rows=[]
    pack={}
    size=0
    def flush():
        nonlocal size
        if not pack:
            return
        blob=gzip.compress(encode(pack),compresslevel=5,mtime=0)
        key='qb/indexed/'+sha(blob)+'.json.gz'
        uploads.append(pool.submit(put,key,blob))
        if len(uploads)>16:
            uploads.pop(0).result()
        db.executemany('INSERT INTO questions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                       [(*r[:4],key,*r[4:]) for r in rows])
        rows.clear()
        pack.clear()
        size=0
    db.execute('DELETE FROM questions WHERE src=?',(tid,))
    db.execute('INSERT OR REPLACE INTO sources VALUES (?,?,?)',(tid,rev,encode(meta).decode()))
    for sec,lid,uid,q,exam,yr in items:
        topic=text(q.get('topic'))
        stem=text(q.get('question'))
        tokens=_TOKEN.findall(_clean(stem))
        if not tokens and not question_has_diagram(q):
            stats['empty']+=1
            continue
        if size>500000 or (uid in pack and pack[uid]!=q):
            flush()
        method=q.pop('_method',None)
        pack[uid]=q
        size+=len(encode(q))
        terms=_terms(tokens)|_terms(_TOKEN.findall(_clean(topic+' '+str(q.get('tags','')))))
        terms |= options(q)
        fp=' '.join(tokens) or str(uid)
        pattern=re.sub(r'\d+(?:\.\d+)?','#',fp)
        template=sha(pattern.encode())[:24]
        identity=fp
        if tid.startswith('BANK-'):
            if meta['board']=='english' or question_has_diagram(q) or 'following' in fp:
                identity+=json.dumps(sorted(text(q.get('option_'+str(j))) for j in range(1,6)))
            group=method or sha(identity.encode())[:24]
            template+=':'+group
        rows.append((tid,sec,str(lid),uid,text(q.get('subject')) or sec,topic,exam,yr,
                     ' '+fp+' ',' '+' '.join(sorted(terms))+' ',int(question_has_diagram(q)),sha(identity.encode())[:24],template))
    flush()
    stats['updated']+=1

def bank_items(groups,subject,board):
    for label,qs in groups:
        for i,q in enumerate(qs):
            opts=q.get('o',[])
            a=q.get('a')
            if not isinstance(a,int) or a<0 or a>=len(opts) or len(opts)>5:
                stats['invalid_choices']+=1
                continue
            stem='\n\n'.join(filter(None,[q.get('passage'),q.get('q')]))
            exam=q.get('e') or ''
            if isinstance(exam,list):
                exam=' '.join(map(str,exam))
            year=str(q.get('y') or '')
            code=exam.lower().replace('_',' ').replace('-',' ')
            examid=next((x for x in ('cgl','chsl','cpo','gd','mts','steno','alp','je','ntpc','group d','delhi police','selection post') if re.search(r'\b'+x+r'\b',code)),board)
            if examid=='ntpc':
                examid='ntpc-ug' if 'ug' in code else 'ntpcg'
            if examid=='je' and board=='railway':
                examid='rrb-je'
            examid=examid.replace(' ','-')
            body={'question':{'en':stem,'hi':''},'subject':subject,'topic':label,'answer':str(a+1),
                  'solution_text':{'en':str(q.get('s') or ''),'hi':''},'tags':[exam]}
            for j,v in enumerate(opts,1):
                body['option_'+str(j)]={'en':v,'hi':''} if j<5 else v
            uid='bank-'+sha(encode([q.get('id'),stem,opts,a]))[:24]
            if q.get('_method'):
                body['_method']=q['_method']
            yield subject,i,uid,body,examid,year

def bank(route,k):
    board,_,slug=route.split('/')
    tid='BANK-'+route.replace('/','-')
    meta={'id':tid,'type':'paid','pkg':board if board in ('ssc','railway') else [],'board':board,'title':slug.replace('-',' ').title()}
    revision='methods-v2:'+files[k]
    if known.get(tid)==revision:
        seen.add(tid)
        return
    doc=read(k)
    if board=='english':
        sub=doc['subs'][0]
        groups=[(sub['title']+' '+p['title'],p['questions']) for p in [sub]+sub.get('parts',[])]
        subject='English'
    elif board=='ga':
        groups=[(slug+' '+str(t.get('group','')),t['questions']) for t in doc]
        subject='General Awareness'
    else:
        title,questions=maths_chapter(route,doc)
        methods=json.loads(subprocess.check_output(['node','--no-warnings','scripts/builder_patterns.mjs'],
                                                    input=encode([title,questions])))
        for ref,rep in methods.items():
            questions[ref]['_method']=sha(encode([tid,rep]))[:24]
        groups=[(title,questions.values())]
        subject='Maths'
    write_source(tid,revision,meta,bank_items(groups,subject,board))

banks_manifest=json.loads(Path('apps/api/app/routers/banks.json').read_text())
for route,h in question_routes(banks_manifest):
    bank(route,'qb/banks/'+h+'.json.gz')
for k in sorted(files):
    if k.startswith('general-awareness/v1/mixed/') and k.endswith('.json.gz'):
        bank('ga/mixed/'+k.split('/')[-1][:-8],k)
print('Study rows',db.execute('SELECT count(*) FROM questions WHERE src LIKE "BANK-%"').fetchone()[0],dict(stats))
db.commit()

@lru_cache(6)
def read_pack(k):
    return read(k)
def paper_key(k):
    return next((s for s in (k,'qb/'+k,'qb/packs/'+k,'packs/'+k) if s in files),None)

catalog=json.loads(gzip.decompress(Path('apps/api/app/data/catalog.json.gz').read_bytes()))['builder']
ids={e['test_id'] for e in catalog}
papers={k[6:-5]:k for k in files if k.startswith('tests/') and k.endswith('.json') and k[6:-5] in ids}
stats['catalog']=len(ids)
stats['present']=len(papers)
def load_paper(tid):
    rev=known.get(tid)
    if rev and all(files.get(k)==v for k,v in json.loads(rev).items()):
        return tid,None
    return tid,read(papers[tid])
def prepared_papers():
    # Bound decoded pack memory while overlapping network reads across papers.
    banks=len(seen)
    it=iter(sorted(papers))
    with ThreadPoolExecutor(10) as readers:
        while batch:=list(islice(it,24)):
            pending={}
            jobs=[]
            for tid,doc in readers.map(load_paper,batch):
                if doc is None:
                    seen.add(tid)
                    continue
                keys=[paper_key(k) for k in doc.get('pack_keys',[])]
                if not keys or None in keys or not doc.get('sections'):
                    stats['unresolved']+=1
                    continue
                for key in keys:
                    if key not in pending:
                        pending[key]=readers.submit(read_pack,key)
                jobs.append((tid,doc,keys))
            for tid,doc,keys in jobs:
                yield tid,doc,keys,[pending[k].result() for k in keys]
            print('Papers checked',len(seen)-banks+stats['unresolved'],'of',len(papers))

for tid,doc,keys,packs in prepared_papers():
    items=[]
    for sec,part in doc['sections'].items():
        for pair in part if isinstance(part,list) else part['questions']:
            lid,uid=str(pair[0]),str(pair[1])
            q=next((p[uid] for p in packs if uid in p),None)
            if not q:
                stats['missing_questions']+=1
                continue
            if len(pair)>4 and isinstance(pair[4],dict):
                q={**q,**pair[4]}
            items.append((sec,lid,uid,q,'',''))
    meta={k:v for k,v in doc.get('meta',{}).items() if k in ('id','type','catalogType','pkg','live_from')}
    write_source(tid,json.dumps({k:files[k] for k in [papers[tid],*keys]}),meta,items)
    if len(seen)%500==0:
        print('Processed',len(seen))
for tid in known.keys()-seen:
    db.execute('DELETE FROM sources WHERE id=?',(tid,))
    db.execute('DELETE FROM questions WHERE src=?',(tid,))
for f in uploads:
    f.result()
pool.shutdown()
# Existing immutable packs do not need to be rewritten to backfill option words.
if previous and previous.get("stats",{}).get("optionIndex") != 1:
    packs_needed={}
    for rid,key,uid in db.execute("SELECT rowid,pack,uid FROM questions"):
        if key in files:
            packs_needed.setdefault(key,[]).append((rid,uid))
    def option_rows(key):
        pack=read(key)
        return [(" ".join(sorted(words))+" ",rid) for rid,uid in packs_needed[key]
                if (words:=options(pack[uid]))]
    with ThreadPoolExecutor(10) as workers:
        for pos,rows in enumerate(workers.map(option_rows,packs_needed),1):
            db.executemany("UPDATE questions SET terms=terms||? WHERE rowid=?",rows)
            if pos%500==0:
                print("Packs with option text checked",pos)
    material_changed=True
stats['optionIndex']=1
stats['materials']=material_counts
for kind,total in previous.get('stats',{}).get('materials',{}).items():
    if material_counts.get(kind,0) < total * 0.95:
        raise ValueError('Unexpected decrease in study materials: '+kind)
db.commit()
stats['rows']=db.execute('SELECT count(*) FROM questions').fetchone()[0]
stats['papers']=sum(not k.startswith('BANK-') for k in seen)
print('Coverage',dict(stats))
if stats['rows']<150000 or stats['rows']<previous.get('stats',{}).get('rows',0)*0.95:
    raise ValueError('Incomplete index')
old_stats=previous.get('stats',{})
if (not material_changed and not stats['updated'] and set(known)==seen
        and old_stats.get('catalog')==stats['catalog']
        and old_stats.get('questionFts')==search_fts.VERSION):
    print('Unchanged snapshot')
    raise SystemExit(0)
# Reclaim the old postings first. VACUUM can renumber implicit rowids, so
# the new external-content index must be created after the final VACUUM.
db.execute(f'DROP TABLE IF EXISTS {search_fts.TABLE}')
db.execute('VACUUM')
with db:
    search_fts.rebuild(db)
if db.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
    raise ValueError('Failed SQLite integrity check')
expected={'BANK-'+route.replace('/','-') for route,_ in question_routes(banks_manifest)}
indexed={row[0] for row in db.execute("SELECT DISTINCT src FROM questions WHERE src LIKE 'BANK-%'")}
if not expected.issubset(indexed):
    raise ValueError('Empty question banks: '+str(sorted(expected-indexed)))
search_fts.verify(db)
stats['questionFts']=search_fts.VERSION
print('FTS5 integrity and lookup checks passed')
db.close()
stats['snapshotBytes']=tmp.stat().st_size
payload=gzip.compress(tmp.read_bytes(),compresslevel=4,mtime=0)
digest=sha(payload)
key='search/'+digest+'.sqlite.gz'
put(key,payload)
put('search/current.json',encode(dict(schema=1,key=key,digest=digest,stats=stats)))
print('Published bytes',len(payload),tmp.stat().st_size)
