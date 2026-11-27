// Chooses the search engine at runtime. OpenSearch when it is reachable,
// the in-process engine otherwise, so the app always works on `docker compose up`,
// even while OpenSearch is still booting or if it goes down.
import { LocalSearch } from './local.js';
import { OpenSearchEngine } from './opensearch.js';

export class SearchService {
  constructor({ url, log = console } = {}) {
    this.local = new LocalSearch();
    this.remote = url ? new OpenSearchEngine(url) : null;
    this.remoteReady = false;
    this.status = { engine: 'local', configured: Boolean(url), state: url ? 'connecting' : 'off', detail: url ? 'Waiting for OpenSearch' : 'OPENSEARCH_URL not set' };
    this.log = log;
    this.products = [];
  }

  async setCatalogue(products) {
    this.products = products;
    await this.local.index(products);
    if (this.remoteReady) {
      try { await this.remote.index(products); } catch (e) { this.markDown(e); }
    }
  }

  /** Keeps trying to reach OpenSearch in the background; never blocks startup. */
  startConnecting(intervalMs = 3000) {
    if (!this.remote) return;
    const tick = async () => {
      try {
        if (!this.remoteReady && (await this.remote.health())) {
          await this.remote.index(this.products);
          this.remoteReady = true;
          this.status = { engine: 'opensearch', configured: true, state: 'ready', detail: `Indexed ${this.products.length} products` };
          this.log.info?.(`[search] OpenSearch ready, ${this.products.length} products indexed`);
        }
      } catch (e) {
        if (this.status.state !== 'connecting') this.markDown(e);
      }
    };
    tick();
    this.timer = setInterval(tick, intervalMs);
    this.timer.unref?.();
  }

  markDown(e) {
    this.remoteReady = false;
    this.status = { engine: 'local', configured: true, state: 'degraded', detail: `OpenSearch unavailable, using local search (${String(e.message || e).slice(0, 80)})` };
    this.log.warn?.(`[search] ${this.status.detail}`);
  }

  async search(query, opts) {
    if (this.remoteReady) {
      try {
        return { engine: 'opensearch', hits: await this.remote.search(query, opts) };
      } catch (e) {
        this.markDown(e);
      }
    }
    return { engine: 'local', hits: await this.local.search(query, opts) };
  }

  stop() { clearInterval(this.timer); }
}
