import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { initializeDocumentIntelligenceSchema } from "../server/document-intelligence/schema";
import { indexSourceEmbeddingBatch,retrieveCourseDocumentsHybrid,type SourceEmbeddingProvider } from "../server/document-intelligence/source-embeddings";
import { getDocumentLocation } from "../server/document-intelligence/service";
let db:Database.Database;
const mockProvider=():SourceEmbeddingProvider=>({id:"test-v1",dimensions:2,embedDocuments:vi.fn(async (texts:readonly string[])=>texts.map(text=>text.includes("oxidative")?[1,0]:[0,1])),embedQuery:vi.fn(async()=>[1,0])});
function add(id:string,course:string,content:string) {
 db.prepare("INSERT INTO di_documents(id,course_id,title,filename,mime_type,storage_path) VALUES(?,?,?,?,?,?)").run(id,course,id,id+".txt","text/plain","unused");
 db.prepare("INSERT INTO di_units(document_id,unit_type,unit_number,title,content) VALUES(?,?,?,?,?)").run(id,"text",1,"Lecture",content);
 db.prepare("INSERT INTO di_chunks(document_id,course_id,unit_type,unit_number,chunk_index,content) VALUES(?,?,?,?,?,?)").run(id,course,"text",1,0,content);
}
beforeEach(()=>{db=new Database(":memory:");initializeDocumentIntelligenceSchema(db);add("energy","bio","oxidative phosphorylation produces ATP");add("other","bio","chromosomes carry hereditary information");add("secret-other-course","chem","oxidative pathway unrelated course");});afterEach(()=>db.close());
describe("source embedding index contract (synthetic vectors, not model accuracy)",()=>{
 it("indexes bounded batches, preserves exact refs and retrieves a nonlexical candidate only in its course",async()=>{
  const provider=mockProvider();
  expect(await indexSourceEmbeddingBatch(db,"bio",provider,1)).toEqual({status:"partial",indexed:1,total:2});
  expect(await retrieveCourseDocumentsHybrid(db,"bio","energy currency",provider,{minSimilarity:.8})).toMatchObject({mode:"lexical",reason:"index_incomplete"});
  expect(await indexSourceEmbeddingBatch(db,"bio",provider)).toEqual({status:"complete",indexed:2,total:2});
  await indexSourceEmbeddingBatch(db,"chem",provider);
  const result=await retrieveCourseDocumentsHybrid(db,"bio","energy currency",provider,{minSimilarity:.8});
  expect(result).toMatchObject({mode:"hybrid",indexed:2,retrieval:{status:"evidence",results:[{documentId:"energy"}]}});
  const hit=result.retrieval.results[0];expect(getDocumentLocation(db,hit.sourceRef,"bio")?.content).toBe(hit.excerpt);expect(getDocumentLocation(db,hit.sourceRef,"chem")).toBeUndefined();
 });
 it("invalidates stale text and model identities and deletes vectors with chunks",async()=>{
  const provider=mockProvider();await indexSourceEmbeddingBatch(db,"bio",provider);
  db.prepare("UPDATE di_documents SET title=? WHERE id=?").run("changed title","energy");
  expect(await retrieveCourseDocumentsHybrid(db,"bio","unmatched",provider,{minSimilarity:.8})).toMatchObject({mode:"lexical",reason:"index_incomplete",indexed:1});
  expect(await indexSourceEmbeddingBatch(db,"bio",provider)).toMatchObject({status:"complete"});
  expect(await retrieveCourseDocumentsHybrid(db,"bio","unmatched",{...provider,id:"test-v2"},{minSimilarity:.8})).toMatchObject({reason:"index_incomplete",indexed:0});
  db.prepare("DELETE FROM di_documents WHERE id=?").run("energy");
  expect(db.prepare("SELECT count(*) AS n FROM di_chunk_embeddings").get()).toEqual({n:1});
 });
 it("rejects invalid batches without storing partial vectors",async()=>{
  const provider={...mockProvider(),embedDocuments:async()=>[[1,0],[0,0]]};
  await expect(indexSourceEmbeddingBatch(db,"bio",provider)).rejects.toThrow(/norm/);
  expect(db.prepare("SELECT count(*) AS n FROM di_chunk_embeddings").get()).toEqual({n:0});
 });
 it("does not write stale embeddings after a document is deleted during inference",async()=>{
  const provider={...mockProvider(),embedDocuments:async(texts:readonly string[])=>{db.prepare("DELETE FROM di_documents WHERE id=?").run("energy");return texts.map(()=>[1,0]);}};
  expect(await indexSourceEmbeddingBatch(db,"bio",provider)).toEqual({status:"complete",indexed:1,total:1});
  expect(db.prepare("SELECT count(*) AS n FROM di_chunk_embeddings").get()).toEqual({n:1});
 });
 it("falls back on model failure and rejects dense hits below the threshold",async()=>{
  const provider=mockProvider();await indexSourceEmbeddingBatch(db,"bio",provider);
  expect(await retrieveCourseDocumentsHybrid(db,"bio","unmatched",{...provider,embedQuery:async()=>{throw new Error("unavailable")}}, {minSimilarity:.8})).toMatchObject({mode:"lexical",reason:"provider_unavailable"});
  expect(await retrieveCourseDocumentsHybrid(db,"bio","unmatched",{...provider,embedQuery:async()=>[1,1]}, {minSimilarity:.9})).toMatchObject({mode:"hybrid",retrieval:{status:"no_evidence"}});
 });
});
