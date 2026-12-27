/**
 * Client HTTP untuk berkomunikasi dengan Google Apps Script Web App.
 */

export class SheetsClient {
  constructor({ url, token }) {
    this.url = (url || '').trim();
    this.token = (token || '').trim();
  }

  isConfigured() {
    return Boolean(this.url && !this.url.includes('GANTI_DENGAN_ID_DEPLOYMENT_ANDA') && this.token);
  }

  validateConfig() {
    if (!this.url || this.url.includes('GANTI_DENGAN_ID_DEPLOYMENT_ANDA')) {
      throw new Error(
        'APPS_SCRIPT_URL belum diisi di file .env. Deploy apps-script/Code.gs dulu lalu tempel URL Web App-nya.'
      );
    }
    if (!this.token) {
      throw new Error('APPS_SCRIPT_TOKEN belum diisi di file .env.');
    }
  }

  async post(payload) {
    this.validateConfig();

    const response = await fetch(this.url, {
      method: 'POST',
      redirect: 'follow',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify({
        token: this.token,
        ...payload
      })
    });

    const rawText = await response.text();
    let data;
    try {
      data = JSON.parse(rawText);
    } catch {
      throw new Error(
        `Respon Google Apps Script bukan JSON (HTTP ${response.status}). Pastikan akses Web App diset ke "Anyone" / "Siapa saja".`
      );
    }

    if (!data.ok) {
      throw new Error(data.error || 'Gagal memproses permintaan di Google Sheet.');
    }

    return data;
  }

  async ping() {
    return this.post({ action: 'ping' });
  }

  async addTransactions(items) {
    return this.post({ action: 'add', items });
  }

  async getSummary() {
    return this.post({ action: 'summary' });
  }

  async undoLast(count = 1) {
    const targetCount = Math.max(1, Math.min(20, Number(count) || 1));
    const first = await this.post({ action: 'undo', count: targetCount });

    if (Array.isArray(first.deletedItems)) {
      return first;
    }

    const deletedItems = first.deleted ? [first.deleted] : [];
    let latestSummary = first.summary;

    for (let i = 1; i < targetCount; i++) {
      try {
        const next = await this.post({ action: 'undo' });
        if (next.deleted) {
          deletedItems.push(next.deleted);
        }
        latestSummary = next.summary;
      } catch (err) {
        if (err.message && err.message.includes('Belum ada transaksi')) {
          break;
        }
        throw err;
      }
    }

    return {
      ok: true,
      deleted: deletedItems[0],
      deletedItems,
      summary: latestSummary
    };
  }

  async clearAll() {
    return this.post({ action: 'clear_all' });
  }

  async clearMonth() {
    return this.post({ action: 'clear_month' });
  }
}
