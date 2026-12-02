import { KnowledgeArtifactContribution } from '@akasha/db/types/entity.types';
import { KnowledgeCompilerLlmProvider } from '../compiler/knowledge-compiler-llm.provider';
import { CompiledKnowledgeArtifact } from '../types/compiler-artifact.types';
import { KnowledgeArtifactMaterializerService } from './knowledge-artifact-materializer.service';
import { MAX_KNOWLEDGE_MATERIALIZATIONS_PER_PAGE } from './knowledge-operation-budget';

describe('KnowledgeArtifactMaterializerService', () => {
  it('materializes a single source contribution without another LLM call', async () => {
    const provider = createProvider();
    const service = new KnowledgeArtifactMaterializerService(provider);
    const incoming = artifact('page-1', 'Source title', 'New body');

    await expect(
      service.materializeSourceUpdate({
        sourcePageId: 'page-1',
        previousSourceContributions: [],
        affectedContributions: [],
        incomingArtifacts: [incoming],
      }),
    ).resolves.toEqual({
      artifacts: [incoming],
      removedArtifactIds: [],
    });
    expect(provider.completeMerge).not.toHaveBeenCalled();
  });

  it('merges multiple source contributions and unions typed lineage', async () => {
    const provider = createProvider();
    provider.completeMerge.mockResolvedValue(
      JSON.stringify({ title: 'Event sourcing', markdown: 'Merged body' }),
    );
    const service = new KnowledgeArtifactMaterializerService(provider);
    const incoming = artifact('page-1', 'Incoming title', 'Incoming body');
    const other = artifact('page-2', 'Existing title', 'Existing body');

    const result = await service.materializeSourceUpdate({
      sourcePageId: 'page-1',
      previousSourceContributions: [],
      affectedContributions: [contribution('page-2', other)],
      incomingArtifacts: [incoming],
    });

    expect(provider.completeMerge).toHaveBeenCalledWith(
      expect.objectContaining({
        system: expect.stringContaining('strict JSON'),
        prompt: expect.stringContaining('Incoming body'),
      }),
    );
    expect(result.artifacts[0]).toMatchObject({
      title: 'Event sourcing',
      contentMarkdown: 'Merged body',
      sourcePageIds: ['page-1', 'page-2'],
      inputSourceRefs: [
        expect.objectContaining({ sourcePageId: 'page-1' }),
        expect.objectContaining({ sourcePageId: 'page-2' }),
      ],
    });
    expect(result.artifacts[0].chunks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          embeddingText: 'Event sourcing\n\nExisting body',
        }),
      ]),
    );
  });

  it('keeps each stored source parent for same-named headings instead of collapsing them', async () => {
    const provider = createProvider();
    provider.completeMerge.mockResolvedValue(
      JSON.stringify({ title: 'Event sourcing', markdown: 'Merged body' }),
    );
    const service = new KnowledgeArtifactMaterializerService(provider);
    const legacy = (sourcePageId: string, body: string) => ({
      ...artifact(sourcePageId, 'Event sourcing', `# 概述\n\n${body}`),
      parentSections: [
        { stableKey: 'collide', headingPath: ['概述'], text: body },
      ],
      chunks: [
        { text: body, stableKey: `c-${body}`, parentStableKey: 'collide' },
      ],
    });

    const result = await service.materializeSourceUpdate({
      sourcePageId: 'page-1',
      previousSourceContributions: [],
      affectedContributions: [
        contribution('page-2', legacy('page-2', 'Body from A')),
        contribution('page-3', legacy('page-3', 'Body from B')),
      ],
      incomingArtifacts: [
        artifact('page-1', 'Event sourcing', 'Incoming body'),
      ],
    });

    const merged = result.artifacts[0];
    const parentByKey = new Map(
      merged.parentSections!.map((parent) => [parent.stableKey, parent]),
    );
    expect(parentByKey.has('collide')).toBe(false);
    for (const sourcePageId of ['page-2', 'page-3']) {
      const child = merged.chunks!.find(
        (chunk) => chunk.inputSourceRefs?.[0]?.sourcePageId === sourcePageId,
      )!;
      const parent = parentByKey.get(child.parentStableKey!)!;
      expect(parent.inputSourceRefs?.[0]?.sourcePageId).toBe(sourcePageId);
    }
  });

  it('marks an old artifact removed when the updated source no longer contributes it', async () => {
    const provider = createProvider();
    const service = new KnowledgeArtifactMaterializerService(provider);
    const previous = contribution(
      'page-1',
      artifact('page-1', 'Retracted concept', 'Old body', 'artifact-old'),
    );

    await expect(
      service.materializeSourceUpdate({
        sourcePageId: 'page-1',
        previousSourceContributions: [previous],
        affectedContributions: [previous],
        incomingArtifacts: [],
      }),
    ).resolves.toEqual({ artifacts: [], removedArtifactIds: ['artifact-old'] });
  });

  it('fails the source update when a shared artifact merge fails', async () => {
    const provider = createProvider();
    provider.completeMerge.mockRejectedValue(new Error('provider failed'));
    const service = new KnowledgeArtifactMaterializerService(provider);

    await expect(
      service.materializeSourceUpdate({
        sourcePageId: 'page-1',
        previousSourceContributions: [],
        affectedContributions: [
          contribution('page-2', artifact('page-2', 'Shared', 'Existing body')),
        ],
        incomingArtifacts: [artifact('page-1', 'Shared', 'Incoming body')],
      }),
    ).rejects.toThrow('provider failed');
  });

  it('remerges a survivor without any fact or lineage from the retired source', async () => {
    const provider = createProvider();
    provider.completeMerge.mockResolvedValue(
      JSON.stringify({
        title: 'Shared survivor',
        markdown: 'Facts supported by pages 2 and 3 only.',
      }),
    );
    const service = new KnowledgeArtifactMaterializerService(provider);
    const retired = artifact(
      'page-1',
      'Retired-only fact',
      'SECRET_FACT_FROM_RETIRED_SOURCE',
    );
    const survivor2 = artifact('page-2', 'Survivor two', 'Fact from page 2');
    const survivor3 = artifact('page-3', 'Survivor three', 'Fact from page 3');

    const result = await service.materializeSourceUpdate({
      sourcePageId: 'page-1',
      previousSourceContributions: [contribution('page-1', retired)],
      affectedContributions: [
        contribution('page-1', retired),
        contribution('page-2', survivor2),
        contribution('page-3', survivor3),
      ],
      incomingArtifacts: [],
    });

    const mergePrompt = provider.completeMerge.mock.calls[0][0].prompt;
    expect(mergePrompt).toContain('Fact from page 2');
    expect(mergePrompt).toContain('Fact from page 3');
    expect(mergePrompt).not.toContain('SECRET_FACT_FROM_RETIRED_SOURCE');
    expect(result.artifacts[0]).toMatchObject({
      contentMarkdown: 'Facts supported by pages 2 and 3 only.',
      sourcePageIds: ['page-2', 'page-3'],
    });
    expect(
      result.artifacts[0].inputSourceRefs?.map((ref) => ref.sourcePageId),
    ).toEqual(['page-2', 'page-3']);
    expect(
      result.artifacts[0].chunks?.map((chunk) => chunk.text),
    ).not.toContain('Retired-only fact chunk');
  });

  it('remerges survivors deterministically for original publication', async () => {
    const provider = createProvider();
    const service = new KnowledgeArtifactMaterializerService(provider);
    const survivor = artifact('page-2', 'Shared', 'Survivor body');

    const result = await service.materializeSourceUpdate({
      sourcePageId: 'page-1',
      previousSourceContributions: [
        contribution('page-1', artifact('page-1', 'Shared', 'Retired body')),
      ],
      affectedContributions: [
        contribution('page-1', artifact('page-1', 'Shared', 'Retired body')),
        contribution('page-2', survivor),
      ],
      incomingArtifacts: [],
      mergeMode: 'deterministic',
    });

    expect(provider.completeMerge).not.toHaveBeenCalled();
    expect(result.artifacts[0]).toMatchObject({
      contentMarkdown: 'Survivor body',
      sourcePageIds: ['page-2'],
    });
  });

  it('keeps the current source run metadata on a shared materialization', async () => {
    const provider = createProvider();
    provider.completeMerge.mockResolvedValue(
      JSON.stringify({ title: 'Shared', markdown: 'Merged body' }),
    );
    const service = new KnowledgeArtifactMaterializerService(provider);
    const current = artifact('page-2', 'Shared', 'Current body');
    const existing = artifact('page-1', 'Shared', 'Existing body');

    const result = await service.materializeSourceUpdate({
      sourcePageId: 'page-2',
      previousSourceContributions: [],
      affectedContributions: [contribution('page-1', existing)],
      incomingArtifacts: [current],
    });

    expect(result.artifacts[0]).toMatchObject({
      compilerRunId: 'run-page-2',
      compileTaskId: 'task-page-2',
    });
  });

  it('stops before exceeding the per-page LLM materialization limit', async () => {
    const provider = createProvider();
    provider.completeMerge.mockResolvedValue(
      JSON.stringify({ title: 'Shared', markdown: 'Merged body' }),
    );
    const service = new KnowledgeArtifactMaterializerService(provider);
    const incomingArtifacts = Array.from(
      { length: MAX_KNOWLEDGE_MATERIALIZATIONS_PER_PAGE + 1 },
      (_, index) =>
        artifact(
          'page-1',
          `Shared ${index}`,
          'Incoming body',
          `artifact-${index}`,
        ),
    );
    const affectedContributions = incomingArtifacts.map((incoming, index) =>
      contribution(
        'page-2',
        artifact(
          'page-2',
          `Shared ${index}`,
          'Existing body',
          incoming.artifactId,
        ),
      ),
    );

    await expect(
      service.materializeSourceUpdate({
        sourcePageId: 'page-1',
        previousSourceContributions: [],
        affectedContributions,
        incomingArtifacts,
      }),
    ).rejects.toMatchObject({ code: 'page_complexity_limit' });
    expect(provider.completeMerge).toHaveBeenCalledTimes(
      MAX_KNOWLEDGE_MATERIALIZATIONS_PER_PAGE,
    );
  });
});

