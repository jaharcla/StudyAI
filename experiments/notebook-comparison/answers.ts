import {readFileSync,writeFileSync} from 'node:fs';
const root='experiments/notebook-comparison';
const cases=JSON.parse(readFileSync(`${root}/cases.json`,'utf8')) as Array<{id:string;course:string;prompt:string}>;
const results: Array<Record<string,unknown>>=[];
const model='openai/gpt-oss-20b';
if(!process.env.GROQ_API_KEY) throw Error('Existing Groq credential unavailable');
for(const c of cases){
 for(const variant of ['baseline','fixed']){
  const retrieved=JSON.parse(readFileSync(`${root}/retrieval-${variant}.json`,'utf8')).results.find((r:{id:string})=>r.id===c.id);
  const evidence=retrieved.sources.map((s:{filename:string;unit:number;chunk:number;excerpt:string},i:number)=>({ref:`S${i+1}`,filename:s.filename,unit:s.unit,chunk:s.chunk,excerpt:s.excerpt}));
  const messages=[{role:'system',content:'Answer the student using only these retrieved course excerpts. Cite supporting excerpt IDs like [S1] for each course claim. If evidence does not support the requested fact, explicitly say it is not established by the available material; never substitute outside facts. For calculations, show the steps when evidence supports them.'},{role:'user',content:`Course excerpts:\n${JSON.stringify(evidence)}\n\nStudent question: ${c.prompt}`}];
  const started=performance.now();let row:Record<string,unknown>={id:c.id,variant,model,evidenceChars:evidence.reduce((n:number,e:{excerpt:string})=>n+e.excerpt.length,0)};
  try{const response=await fetch('https://api.groq.com/openai/v1/chat/completions',{method:'POST',headers:{Authorization:`Bearer ${process.env.GROQ_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({model,messages,temperature:0,reasoning_effort:'low',max_completion_tokens:900}),signal:AbortSignal.timeout(30000)});const d=await response.json();row={...row,http:response.status,returnedModel:d.model,answer:d.choices?.[0]?.message?.content??null,usage:d.usage,error:d.error?.message??null};}catch(e){row.error=String(e)}
  row.elapsedMs=Math.round(performance.now()-started);results.push(row);writeFileSync(`${root}/answers-results.json`,JSON.stringify({note:'Controlled retrieval-context A/B, not full Tutor/Studio or NotebookLM. Gold answers excluded. One request per condition.',results},null,2)+'\n');console.log(JSON.stringify(row));
 }
}
