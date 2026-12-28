/**
 * Facade terpadu Tahap 5: Creative Studio & Data/Document Suite.
 * Menyatukan:
 * - DocGenerator (.pptx, .docx, analisis CSV/Excel + Grafik PNG)
 * - DesignStudio (Poster/Carousel/Thumbnail PNG built-in + Canva API + Figma API)
 * - VideoEngine (FFmpeg: MP3, kompres, trim, AI Auto-Subtitle .srt + burn-in, Promo Motion Video MP4)
 * - ContentPublisher (Brand Kit, Draf Script/Caption, GitHub Blog Publish via Approval YA, Handoff iPhone CapCut/VN)
 */

import { DocGenerator } from './docGenerator.js';
import { DesignStudio } from './designStudio.js';
import { VideoEngine } from './videoEngine.js';
import { ContentPublisher } from './contentPublisher.js';
import { FileConverter } from './fileConverter.js';
import { inspectDocxImages, editDocxImage } from './docxImageEditor.js';

export class CreativeStudio {
  constructor({ config = {}, store, browserCloud = null, brain = null, iosBridge = null, fetchImpl = fetch, execFileImpl } = {}) {
    this.config = config;
    this.store = store;
    this.docs = new DocGenerator({ browserCloud, brain });
    this.design = new DesignStudio({ config, browserCloud, brain, fetchImpl });
    this.video = new VideoEngine({ config, browserCloud, brain, ...(execFileImpl ? { execFileImpl } : {}) });
    this.content = new ContentPublisher({ config, store, brain, iosBridge, fetchImpl });
    this.converter = new FileConverter({ config, ...(execFileImpl ? { execFileImpl } : {}) });
    this.docxEditor = { inspectDocxImages, editDocxImage };
  }

  async init() {
    await Promise.all([
      this.video.isFfmpegAvailable(),
      this.converter.isLibreOfficeAvailable()
    ]);
  }

  getStatusSummary() {
    return {
      pptxDocxCsvReady: true,
      docxImageEditorReady: true,
      design: this.design.getStatusSummary(),
      video: this.video.getStatusSummary(),
      converter: this.converter.getStatusSummary(),
      content: this.content.getStatusSummary()
    };
  }
}

export { DocGenerator, DesignStudio, VideoEngine, ContentPublisher, FileConverter, inspectDocxImages, editDocxImage };
