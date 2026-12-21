import { Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('page_history')
    .addColumn('source_last_updated_by_name', 'text')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('page_history')
    .dropColumn('source_last_updated_by_name')
    .execute();
}
