/**
 * Penyimpanan lokal ringan berbasis JSON (DATA_DIR) untuk:
 * - Second Brain (catatan/memori jangka panjang)
 * - Audit Log (riwayat aksi sensitif & keamanan 3 level)
 * - State Watcher 24/7 (pause/stop, budget guard, last morning briefing)
 */

import fs from 'node:fs';
import path from 'node:path';

export class LocalStore {
  constructor(dataDir = './data') {
    this.dataDir = dataDir;
    this.tmpDir = path.join(dataDir, 'tmp');
    this.memoriesFile = path.join(dataDir, 'second-brain.json');
    this.auditFile = path.join(dataDir, 'audit-log.json');
    this.watcherFile = path.join(dataDir, 'watcher-state.json');
    this.ensureDirs();
  }

  ensureDirs() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.tmpDir, { recursive: true });
  }

  readJson(filePath, fallback) {
    try {
      if (!fs.existsSync(filePath)) return structuredClone(fallback);
      const raw = fs.readFileSync(filePath, 'utf8');
      return JSON.parse(raw);
    } catch {
      return structuredClone(fallback);
    }
  }

  writeJson(filePath, data) {
    this.ensureDirs();
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
  }

  // ===================== SECOND BRAIN =====================

  getAllMemories() {
    const list = this.readJson(this.memoriesFile, []);
    return Array.isArray(list) ? list : [];
  }

  addMemory({ text, category = 'umum', tags = [], sourceType = 'text' }) {
    const cleanText = String(text || '').trim();
    if (!cleanText) {
      throw new Error('Isi catatan tidak boleh kosong.');
    }
    const memories = this.getAllMemories();
    const id = `MEM-${Date.now().toString(36).toUpperCase()}`;
    const cleanTags = Array.isArray(tags)
      ? tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean)
      : [];

    const entry = {
      id,
      text: cleanText,
      category: String(category || 'umum').trim().toLowerCase(),
      tags: [...new Set(cleanTags)],
      sourceType,
      createdAt: new Date().toISOString()
    };

    memories.unshift(entry);
    // Simpan maksimal 500 memori terbaru
    if (memories.length > 500) {
      memories.length = 500;
    }
    this.writeJson(this.memoriesFile, memories);
    return entry;
  }

  searchMemories(query, limit = 10) {
    const q = String(query || '').trim().toLowerCase();
    const memories = this.getAllMemories();
    if (!q) return memories.slice(0, limit);

    const terms = q.split(/\s+/).filter(Boolean);
    const scored = memories
      .map((item) => {
        const haystack = `${item.text} ${item.category} ${(item.tags || []).join(' ')} ${item.id}`.toLowerCase();
        let score = 0;
        if (haystack.includes(q)) score += 5;
        for (const term of terms) {
          if (haystack.includes(term)) score += 2;
        }
        return { item, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);

    return scored.slice(0, limit).map((x) => x.item);
  }

  deleteMemory(idOrIndex) {
    const memories = this.getAllMemories();
    let idx = -1;
    if (typeof idOrIndex === 'number' || /^\d+$/.test(String(idOrIndex))) {
      const n = Number(idOrIndex);
      if (n >= 1 && n <= memories.length) {
        idx = n - 1;
      }
    } else {
      const target = String(idOrIndex || '').trim().toUpperCase();
      idx = memories.findIndex((m) => m.id.toUpperCase() === target);
    }

    if (idx === -1) return null;
    const [removed] = memories.splice(idx, 1);
    this.writeJson(this.memoriesFile, memories);
    return removed;
  }

  // ===================== AUDIT LOG =====================

  getAuditLogs(limit = 15) {
    const list = this.readJson(this.auditFile, []);
    return Array.isArray(list) ? list.slice(0, limit) : [];
  }

  appendAuditLog({ level = 'LEVEL_1', module = 'core', action, status = 'ok', chatJid = '', detail = '' }) {
    const logs = this.readJson(this.auditFile, []);
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      module,
      action,
      status,
      chatJid,
      detail: String(detail || '').slice(0, 240)
    };
    logs.unshift(entry);
    if (logs.length > 200) {
      logs.length = 200;
    }
    this.writeJson(this.auditFile, logs);
    return entry;
  }

  // ===================== WATCHER STATE =====================

  getWatcherState() {
    const defaults = {
      paused: false,
      emergencyStopped: false,
      lastMorningBriefingDate: null,
      primaryChatJid: '',
      monthlyBudgetLimit: null,
      budgetAlertsSent: {} // key: "YYYY-MM:80" | "YYYY-MM:100"
    };
    return { ...defaults, ...this.readJson(this.watcherFile, defaults) };
  }

  updateWatcherState(patch) {
    const next = { ...this.getWatcherState(), ...patch };
    this.writeJson(this.watcherFile, next);
    return next;
  }
}
