export function tableWrapperElement(node: Node | null): HTMLElement | null {
  if (!(node instanceof HTMLElement)) return null;
  if (node.matches(".tableWrapper")) return node;
  return node.closest<HTMLElement>(".tableWrapper");
}
