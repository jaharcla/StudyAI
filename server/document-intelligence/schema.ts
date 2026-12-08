import type Database from "better-sqlite3";

export function initializeDocumentIntelligenceSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS di_documents (
      id TEXT PRIMARY KEY, course_id TEXT NOT NULL, title TEXT NOT NULL, filename TEXT NOT NULL,
      mime_type TEXT NOT NULL, storage_path TEXT NOT NULL, content_hash TEXT NOT NULL DEFAULT '',
      imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS di_documents_course_idx ON di_documents(course_id, imported_at);
    CREATE TABLE IF NOT EXISTS di_units (
      id INTEGER PRIMARY KEY, document_id TEXT NOT NULL REFERENCES di_documents(id) ON DELETE CASCADE,
      unit_type TEXT NOT NULL CHECK(unit_type IN ('page','slide','text')), unit_number INTEGER NOT NULL,
      title TEXT, content TEXT NOT NULL, UNIQUE(document_id, unit_type, unit_number)
    );
    CREATE TABLE IF NOT EXISTS di_chunks (
      id INTEGER PRIMARY KEY, document_id TEXT NOT NULL REFERENCES di_documents(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL, unit_type TEXT NOT NULL, unit_number INTEGER NOT NULL,
      chunk_index INTEGER NOT NULL, content TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS di_chunks_course_doc_idx ON di_chunks(course_id, document_id);
    CREATE VIRTUAL TABLE IF NOT EXISTS di_chunk_search USING fts5(content, content='di_chunks', content_rowid='id', tokenize='unicode61');
    CREATE TRIGGER IF NOT EXISTS di_chunks_ai AFTER INSERT ON di_chunks BEGIN
      INSERT INTO di_chunk_search(rowid, content) VALUES (new.id, new.content);
    END;
    CREATE TRIGGER IF NOT EXISTS di_chunks_ad AFTER DELETE ON di_chunks BEGIN
      INSERT INTO di_chunk_search(di_chunk_search, rowid, content) VALUES ('delete', old.id, old.content);
    END;
    CREATE TABLE IF NOT EXISTS di_source_assets (
      id TEXT PRIMARY KEY, course_id TEXT NOT NULL, document_id TEXT NOT NULL REFERENCES di_documents(id) ON DELETE CASCADE,
      unit_type TEXT NOT NULL CHECK(unit_type IN ('page','slide','text')), unit_number INTEGER NOT NULL,
      asset_id TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', mime_type TEXT NOT NULL DEFAULT '',
      caption TEXT NOT NULL DEFAULT '', ocr_text TEXT NOT NULL DEFAULT '',
      storage_path TEXT NOT NULL, original_url TEXT NOT NULL DEFAULT '',
      provenance TEXT NOT NULL DEFAULT 'course', status TEXT NOT NULL DEFAULT 'indexed',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(document_id, unit_type, unit_number, asset_id)
    );
    CREATE INDEX IF NOT EXISTS di_source_assets_course_doc_idx ON di_source_assets(course_id, document_id);
    CREATE TABLE IF NOT EXISTS di_embeddings (
      id INTEGER PRIMARY KEY,
      course_id TEXT NOT NULL,
      document_id TEXT NOT NULL REFERENCES di_documents(id) ON DELETE CASCADE,
      source_ref TEXT NOT NULL,
      unit_type TEXT NOT NULL CHECK(unit_type IN ('page','slide','text')),
      unit_number INTEGER NOT NULL,
      chunk_index INTEGER NOT NULL DEFAULT -1,
      asset_id TEXT,
      modality TEXT NOT NULL CHECK(modality IN ('text','visual')),
      content TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL DEFAULT '',
      asset_status TEXT,
      model_id TEXT NOT NULL,
      dimensions INTEGER NOT NULL,
      vector_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(source_ref, model_id)
    );
    CREATE INDEX IF NOT EXISTS di_embeddings_course_model_idx ON di_embeddings(course_id, model_id);
    CREATE INDEX IF NOT EXISTS di_embeddings_document_idx ON di_embeddings(document_id);
    CREATE TABLE IF NOT EXISTS di_embedding_jobs (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('queued','running','completed','failed')),
      total_documents INTEGER NOT NULL DEFAULT 0,
      processed_documents INTEGER NOT NULL DEFAULT 0,
      indexed_items INTEGER NOT NULL DEFAULT 0,
      skipped_items INTEGER NOT NULL DEFAULT 0,
      current_document_id TEXT,
      last_completed_document_id TEXT,
      error TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS di_embedding_jobs_course_idx ON di_embedding_jobs(course_id, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS di_embedding_jobs_active_course_idx ON di_embedding_jobs(course_id) WHERE status IN ('queued','running');
  `);

  const jobColumns = db.pragma("table_info(di_embedding_jobs)") as Array<{ name: string }>;
  if (!jobColumns.some((column) => column.name === "last_completed_document_id")) {
    db.exec("ALTER TABLE di_embedding_jobs ADD COLUMN last_completed_document_id TEXT");
  }

  const assetColumns = db.pragma("table_info(di_source_assets)") as Array<{ name: string }>;
  const addedAssetContent = !assetColumns.some((column) => column.name === "content");
  if (addedAssetContent) db.exec("ALTER TABLE di_source_assets ADD COLUMN content TEXT NOT NULL DEFAULT ''");
  if (!assetColumns.some((column) => column.name === "mime_type")) db.exec("ALTER TABLE di_source_assets ADD COLUMN mime_type TEXT NOT NULL DEFAULT ''");
  if (addedAssetContent) {
    db.exec("UPDATE di_source_assets SET content=coalesce(caption,'') || ' ' || coalesce(ocr_text,'')");
    db.exec("DROP TRIGGER IF EXISTS di_source_assets_ai; DROP TRIGGER IF EXISTS di_source_assets_ad; DROP TRIGGER IF EXISTS di_source_assets_au;");
  }
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS di_source_asset_search USING fts5(content, content='di_source_assets', content_rowid='rowid');
    CREATE TRIGGER IF NOT EXISTS di_source_assets_ai AFTER INSERT ON di_source_assets BEGIN
      UPDATE di_source_assets SET content=coalesce(new.caption,'') || ' ' || coalesce(new.ocr_text,'') WHERE rowid=new.rowid;
      INSERT INTO di_source_asset_search(rowid, content) VALUES (new.rowid, coalesce(new.caption,'') || ' ' || coalesce(new.ocr_text,''));
    END;
    CREATE TRIGGER IF NOT EXISTS di_source_assets_ad AFTER DELETE ON di_source_assets BEGIN
      INSERT INTO di_source_asset_search(di_source_asset_search, rowid, content) VALUES ('delete', old.rowid, old.content);
    END;
    CREATE TRIGGER IF NOT EXISTS di_source_assets_au AFTER UPDATE OF caption, ocr_text ON di_source_assets BEGIN
      INSERT INTO di_source_asset_search(di_source_asset_search, rowid, content) VALUES ('delete', old.rowid, old.content);
      UPDATE di_source_assets SET content=coalesce(new.caption,'') || ' ' || coalesce(new.ocr_text,'') WHERE rowid=new.rowid;
      INSERT INTO di_source_asset_search(rowid, content) VALUES (new.rowid, coalesce(new.caption,'') || ' ' || coalesce(new.ocr_text,''));
    END;
  `);
  if (addedAssetContent) db.exec("INSERT INTO di_source_asset_search(di_source_asset_search) VALUES ('rebuild')");

  const columns = db.pragma("table_info(di_documents)") as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "content_hash")) db.exec("ALTER TABLE di_documents ADD COLUMN content_hash TEXT NOT NULL DEFAULT ''");
  if (!columns.some((column) => column.name === "lesson_id")) db.exec("ALTER TABLE di_documents ADD COLUMN lesson_id TEXT");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS di_documents_course_hash_idx ON di_documents(course_id, content_hash) WHERE content_hash <> ''");
  db.pragma("foreign_keys = ON");
}
