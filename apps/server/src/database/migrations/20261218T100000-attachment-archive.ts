import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('attachments')
    .addColumn('archived_at', 'timestamptz')
    .execute();
  await db.schema
    .createIndex('idx_attachments_page_archived')
    .on('attachments')
    .columns(['page_id'])
    .where(sql<boolean>`archived_at is not null`)
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropIndex('idx_attachments_page_archived').execute();
  await db.schema
    .alterTable('attachments')
    .dropColumn('archived_at')
    .execute();
}
