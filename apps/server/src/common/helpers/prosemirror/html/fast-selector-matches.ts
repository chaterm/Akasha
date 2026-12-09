type CompiledSelector = {
  tag: string | null;
  attrs: Array<{ name: string; value?: string }> | null;
};

type MatchableElement = {
  localName: string;
  hasAttribute(name: string): boolean;
  getAttribute(name: string): string | null;
  matches(selector: string): boolean;
  closest(selector: string): MatchableElement | null;
  parentElement: MatchableElement | null;
  children: ArrayLike<MatchableElement>;
};

const SIMPLE_SELECTOR = /^([a-z][a-z0-9]*)((?:\[[a-z][a-z0-9-]*(?:="[^"\\]*")?\])*)$/;
const ATTRIBUTE = /\[([a-z][a-z0-9-]*)(?:="([^"\\]*)")?\]/g;
const LOWERCASE_TAG = /^[a-z][a-z0-9-]*$/;

const compiledSelectors = new Map<string, CompiledSelector>();

function compileSelector(selector: string): CompiledSelector {
  const simple = SIMPLE_SELECTOR.exec(selector);
  if (simple) {
    const attrs = Array.from(simple[2].matchAll(ATTRIBUTE), (m) => ({
      name: m[1],
      value: m[2],
    }));
    const exact = attrs.every(
      (attr) => attr.value === undefined || attr.name.startsWith('data-'),
    );
    return { tag: simple[1], attrs: exact ? attrs : null };
  }

  const stripped = selector.replace(/\[[^\]]*\]|\([^)]*\)/g, '');
  if (stripped.includes(',')) return { tag: null, attrs: null };

  const lastCompound = stripped.trim().split(/[\s>+~]+/).pop() ?? '';
  const tag = /^[a-zA-Z][a-zA-Z0-9-]*/.exec(lastCompound)?.[0] ?? null;
  return {
    tag: tag && LOWERCASE_TAG.test(tag) ? tag : null,
    attrs: null,
  };
}

function getCompiledSelector(selector: string): CompiledSelector {
  let compiled = compiledSelectors.get(selector);
  if (!compiled) {
    compiled = compileSelector(selector);
    compiledSelectors.set(selector, compiled);
  }
  return compiled;
}

function matchesSimple(
  element: MatchableElement,
  compiled: CompiledSelector,
): boolean {
  if (element.localName !== compiled.tag) return false;
  return compiled.attrs!.every((attr) =>
    attr.value === undefined
      ? element.hasAttribute(attr.name)
      : element.getAttribute(attr.name) === attr.value,
  );
}

export function matchesSelectorFast(
  element: MatchableElement,
  selector: string,
  nativeMatches: (selector: string) => boolean,
): boolean {
  const compiled = getCompiledSelector(selector);
  if (compiled.tag && element.localName !== compiled.tag) return false;
  if (compiled.attrs) return matchesSimple(element, compiled);
  return nativeMatches.call(element, selector);
}

export function closestFast(
  element: MatchableElement,
  selector: string,
  nativeClosest: (selector: string) => MatchableElement | null,
): MatchableElement | null {
  const compiled = getCompiledSelector(selector);
  if (!compiled.attrs) return nativeClosest.call(element, selector);

  let current: MatchableElement | null = element;
  while (current) {
    if (matchesSimple(current, compiled)) return current;
    current = current.parentElement;
  }
  return null;
}

export function installFastSelectorMatches(root: MatchableElement): void {
  const stack: MatchableElement[] = Array.from(root.children);

  while (stack.length > 0) {
    const element = stack.pop()!;
    const nativeMatches = element.matches;
    const nativeClosest = element.closest;
    Object.defineProperty(element, 'matches', {
      configurable: true,
      writable: true,
      value: (selector: string) =>
        matchesSelectorFast(element, selector, nativeMatches),
    });
    Object.defineProperty(element, 'closest', {
      configurable: true,
      writable: true,
      value: (selector: string) =>
        closestFast(element, selector, nativeClosest),
    });
    for (let i = 0; i < element.children.length; i++) {
      stack.push(element.children[i]);
    }
  }
}
