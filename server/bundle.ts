import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The downloadable Mac app carries Forkspace inside it:
//   Forkspace.app/Contents/Resources/node       the Node it runs on
//   Forkspace.app/Contents/Resources/app/       this package (build/, dist/, node_modules/…)
// It updates by swapping in a newer signed app, not with git.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MARK = `${path.sep}Contents${path.sep}Resources${path.sep}app${path.sep}`;

/** The .app this Forkspace runs from, or null for a git install. */
export const APP_BUNDLE: string | null = (() => {
  const i = HERE.indexOf(MARK);
  return i > 0 && HERE.slice(0, i).endsWith('.app') ? HERE.slice(0, i) : null;
})();

/** The Node inside an app (by its path in the bundle, so it follows the app when it's replaced). */
export const bundledNode = (app: string) => path.join(app, 'Contents', 'Resources', 'node');
export const bundledEntry = (app: string) => path.join(app, 'Contents', 'Resources', 'app', 'build', 'server', 'index.js');
