import { KnowledgeAccessPolicyRepo } from './knowledge-access-policy.repo';

type QueryCall = {
  method: string;
  args: unknown[];
};

class FakeKyselyQuery {
  readonly calls: QueryCall[] = [];

  constructor(private readonly rows: unknown[] = []) {}

  selectFrom(...args: unknown[]) {
    this.calls.push({ method: 'selectFrom', args });
    return this;
  }

  selectAll(...args: unknown[]) {
    this.calls.push({ method: 'selectAll', args });
    return this;
  }

  where(...args: unknown[]) {
    this.calls.push({ method: 'where', args });
    return this;
  }

  async execute() {
    this.calls.push({ method: 'execute', args: [] });
    return this.rows;
  }
}

function createRepo(query: FakeKyselyQuery) {
  return new KnowledgeAccessPolicyRepo(query as never);
}

describe('KnowledgeAccessPolicyRepo', () => {
  it('does not query policies for an empty source list', async () => {
    const query = new FakeKyselyQuery();
    const repo = createRepo(query);

    await expect(
      repo.findPoliciesForSources({
        workspaceId: 'workspace-1',
        sourcePageIds: [],
      }),
    ).resolves.toEqual([]);

    expect(query.calls).toEqual([]);
  });

  it('finds policies within the requested workspace', async () => {
    const rows = [{ sourcePageId: 'page-1' }];
    const query = new FakeKyselyQuery(rows);
    const repo = createRepo(query);

    await expect(
      repo.findPoliciesForSources({
        workspaceId: 'workspace-1',
        sourcePageIds: ['page-1', 'page-2'],
      }),
    ).resolves.toEqual(rows);

    expect(query.calls).toEqual([
      { method: 'selectFrom', args: ['knowledgeSourceAccessPolicy'] },
      { method: 'selectAll', args: [] },
      { method: 'where', args: ['workspaceId', '=', 'workspace-1'] },
      { method: 'where', args: ['sourcePageId', 'in', ['page-1', 'page-2']] },
      { method: 'execute', args: [] },
    ]);
  });

  it('does not open a transaction for an empty snapshot batch', async () => {
    const transaction = jest.fn();
    const repo = new KnowledgeAccessPolicyRepo({ transaction } as never);

    await repo.replacePolicySnapshots('workspace-1', []);

    expect(transaction).not.toHaveBeenCalled();
  });
});