function createProvider() {
  return {
    analyze: jest.fn(),
    generate: jest.fn(),
    completeMerge: jest.fn(),
  } as unknown as jest.Mocked<KnowledgeCompilerLlmProvider>;
}

function artifact(
  sourcePageId: string,
  title: string,
  contentMarkdown: string,
  artifactId = 'artifact-shared',
): CompiledKnowledgeArtifact {
  const sourceRef = {
    workspaceId: 'workspace-1',
    spaceId: 'space-1',
    sourcePageId,
    sourceVersion: 'v1',
    contentHash: `hash-${sourcePageId}`,
  };
  return {
    artifactId,
    artifactKind: 'concept',
    canonicalKey: 'event-sourcing',
    workspaceId: 'workspace-1',
    spaceId: 'space-1',
    title,
    contentMarkdown,
    sourcePageIds: [sourcePageId],
    compilerVersion: 'compiler-v1',
    promptVersion: 'prompt-v1',
    compilerRunId: `run-${sourcePageId}`,
    compileTaskId: `task-${sourcePageId}`,
    inputSourceRefs: [sourceRef],
    chunks: [{ text: `${title} chunk`, inputSourceRefs: [sourceRef] }],
    links: [],
  };
}

function contribution(
  sourcePageId: string,
  value: CompiledKnowledgeArtifact,
): KnowledgeArtifactContribution {
  return {
    id: `contribution-${sourcePageId}`,
    workspaceId: value.workspaceId,
    spaceId: value.spaceId,
    sourcePageId,
    sourceVersion: 'v1',
    sourceContentHash: `hash-${sourcePageId}`,
    artifactId: value.artifactId,
    artifactKind: value.artifactKind!,
    canonicalKey: value.canonicalKey!,
    compilerVersion: value.compilerVersion,
    promptVersion: value.promptVersion,
    compilerRunId: value.compilerRunId!,
    compileTaskId: value.compileTaskId!,
    artifact: value as never,
    createdAt: new Date('2026-07-21T00:00:00.000Z'),
    updatedAt: new Date('2026-07-21T00:00:00.000Z'),
  };
}
