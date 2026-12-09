import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function macReconstructor() {
  if (process.platform !== 'darwin') throw new Error('Apple Object Capture requires macOS 14 or later');
  const packagePath = fileURLToPath(new URL('./macos/', import.meta.url));
  // SwiftPM builds on first use and incrementally checks for source changes thereafter.
  const build = spawnSync('swift', ['build', '-c', 'release', '--package-path', packagePath], { stdio: ['inherit', 2, 2] });
  if (build.error) throw new Error(`could not run Swift to build bike-reconstruct: ${build.error.message}`);
  if (build.status !== 0) throw new Error(`could not build bike-reconstruct (Swift exited with ${build.signal ?? build.status})`);
  return resolve(packagePath, '.build/release/bike-reconstruct');
}
