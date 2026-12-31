import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE INDEX idx_notifications_recent_mentions
    ON notifications (workspace_id, actor_id, user_id, created_at DESC)
    WHERE type IN ('page.user_mention', 'comment.user_mention')
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX IF EXISTS idx_notifications_recent_mentions`.execute(db);
}
