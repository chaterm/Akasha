import { Kysely, sql } from 'kysely';

type ForeignKeyIndex = {
  name: string;
  table: string;
  column: string;
  where?: string;
};

const FOREIGN_KEY_INDEXES: readonly ForeignKeyIndex[] = [
  {
    name: 'idx_favorites_template_id_fk',
    table: 'favorites',
    column: 'template_id',
    where: 'template_id IS NOT NULL',
  },
  {
    name: 'idx_knowledge_image_extractions_attachment_id_fk',
    table: 'knowledge_image_extractions',
    column: 'attachment_id',
  },
  {
    name: 'idx_knowledge_source_chunks_source_id_fk',
    table: 'knowledge_source_chunks',
    column: 'source_id',
  },
  {
    name: 'idx_knowledge_sources_attachment_id_fk',
    table: 'knowledge_sources',
    column: 'attachment_id',
    where: 'attachment_id IS NOT NULL',
  },
  {
    name: 'idx_legacy_link_mappings_import_task_id_fk',
    table: 'legacy_link_mappings',
    column: 'import_task_id',
    where: 'import_task_id IS NOT NULL',
  },
  {
    name: 'idx_legacy_link_mappings_target_attachment_id_fk',
    table: 'legacy_link_mappings',
    column: 'target_attachment_id',
    where: 'target_attachment_id IS NOT NULL',
  },
  {
    name: 'idx_notifications_page_verification_id_fk',
    table: 'notifications',
    column: 'page_verification_id',
    where: 'page_verification_id IS NOT NULL',
  },
  {
    name: 'idx_page_history_previous_history_id_fk',
    table: 'page_history',
    column: 'previous_history_id',
    where: 'previous_history_id IS NOT NULL',
  },
  {
    name: 'idx_workspaces_default_space_id_fk',
    table: 'workspaces',
    column: 'default_space_id',
    where: 'default_space_id IS NOT NULL',
  },
];

async function createForeignKeyIndex(
  db: Kysely<unknown>,
  index: ForeignKeyIndex,
): Promise<void> {
  if (index.where) {
    await sql`
      CREATE INDEX IF NOT EXISTS ${sql.id(index.name)}
        ON ${sql.id(index.table)} (${sql.id(index.column)})
        WHERE ${sql.raw(index.where)}
    `.execute(db);
    return;
  }

  await sql`
    CREATE INDEX IF NOT EXISTS ${sql.id(index.name)}
      ON ${sql.id(index.table)} (${sql.id(index.column)})
  `.execute(db);
}

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const index of FOREIGN_KEY_INDEXES) {
    await createForeignKeyIndex(db, index);
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const index of FOREIGN_KEY_INDEXES) {
    await sql`DROP INDEX IF EXISTS ${sql.id(index.name)}`.execute(db);
  }
}
