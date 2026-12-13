// Tiny JSON-file store. Good enough for one shop in a prototype; the shape maps
// directly onto Firestore/Postgres collections later.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedStock } from './inventory.js';
import { sampleHistory } from './reports.js';

const SEED = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'seed-catalogue.json');

export function freshState() {
  const seed = JSON.parse(fs.readFileSync(SEED, 'utf8'));
  const products = seedStock(seed.products);
  return {
    version: 1,
    shop: seed.shop,
    customer: { name: 'Mrs. Rao', phone: '+91 98xxxx2210', area: 'Jayanagar' },
    products,
    history: sampleHistory(products),
    orders: [],
    thread: [],
    inbox: [],
    seq: 100,
  };
}

export class Store {
  constructor(dir) {
    this.file = dir ? path.join(dir, 'state.json') : null;
    this.state = this.load();
  }

  load() {
    if (this.file && fs.existsSync(this.file)) {
      try { const st = JSON.parse(fs.readFileSync(this.file, 'utf8')); seedStock(st.products || []); st.history ||= sampleHistory(st.products || []); return st; } catch { /* corrupt file: start fresh */ }
    }
    return freshState();
  }

  save() {
    if (!this.file) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state));
      fs.renameSync(tmp, this.file);
    }, 150);
  }

  reset() {
    this.state = freshState();
    this.save();
    return this.state;
  }
}
