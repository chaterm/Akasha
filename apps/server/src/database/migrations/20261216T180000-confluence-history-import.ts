import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .alterTable('page_history')
    .addColumn('confluence_history_key', 'text')
    .execute();
  await db.schema
    .createIndex('idx_page_history_confluence_key')
    .unique()
    .on('page_history')
    .columns(['page_id', 'confluence_history_key'])
    .where('confluence_history_key', 'is not', null)
    .execute();
  await db.schema
    .alterTable('attachments')
    .addColumn('confluence_version', 'integer')
    .execute();
  await db.schema
    .createIndex('idx_attachments_confluence_history')
    .on('attachments')
    .columns(['page_id', 'id'])
    .where(sql<boolean>`confluence_version is not null`)
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  // Do not silently expose archived files as ordinary attachments on downgrade.
  const result =
    await sql`select 1 from attachments where confluence_version is not null limit 1`.execute(
      db,
    );
  if (result.rows.length)
    throw new Error(
      'Remove imported Confluence history before rolling back this migration',
    );
  const history =
    await sql`select 1 from page_history where confluence_history_key is not null limit 1`.execute(
      db,
    );
  if (history.rows.length)
    throw new Error(
      'Remove imported Confluence history before rolling back this migration',
    );
  await db.schema.dropIndex('idx_attachments_confluence_history').execute();
  await db.schema
    .alterTable('attachments')
    .dropColumn('confluence_version')
    .execute();
  await db.schema.dropIndex('idx_page_history_confluence_key').execute();
  await db.schema
    .alterTable('page_history')
    .dropColumn('confluence_history_key')
    .execute();
}
