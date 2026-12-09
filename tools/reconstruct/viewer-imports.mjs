// Node can strip the viewer's TypeScript, but Vite normally resolves its extensionless imports.
const root = new URL('../../apps/web/src/', import.meta.url).href;
export function resolve(specifier, context, nextResolve) {
  if (context.parentURL?.startsWith(root) && specifier.startsWith('.') && !/\.[^/]+$/.test(specifier)) {
    return nextResolve(`${specifier}.ts`, context);
  }
  return nextResolve(specifier, context);
}
