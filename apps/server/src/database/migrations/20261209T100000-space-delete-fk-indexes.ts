import { Kysely, sql } from 'kysely';

const FOREIGN_KEY_INDEXES: ReadonlyArray<readonly [string, string]> = [
  ['pages', 'space_id'],
  ['pages', 'parent_page_id'],
  ['comments', 'space_id'],
  ['favorites', 'page_id'],
  ['favorites', 'space_id'],
  ['file_tasks', 'page_id'],
  ['file_tasks', 'space_id'],
  ['knowledge_artifact_contributions', 'space_id'],
  ['knowledge_chunks', 'space_id'],
  ['knowledge_compilation_attempts', 'source_page_id'],
  ['knowledge_compilation_attempts', 'space_id'],
  ['knowledge_embedding_rebuild_batches', 'space_id'],
  ['knowledge_links', 'space_id'],
  ['knowledge_links', 'target_page_id'],
  ['knowledge_links', 'target_space_id'],
  ['knowledge_links', 'to_knowledge_page_id'],
  ['knowledge_page_compile_schedules', 'source_page_id'],
  ['knowledge_page_compile_schedules', 'space_id'],
  ['knowledge_page_index_settings', 'source_page_id'],
  ['knowledge_pages', 'space_id'],
  ['knowledge_parent_sections', 'space_id'],
  ['knowledge_quarantined_artifacts', 'space_id'],
  ['knowledge_review_applications', 'created_page_id'],
  ['knowledge_review_applications', 'space_id'],
  ['knowledge_review_applications', 'target_page_id'],
  ['knowledge_review_snapshots', 'space_id'],
  ['knowledge_source_access_policy', 'source_space_id'],
  ['knowledge_source_access_requirements', 'restricted_page_id'],
  ['knowledge_source_analyses', 'source_page_id'],
  ['knowledge_source_analyses', 'space_id'],
  ['knowledge_sources', 'source_space_id'],
  ['knowledge_space_compile_run_images', 'space_id'],
  ['knowledge_space_compile_run_pages', 'space_id'],
  ['knowledge_space_compile_runs', 'space_id'],
  ['legacy_link_mappings', 'target_page_id'],
  ['legacy_link_mappings', 'target_space_id'],
  ['page_history', 'space_id'],
  ['page_visits', 'page_id'],
  ['shares', 'space_id'],
];

function indexName(table: string, column: string): string {
  return `idx_${table}_${column}_fk`;
}

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const [table, column] of FOREIGN_KEY_INDEXES) {
    await sql`
      CREATE INDEX IF NOT EXISTS ${sql.id(indexName(table, column))}
        ON ${sql.id(table)} (${sql.id(column)})
    `.execute(db);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const [table, column] of FOREIGN_KEY_INDEXES) {
    await sql`DROP INDEX IF EXISTS ${sql.id(indexName(table, column))}`.execute(
      db,
    );
  }
}
