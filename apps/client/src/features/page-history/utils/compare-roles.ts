export interface CompareSelection {
  baseId: string;
  targetId: string;
}

function isKnownVersion(orderedIds: string[], id: string): boolean {
  return orderedIds.includes(id);
}

export function canSetAsBase(orderedIds: string[], id: string): boolean {
  return isKnownVersion(orderedIds, id);
}

export function canSetAsTarget(
  orderedIds: string[],
  baseId: string,
  id: string,
): boolean {
  return isKnownVersion(orderedIds, id) && id !== baseId;
}

export function canAssignBase(
  selection: CompareSelection,
  id: string,
  orderedIds: string[],
): boolean {
  if (selection.baseId === id) return true;
  return isKnownVersion(orderedIds, id) && selection.targetId !== id;
}

export function canAssignTarget(
  selection: CompareSelection,
  id: string,
  orderedIds: string[],
): boolean {
  if (selection.targetId === id) return true;
  return isKnownVersion(orderedIds, id) && selection.baseId !== id;
}

export function assignBaseRole(
  selection: CompareSelection,
  id: string,
  orderedIds: string[],
): CompareSelection | null {
  if (selection.baseId === id) return selection;
  if (!isKnownVersion(orderedIds, id) || selection.targetId === id) {
    return null;
  }
  return { baseId: id, targetId: selection.targetId };
}

export function assignTargetRole(
  selection: CompareSelection,
  id: string,
  orderedIds: string[],
): CompareSelection | null {
  if (selection.targetId === id) return selection;
  if (!isKnownVersion(orderedIds, id) || selection.baseId === id) {
    return null;
  }
  return { baseId: selection.baseId, targetId: id };
}

export function toggleCompareSelection(
  selection: CompareSelection,
  id: string,
  orderedIds: string[],
): CompareSelection | null {
  if (selection.baseId === id) {
    return { ...selection, baseId: "" };
  }
  if (selection.targetId === id) {
    return { ...selection, targetId: "" };
  }
  if (!isKnownVersion(orderedIds, id)) return null;

  if (!selection.baseId && !selection.targetId) {
    return { baseId: id, targetId: "" };
  }
  if (selection.baseId && !selection.targetId) {
    return { baseId: selection.baseId, targetId: id };
  }
  if (!selection.baseId && selection.targetId) {
    return { baseId: id, targetId: selection.targetId };
  }
  return { baseId: selection.baseId, targetId: id };
}

export function swapCompareSelection(
  selection: CompareSelection,
): CompareSelection {
  return { baseId: selection.targetId, targetId: selection.baseId };
}

export function isReverseComparison(
  orderedIds: string[],
  selection: CompareSelection,
): boolean {
  const baseIndex = orderedIds.indexOf(selection.baseId);
  const targetIndex = orderedIds.indexOf(selection.targetId);
  return baseIndex >= 0 && targetIndex >= 0 && baseIndex < targetIndex;
}
