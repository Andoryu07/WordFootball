import fs from 'node:fs';
import path from 'node:path';

/**
 * Keeps a JSON snapshot of selected stores on disk. Writes are debounced and
 * atomic (temp file + rename), so a crash never leaves a half-written file.
 */
export class JsonStorage {
  constructor(filePath, { debounceMs = 200 } = {}) {
    this.filePath = filePath;
    this.debounceMs = debounceMs;
    this.sources = new Map();
    this.saveTimer = null;
    this.data = {};
  }

  load() {
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      this.data = JSON.parse(raw) ?? {};
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.error(`Could not read ${this.filePath}: ${err.message}`);
      }
      this.data = {};
    }
    return this.data;
  }

  get(key, fallback) {
    return this.data[key] ?? fallback;
  }

  register(key, snapshotFn) {
    this.sources.set(key, snapshotFn);
  }

  scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, this.debounceMs);
  }

  saveNow() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const snapshot = {};
    for (const [key, snapshotFn] of this.sources) {
      snapshot[key] = snapshotFn();
    }
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmpPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2));
      fs.renameSync(tmpPath, this.filePath);
    } catch (err) {
      console.error(`Could not write ${this.filePath}: ${err.message}`);
    }
  }
}
