import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import { initializeDocumentIntelligenceSchema } from "./schema.js";
import { makeSourceReference, retrieveCourseDocuments, searchDocuments, type DocumentSearchResult, type RetrievalResult } from "./service.js";
import type { SourceReference } from "./types.js";

// A provider ID must identify the checkpoint, revision, pooling, query prefix and
// preprocessing version. Different vector spaces must never be compared.
export interface SourceEmbeddingProvider {
  id: string;
  dimensions: number;
  embedDocuments(texts: readonly string[]): Promise<readonly (readonly number[] | Float32Array)[]>;
  embedQuery(text: string): Promise<readonly number[] | Float32Array>;
}
const MAX_COURSE_CHUNKS = 10_000;
const MAX_VECTOR_SCAN_BYTES = 32 * 1024 * 1024;
const MAX_INDEX_BATCH = 64;
const MAX_RANK_CANDIDATES = 25;
type SourceRow = { id: number; documentId: string; title: string; filename: string; unitType: SourceReference["unitType"]; unitNumber: number; unitTitle: string | null; chunkIndex: number; content: string; contentHash: string | null; vector: Buffer | null; dimensions: number | null };
function validateProvider(p: SourceEmbeddingProvider) {
  if (!p.id.trim() || p.id.length > 256 || !Number.isInteger(p.dimensions) || p.dimensions < 1 || p.dimensions > 4096) throw new Error("Invalid source embedding provider identity or dimensions.");
}
function embeddingText(row: SourceRow): string {
  return [row.title, `${row.unitType} ${row.unitNumber}${row.unitTitle ? `: ${row.unitTitle}` : ""}`, row.content].join("\n");
}
const hashText = (text: string) => createHash("sha256").update(text).digest("hex");
function normalizeVector(values: readonly number[] | Float32Array, dimensions: number): Float32Array {
  if (values.length !== dimensions || Array.from(values).some(value => !Number.isFinite(value))) throw new Error("Embedding has invalid dimensions or values.");
  const norm = Math.hypot(...values);
  if (!Number.isFinite(norm) || norm <= 0) throw new Error("Embedding has zero or invalid norm.");
  return Float32Array.from(values, value => value / norm);
}
function encodeVector(vector: Float32Array): Buffer {
  const bytes = Buffer.alloc(vector.length * 4);
  vector.forEach((value,index) => bytes.writeFloatLE(value,index*4));
  return bytes;
}
function decodeVector(bytes: Buffer | null, dimensions: number): Float32Array | undefined {
  if (!bytes || bytes.length !== dimensions*4) return undefined;
  try { return normalizeVector(Float32Array.from({length:dimensions},(_,index)=>bytes.readFloatLE(index*4)), dimensions); }
  catch { return undefined; }
}
function courseRows(db: Database.Database, courseId: string, provider: SourceEmbeddingProvider): SourceRow[] | undefined {
  const cap = Math.min(MAX_COURSE_CHUNKS, Math.floor(MAX_VECTOR_SCAN_BYTES / (provider.dimensions * 4)));
  const rows = db.prepare(`SELECT c.id,c.document_id AS documentId,d.title,d.filename,c.unit_type AS unitType,c.unit_number AS unitNumber,u.title AS unitTitle,c.chunk_index AS chunkIndex,c.content,e.content_hash AS contentHash,e.vector,e.dimensions
    FROM di_chunks c JOIN di_documents d ON d.id=c.document_id AND d.course_id=c.course_id
    JOIN di_units u ON u.document_id=c.document_id AND u.unit_type=c.unit_type AND u.unit_number=c.unit_number
    LEFT JOIN di_chunk_embeddings e ON e.chunk_id=c.id AND e.model_id=?
    WHERE c.course_id=? ORDER BY c.id LIMIT ?`).all(provider.id,courseId,cap+1) as SourceRow[];
  return rows.length>cap ? undefined : rows;
}
function usableVector(row: SourceRow, provider: SourceEmbeddingProvider): Float32Array | undefined {
  if (row.dimensions !== provider.dimensions || row.contentHash !== hashText(embeddingText(row))) return undefined;
  return decodeVector(row.vector,provider.dimensions);
}
export async function indexSourceEmbeddingBatch(db: Database.Database, courseId: string, provider: SourceEmbeddingProvider, batchSize=32) {
  initializeDocumentIntelligenceSchema(db); validateProvider(provider);
  if (!courseId.trim() || !Number.isInteger(batchSize) || batchSize<1 || batchSize>MAX_INDEX_BATCH) throw new Error("Invalid embedding index request.");
  const rows=courseRows(db,courseId,provider);
  if (!rows) return {status:"course_limit" as const,indexed:0,total:0};
  const pending=rows.filter(row=>!usableVector(row,provider));
  const selected=pending.slice(0,batchSize);
  if (!selected.length) return {status:"complete" as const,indexed:rows.length,total:rows.length};
  const texts=selected.map(embeddingText);
  const vectors=await provider.embedDocuments(texts);
  if (vectors.length!==selected.length) throw new Error("Embedding batch returned the wrong number of vectors.");
  const encoded=vectors.map(vector=>encodeVector(normalizeVector(vector,provider.dimensions)));
  // Re-read after asynchronous inference, to reject deleted/changed/reused chunk IDs.
  const refreshed=courseRows(db,courseId,provider);
  if (!refreshed) return {status:"course_limit" as const,indexed:0,total:0};
  const current=new Map(refreshed.map(row=>[row.id,row]));
  const put=db.prepare(`INSERT INTO di_chunk_embeddings(chunk_id,model_id,content_hash,dimensions,vector) VALUES(?,?,?,?,?)
    ON CONFLICT(chunk_id,model_id) DO UPDATE SET content_hash=excluded.content_hash,dimensions=excluded.dimensions,vector=excluded.vector`);
  db.transaction(()=>{
    selected.forEach((row,index)=>{
      const next=current.get(row.id);
      if (!next || next.documentId!==row.documentId || embeddingText(next)!==texts[index]) return;
      put.run(row.id,provider.id,hashText(texts[index]),provider.dimensions,encoded[index]);
    });
  })();
  const final=courseRows(db,courseId,provider)!;
  const indexed=final.filter(row=>usableVector(row,provider)).length;
  return {status:indexed===final.length?"complete" as const:"partial" as const,indexed,total:final.length};
}

