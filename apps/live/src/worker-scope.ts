// WordPress.com's client reads `window` as it loads: in a worker, that is the worker's own scope.
( globalThis as { window?: unknown } ).window ??= globalThis;
