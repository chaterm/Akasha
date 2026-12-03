import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB, KyselyTransaction } from '@akasha/db/types/kysely.types';
import { dbOrTx, executeTx } from '@akasha/db/utils';
import {
  InsertableKnowledgeSourceAccessPrincipal,
  InsertableKnowledgeSourceAccessRequirement,
  KnowledgeSourceAccessPolicy,
} from '@akasha/db/types/entity.types';

// Keep multi-row inserts below the PostgreSQL bind parameter limit.
const INSERT_BATCH_SIZE = 1_000;

type PolicySnapshot = {
  sourcePageId: string;
  sourceSpaceId: string;
  policyHash: string;
  restrictedAncestorCount: number;
  requirements: Array<{
    requirementId: string;
    restrictedPageId: string;
    depth: number;
    principals: Array<{
      principalType: string;
      principalId: string;
      role: string;
    }>;
  }>;
};

export type KnowledgeAccessPrincipalInput = {
  principalType: 'user' | 'group';
  principalId: string;
};

export type KnowledgeSidecarEligibilityStatus =
  | 'eligible'
  | 'missing_policy'
  | 'stale_policy'
  | 'denied_by_restricted_ancestor'
  | 'empty_restricted_ancestor';

export type KnowledgeSidecarSourceEligibility = {
  sourcePageId: string;
  sourceSpaceId: string | null;
  status: KnowledgeSidecarEligibilityStatus;
  policyHash?: string | null;
  staleAt?: Date | null;
  updatedAt?: Date | null;
};

@Injectable()
export class KnowledgeAccessPolicyRepo {
  constructor(@InjectKysely() private readonly db: KyselyDB) {}

  async findPoliciesForSources(
    input: { workspaceId: string; sourcePageIds: string[] },
    trx?: KyselyTransaction,
  ): Promise<KnowledgeSourceAccessPolicy[]> {
    if (input.sourcePageIds.length === 0) return [];

    return dbOrTx(this.db, trx)
      .selectFrom('knowledgeSourceAccessPolicy')
      .selectAll()
      .where('workspaceId', '=', input.workspaceId)
      .where('sourcePageId', 'in', input.sourcePageIds)
      .execute();
  }

  // Callers supplying a transaction must hold the workspace access index lock.
  async replacePolicySnapshots(
    workspaceId: string,
    snapshots: PolicySnapshot[],
    existingTrx?: KyselyTransaction,
  ): Promise<void> {
    if (snapshots.length === 0) return;

    const policyRows = snapshots.map((snapshot) => ({
      workspaceId,
      sourcePageId: snapshot.sourcePageId,
      sourceSpaceId: snapshot.sourceSpaceId,
      policyHash: snapshot.policyHash,
      restrictedAncestorCount: snapshot.restrictedAncestorCount,
      staleAt: null,
    }));
    const sourcePageIds = policyRows.map((row) => row.sourcePageId);
    const requirementRows: InsertableKnowledgeSourceAccessRequirement[] = [];
    const principalRows: InsertableKnowledgeSourceAccessPrincipal[] = [];
    for (const { sourcePageId, requirements } of snapshots) {
      for (const {
        requirementId,
        restrictedPageId,
        depth,
        principals,
      } of requirements) {
        const key = { workspaceId, sourcePageId, requirementId };
        requirementRows.push({ ...key, restrictedPageId, depth });
        for (const { principalType, principalId, role } of principals) {
          principalRows.push({ ...key, principalType, principalId, role });
        }
      }
    }

    await executeTx(
      this.db,
      async (trx) => {
        if (!existingTrx) {
          await lockKnowledgeAccessIndex(trx, workspaceId);
        }
        for (
          let offset = 0;
          offset < policyRows.length;
          offset += INSERT_BATCH_SIZE
        ) {
          await trx
            .insertInto('knowledgeSourceAccessPolicy')
            .values(policyRows.slice(offset, offset + INSERT_BATCH_SIZE))
            .onConflict((oc) =>
              oc.columns(['workspaceId', 'sourcePageId']).doUpdateSet((eb) => ({
                sourceSpaceId: eb.ref('excluded.sourceSpaceId'),
                policyHash: eb.ref('excluded.policyHash'),
                restrictedAncestorCount: eb.ref(
                  'excluded.restrictedAncestorCount',
                ),
                staleAt: null,
                updatedAt: sql<Date>`clock_timestamp()`,
              })),
            )
            .execute();
        }

        await trx
          .deleteFrom('knowledgeSourceAccessPrincipals')
          .where('workspaceId', '=', workspaceId)
          .where(
            'sourcePageId',
            '=',
            sql<string>`any(${sourcePageIds}::uuid[])`,
          )
          .execute();
        await trx
          .deleteFrom('knowledgeSourceAccessRequirements')
          .where('workspaceId', '=', workspaceId)
          .where(
            'sourcePageId',
            '=',
            sql<string>`any(${sourcePageIds}::uuid[])`,
          )
          .execute();

        for (
          let offset = 0;
          offset < requirementRows.length;
          offset += INSERT_BATCH_SIZE
        ) {
          await trx
            .insertInto('knowledgeSourceAccessRequirements')
            .values(requirementRows.slice(offset, offset + INSERT_BATCH_SIZE))
            .execute();
        }
        for (
          let offset = 0;
          offset < principalRows.length;
          offset += INSERT_BATCH_SIZE
        ) {
          await trx
            .insertInto('knowledgeSourceAccessPrincipals')
            .values(principalRows.slice(offset, offset + INSERT_BATCH_SIZE))
            .execute();
        }
      },
      existingTrx,
    );
  }
}

// A page move can make a space reset and a reindex overlap on the same
// source page even when they target different spaces.
export async function lockKnowledgeAccessIndex(
  trx: KyselyTransaction,
  workspaceId: string,
): Promise<void> {
  await sql`select pg_advisory_xact_lock(
    hashtextextended('knowledge-access-index:' || ${workspaceId}, 0)
  )`.execute(trx);
}