export type HybridRetrievalResult = { retrieval: RetrievalResult; mode:"lexical"|"hybrid"; reason?:"empty_query"|"course_limit"|"index_incomplete"|"provider_unavailable"; indexed:number; total:number };
/** Experimental opt-in retrieval: no external model calls unless the caller supplies
 * a provider. Require complete current index and an explicit, calibrated threshold.
 * Ranking scores are not evidence of entailment. Existing citation refs are unchanged. */
export async function retrieveCourseDocumentsHybrid(db: Database.Database, courseId: string, query: string, provider: SourceEmbeddingProvider, options: {minSimilarity:number;limit?:number}): Promise<HybridRetrievalResult> {
  initializeDocumentIntelligenceSchema(db);validateProvider(provider);
  const limit=options.limit??8;
  if (!Number.isInteger(limit)||limit<1||limit>8||!Number.isFinite(options.minSimilarity)||options.minSimilarity< -1||options.minSimilarity>1) throw new Error("Invalid hybrid retrieval configuration.");
  const fallback=(reason:HybridRetrievalResult["reason"],indexed=0,total=0):HybridRetrievalResult=>({retrieval:retrieveCourseDocuments(db,courseId,query,limit),mode:"lexical",reason,indexed,total});
  if (!courseId.trim()||!query.trim()) return fallback("empty_query");
  const rows=courseRows(db,courseId,provider);
  if (!rows) return fallback("course_limit");
  const ready=rows.filter(row=>usableVector(row,provider));
  if (!rows.length||ready.length!==rows.length) return fallback("index_incomplete",ready.length,rows.length);
  let vector:Float32Array;
  try { vector=normalizeVector(await provider.embedQuery(query.slice(0,2000)),provider.dimensions); }
  catch { return fallback("provider_unavailable",ready.length,rows.length); }
  // Verify coverage again after the await; deleted or edited material must not leak.
  const current=courseRows(db,courseId,provider);
  if (!current) return fallback("course_limit");
  const candidates=current.flatMap(row=>{ const embedding=usableVector(row,provider);return embedding?[{row,similarity:embedding.reduce((sum,value,i)=>sum+value*vector[i],0)}]:[];});
  if (candidates.length!==current.length || !current.length) return fallback("index_incomplete",candidates.length,current.length);
  const toRef=(row:SourceRow)=>makeSourceReference({documentId:row.documentId,unitType:row.unitType,unitNumber:row.unitNumber,chunkIndex:row.chunkIndex});
  const dense=candidates.filter(item=>item.similarity>=options.minSimilarity).sort((a,b)=>b.similarity-a.similarity||a.row.id-b.row.id).slice(0,MAX_RANK_CANDIDATES);
  const lexical=searchDocuments(db,courseId,query,MAX_RANK_CANDIDATES);
  const ranks=new Map<string,number>();
  const add=(ref:string,index:number)=>ranks.set(ref,(ranks.get(ref)??0)+1/(60+index+1));
  lexical.forEach((hit,index)=>add(hit.sourceRef,index));
  dense.forEach((hit,index)=>add(toRef(hit.row),index));
  const byRef=new Map(current.map(row=>[toRef(row),row]));
  let remaining=9600;
  const results:DocumentSearchResult[]=[];
  for(const [sourceRef,score] of [...ranks.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,limit)) {
    const row=byRef.get(sourceRef);if(!row)continue;
    const excerpt=row.content.slice(0,1200);if(!excerpt.trim()||excerpt.length>remaining)continue;
    results.push({documentId:row.documentId,title:row.title,filename:row.filename,unitType:row.unitType,unitNumber:row.unitNumber,chunkIndex:row.chunkIndex,sourceRef,excerpt,score});remaining-=excerpt.length;
  }
  const retrieval:RetrievalResult=results.length?{status:"evidence",message:"Candidate excerpts found; verify each excerpt before using it as an answer.",courseId,results}:{status:"no_evidence",message:"No matching excerpts were found in this course.",courseId,results:[]};
  return {retrieval,mode:"hybrid",indexed:current.length,total:current.length};
}
