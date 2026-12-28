import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('api_keys')
    .addColumn('credential_hash', 'text')
    .execute();

  await sql`
    CREATE UNIQUE INDEX idx_api_keys_credential_hash
    ON api_keys (credential_hash)
    WHERE credential_hash IS NOT NULL
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropIndex('idx_api_keys_credential_hash').execute();
  await db.schema
    .alterTable('api_keys')
    .dropColumn('credential_hash')
    .execute();
}
