import { afterAll } from 'vitest';

if (typeof window !== 'undefined') {
  window.scrollTo = () => undefined;
}

if (typeof window !== 'undefined' && !window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string): MediaQueryList => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

if (typeof window !== 'undefined' && !window.ResizeObserver) {
  class TestResizeObserver {
    disconnect(): void {
      return undefined;
    }

    observe(): void {
      return undefined;
    }

    unobserve(): void {
      return undefined;
    }
  }

  window.ResizeObserver = TestResizeObserver;
}

if (typeof window !== 'undefined' && !window.IntersectionObserver) {
  class TestIntersectionObserver {
    readonly root = null;
    readonly rootMargin = '';
    readonly thresholds: number[] = [];

    disconnect(): void {
      return undefined;
    }

    observe(): void {
      return undefined;
    }

    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }

    unobserve(): void {
      return undefined;
    }
  }

  window.IntersectionObserver = TestIntersectionObserver as unknown as typeof IntersectionObserver;
}

/*
 * Dialogs finish opening one frame and one timer later. Let that work run before the
 * file's DOM is torn down, or it throws "document is not defined" after the tests pass.
 */
if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
  const nextFrame = window.requestAnimationFrame.bind(window);
  const nextTimer = globalThis.setTimeout;
  afterAll(() => new Promise<void>((resolve) => { nextFrame(() => { nextTimer(resolve); }); }));
}
