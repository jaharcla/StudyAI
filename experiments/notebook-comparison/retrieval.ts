import Database from 'better-sqlite3';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {importDocuments,retrieveCourseDocuments,getDocumentLocation} from '../../server/document-intelligence/service.js';
const folder=mkdtempSync(join(tmpdir(),'studyai-notebook-bench-'));
const db=new Database(':memory:');
const root='experiments/notebook-comparison';
const cases=JSON.parse(readFileSync(`${root}/cases.json`,'utf8')) as Array<{id:string;course:string;prompt:string;sections:number[];abstain:boolean}>;
const corpus:Record<string,string>={};
try {
 db.exec('CREATE TABLE courses(id TEXT PRIMARY KEY,title TEXT,code TEXT,color TEXT)');
 for(const course of [...new Set(cases.map(c=>c.course))]){
  db.prepare('INSERT INTO courses VALUES(?,?,?,?)').run(course,course,course,'#fff');
  const bytes=readFileSync(`${root}/corpus/${course}.txt`);corpus[course]=createHash('sha256').update(bytes).digest('hex');
  await importDocuments(db,course,[{name:`${course}.txt`,bytes}],folder);
 }
 const results=cases.map(c=>{
  const result=retrieveCourseDocuments(db,c.course,c.prompt);
  const sources=result.results.map(r=>({filename:r.filename,unit:r.unitNumber,chunk:r.chunkIndex,excerpt:r.excerpt,exactChunk:getDocumentLocation(db,r.sourceRef,c.course)?.content??null}));
  // The exact chunk is used only for reference resolution. Coverage measures the excerpt
  // the retrieval tool actually returns, not everything in the backing document.
  const full=readFileSync(`${root}/corpus/${c.course}.txt`,'utf8');
  const normalize=(s:string)=>s.replace(/\s+/g,' ').trim();
  const expectedSections=c.sections.map(n=>({n,text:full.split('\n').find(s=>s.startsWith(`Section ${n}.`))??''}));
  const fullyVisible=expectedSections.filter(s=>sources.some(r=>normalize(r.excerpt).includes(normalize(s.text)))).map(s=>s.n);
  return {id:c.id,course:c.course,status:result.status,requiredSections:c.sections,fullyVisibleSections:fullyVisible,allRequiredSectionsVisible:c.sections.length?fullyVisible.length===c.sections.length:null,abstentionCase:c.abstain,sources};
 });
 const report={note:'Retrieval-only check; complete section coverage is a strict proxy, not answer quality or NotebookLM results. Missing-topic cases may legitimately retrieve related material.',corpus,results};
 writeFileSync(`${root}/${process.env.NOTEBOOK_BENCH_OUTPUT === "fixed" ? "retrieval-fixed.json" : "retrieval-latest.json"}`,JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify(results.map(({sources,...r})=>({...r,candidates:sources.length})),null,2));
}finally{db.close();rmSync(folder,{recursive:true,force:true})}
